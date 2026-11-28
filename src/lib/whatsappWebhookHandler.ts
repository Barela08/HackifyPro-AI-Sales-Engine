import { verifyMetaChallenge, verifyMetaWebhookSignature } from './whatsappSecurity';
import {
  enqueueWebhookMessages,
  getWhatsAppAppSecret,
  getWhatsAppWebhookVerifyToken,
  recordWebhookLog,
  type AIAutonomousGenerator,
} from './whatsappCloud';

export const MAX_WEBHOOK_BODY_BYTES = 2 * 1024 * 1024; // 2 MB

export interface WebhookHttpResponse {
  status: number;
  contentType: string;
  body: string;
  headers: Record<string, string>;
}

const BASE_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

function jsonResponse(
  status: number,
  payload: Record<string, unknown>,
  extraHeaders?: Record<string, string>
): WebhookHttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: {
      ...BASE_SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  };
}

export function handleWhatsAppWebhookGet(params: {
  mode?: string;
  token?: string;
  challenge?: string;
}): WebhookHttpResponse {
  const verifyToken = getWhatsAppWebhookVerifyToken();
  const check = verifyMetaChallenge(params.mode, params.token, params.challenge, verifyToken);
  const statusCode = check.ok ? 200 : check.missingConfig ? 503 : 403;

  recordWebhookLog({
    method: 'GET',
    signatureValid: check.ok,
    eventSummary: check.ok
      ? 'Webhook verification challenge succeeded'
      : `Verification failed: ${check.reason}`,
    statusCode,
    error: check.ok ? undefined : check.reason,
  });

  if (!check.ok || !check.challenge) {
    return jsonResponse(statusCode, { error: check.reason || 'Webhook verification failed.' });
  }

  return {
    status: 200,
    contentType: 'text/plain; charset=utf-8',
    body: check.challenge,
    headers: {
      ...BASE_SECURITY_HEADERS,
      'Content-Type': 'text/plain; charset=utf-8',
    },
  };
}

export function handleWhatsAppWebhookPost(params: {
  rawBody?: Buffer;
  bodyTooLarge?: boolean;
  signatureHeader?: string;
  aiGenerator: AIAutonomousGenerator;
  maxBytes?: number;
  onSecurityError?: (reason: string) => void;
}): WebhookHttpResponse {
  const maxBytes = params.maxBytes ?? MAX_WEBHOOK_BODY_BYTES;
  if (params.bodyTooLarge || (params.rawBody && params.rawBody.byteLength > maxBytes)) {
    const reason = 'Webhook payload exceeds maximum allowed size.';
    recordWebhookLog({
      method: 'POST',
      signatureValid: false,
      eventSummary: 'Rejected oversized webhook payload',
      statusCode: 413,
      error: reason,
    });
    params.onSecurityError?.(reason);
    return jsonResponse(413, { error: reason });
  }

  const appSecret = getWhatsAppAppSecret();
  const sigCheck = verifyMetaWebhookSignature(params.rawBody, params.signatureHeader, appSecret);

  if (!sigCheck.valid) {
    const statusCode = sigCheck.missingConfig ? 503 : 401;
    recordWebhookLog({
      method: 'POST',
      signatureValid: false,
      eventSummary: 'Rejected unverified webhook signature',
      statusCode,
      error: sigCheck.reason,
    });
    params.onSecurityError?.(sigCheck.reason || 'Signature verification failed');
    return jsonResponse(statusCode, { error: sigCheck.reason || 'Invalid webhook signature.' });
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse((params.rawBody as Buffer).toString('utf8'));
  } catch {
    const reason = 'Malformed JSON in signed webhook payload.';
    recordWebhookLog({
      method: 'POST',
      signatureValid: true,
      eventSummary: 'Rejected malformed JSON webhook payload',
      statusCode: 400,
      error: reason,
    });
    return jsonResponse(400, { error: reason });
  }

  if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
    const reason = 'Webhook payload must be a JSON object.';
    recordWebhookLog({
      method: 'POST',
      signatureValid: true,
      eventSummary: 'Rejected non-object webhook payload',
      statusCode: 400,
      error: reason,
    });
    return jsonResponse(400, { error: reason });
  }

  const objType = (parsedBody as { object?: unknown }).object;
  if (typeof objType === 'string' && objType !== 'whatsapp_business_account') {
    recordWebhookLog({
      method: 'POST',
      signatureValid: true,
      eventSummary: `Ignored non-WhatsApp webhook object "${objType.slice(0, 60)}"`,
      statusCode: 200,
    });
    return jsonResponse(200, {
      received: true,
      ignored: true,
      object: objType.slice(0, 60),
    });
  }

  const summary = enqueueWebhookMessages(parsedBody, params.aiGenerator);
  recordWebhookLog({
    method: 'POST',
    signatureValid: true,
    eventSummary: `Enqueued ${summary.enqueued}, skipped duplicates ${summary.duplicatesSkipped}, status updates ${summary.statusesReceived} (matched ${summary.statusesUpdated})`,
    statusCode: 200,
  });

  return jsonResponse(200, { received: true, ...summary });
}

export function handleWhatsAppWebhookMethodNotAllowed(): WebhookHttpResponse {
  return jsonResponse(
    405,
    { error: 'Method Not Allowed. Use GET for verification or POST for Meta webhook events.' },
    { Allow: 'GET, POST' }
  );
}
