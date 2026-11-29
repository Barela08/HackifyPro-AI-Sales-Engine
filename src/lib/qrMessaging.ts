import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ContactEligibility,
  ParsedWhatsAppTurn,
  QrMessagingOverview,
  QrPairedDevice,
  QrSecurityEvent,
} from './types.js';
import { isContactBlocked } from './consent.js';

export const QR_TOKEN_TTL_MS = 5 * 60 * 1000; // 5 minutes short-lived single-use window
export const DEVICE_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours short-lived rotatable device auth token
export const MASTER_ADMIN_EMAIL = 'nbmodapk@gmail.com';
const SERVICE_BINDING = 'HackifyPro Self-Hosted Messaging Client' as const;

const STORE_DIR = process.env.VERCEL
  ? path.join('/tmp', '.hackifypro_runtime')
  : path.resolve(process.cwd(), '.hackifypro_runtime');
const STORE_PATH = path.join(STORE_DIR, 'qr_messaging_store.json');

interface StoredPairingToken {
  id: string;
  tokenHash: string;
  deviceLabel: string;
  createdByEmail: string;
  createdAt: string;
  expiresAt: string;
  used: boolean;
  usedAt?: string;
}

interface StoredQrDevice extends QrPairedDevice {
  deviceTokenHash: string;
  encryptedSessionEnvelope: string;
}

interface QrStoreState {
  emergencyDisabled: boolean;
  adminEmails: string[];
  pairingTokens: StoredPairingToken[];
  devices: StoredQrDevice[];
  securityEvents: QrSecurityEvent[];
}

const DEFAULT_STORE: QrStoreState = {
  emergencyDisabled: false,
  adminEmails: [MASTER_ADMIN_EMAIL],
  pairingTokens: [],
  devices: [],
  securityEvents: [],
};

// Ephemeral fallback key per process when QR_TOKEN_ENCRYPTION_KEY is not configured in env.
// Never hardcoded and never persisted in plaintext.
const PROCESS_EPHEMERAL_KEY = crypto.randomBytes(32);

function getAesKey(): Buffer {
  const configured = process.env.QR_TOKEN_ENCRYPTION_KEY?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  return PROCESS_EPHEMERAL_KEY;
}

export function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

export function constantTimeHexEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function encryptSecretEnvelope(payload: Record<string, unknown>): string {
  const key = getAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const json = JSON.stringify(payload);
  const ciphertext = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}.${authTag.toString('hex')}.${ciphertext.toString('hex')}`;
}

export function decryptSecretEnvelope(envelope: string): Record<string, unknown> | null {
  try {
    const parts = envelope.split('.');
    if (parts.length !== 3) return null;
    const [ivHex, tagHex, dataHex] = parts;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getAesKey(),
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]).toString('utf8');
    return JSON.parse(plain) as Record<string, unknown>;
  } catch {
    return null;
  }
}

let customStorePath: string | null = null;
let storeInstance: QrStoreState | null = null;

export function setQrStorePathForTests(filePath: string | null): void {
  customStorePath = filePath;
  storeInstance = null;
}

function activeStorePath(): string {
  return customStorePath || STORE_PATH;
}

function loadStore(): QrStoreState {
  try {
    const p = activeStorePath();
    if (!fs.existsSync(p)) {
      return structuredClone(DEFAULT_STORE);
    }
    const raw = fs.readFileSync(p, 'utf8');
    const parsed = JSON.parse(raw) as Partial<QrStoreState>;
    const admins = Array.isArray(parsed.adminEmails)
      ? Array.from(new Set([MASTER_ADMIN_EMAIL, ...parsed.adminEmails.map((e) => String(e).toLowerCase())]))
      : [MASTER_ADMIN_EMAIL];
    return {
      emergencyDisabled: Boolean(parsed.emergencyDisabled),
      adminEmails: admins,
      pairingTokens: Array.isArray(parsed.pairingTokens) ? parsed.pairingTokens : [],
      devices: Array.isArray(parsed.devices) ? parsed.devices : [],
      securityEvents: Array.isArray(parsed.securityEvents) ? parsed.securityEvents : [],
    };
  } catch {
    return structuredClone(DEFAULT_STORE);
  }
}

function getStore(): QrStoreState {
  if (!storeInstance) {
    storeInstance = loadStore();
  }
  return storeInstance;
}

function persistStore(): void {
  const s = getStore();
  try {
    const p = activeStorePath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(s, null, 2), 'utf8');
  } catch {
    // Non-fatal in read-only environments
  }
}

function appendSecurityEvent(event: Omit<QrSecurityEvent, 'id' | 'timestamp'>): QrSecurityEvent {
  const s = getStore();
  const full: QrSecurityEvent = {
    id: `sec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    timestamp: new Date().toISOString(),
    ...event,
  };
  s.securityEvents.unshift(full);
  if (s.securityEvents.length > 200) {
    s.securityEvents.length = 200;
  }
  return full;
}

