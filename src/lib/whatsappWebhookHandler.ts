import crypto from 'node:crypto';
import { verifyMetaChallenge, verifyMetaWebhookSignature } from './whatsappSecurity.js';
import {
  enqueueWebhookMessages,
  getWhatsAppAppSecret,
  getWhatsAppVerifyTokenDiagnostic,
  getWhatsAppWebhookVerifyToken,
  recordWebhookLog,
  type AIAutonomousGenerator,
} from './whatsappCloud.js';

export const MAX_WEBHOOK_BODY_BYTES = 2 * 1024 * 1024; // 2 MB
const REPEATED_FAILURE_ALERT_THRESHOLD = 5;

export interface WebhookHttpResponse {
  status: number;
  contentType: string;
  body: string;
  headers: Record<string, string>;
  requestId: string;
}

export interface PersistedWebhookEvent {
  requestId: string;
  receivedAt: string;
  objectType: string;
  enqueued: number;
  duplicatesSkipped: number;
  statusesReceived: number;
  statusesUpdated: number;
  messageIds: string[];
  statusIds: string[];
}

export interface WebhookPersistenceAdapter {
  persistWebhookEvent: (event: PersistedWebhookEvent) => Promise<void>;
}

interface WebhookMonitoringState {
  consecutiveFailures: number;
  totalFailures: number;
  totalSuccesses: number;
  lastFailureAt: string | null;
  lastSuccessAt: string | null;
  alertActive: boolean;
}

const monitoringState: WebhookMonitoringState = {
  consecutiveFailures: 0,
  totalFailures: 0,
  totalSuccesses: 0,
  lastFailureAt: null,
  lastSuccessAt: null,
  alertActive: false,
};

export function getWebhookMonitoringState(): WebhookMonitoringState {
  return { ...monitoringState };
}

export function resetWebhookMonitoringState(): void {
  monitoringState.consecutiveFailures = 0;
  monitoringState.totalFailures = 0;
  monitoringState.totalSuccesses = 0;
  monitoringState.lastFailureAt = null;
  monitoringState.lastSuccessAt = null;
  monitoringState.alertActive = false;
}

function recordMonitoringOutcome(ok: boolean) {
  const now = new Date().toISOString();
  if (ok) {
    monitoringState.consecutiveFailures = 0;
    monitoringState.totalSuccesses += 1;
    monitoringState.lastSuccessAt = now;
    monitoringState.alertActive = false;
  } else {
    monitoringState.consecutiveFailures += 1;
    monitoringState.totalFailures += 1;
    monitoringState.lastFailureAt = now;
    monitoringState.alertActive =
      monitoringState.consecutiveFailures >= REPEATED_FAILURE_ALERT_THRESHOLD;
  }
}

export function resolveRequestId(inboundHeader?: string | null): string {
  const trimmed = inboundHeader?.trim() || '';
  if (trimmed && /^[a-zA-Z0-9._-]{1,64}$/.test(trimmed)) {
    return trimmed;
  }
  return crypto.randomUUID();
}

function emitStructuredWebhookLog(entry: {
  level: 'info' | 'warn' | 'error';
  requestId: string;
  method: string;
  statusCode: number;
  event: string;
  counts?: {
    enqueued?: number;
    duplicatesSkipped?: number;
    statusesReceived?: number;
    statusesUpdated?: number;
  };
  reason?: string;
  verifyTokenSource?: 'WHATSAPP_VERIFY_TOKEN' | 'WHATSAPP_WEBHOOK_VERIFY_TOKEN' | 'NONE';
}) {
  // Never log secrets, verify tokens, signatures, phone numbers, or customer message bodies
  const payload = {
    timestamp: new Date().toISOString(),
    component: 'whatsapp_webhook',
    level: entry.level,
    requestId: entry.requestId,
    method: entry.method,
    statusCode: entry.statusCode,
    event: entry.event,
    ...(entry.counts ? { counts: entry.counts } : {}),
    ...(entry.reason ? { reason: entry.reason } : {}),
    ...(entry.verifyTokenSource ? { verifyTokenSource: entry.verifyTokenSource } : {}),
    consecutiveFailures: monitoringState.consecutiveFailures,
    ...(monitoringState.alertActive ? { alert: 'REPEATED_WEBHOOK_FAILURES' } : {}),
  };

  if (entry.level === 'error') {
    console.error(JSON.stringify(payload));
  } else if (entry.level === 'warn') {
    console.warn(JSON.stringify(payload));
  } else {
    console.info(JSON.stringify(payload));
  }
}

