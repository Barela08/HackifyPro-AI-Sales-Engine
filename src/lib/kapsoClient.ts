import crypto from 'node:crypto';
import type { KapsoPublicConfigStatus, ProviderHealthEnum } from './types.js';

const DEFAULT_KAPSO_META_BASE = 'https://api.kapso.ai/meta/whatsapp/v24.0';

export interface KapsoEnvConfig {
  apiKey: string;
  phoneNumberId: string;
  webhookSecret: string;
  baseUrl: string;
  platformBaseUrl: string;
  webhookPath: string;
}

export function normalizeKapsoUrls(rawBaseUrl?: string): {
  metaWhatsappBase: string;
  platformBase: string;
} {
  const cleaned = (rawBaseUrl || DEFAULT_KAPSO_META_BASE).trim().replace(/\/+$/, '');
  if (!cleaned) {
    return {
      metaWhatsappBase: DEFAULT_KAPSO_META_BASE,
      platformBase: 'https://api.kapso.ai/platform/v1',
    };
  }

  // Matches https://host/meta/whatsapp/v24.0 or https://host/meta/whatsapp
  const metaMatch = cleaned.match(/^(https?:\/\/[^/]+(?:\/.*?)?)\/meta\/whatsapp(?:\/(v\d+\.\d+))?$/i);
  if (metaMatch) {
    const originPrefix = metaMatch[1];
    const version = metaMatch[2] || 'v24.0';
    return {
      metaWhatsappBase: `${originPrefix}/meta/whatsapp/${version}`,
      platformBase: `${originPrefix}/platform/v1`,
    };
  }

  // Matches bare origin/base like https://api.kapso.ai or http://127.0.0.1:4567
  return {
    metaWhatsappBase: `${cleaned}/meta/whatsapp/v24.0`,
    platformBase: `${cleaned}/platform/v1`,
  };
}

export function maskSecretHint(secret: string): string {
  const s = secret.trim();
  if (!s) return 'Not configured';
  if (s.length <= 6) return '••••••';
  return `${s.slice(0, 3)}••••${s.slice(-4)}`;
}

export function getKapsoConfig(): KapsoEnvConfig {
  const apiKey = process.env.KAPSO_API_KEY?.trim() || '';
  const phoneNumberId = process.env.KAPSO_PHONE_NUMBER_ID?.trim() || '';
  const webhookSecret = process.env.KAPSO_WEBHOOK_SECRET?.trim() || '';
  const { metaWhatsappBase, platformBase } = normalizeKapsoUrls(process.env.KAPSO_BASE_URL);

  return {
    apiKey,
    phoneNumberId,
    webhookSecret,
    baseUrl: metaWhatsappBase,
    platformBaseUrl: platformBase,
    webhookPath: '/api/webhooks/kapso',
  };
}

export function getKapsoPublicStatus(): KapsoPublicConfigStatus {
  const cfg = getKapsoConfig();
  const missingVars: string[] = [];
  if (!cfg.apiKey) missingVars.push('KAPSO_API_KEY');
  if (!cfg.phoneNumberId) missingVars.push('KAPSO_PHONE_NUMBER_ID');
  if (!cfg.webhookSecret) missingVars.push('KAPSO_WEBHOOK_SECRET');

  return {
    configured: Boolean(cfg.apiKey && cfg.phoneNumberId && cfg.webhookSecret),
    sendConfigured: Boolean(cfg.apiKey && cfg.phoneNumberId),
    webhookConfigured: Boolean(cfg.webhookSecret),
    missingVars,
    apiKeyConfigured: Boolean(cfg.apiKey),
    maskedApiKeyHint: maskSecretHint(cfg.apiKey),
    phoneNumberId: cfg.phoneNumberId,
    phoneNumberIdConfigured: Boolean(cfg.phoneNumberId),
    webhookSecretConfigured: Boolean(cfg.webhookSecret),
    baseUrl: cfg.baseUrl,
    platformBaseUrl: cfg.platformBaseUrl,
    webhookPath: cfg.webhookPath,
  };
}

function readHeaderCaseInsensitive(
  headers: Record<string, string | string[] | undefined>,
  targetName: string
): string | undefined {
  const lower = targetName.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      if (Array.isArray(v)) return v[0];
      return v;
    }
  }
  return undefined;
}

