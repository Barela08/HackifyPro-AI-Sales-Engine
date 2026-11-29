import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  authenticateQrDevice,
  buildOfficialWaMeLink,
  cleanupExpiredPairingTokens,
  completeQrPairing,
  decryptSecretEnvelope,
  DEVICE_TOKEN_TTL_MS,
  disconnectQrDevice,
  encryptSecretEnvelope,
  getQrMessagingOverview,
  issueQrPairingToken,
  listQrSecurityEvents,
  MASTER_ADMIN_EMAIL,
  parsePastedConversation,
  QR_TOKEN_TTL_MS,
  removeQrDevice,
  revokeQrDevice,
  rotateQrDeviceToken,
  setQrEmergencyDisable,
  setQrStorePathForTests,
  syncServerAdminRoles,
  verifySameOriginRequest,
} from './qrMessaging.js';
import { OfficialWhatsAppAdapter } from './officialWhatsAppAdapter.js';

function withTempQrStore<T>(fn: (storePath: string) => T | Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hfp-qr-test-'));
  const filePath = path.join(dir, 'qr_store.json');
  setQrStorePathForTests(filePath);
  return Promise.resolve()
    .then(() => fn(filePath))
    .finally(() => {
      setQrStorePathForTests(null);
      fs.rmSync(dir, { recursive: true, force: true });
    });
}

test('1. Single-use QR token hashes secrets, encrypts envelopes, and rejects replay', async () => {
  await withTempQrStore((storePath) => {
    const now = Date.now();
    const issued = issueQrPairingToken({
      createdByEmail: MASTER_ADMIN_EMAIL,
      deviceLabel: 'Founder Pixel 8',
      originUrl: 'https://hackifyproaiengine.nileshbarela.site',
      nowMs: now,
    });

    assert.ok(issued.rawToken.startsWith('hfp_qr_'));
    assert.ok(issued.pairUrl.includes('?pairToken='));

    // Raw token must NEVER appear in persisted JSON store
    const rawJsonBefore = fs.readFileSync(storePath, 'utf8');
    assert.ok(!rawJsonBefore.includes(issued.rawToken));

    const paired = completeQrPairing({
      rawToken: issued.rawToken,
      deviceName: 'Founder Pixel 8',
      clientPlatform: 'Android Chrome',
      nowMs: now + 10_000,
    });

    assert.equal(paired.device.serviceBinding, 'HackifyPro Self-Hosted Messaging Client');
    assert.equal(paired.device.status, 'connected');
    assert.ok(paired.deviceSecret.startsWith('hfp_dev_'));

    // Device secret must NEVER appear in persisted JSON store
    const rawJsonAfter = fs.readFileSync(storePath, 'utf8');
    assert.ok(!rawJsonAfter.includes(paired.deviceSecret));

    // Replay with the same single-use token MUST fail
    assert.throws(
      () =>
        completeQrPairing({
          rawToken: issued.rawToken,
          deviceName: 'Attacker Device',
          nowMs: now + 20_000,
        }),
      /already been used/i
    );

    const authOk = authenticateQrDevice(paired.device.id, paired.deviceSecret);
    assert.equal(authOk.valid, true);
    assert.equal(authOk.device?.id, paired.device.id);
  });
});

test('2. Expired QR pairing tokens are rejected after 5-minute TTL', async () => {
  await withTempQrStore(() => {
    const now = 1_700_000_000_000;
    const issued = issueQrPairingToken({
      createdByEmail: MASTER_ADMIN_EMAIL,
      deviceLabel: 'Ops Phone',
      originUrl: 'http://localhost:3000',
      nowMs: now,
    });

    assert.throws(
      () =>
        completeQrPairing({
          rawToken: issued.rawToken,
          nowMs: now + QR_TOKEN_TTL_MS + 1000,
        }),
      /expired/i
    );
  });
});

test('3. AES-256-GCM envelope encrypts and decrypts cleanly without plaintext exposure', () => {
  const envelope = encryptSecretEnvelope({ deviceId: 'dev_1', scope: 'self-hosted' });
  assert.ok(!envelope.includes('dev_1'));
  assert.equal(envelope.split('.').length, 3);
  const plain = decryptSecretEnvelope(envelope);
  assert.equal(plain?.deviceId, 'dev_1');
  assert.equal(plain?.scope, 'self-hosted');
});