function buildBaseHeaders(requestId: string): Record<string, string> {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'X-Request-Id': requestId,
  };
}

function jsonResponse(
  status: number,
  requestId: string,
  payload: Record<string, unknown>,
  extraHeaders?: Record<string, string>
): WebhookHttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify({ ...payload, requestId }),
    requestId,
    headers: {
      ...buildBaseHeaders(requestId),
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  };
}

function extractSafeEventIds(parsedBody: Record<string, unknown>): {
  messageIds: string[];
  statusIds: string[];
} {
  const messageIds: string[] = [];
  const statusIds: string[] = [];
  const entries = Array.isArray(parsedBody.entry) ? parsedBody.entry : [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const changes = Array.isArray((entry as { changes?: unknown }).changes)
      ? ((entry as { changes: unknown[] }).changes)
      : [];
    for (const change of changes) {
      if (!change || typeof change !== 'object') continue;
      const value = (change as { value?: unknown }).value;
      if (!value || typeof value !== 'object') continue;
      const messages = Array.isArray((value as { messages?: unknown }).messages)
        ? ((value as { messages: unknown[] }).messages)
        : [];
      for (const m of messages) {
        if (m && typeof m === 'object' && typeof (m as { id?: unknown }).id === 'string') {
          messageIds.push((m as { id: string }).id.slice(0, 128));
        }
      }
      const statuses = Array.isArray((value as { statuses?: unknown }).statuses)
        ? ((value as { statuses: unknown[] }).statuses)
        : [];
      for (const s of statuses) {
        if (s && typeof s === 'object' && typeof (s as { id?: unknown }).id === 'string') {
          statusIds.push((s as { id: string }).id.slice(0, 128));
        }
      }
    }
  }
  return { messageIds: messageIds.slice(0, 100), statusIds: statusIds.slice(0, 100) };
}

function validateWebhookPayloadStructure(
  parsedBody: Record<string, unknown>
): { valid: boolean; reason?: string } {
  if ('object' in parsedBody && parsedBody.object !== undefined && typeof parsedBody.object !== 'string') {
    return { valid: false, reason: 'Invalid webhook payload: "object" must be a string.' };
  }
  if ('entry' in parsedBody && parsedBody.entry !== undefined && !Array.isArray(parsedBody.entry)) {
    return { valid: false, reason: 'Invalid webhook payload: "entry" must be an array.' };
  }
  if (Array.isArray(parsedBody.entry)) {
    for (const entry of parsedBody.entry) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        return { valid: false, reason: 'Invalid webhook payload: each item in "entry" must be an object.' };
      }
      const changes = (entry as { changes?: unknown }).changes;
      if (changes !== undefined && !Array.isArray(changes)) {
        return { valid: false, reason: 'Invalid webhook payload: "changes" must be an array.' };
      }
    }
  }
  return { valid: true };
}

export function handleWhatsAppWebhookDiagnostic(inboundRequestId?: string | null): WebhookHttpResponse {
  const requestId = resolveRequestId(inboundRequestId);
  const tokenDiag = getWhatsAppVerifyTokenDiagnostic();
  const appSecretConfigured = Boolean(getWhatsAppAppSecret());

  return jsonResponse(200, requestId, {
    webhook: 'whatsapp',
    status: tokenDiag.configured && appSecretConfigured ? 'configured' : 'incomplete',
    verifyTokenConfigured: tokenDiag.configured,
    primaryVerifyTokenSet: tokenDiag.primaryConfigured,
    legacyVerifyTokenSet: tokenDiag.legacyFallbackConfigured,
    bothVerifyTokensSet: tokenDiag.bothConfigured,
    activeVerifyTokenSource: tokenDiag.activeSource,
    appSecretConfigured,
  });
}