function pruneExpiredTokens(nowMs = Date.now()): number {
  const s = getStore();
  const before = s.pairingTokens.length;
  s.pairingTokens = s.pairingTokens.filter((t) => {
    const exp = Date.parse(t.expiresAt);
    if (!Number.isFinite(exp)) return false;
    // Purge unused tokens immediately on expiry; retain used tokens 30m for replay detection
    if (!t.used && exp <= nowMs) return false;
    return nowMs - exp < 30 * 60 * 1000;
  });
  return before - s.pairingTokens.length;
}

export function cleanupExpiredPairingTokens(nowMs = Date.now()): number {
  const removed = pruneExpiredTokens(nowMs);
  if (removed > 0) {
    persistStore();
  }
  return removed;
}

export function recordQrSecurityEvent(event: Omit<QrSecurityEvent, 'id' | 'timestamp'>): QrSecurityEvent {
  const full = appendSecurityEvent(event);
  persistStore();
  return full;
}

export function syncServerAdminRoles(actorEmail: string, adminEmails: string[]): string[] {
  const s = getStore();
  if (!isServerAdmin(actorEmail)) {
    throw new Error('Only Master Admin or verified Admins can update server admin registry.');
  }
  const normalized = adminEmails
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.includes('@') && e.length <= 254);
  s.adminEmails = Array.from(new Set([MASTER_ADMIN_EMAIL, ...normalized]));
  persistStore();
  return [...s.adminEmails];
}

export function isServerAdmin(email?: string | null): boolean {
  if (!email) return false;
  const norm = email.trim().toLowerCase();
  if (norm === MASTER_ADMIN_EMAIL) return true;
  return getStore().adminEmails.includes(norm);
}

export function issueQrPairingToken(params: {
  createdByEmail: string;
  deviceLabel?: string;
  originUrl: string;
  nowMs?: number;
}): {
  tokenId: string;
  rawToken: string;
  pairUrl: string;
  expiresAt: string;
  ttlSeconds: number;
} {
  const s = getStore();
  if (!isServerAdmin(params.createdByEmail)) {
    appendSecurityEvent({
      eventType: 'unauthorized_access_blocked',
      actorEmail: params.createdByEmail || 'unknown',
      summary: 'Non-admin attempted to generate QR pairing token.',
      severity: 'critical',
    });
    persistStore();
    throw new Error('Admin authorization required to manage messaging device connections.');
  }
  if (s.emergencyDisabled) {
    throw new Error('Emergency Automation Disable Switch is active. Disable emergency stop before pairing devices.');
  }

  pruneExpiredTokens();

  const now = params.nowMs ?? Date.now();
  const expiresAt = new Date(now + QR_TOKEN_TTL_MS).toISOString();
  const rawToken = `hfp_qr_${crypto.randomBytes(24).toString('base64url')}`;
  const tokenId = `qpt_${crypto.randomBytes(8).toString('hex')}`;
  const label = (params.deviceLabel || 'Mobile Companion').trim().slice(0, 80) || 'Mobile Companion';

  s.pairingTokens.unshift({
    id: tokenId,
    tokenHash: sha256Hex(rawToken),
    deviceLabel: label,
    createdByEmail: params.createdByEmail,
    createdAt: new Date(now).toISOString(),
    expiresAt,
    used: false,
  });
  if (s.pairingTokens.length > 50) {
    s.pairingTokens.length = 50;
  }

  appendSecurityEvent({
    eventType: 'pair_token_issued',
    actorEmail: params.createdByEmail,
    summary: `Issued single-use QR pairing token (${tokenId}) for "${label}" (TTL 5m).`,
    severity: 'info',
  });
  persistStore();

  const cleanOrigin = params.originUrl.replace(/\/+$/, '');
  return {
    tokenId,
    rawToken,
    pairUrl: `${cleanOrigin}/?pairToken=${encodeURIComponent(rawToken)}`,
    expiresAt,
    ttlSeconds: Math.floor(QR_TOKEN_TTL_MS / 1000),
  };
}