test('4. Non-admin users are blocked from QR pairing, disconnect, revoke, and emergency stop', async () => {
  await withTempQrStore(() => {
    assert.throws(
      () =>
        issueQrPairingToken({
          createdByEmail: 'agent@example.com',
          originUrl: 'http://localhost:3000',
        }),
      /Admin authorization required/i
    );

    const issued = issueQrPairingToken({
      createdByEmail: MASTER_ADMIN_EMAIL,
      originUrl: 'http://localhost:3000',
    });
    const paired = completeQrPairing({ rawToken: issued.rawToken });

    assert.throws(() => disconnectQrDevice(paired.device.id, 'agent@example.com'), /Admin authorization/i);
    assert.throws(() => revokeQrDevice(paired.device.id, 'agent@example.com'), /Admin authorization/i);
    assert.throws(() => setQrEmergencyDisable(true, 'agent@example.com'), /Admin authorization/i);

    // Synced Admin CAN manage devices
    syncServerAdminRoles(MASTER_ADMIN_EMAIL, ['admin2@hackifypro.in']);
    const disconnected = disconnectQrDevice(paired.device.id, 'admin2@hackifypro.in');
    assert.equal(disconnected.status, 'disconnected');
    assert.equal(authenticateQrDevice(paired.device.id, paired.deviceSecret).valid, false);

    const revoked = revokeQrDevice(paired.device.id, 'admin2@hackifypro.in');
    assert.equal(revoked.status, 'revoked');
    assert.equal(authenticateQrDevice(paired.device.id, paired.deviceSecret).valid, false);

    const events = listQrSecurityEvents();
    assert.ok(events.some((e) => e.eventType === 'unauthorized_access_blocked'));
    assert.ok(events.some((e) => e.eventType === 'device_revoked'));
  });
});

test('5. Emergency Automation Disable Switch halts QR client auth & pairing until cleared', async () => {
  await withTempQrStore(() => {
    const issued = issueQrPairingToken({
      createdByEmail: MASTER_ADMIN_EMAIL,
      originUrl: 'http://localhost:3000',
    });
    const paired = completeQrPairing({ rawToken: issued.rawToken });

    setQrEmergencyDisable(true, MASTER_ADMIN_EMAIL);
    const blockedAuth = authenticateQrDevice(paired.device.id, paired.deviceSecret);
    assert.equal(blockedAuth.valid, false);
    assert.match(blockedAuth.reason || '', /Emergency/i);

    assert.throws(
      () =>
        issueQrPairingToken({
          createdByEmail: MASTER_ADMIN_EMAIL,
          originUrl: 'http://localhost:3000',
        }),
      /Emergency/i
    );

    setQrEmergencyDisable(false, MASTER_ADMIN_EMAIL);
    const restoredAuth = authenticateQrDevice(paired.device.id, paired.deviceSecret);
    assert.equal(restoredAuth.valid, true);

    const overview = getQrMessagingOverview({
      configured: false,
      sendEnabled: false,
      webhookPath: '/api/webhooks/whatsapp',
      missingVars: ['WHATSAPP_ACCESS_TOKEN'],
    });
    assert.equal(overview.serviceName, 'HackifyPro Self-Hosted Messaging Client');
    assert.equal(overview.activeConnectedDevicesCount, 1);
  });
});

test('6. CSRF / same-origin guard rejects missing X-Requested-With and cross-origin mutations', () => {
  assert.equal(
    verifySameOriginRequest({
      method: 'POST',
      host: 'hackifyproaiengine.nileshbarela.site',
      origin: 'https://hackifyproaiengine.nileshbarela.site',
      requestedWith: 'HackifyPro-Client',
    }).ok,
    true
  );

  assert.equal(
    verifySameOriginRequest({
      method: 'POST',
      host: 'hackifyproaiengine.nileshbarela.site',
      origin: 'https://hackifyproaiengine.nileshbarela.site',
    }).ok,
    false
  );

  assert.equal(
    verifySameOriginRequest({
      method: 'POST',
      host: 'hackifyproaiengine.nileshbarela.site',
      origin: 'https://evil.example.com',
      requestedWith: 'HackifyPro-Client',
    }).ok,
    false
  );
});