export function verifyKapsoWebhookSignature(
  rawBody: Buffer | undefined,
  headers: Record<string, string | string[] | undefined>,
  secret: string
): { valid: boolean; missingConfig?: boolean; reason?: string; headerUsed?: string } {
  const trimmedSecret = (secret || '').trim();
  if (!trimmedSecret) {
    return {
      valid: false,
      missingConfig: true,
      reason: 'KAPSO_WEBHOOK_SECRET is not configured on the server.',
    };
  }

  if (!rawBody || rawBody.byteLength === 0) {
    return {
      valid: false,
      reason: 'Empty webhook request body.',
    };
  }

  const kapsoSig = readHeaderCaseInsensitive(headers, 'x-webhook-signature');
  const metaSig = readHeaderCaseInsensitive(headers, 'x-hub-signature-256');
  const rawHeader = (kapsoSig || metaSig || '').trim();
  const headerUsed = kapsoSig ? 'x-webhook-signature' : metaSig ? 'x-hub-signature-256' : undefined;

  if (!rawHeader) {
    return {
      valid: false,
      reason: 'Missing X-Webhook-Signature header.',
    };
  }

  const cleanHex = rawHeader.replace(/^sha256=/i, '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanHex)) {
    return {
      valid: false,
      headerUsed,
      reason: 'Malformed webhook HMAC signature format.',
    };
  }

  const expectedHex = crypto
    .createHmac('sha256', trimmedSecret)
    .update(rawBody)
    .digest('hex')
    .toLowerCase();

  const providedBuf = Buffer.from(cleanHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return {
      valid: false,
      headerUsed,
      reason: 'Invalid Kapso webhook signature.',
    };
  }

  return { valid: true, headerUsed };
}

/**
 * Formats a WhatsApp recipient identifier safely.
 * Preserves Meta Business-Scoped User IDs (BSUIDs such as `US.13491208655302741918`)
 * while normalizing phone numbers to E.164-like digits (defaulting 10-digit Indian numbers to `91`).
 */