export function completeQrPairing(params: {
  rawToken: string;
  deviceName?: string;
  clientPlatform?: string;
  nowMs?: number;
}): {
  device: QrPairedDevice;
  deviceSecret: string;
} {
  const s = getStore();
  const now = params.nowMs ?? Date.now();
  const cleanRaw = (params.rawToken || '').trim();
  if (!cleanRaw || cleanRaw.length < 16) {
    appendSecurityEvent({
      eventType: 'pair_rejected',
      actorEmail: 'qr-scanner',
      summary: 'Rejected malformed QR pairing token.',
      severity: 'warning',
    });
    persistStore();
    throw new Error('Invalid pairing token.');
  }

  if (s.emergencyDisabled) {
    throw new Error('Pairing blocked: Emergency Automation Disable Switch is active.');
  }

  const candidateHash = sha256Hex(cleanRaw);
  const match = s.pairingTokens.find((t) => constantTimeHexEqual(t.tokenHash, candidateHash));
  if (!match) {
    appendSecurityEvent({
      eventType: 'pair_rejected',
      actorEmail: 'qr-scanner',
      summary: 'Rejected unknown or purged QR pairing token.',
      severity: 'warning',
    });
    persistStore();
    throw new Error('Pairing token not found or already expired.');
  }

  if (match.used) {
    appendSecurityEvent({
      eventType: 'pair_rejected',
      actorEmail: match.createdByEmail,
      summary: `Blocked replay of already-used pairing token (${match.id}).`,
      severity: 'critical',
    });
    persistStore();
    throw new Error('Pairing token has already been used. Generate a fresh QR code.');
  }

  if (Date.parse(match.expiresAt) <= now) {
    appendSecurityEvent({
      eventType: 'pair_rejected',
      actorEmail: match.createdByEmail,
      summary: `Rejected expired QR pairing token (${match.id}).`,
      severity: 'warning',
    });
    persistStore();
    throw new Error('QR pairing token has expired. Generate a new QR code.');
  }

  // Consume single-use token atomically before issuing device credentials
  match.used = true;
  match.usedAt = new Date(now).toISOString();

  const deviceId = `dev_${crypto.randomBytes(8).toString('hex')}`;
  const deviceSecret = `hfp_dev_${crypto.randomBytes(32).toString('base64url')}`;
  const cleanName = (params.deviceName || match.deviceLabel || 'Mobile Companion').trim().slice(0, 80);
  const cleanPlatform = (params.clientPlatform || 'Mobile Browser').trim().slice(0, 60);
  const nowIso = new Date(now).toISOString();

  const storedDevice: StoredQrDevice = {
    id: deviceId,
    deviceName: cleanName,
    clientPlatform: cleanPlatform,
    serviceBinding: SERVICE_BINDING,
    pairedByEmail: match.createdByEmail,
    status: 'connected',
    pairedAt: nowIso,
    lastSeenAt: nowIso,
    tokenExpiresAt: new Date(now + DEVICE_TOKEN_TTL_MS).toISOString(),
    tokenRotatedAt: nowIso,
    tokenVersion: 1,
    deviceTokenHash: sha256Hex(deviceSecret),
    encryptedSessionEnvelope: encryptSecretEnvelope({
      deviceId,
      deviceName: cleanName,
      pairedByEmail: match.createdByEmail,
      pairedAt: nowIso,
      tokenVersion: 1,
      serviceBinding: SERVICE_BINDING,
    }),
  };

  s.devices.unshift(storedDevice);
  appendSecurityEvent({
    eventType: 'device_paired',
    actorEmail: match.createdByEmail,
    deviceId,
    summary: `Paired HackifyPro Messaging Client "${cleanName}" (${cleanPlatform}).`,
    severity: 'info',
  });
  persistStore();

  return {
    device: sanitizeDevice(storedDevice),
    deviceSecret,
  };
}