export function handleWhatsAppWebhookGet(params: {
  mode?: string;
  token?: string;
  challenge?: string;
  requestId?: string;
}): WebhookHttpResponse {
  const requestId = resolveRequestId(params.requestId);
  const tokenDiag = getWhatsAppVerifyTokenDiagnostic();
  const verifyToken = getWhatsAppWebhookVerifyToken();
  const check = verifyMetaChallenge(params.mode, params.token, params.challenge, verifyToken);

  const statusCode = check.ok
    ? 200
    : check.errorCode === 'MISSING_CONFIG'
      ? 503
      : check.errorCode === 'BAD_REQUEST'
        ? 400
        : 403;

  recordMonitoringOutcome(check.ok);
  recordWebhookLog({
    method: 'GET',
    signatureValid: check.ok,
    eventSummary: check.ok
      ? `Webhook verification challenge succeeded (${requestId}, source=${tokenDiag.activeSource})`
      : `Verification failed (${statusCode}, source=${tokenDiag.activeSource}): ${check.reason}`,
    statusCode,
    error: check.ok ? undefined : check.reason,
  });

  emitStructuredWebhookLog({
    level: check.ok ? 'info' : statusCode >= 500 ? 'error' : 'warn',
    requestId,
    method: 'GET',
    statusCode,
    event: check.ok ? 'webhook_verified' : 'webhook_verification_rejected',
    reason: check.ok ? undefined : check.reason,
    verifyTokenSource: tokenDiag.activeSource,
  });

  if (!check.ok || !check.challenge) {
    return jsonResponse(statusCode, requestId, {
      error: check.reason || 'Webhook verification failed.',
      diagnostic: {
        verifyTokenConfigured: tokenDiag.configured,
        activeVerifyTokenSource: tokenDiag.activeSource,
        primaryVerifyTokenSet: tokenDiag.primaryConfigured,
        legacyVerifyTokenSet: tokenDiag.legacyFallbackConfigured,
      },
    });
  }

  return {
    status: 200,
    contentType: 'text/plain; charset=utf-8',
    body: check.challenge,
    requestId,
    headers: {
      ...buildBaseHeaders(requestId),
      'Content-Type': 'text/plain; charset=utf-8',
    },
  };
}