export function normalizeKapsoRecipient(identifier: string): string {
  const trimmed = (identifier || '').trim();
  if (!trimmed) return '';
  // BSUID contains letters/dots (e.g., US.13491208655302741918)
  if (/[a-zA-Z]/.test(trimmed) && trimmed.includes('.')) {
    return trimmed;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits || trimmed;
}

export interface KapsoHealthResult {
  connected: boolean;
  configured: boolean;
  providerStatus: ProviderHealthEnum;
  missingVars: string[];
  phoneNumberId?: string;
  displayPhoneNumber?: string;
  verifiedName?: string;
  wabaId?: string;
  status?: string;
  error?: string;
}

export async function checkKapsoConnectionHealth(): Promise<KapsoHealthResult> {
  const cfg = getKapsoConfig();
  const pub = getKapsoPublicStatus();

  if (!cfg.apiKey || !cfg.phoneNumberId) {
    return {
      connected: false,
      configured: pub.configured,
      providerStatus: 'NOT CONFIGURED',
      missingVars: pub.missingVars,
      error: `Kapso WhatsApp API not configured. Missing: ${pub.missingVars.join(', ')}.`,
    };
  }

  try {
    const resp = await fetch(`${cfg.platformBaseUrl}/whatsapp/phone_numbers`, {
      method: 'GET',
      headers: {
        'X-API-Key': cfg.apiKey,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(10000),
    });

    const json = (await resp.json().catch(() => ({}))) as {
      data?: {
        id?: string;
        phone_number_id?: string;
        display_phone_number?: string;
        verified_name?: string;
        business_account_id?: string;
        waba_id?: string;
        status?: string;
      }[];
      error?: string | { message?: string };
      message?: string;
    };

    if (!resp.ok) {
      let providerStatus: ProviderHealthEnum = 'ERROR';
      if (resp.status === 429) providerStatus = 'RATE LIMITED';
      else if (resp.status === 401 || resp.status === 403) providerStatus = 'PERMISSION REQUIRED';
      const errText =
        typeof json.error === 'string'
          ? json.error
          : json.error?.message || json.message || `Kapso Platform API HTTP ${resp.status}`;
      return {
        connected: false,
        configured: pub.configured,
        providerStatus,
        missingVars: pub.missingVars,
        error: errText,
      };
    }

    const list = Array.isArray(json.data) ? json.data : [];
    const matched =
      list.find((n) => n.phone_number_id === cfg.phoneNumberId || n.id === cfg.phoneNumberId) || list[0];

    return {
      connected: true,
      configured: pub.configured,
      providerStatus: 'CONNECTED',
      missingVars: pub.missingVars,
      phoneNumberId: matched?.phone_number_id || matched?.id || cfg.phoneNumberId,
      displayPhoneNumber: matched?.display_phone_number || '',
      verifiedName: matched?.verified_name || '',
      wabaId: matched?.waba_id || matched?.business_account_id || '',
      status: matched?.status || 'CONNECTED',
    };
  } catch (err: unknown) {
    return {
      connected: false,
      configured: pub.configured,
      providerStatus: 'ERROR',
      missingVars: pub.missingVars,
      error: err instanceof Error ? err.message : 'Kapso connection check failed.',
    };
  }
}

export async function registerKapsoWebhook(params: {
  webhookUrl: string;
  events?: string[];
}): Promise<{ ok: boolean; webhookId?: string; error?: string }> {
  const cfg = getKapsoConfig();
  if (!cfg.apiKey || !cfg.phoneNumberId || !cfg.webhookSecret) {
    return {
      ok: false,
      error: 'KAPSO_API_KEY, KAPSO_PHONE_NUMBER_ID, and KAPSO_WEBHOOK_SECRET are required to register a webhook.',
    };
  }

  try {
    const resp = await fetch(
      `${cfg.platformBaseUrl}/whatsapp/phone_numbers/${encodeURIComponent(cfg.phoneNumberId)}/webhooks`,
      {
        method: 'POST',
        headers: {
          'X-API-Key': cfg.apiKey,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({
          whatsapp_webhook: {
            kind: 'kapso',
            url: params.webhookUrl,
            events: params.events || [
              'whatsapp.message.received',
              'whatsapp.message.sent',
              'whatsapp.message.delivered',
              'whatsapp.message.read',
              'whatsapp.message.failed',
              'whatsapp.conversation.created',
            ],
            secret_key: cfg.webhookSecret,
          },
        }),
      }
    );

    const json = (await resp.json().catch(() => ({}))) as {
      data?: { id?: string };
      id?: string;
      error?: string | { message?: string };
      message?: string;
    };

    if (!resp.ok) {
      const errText =
        typeof json.error === 'string'
          ? json.error
          : json.error?.message || json.message || `Kapso webhook registration returned HTTP ${resp.status}`;
      return { ok: false, error: errText };
    }

    return {
      ok: true,
      webhookId: json.data?.id || json.id,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to register webhook with Kapso.',
    };
  }
}

export async function fetchKapsoTemplates(): Promise<{
  ok: boolean;
  templates: { name: string; status: string; category: string; language: string; bodyPreview: string }[];
  error?: string;
}> {
  const cfg = getKapsoConfig();
  if (!cfg.apiKey || !cfg.phoneNumberId) {
    return {
      ok: false,
      templates: [],
      error: 'Missing KAPSO_API_KEY or KAPSO_PHONE_NUMBER_ID in server environment.',
    };
  }

  try {
    const health = await checkKapsoConnectionHealth();
    const targetAccountId = health.wabaId || cfg.phoneNumberId;

    const resp = await fetch(
      `${cfg.baseUrl}/${encodeURIComponent(targetAccountId)}/message_templates?fields=name,status,category,language,components&limit=50`,
      {
        headers: {
          'X-API-Key': cfg.apiKey,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(12000),
      }
    );

    const json = (await resp.json().catch(() => ({}))) as {
      data?: {
        name?: string;
        status?: string;
        category?: string;
        language?: string;
        components?: { type?: string; text?: string }[];
      }[];
      error?: string | { message?: string };
    };

    if (!resp.ok) {
      const errMsg =
        typeof json.error === 'string'
          ? json.error
          : json.error?.message || `Kapso template fetch HTTP ${resp.status}`;
      return { ok: false, templates: [], error: errMsg };
    }

    const templates = (json.data || []).map((t) => ({
      name: t.name || 'unnamed',
      status: t.status || 'UNKNOWN',
      category: t.category || 'UTILITY',
      language: t.language || 'en',
      bodyPreview: t.components?.find((c) => c.type === 'BODY')?.text || '',
    }));

    return { ok: true, templates };
  } catch (err: unknown) {
    return {
      ok: false,
      templates: [],
      error: err instanceof Error ? err.message : 'Failed to fetch WhatsApp templates via Kapso.',
    };
  }
}

export interface KapsoSendResult {
  ok: boolean;
  externalMessageId?: string;
  httpStatus?: number;
  retryable?: boolean;
  error?: string;
}

async function callKapsoMessagesApi(payload: Record<string, unknown>): Promise<KapsoSendResult> {
  const cfg = getKapsoConfig();
  if (!cfg.apiKey || !cfg.phoneNumberId) {
    return {
      ok: false,
      httpStatus: 503,
      retryable: false,
      error: 'Kapso credentials missing (KAPSO_API_KEY / KAPSO_PHONE_NUMBER_ID).',
    };
  }

  try {
    const endpoint = `${cfg.baseUrl}/${encodeURIComponent(cfg.phoneNumberId)}/messages`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(12000),
      headers: {
        'X-API-Key': cfg.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        ...payload,
      }),
    });

    const json = (await resp.json().catch(() => ({}))) as {
      messages?: { id?: string }[];
      error?: string | { message?: string; code?: number };
      message?: string;
    };

    if (!resp.ok) {
      const errText =
        typeof json.error === 'string'
          ? json.error
          : json.error?.message || json.message || `Kapso Messages API HTTP ${resp.status}`;
      return {
        ok: false,
        httpStatus: resp.status,
        retryable: resp.status === 429 || resp.status >= 500,
        error: errText,
      };
    }

    return {
      ok: true,
      httpStatus: resp.status,
      externalMessageId: json.messages?.[0]?.id,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      retryable: true,
      error: err instanceof Error ? err.message : 'Kapso Messages API network failure.',
    };
  }
}

export async function sendKapsoTextMessage(to: string, body: string): Promise<KapsoSendResult> {
  const normalizedTo = normalizeKapsoRecipient(to);
  if (!normalizedTo) {
    return { ok: false, retryable: false, error: 'Missing recipient phone or BSUID.' };
  }
  return callKapsoMessagesApi({
    to: normalizedTo,
    type: 'text',
    text: {
      preview_url: false,
      body: body.slice(0, 4096),
    },
  });
}

export async function sendKapsoTemplateMessage(
  to: string,
  templateName: string,
  languageCode: string,
  bodyParams: string[] = []
): Promise<KapsoSendResult> {
  const normalizedTo = normalizeKapsoRecipient(to);
  if (!normalizedTo) {
    return { ok: false, retryable: false, error: 'Missing recipient phone or BSUID.' };
  }
  const components =
    bodyParams.length > 0
      ? [
          {
            type: 'body',
            parameters: bodyParams.map((text) => ({ type: 'text', text: text.slice(0, 500) })),
          },
        ]
      : undefined;

  return callKapsoMessagesApi({
    to: normalizedTo,
    type: 'template',
    template: {
      name: templateName,
      language: { code: languageCode || 'en' },
      ...(components ? { components } : {}),
    },
  });
}

export async function sendKapsoMediaMessage(
  to: string,
  mediaType: 'image' | 'document' | 'audio' | 'video',
  mediaUrl: string,
  caption?: string
): Promise<KapsoSendResult> {
  const normalizedTo = normalizeKapsoRecipient(to);
  if (!normalizedTo) {
    return { ok: false, retryable: false, error: 'Missing recipient phone or BSUID.' };
  }
  const mediaPayload: Record<string, string> = { link: mediaUrl };
  if (caption && (mediaType === 'image' || mediaType === 'document' || mediaType === 'video')) {
    mediaPayload.caption = caption.slice(0, 1024);
  }
  return callKapsoMessagesApi({
    to: normalizedTo,
    type: mediaType,
    [mediaType]: mediaPayload,
  });
}