export function authenticateQrDevice(
  deviceId: string,
  rawDeviceSecret: string,
  nowMs = Date.now()
): { valid: boolean; device?: QrPairedDevice; reason?: string } {
  const s = getStore();
  if (s.emergencyDisabled) {
    return { valid: false, reason: 'Emergency Automation Disable Switch is active.' };
  }
  const found = s.devices.find((d) => d.id === deviceId);
  if (!found) {
    return { valid: false, reason: 'Device not registered.' };
  }
  if (found.status !== 'connected') {
    return { valid: false, reason: `Device is ${found.status}.` };
  }
  if (found.tokenExpiresAt && Date.parse(found.tokenExpiresAt) <= nowMs) {
    return { valid: false, reason: 'Short-lived device auth token expired. Please rotate or re-pair.' };
  }
  if (!found.deviceTokenHash || !rawDeviceSecret) {
    return { valid: false, reason: 'Missing device token.' };
  }
  const hash = sha256Hex(rawDeviceSecret);
  if (!constantTimeHexEqual(found.deviceTokenHash, hash)) {
    return { valid: false, reason: 'Invalid device credentials.' };
  }
  found.lastSeenAt = new Date(nowMs).toISOString();
  persistStore();
  return { valid: true, device: sanitizeDevice(found) };
}

export function rotateQrDeviceToken(params: {
  deviceId: string;
  currentSecret: string;
  nowMs?: number;
}): { device: QrPairedDevice; deviceSecret: string } {
  const s = getStore();
  const now = params.nowMs ?? Date.now();
  if (s.emergencyDisabled) {
    throw new Error('Token rotation blocked: Emergency Automation Disable Switch is active.');
  }
  const found = s.devices.find((d) => d.id === params.deviceId);
  if (!found || found.status !== 'connected') {
    throw new Error('Only connected devices can rotate session tokens.');
  }
  if (!found.deviceTokenHash || !params.currentSecret) {
    throw new Error('Missing current device credentials.');
  }
  if (!constantTimeHexEqual(found.deviceTokenHash, sha256Hex(params.currentSecret))) {
    appendSecurityEvent({
      eventType: 'unauthorized_access_blocked',
      actorEmail: 'qr-device',
      deviceId: found.id,
      summary: `Blocked invalid token rotation attempt on device ${found.id}.`,
      severity: 'critical',
    });
    persistStore();
    throw new Error('Current device credentials rejected.');
  }
  if (found.tokenExpiresAt && Date.parse(found.tokenExpiresAt) <= now) {
    throw new Error('Device session token already expired. Re-pair using a fresh QR code.');
  }

  const nextSecret = `hfp_dev_${crypto.randomBytes(32).toString('base64url')}`;
  const nowIso = new Date(now).toISOString();
  const nextVersion = (found.tokenVersion ?? 1) + 1;
  found.deviceTokenHash = sha256Hex(nextSecret);
  found.tokenRotatedAt = nowIso;
  found.tokenExpiresAt = new Date(now + DEVICE_TOKEN_TTL_MS).toISOString();
  found.tokenVersion = nextVersion;
  found.lastSeenAt = nowIso;
  found.encryptedSessionEnvelope = encryptSecretEnvelope({
    deviceId: found.id,
    deviceName: found.deviceName,
    pairedByEmail: found.pairedByEmail,
    pairedAt: found.pairedAt,
    tokenVersion: nextVersion,
    serviceBinding: SERVICE_BINDING,
  });

  appendSecurityEvent({
    eventType: 'device_token_rotated',
    actorEmail: found.pairedByEmail,
    deviceId: found.id,
    summary: `Rotated auth token for "${found.deviceName}" (v${nextVersion}).`,
    severity: 'info',
  });
  persistStore();
  return {
    device: sanitizeDevice(found),
    deviceSecret: nextSecret,
  };
}

export function disconnectQrDevice(deviceId: string, actorEmail: string): QrPairedDevice {
  const s = getStore();
  if (!isServerAdmin(actorEmail)) {
    appendSecurityEvent({
      eventType: 'unauthorized_access_blocked',
      actorEmail: actorEmail || 'unknown',
      deviceId,
      summary: `Blocked unauthorized disconnect attempt on device ${deviceId}.`,
      severity: 'critical',
    });
    persistStore();
    throw new Error('Admin authorization required to disconnect paired devices.');
  }
  const found = s.devices.find((d) => d.id === deviceId);
  if (!found) {
    throw new Error('Device not found.');
  }
  if (found.status === 'revoked') {
    throw new Error('Device is permanently revoked and cannot be disconnected.');
  }
  found.status = 'disconnected';
  found.lastSeenAt = new Date().toISOString();
  appendSecurityEvent({
    eventType: 'device_disconnected',
    actorEmail,
    deviceId,
    summary: `Disconnected HackifyPro Messaging Client "${found.deviceName}".`,
    severity: 'warning',
  });
  persistStore();
  return sanitizeDevice(found);
}

