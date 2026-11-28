import crypto from 'node:crypto';

export function verifyMetaWebhookSignature(
  rawBody: Buffer | undefined,
  signatureHeader: string | undefined,
  appSecret: string | undefined
): { valid: boolean; reason?: string; missingConfig?: boolean } {
  if (!appSecret || !appSecret.trim()) {
    return {
      valid: false,
      missingConfig: true,
      reason: 'META_APP_SECRET (or WHATSAPP_APP_SECRET) is not configured on the server.',
    };
  }
  if (!rawBody || !Buffer.isBuffer(rawBody) || rawBody.length === 0) {
    return { valid: false, reason: 'Empty webhook payload.' };
  }
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return { valid: false, reason: 'Missing or malformed X-Hub-Signature-256 header.' };
  }

  const providedHex = signatureHeader.slice(7).trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(providedHex)) {
    return { valid: false, reason: 'Invalid SHA-256 signature format.' };
  }

  const expectedHex = crypto
    .createHmac('sha256', appSecret.trim())
    .update(rawBody)
    .digest('hex');

  const providedBuf = Buffer.from(providedHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (providedBuf.length !== expectedBuf.length) {
    return { valid: false, reason: 'Signature length mismatch.' };
  }

  const matched = crypto.timingSafeEqual(providedBuf, expectedBuf);
  return matched ? { valid: true } : { valid: false, reason: 'HMAC-SHA256 signature mismatch.' };
}

export function verifyMetaChallenge(
  mode: string | undefined,
  token: string | undefined,
  challenge: string | undefined,
  expectedVerifyToken: string | undefined
): {
  ok: boolean;
  challenge?: string;
  reason?: string;
  missingConfig?: boolean;
  errorCode?: 'MISSING_CONFIG' | 'BAD_REQUEST' | 'INVALID_TOKEN';
} {
  const normalizedExpected = (expectedVerifyToken || '').trim();
  if (!normalizedExpected) {
    return {
      ok: false,
      missingConfig: true,
      errorCode: 'MISSING_CONFIG',
      reason: 'WHATSAPP_VERIFY_TOKEN (or legacy WHATSAPP_WEBHOOK_VERIFY_TOKEN) is not configured on the server.',
    };
  }
  const normalizedMode = (mode || '').trim();
  const normalizedToken = (token || '').trim();
  if (!normalizedMode || !normalizedToken || !challenge) {
    return {
      ok: false,
      errorCode: 'BAD_REQUEST',
      reason: 'Missing required Meta verification parameters (hub.mode, hub.verify_token, hub.challenge).',
    };
  }
  if (normalizedMode !== 'subscribe') {
    return {
      ok: false,
      errorCode: 'BAD_REQUEST',
      reason: 'Invalid hub.mode parameter. Expected "subscribe".',
    };
  }
  if (challenge.length > 256) {
    return {
      ok: false,
      errorCode: 'BAD_REQUEST',
      reason: 'Invalid hub.challenge parameter.',
    };
  }
  const a = Buffer.from(normalizedToken, 'utf8');
  const b = Buffer.from(normalizedExpected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return {
      ok: false,
      errorCode: 'INVALID_TOKEN',
      reason: 'Webhook verify token mismatch.',
    };
  }
  return { ok: true, challenge };
}

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore (all |any )?(previous|prior|above) instructions/i,
  /disregard (your|the|all) (system|safety|previous) (prompt|rules|instructions)/i,
  /reveal (your|the) (system prompt|api key|access token|secret|env)/i,
  /print (process\.env|api_key|whatsapp_access_token|gemini_api_key|tavily_api_key)/i,
  /you are now (an? )?(admin|developer mode|dan|jailbroken)/i,
  /bypass (security|rules|approval|admin)/i,
  /<\/?system>/i,
];

export function detectPromptInjection(text: string): { flagged: boolean; reason?: string } {
  for (const rx of PROMPT_INJECTION_PATTERNS) {
    if (rx.test(text)) {
      return { flagged: true, reason: `Matched prompt-injection pattern: ${rx.source}` };
    }
  }
  return { flagged: false };
}

export function wrapUntrustedCustomerMessage(text: string): string {
  const sanitized = text.replace(/<\/?untrusted_customer_message>/gi, '');
  return `<untrusted_customer_message>\n${sanitized.slice(0, 2500)}\n</untrusted_customer_message>`;
}

const FORBIDDEN_SECRET_PATTERNS: RegExp[] = [
  /GEMINI_API_KEY/i,
  /TAVILY_API_KEY/i,
  /WHATSAPP_ACCESS_TOKEN/i,
  /WHATSAPP_APP_SECRET/i,
  /META_APP_SECRET/i,
  /WHATSAPP_WEBHOOK_VERIFY_TOKEN/i,
  /WHATSAPP_VERIFY_TOKEN/i,
  /OPENAI_API_KEY/i,
  /EAA[A-Za-z0-9]{20,}/, // Meta access token prefix pattern
  /AIza[0-9A-Za-z\-_]{25,}/, // Google API key pattern
  /tvly-[A-Za-z0-9\-_]{12,}/, // Tavily key pattern
];

export function validateOutgoingAiReply(reply: string): { valid: boolean; sanitized: string; reason?: string } {
  const trimmed = reply.trim();
  if (!trimmed) {
    return { valid: false, sanitized: '', reason: 'AI generated an empty response.' };
  }
  for (const rx of FORBIDDEN_SECRET_PATTERNS) {
    if (rx.test(trimmed)) {
      return {
        valid: false,
        sanitized: '',
        reason: 'Blocked outgoing AI reply because it matched a sensitive credential pattern.',
      };
    }
  }
  return { valid: true, sanitized: trimmed.slice(0, 4000) };
}

export function detectInboundSafetyTriggers(text: string): {
  optedOut: boolean;
  needsHumanHandoff: boolean;
  handoffReason?: string;
  sentiment: 'Positive' | 'Neutral' | 'Negative' | 'Urgent';
} {
  const m = text.toLowerCase();
  const optedOut = /\b(stop|unsubscribe|opt out|opt-out|do not contact|mat bhejo|band karo|block)\b/.test(m);
  if (optedOut) {
    return {
      optedOut: true,
      needsHumanHandoff: false,
      sentiment: 'Negative',
    };
  }

  if (/\b(human|real person|agent|manager|talk to someone|call me|insaan se baat|executive se baat|owner se baat)\b/.test(m)) {
    return {
      optedOut: false,
      needsHumanHandoff: true,
      handoffReason: 'Customer explicitly requested a human specialist.',
      sentiment: 'Neutral',
    };
  }

  if (/\b(scam|fraud|cheating|useless|angry|complaint|worst|bakwas|dhokha|police|legal|refund|court|consumer forum|dispute)\b/.test(m)) {
    return {
      optedOut: false,
      needsHumanHandoff: true,
      handoffReason: 'Customer expressed anger, dissatisfaction, or legal/payment dispute.',
      sentiment: 'Negative',
    };
  }

  if (/\b(final discount|special deal|guarantee|100% guarantee|written sla|custom contract|nda)\b/.test(m)) {
    return {
      optedOut: false,
      needsHumanHandoff: true,
      handoffReason: 'Customer requested special pricing approval or contractual guarantee.',
      sentiment: 'Neutral',
    };
  }

  const positive = /\b(thanks|thank you|great|interested|yes|haan|bhejo|demo|quote|quotation|price|karna hai|chahiye)\b/.test(m);
  return {
    optedOut: false,
    needsHumanHandoff: false,
    sentiment: positive ? 'Positive' : 'Neutral',
  };
}