test('7. Official wa.me deep link builder enforces consent/opt-out & phone format, and conversation parser extracts turns', () => {
  const valid = buildOfficialWaMeLink({
    phone: '9876543210',
    message: 'Namaste Ramesh ji, website details share kar rahe hain.',
    eligibility: 'CONTACT PERMISSION UNKNOWN',
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.ok(valid.url.startsWith('https://wa.me/919876543210?text='));
  }

  const blockedOptOut = buildOfficialWaMeLink({
    phone: '9876543210',
    message: 'Hello',
    eligibility: 'OPTED OUT',
  });
  assert.equal(blockedOptOut.ok, false);

  const turns = parsePastedConversation(
    '[28/11/26, 9:42 pm] Ramesh: Website ka price kya hai?\nAgent: Namaste Ramesh ji!'
  );
  assert.equal(turns.length, 2);
  assert.equal(turns[0].speaker, 'Customer');
  assert.equal(turns[1].speaker, 'Agent');
});

test('8. OfficialWhatsAppAdapter stays strictly disabled when Meta Cloud API credentials are unconfigured', async () => {
  const prevToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const prevPhone = process.env.WHATSAPP_PHONE_NUMBER_ID;
  delete process.env.WHATSAPP_ACCESS_TOKEN;
  delete process.env.WHATSAPP_PHONE_NUMBER_ID;

  try {
    assert.equal(OfficialWhatsAppAdapter.isOfficialSendEnabled(), false);
    const res = await OfficialWhatsAppAdapter.sendOfficialMessage({
      phone: '+919876543210',
      body: 'Test',
      actorEmail: MASTER_ADMIN_EMAIL,
    });
    assert.equal(res.ok, false);
    assert.match(res.error || '', /not configured/i);
  } finally {
    if (prevToken !== undefined) process.env.WHATSAPP_ACCESS_TOKEN = prevToken;
    if (prevPhone !== undefined) process.env.WHATSAPP_PHONE_NUMBER_ID = prevPhone;
  }
});

test('9. Device token rotation invalidates old secret, honors 24h TTL, cleans expired pairing tokens, and supports removeQrDevice', async () => {
  await withTempQrStore(() => {
    const t0 = 1_700_000_000_000;
    const issuedExpired = issueQrPairingToken({
      createdByEmail: MASTER_ADMIN_EMAIL,
      deviceLabel: 'Stale Phone',
      originUrl: 'http://localhost:3000',
      nowMs: t0,
    });
    assert.ok(issuedExpired.rawToken.startsWith('hfp_qr_'));

    // Cleanup after QR TTL purges expired unused tokens
    const purged = cleanupExpiredPairingTokens(t0 + QR_TOKEN_TTL_MS + 1000);
    assert.equal(purged, 1);

    const issued = issueQrPairingToken({
      createdByEmail: MASTER_ADMIN_EMAIL,
      deviceLabel: 'Rotator Phone',
      originUrl: 'http://localhost:3000',
      nowMs: t0 + QR_TOKEN_TTL_MS + 2000,
    });
    const paired = completeQrPairing({
      rawToken: issued.rawToken,
      deviceName: 'Rotator Phone',
      nowMs: t0 + QR_TOKEN_TTL_MS + 3000,
    });

    const rotated = rotateQrDeviceToken({
      deviceId: paired.device.id,
      currentSecret: paired.deviceSecret,
      nowMs: t0 + QR_TOKEN_TTL_MS + 10_000,
    });

    assert.equal(rotated.device.tokenVersion, 2);
    assert.notEqual(rotated.deviceSecret, paired.deviceSecret);
    // Old secret MUST fail
    assert.equal(
      authenticateQrDevice(paired.device.id, paired.deviceSecret, t0 + QR_TOKEN_TTL_MS + 11_000).valid,
      false
    );
    // New secret succeeds within TTL
    assert.equal(
      authenticateQrDevice(paired.device.id, rotated.deviceSecret, t0 + QR_TOKEN_TTL_MS + 11_000).valid,
      true
    );
    // New secret expires after DEVICE_TOKEN_TTL_MS
    assert.equal(
      authenticateQrDevice(
        paired.device.id,
        rotated.deviceSecret,
        t0 + QR_TOKEN_TTL_MS + 10_000 + DEVICE_TOKEN_TTL_MS + 1000
      ).valid,
      false
    );

    // Admin removal deletes device
    assert.throws(() => removeQrDevice(paired.device.id, 'agent@example.com'), /Admin authorization/i);
    const removed = removeQrDevice(paired.device.id, MASTER_ADMIN_EMAIL);
    assert.equal(removed.removedId, paired.device.id);
    assert.equal(
      authenticateQrDevice(paired.device.id, rotated.deviceSecret, t0 + QR_TOKEN_TTL_MS + 11_000).valid,
      false
    );
  });
});