export function revokeQrDevice(deviceId: string, actorEmail: string): QrPairedDevice {
  const s = getStore();
  if (!isServerAdmin(actorEmail)) {
    appendSecurityEvent({
      eventType: 'unauthorized_access_blocked',
      actorEmail: actorEmail || 'unknown',
      deviceId,
      summary: `Blocked unauthorized revoke attempt on device ${deviceId}.`,
      severity: 'critical',
    });
    persistStore();
    throw new Error('Admin authorization required to revoke paired devices.');
  }
  const found = s.devices.find((d) => d.id === deviceId);
  if (!found) {
    throw new Error('Device not found.');
  }
  found.status = 'revoked';
  found.revokedAt = new Date().toISOString();
  found.revokedByEmail = actorEmail;
  // Destroy credential material immediately upon revocation
  found.deviceTokenHash = '';
  found.encryptedSessionEnvelope = '';

  appendSecurityEvent({
    eventType: 'device_revoked',
    actorEmail,
    deviceId,
    summary: `Revoked & wiped credentials for device "${found.deviceName}".`,
    severity: 'critical',
  });
  persistStore();
  return sanitizeDevice(found);
}

export function removeQrDevice(deviceId: string, actorEmail: string): { removedId: string } {
  const s = getStore();
  if (!isServerAdmin(actorEmail)) {
    appendSecurityEvent({
      eventType: 'unauthorized_access_blocked',
      actorEmail: actorEmail || 'unknown',
      deviceId,
      summary: `Blocked unauthorized removal attempt on device ${deviceId}.`,
      severity: 'critical',
    });
    persistStore();
    throw new Error('Admin authorization required to remove paired devices.');
  }
  const idx = s.devices.findIndex((d) => d.id === deviceId);
  if (idx === -1) {
    throw new Error('Device not found.');
  }
  const [removed] = s.devices.splice(idx, 1);
  appendSecurityEvent({
    eventType: 'device_removed',
    actorEmail,
    deviceId,
    summary: `Removed device "${removed.deviceName}" (${removed.id}) from authorized devices.`,
    severity: 'warning',
  });
  persistStore();
  return { removedId: removed.id };
}

export function setQrEmergencyDisable(enabled: boolean, actorEmail: string): boolean {
  const s = getStore();
  if (!isServerAdmin(actorEmail)) {
    appendSecurityEvent({
      eventType: 'unauthorized_access_blocked',
      actorEmail: actorEmail || 'unknown',
      summary: 'Blocked unauthorized emergency stop toggle attempt.',
      severity: 'critical',
    });
    persistStore();
    throw new Error('Admin authorization required to toggle Emergency Automation Disable Switch.');
  }
  s.emergencyDisabled = enabled;
  appendSecurityEvent({
    eventType: 'emergency_disable_toggled',
    actorEmail,
    summary: enabled
      ? 'Emergency Automation Disable Switch ACTIVATED — all QR client sessions & automated messaging halted.'
      : 'Emergency Automation Disable Switch CLEARED by Admin.',
    severity: enabled ? 'critical' : 'info',
  });
  persistStore();
  return s.emergencyDisabled;
}

export function isQrEmergencyDisabled(): boolean {
  return getStore().emergencyDisabled;
}

function sanitizeDevice(d: StoredQrDevice): QrPairedDevice {
  return {
    id: d.id,
    deviceName: d.deviceName,
    clientPlatform: d.clientPlatform,
    serviceBinding: d.serviceBinding,
    pairedByEmail: d.pairedByEmail,
    status: d.status,
    pairedAt: d.pairedAt,
    lastSeenAt: d.lastSeenAt,
    tokenExpiresAt: d.tokenExpiresAt,
    tokenRotatedAt: d.tokenRotatedAt,
    tokenVersion: d.tokenVersion,
    revokedAt: d.revokedAt,
    revokedByEmail: d.revokedByEmail,
  };
}

export function listQrDevicesSanitized(): QrPairedDevice[] {
  return getStore().devices.map(sanitizeDevice);
}

export function listQrSecurityEvents(): QrSecurityEvent[] {
  return [...getStore().securityEvents];
}