export async function handleWhatsAppWebhookPost(params: {
  rawBody?: Buffer;
  bodyTooLarge?: boolean;
  signatureHeader?: string;
  aiGenerator: AIAutonomousGenerator;
  persistenceAdapter?: WebhookPersistenceAdapter;
  requestId?: string;
  maxBytes?: number;
  onSecurityError?: (reason: string) => void;
}): Promise<WebhookHttpResponse> {
  const requestId = resolveRequestId(params.requestId);
  const maxBytes = params.maxBytes ?? MAX_WEBHOOK_BODY_BYTES;

  if (params.bodyTooLarge || (params.rawBody && params.rawBody.byteLength > maxBytes)) {
    const reason = 'Webhook payload exceeds maximum allowed size.';
    recordMonitoringOutcome(false);
    recordWebhookLog({
      method: 'POST',
      signatureValid: false,
      eventSummary: 'Rejected oversized webhook payload',
      statusCode: 413,
      error: reason,
    });
    params.onSecurityError?.(reason);
    emitStructuredWebhookLog({
      level: 'warn',
      requestId,
      method: 'POST',
      statusCode: 413,
      event: 'webhook_payload_too_large',
      reason,
    });
    return jsonResponse(413, requestId, { error: reason });
  }

  const appSecret = getWhatsAppAppSecret();
  const sigCheck = verifyMetaWebhookSignature(params.rawBody, params.signatureHeader, appSecret);

  if (!sigCheck.valid) {
    const statusCode = sigCheck.missingConfig ? 503 : 401;
    recordMonitoringOutcome(false);
    recordWebhookLog({
      method: 'POST',
      signatureValid: false,
      eventSummary: 'Rejected unverified webhook signature',
      statusCode,
      error: sigCheck.reason,
    });
    params.onSecurityError?.(sigCheck.reason || 'Signature verification failed');
    emitStructuredWebhookLog({
      level: statusCode >= 500 ? 'error' : 'warn',
      requestId,
      method: 'POST',
      statusCode,
      event: statusCode >= 500 ? 'webhook_secret_missing' : 'webhook_signature_invalid',
      reason: sigCheck.reason,
    });
    return jsonResponse(statusCode, requestId, {
      error: sigCheck.reason || 'Invalid webhook signature.',
    });
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse((params.rawBody as Buffer).toString('utf8'));
  } catch {
    const reason = 'Malformed JSON in signed webhook payload.';
    recordMonitoringOutcome(false);
    recordWebhookLog({
      method: 'POST',
      signatureValid: true,
      eventSummary: 'Rejected malformed JSON webhook payload',
      statusCode: 400,
      error: reason,
    });
    emitStructuredWebhookLog({
      level: 'warn',
      requestId,
      method: 'POST',
      statusCode: 400,
      event: 'webhook_malformed_json',
      reason,
    });
    return jsonResponse(400, requestId, { error: reason });
  }

  if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
    const reason = 'Webhook payload must be a JSON object.';
    recordMonitoringOutcome(false);
    recordWebhookLog({
      method: 'POST',
      signatureValid: true,
      eventSummary: 'Rejected non-object webhook payload',
      statusCode: 400,
      error: reason,
    });
    emitStructuredWebhookLog({
      level: 'warn',
      requestId,
      method: 'POST',
      statusCode: 400,
      event: 'webhook_invalid_payload',
      reason,
    });
    return jsonResponse(400, requestId, { error: reason });
  }

  const recordObj = parsedBody as Record<string, unknown>;
  const structCheck = validateWebhookPayloadStructure(recordObj);
  if (!structCheck.valid) {
    const reason = structCheck.reason || 'Invalid webhook payload structure.';
    recordMonitoringOutcome(false);
    recordWebhookLog({
      method: 'POST',
      signatureValid: true,
      eventSummary: 'Rejected invalid webhook payload structure',
      statusCode: 400,
      error: reason,
    });
    emitStructuredWebhookLog({
      level: 'warn',
      requestId,
      method: 'POST',
      statusCode: 400,
      event: 'webhook_invalid_structure',
      reason,
    });
    return jsonResponse(400, requestId, { error: reason });
  }

  const objType = recordObj.object;
  if (typeof objType === 'string' && objType !== 'whatsapp_business_account') {
    recordMonitoringOutcome(true);
    recordWebhookLog({
      method: 'POST',
      signatureValid: true,
      eventSummary: `Ignored non-WhatsApp webhook object "${objType.slice(0, 60)}"`,
      statusCode: 200,
    });
    emitStructuredWebhookLog({
      level: 'info',
      requestId,
      method: 'POST',
      statusCode: 200,
      event: 'webhook_ignored_object',
    });
    return jsonResponse(200, requestId, {
      received: true,
      ignored: true,
      object: objType.slice(0, 60),
    });
  }

  const summary = enqueueWebhookMessages(recordObj, params.aiGenerator);

  if (params.persistenceAdapter) {
    const ids = extractSafeEventIds(recordObj);
    try {
      await params.persistenceAdapter.persistWebhookEvent({
        requestId,
        receivedAt: new Date().toISOString(),
        objectType: typeof objType === 'string' ? objType : 'whatsapp_business_account',
        enqueued: summary.enqueued,
        duplicatesSkipped: summary.duplicatesSkipped,
        statusesReceived: summary.statusesReceived,
        statusesUpdated: summary.statusesUpdated,
        messageIds: ids.messageIds,
        statusIds: ids.statusIds,
      });
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'Persistence layer error.';
      recordMonitoringOutcome(false);
      recordWebhookLog({
        method: 'POST',
        signatureValid: true,
        eventSummary: 'Webhook event persistence failed',
        statusCode: 503,
        error: errMsg.slice(0, 240),
      });
      emitStructuredWebhookLog({
        level: 'error',
        requestId,
        method: 'POST',
        statusCode: 503,
        event: 'webhook_persistence_failed',
        reason: 'Event persistence unavailable',
      });
      return jsonResponse(503, requestId, {
        error: 'Webhook event persistence temporarily unavailable. Please retry.',
      });
    }
  }

  recordMonitoringOutcome(true);
  recordWebhookLog({
    method: 'POST',
    signatureValid: true,
    eventSummary: `Enqueued ${summary.enqueued}, skipped duplicates ${summary.duplicatesSkipped}, status updates ${summary.statusesReceived} (matched ${summary.statusesUpdated})`,
    statusCode: 200,
  });
  emitStructuredWebhookLog({
    level: 'info',
    requestId,
    method: 'POST',
    statusCode: 200,
    event: 'webhook_event_processed',
    counts: summary,
  });

  return jsonResponse(200, requestId, { received: true, ...summary });
}

export function handleWhatsAppWebhookMethodNotAllowed(inboundRequestId?: string | null): WebhookHttpResponse {
  const requestId = resolveRequestId(inboundRequestId);
  return jsonResponse(
    405,
    requestId,
    { error: 'Method Not Allowed. Use GET for verification or POST for Meta webhook events.' },
    { Allow: 'GET, POST' }
  );
}