export function getQrMessagingOverview(officialAdapter: QrMessagingOverview['officialAdapter']): QrMessagingOverview {
  pruneExpiredTokens();
  const s = getStore();
  const now = Date.now();
  const activePairingTokensCount = s.pairingTokens.filter(
    (t) => !t.used && Date.parse(t.expiresAt) > now
  ).length;
  const activeConnectedDevicesCount = s.devices.filter((d) => d.status === 'connected').length;

  return {
    serviceName: SERVICE_BINDING,
    emergencyDisabled: s.emergencyDisabled,
    activeConnectedDevicesCount,
    activePairingTokensCount,
    devices: s.devices.map(sanitizeDevice),
    securityEvents: [...s.securityEvents],
    officialAdapter,
  };
}

export function verifySameOriginRequest(input: {
  method: string;
  origin?: string;
  referer?: string;
  host?: string;
  requestedWith?: string;
}): { ok: boolean; error?: string } {
  const m = input.method.toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') {
    return { ok: true };
  }
  if (input.requestedWith !== 'HackifyPro-Client') {
    return { ok: false, error: 'Missing required X-Requested-With anti-CSRF header.' };
  }
  if (!input.host) {
    return { ok: true };
  }
  const sourceHeader = input.origin || input.referer;
  if (!sourceHeader) {
    // Non-browser curl/API clients without Origin still require X-Requested-With + Bearer auth
    return { ok: true };
  }
  try {
    const parsed = new URL(sourceHeader);
    if (parsed.host.toLowerCase() !== input.host.toLowerCase()) {
      return { ok: false, error: `Cross-origin mutation blocked (${parsed.host} != ${input.host}).` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Malformed Origin/Referer header.' };
  }
}

export function buildOfficialWaMeLink(params: {
  phone?: string;
  message: string;
  eligibility?: ContactEligibility;
  optedOut?: boolean;
}): { ok: true; url: string; normalizedDigits: string } | { ok: false; error: string } {
  if (params.optedOut) {
    return { ok: false, error: 'Blocked: Customer has opted out or marked Do Not Contact.' };
  }
  if (params.eligibility && isContactBlocked(params.eligibility)) {
    return {
      ok: false,
      error: `Blocked: Lead contact status is ${params.eligibility}. Official WhatsApp deep link disabled.`,
    };
  }
  const rawDigits = (params.phone || '').replace(/\D/g, '');
  if (rawDigits.length < 10) {
    return { ok: false, error: 'A valid customer phone number (at least 10 digits) is required for wa.me.' };
  }
  const normalizedDigits = rawDigits.length === 10 ? `91${rawDigits}` : rawDigits;
  const cleanText = params.message.trim().slice(0, 3500);
  if (!cleanText) {
    return { ok: false, error: 'Draft message cannot be empty.' };
  }
  const url = `https://wa.me/${normalizedDigits}?text=${encodeURIComponent(cleanText)}`;
  return { ok: true, url, normalizedDigits };
}

export function parsePastedConversation(rawText: string): ParsedWhatsAppTurn[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const turns: ParsedWhatsAppTurn[] = [];
  // Matches optional "[28/11/26, 9:42 pm] Ramesh: hello" or "Customer: hello"
  const waExportRegex = /^\[?(\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}(?:\s?[ap]m)?)\]?\s*[-–]?\s*([^:]{1,60}):\s*(.+)$/i;
  const labelRegex = /^(customer|client|lead|agent|me|you|hackifypro)\s*:\s*(.+)$/i;

  for (const line of lines.slice(0, 60)) {
    const waMatch = line.match(waExportRegex);
    if (waMatch) {
      const [, ts, sender, msg] = waMatch;
      const lowerSender = sender.trim().toLowerCase();
      const speaker: ParsedWhatsAppTurn['speaker'] =
        lowerSender.includes('hackify') || lowerSender === 'me' || lowerSender === 'agent'
          ? 'Agent'
          : 'Customer';
      turns.push({ speaker, timestamp: ts.trim(), text: msg.trim() });
      continue;
    }

    const labelMatch = line.match(labelRegex);
    if (labelMatch) {
      const [, rawSpeaker, msg] = labelMatch;
      const lower = rawSpeaker.toLowerCase();
      const speaker: ParsedWhatsAppTurn['speaker'] =
        lower === 'agent' || lower === 'me' || lower === 'hackifypro' ? 'Agent' : 'Customer';
      turns.push({ speaker, text: msg.trim() });
      continue;
    }

    turns.push({ speaker: 'Customer', text: line });
  }

  return turns;
}
