import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  getKapsoPublicStatus,
  maskSecretHint,
  normalizeKapsoRecipient,
  normalizeKapsoUrls,
  verifyKapsoWebhookSignature,
} from './kapsoClient.js';
import {
  approveHybridSuggestion,
  executeKapsoFollowup,
  getKapsoWorkspaceSnapshot,
  handleKapsoWebhookGet,
  handleKapsoWebhookMethodNotAllowed,
  handleKapsoWebhookPost,
  refreshKapsoConnectionStatus,
  registerKapsoWebhookEndpoint,
  rejectHybridSuggestion,
  resetKapsoStoreForTests,
  retryKapsoDeadLetterJob,
  scheduleKapsoFollowup,
  sendManualKapsoReply,
  sendManualKapsoTemplate,
  setKapsoContactBlockOrOptOut,
  setKapsoEmergencyStop,
  setKapsoRetryDelaysForTests,
  setKapsoStorePathForTests,
  syncApprovedKnowledgeToKapso,
  syncKapsoTemplatesFromApi,
  updateKapsoConversationControls,
  updateKapsoSettings,
  waitForKapsoPendingJobsForTests,
} from './kapsoAutomation.js';
import { GET as vercelGet, POST as vercelPost, PUT as vercelPut } from '../../api/webhooks/kapso.js';
import type { AIAutonomousGenerator } from './whatsappCloud.js';

function signKapso(rawBody: string | Buffer, secret: string, prefix = ''): string {
  const buf = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  return prefix + crypto.createHmac('sha256', secret).update(buf).digest('hex');
}

function withKapsoEnv<T>(
  overrides: {
    KAPSO_API_KEY?: string;
    KAPSO_PHONE_NUMBER_ID?: string;
    KAPSO_WEBHOOK_SECRET?: string;
    KAPSO_BASE_URL?: string;
    WHATSAPP_VERIFY_TOKEN?: string;
  },
  fn: () => Promise<T> | T
): Promise<T> {
  const keys = [
    'KAPSO_API_KEY',
    'KAPSO_PHONE_NUMBER_ID',
    'KAPSO_WEBHOOK_SECRET',
    'KAPSO_BASE_URL',
    'WHATSAPP_VERIFY_TOKEN',
  ] as const;
  const previous = new Map<string, string | undefined>();
  for (const k of keys) {
    previous.set(k, process.env[k]);
    delete process.env[k];
    if (overrides[k] !== undefined) {
      process.env[k] = overrides[k];
    }
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const k of keys) {
        const val = previous.get(k);
        if (val !== undefined) process.env[k] = val;
        else delete process.env[k];
      }
    });
}

interface MockKapsoRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: Record<string, unknown> | null;
}

async function withMockKapsoServer<T>(
  handler: (req: MockKapsoRequest, count: number) => { status: number; json: Record<string, unknown> },
  fn: (ctx: { baseUrl: string; requests: MockKapsoRequest[] }) => Promise<T>
): Promise<T> {
  const requests: MockKapsoRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.from(c)));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let parsed: Record<string, unknown> | null = null;
      if (raw) {
        try {
          parsed = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }
      const entry: MockKapsoRequest = {
        method: req.method || 'GET',
        url: req.url || '/',
        headers: req.headers,
        body: parsed,
      };
      requests.push(entry);
      const result = handler(entry, requests.length);
      res.writeHead(result.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result.json));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/meta/whatsapp/v24.0`;

  try {
    return await fn({ baseUrl, requests });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
}

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kapso-test-'));
  const filePath = path.join(dir, 'kapso_store.json');
  setKapsoStorePathForTests(filePath);
  setKapsoRetryDelaysForTests([10, 20, 40]);
  resetKapsoStoreForTests();
  return {
    filePath,
    cleanup() {
      setKapsoStorePathForTests(null);
      setKapsoRetryDelaysForTests(null);
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

const basicAi: AIAutonomousGenerator = async ({ systemInstruction, userPrompt }) => {
  const isHindi = systemInstruction.includes('Hindi') || userPrompt.includes('website chahiye');
  return {
    reply: isHindi
      ? 'Namaste! HackifyPro aapke business ke liye modern website aur enquiry automation bana sakta hai. Aapke business ka naam aur city kya hai?'
      : 'Hello from HackifyPro! We build high-converting business websites, e-commerce stores, and AI automation. May I know your business name and city?',
    intent: 'Website development enquiry',
    confidence: 0.92,
    needsHumanHandoff: false,
    optOutTriggered: false,
    salesStage: 'Qualified',
    aiSummary: 'Customer inquired about building a business website.',
    extractedFields: {
      businessName: 'Sharma Dental Clinic',
      projectType: 'Business Website',
      city: 'Pune',
    },
  };
};

test('1. Missing env credentials report NOT CONFIGURED and mask secrets safely', async () => {
  const store = createTempStore();
  try {
    await withKapsoEnv({}, async () => {
      const pub = getKapsoPublicStatus();
      assert.equal(pub.configured, false);
      assert.equal(pub.sendConfigured, false);
      assert.equal(pub.webhookConfigured, false);
      assert.deepEqual(pub.missingVars, ['KAPSO_API_KEY', 'KAPSO_PHONE_NUMBER_ID', 'KAPSO_WEBHOOK_SECRET']);
      assert.equal(pub.maskedApiKeyHint, 'Not configured');

      const health = await refreshKapsoConnectionStatus('admin@hackifypro.com');
      assert.equal(health.connected, false);
      assert.equal(health.providerStatus, 'NOT CONFIGURED');

      const snap = getKapsoWorkspaceSnapshot();
      assert.equal(snap.connection.connectionStatus, 'NOT CONFIGURED');
      assert.equal(snap.connection.webhookStatus, 'unconfigured');
    });

    const rawSecret = 'kapso_live_9876543210secretkey';
    const masked = maskSecretHint(rawSecret);
    assert.equal(masked.includes(rawSecret), false);
    assert.equal(masked, 'kap••••tkey');
    assert.equal(normalizeKapsoRecipient('9876543210'), '919876543210');
    assert.equal(normalizeKapsoRecipient('US.13491208655302741918'), 'US.13491208655302741918');
    assert.deepEqual(normalizeKapsoUrls('https://api.kapso.ai/meta/whatsapp'), {
      metaWhatsappBase: 'https://api.kapso.ai/meta/whatsapp/v24.0',
      platformBase: 'https://api.kapso.ai/platform/v1',
    });
  } finally {
    store.cleanup();
  }
});

test('2. Webhook signature verification, GET verification/diagnostics, and 405 enforcement', async () => {
  const store = createTempStore();
  try {
    const payload = JSON.stringify({ type: 'whatsapp.message.received' });
    const buf = Buffer.from(payload, 'utf8');

    // Missing secret -> 503
    await withKapsoEnv({}, async () => {
      const check = verifyKapsoWebhookSignature(buf, { 'x-webhook-signature': 'abcd' }, '');
      assert.equal(check.valid, false);
      assert.equal(check.missingConfig, true);

      const postRes = await handleKapsoWebhookPost({
        rawBody: buf,
        headers: { 'x-webhook-signature': 'abcd' },
        aiGenerator: basicAi,
      });
      assert.equal(postRes.status, 503);
    });

    await withKapsoEnv({ KAPSO_WEBHOOK_SECRET: 'kapso_wh_secret_123' }, async () => {
      const validHex = signKapso(buf, 'kapso_wh_secret_123');
      const validPrefixed = signKapso(buf, 'kapso_wh_secret_123', 'sha256=');

      assert.equal(
        verifyKapsoWebhookSignature(buf, { 'X-Webhook-Signature': validHex }, 'kapso_wh_secret_123').valid,
        true
      );
      assert.equal(
        verifyKapsoWebhookSignature(buf, { 'x-webhook-signature': validPrefixed }, 'kapso_wh_secret_123').valid,
        true
      );

      // Missing header -> 401
      const missingRes = await handleKapsoWebhookPost({
        rawBody: buf,
        headers: {},
        aiGenerator: basicAi,
      });
      assert.equal(missingRes.status, 401);

      // Invalid signature -> 401
      const badRes = await handleKapsoWebhookPost({
        rawBody: buf,
        headers: { 'x-webhook-signature': '0'.repeat(64) },
        aiGenerator: basicAi,
      });
      assert.equal(badRes.status, 401);

      // Oversized payload -> 413
      const tooLargeRes = await handleKapsoWebhookPost({
        rawBody: buf,
        bodyTooLarge: true,
        headers: { 'x-webhook-signature': validHex },
        aiGenerator: basicAi,
      });
      assert.equal(tooLargeRes.status, 413);

      // GET challenge & diagnostics
      const diag = handleKapsoWebhookGet({});
      assert.equal(diag.status, 200);
      assert.equal(JSON.parse(diag.body).webhook, 'kapso');

      const challengeOk = handleKapsoWebhookGet({
        mode: 'subscribe',
        token: 'kapso_wh_secret_123',
        challenge: '774411',
      });
      assert.equal(challengeOk.status, 200);
      assert.equal(challengeOk.body, '774411');

      const challengeBad = handleKapsoWebhookGet({
        mode: 'subscribe',
        token: 'wrong_token',
        challenge: '774411',
      });
      assert.equal(challengeBad.status, 403);

      // 405 Method Not Allowed
      const putRes = handleKapsoWebhookMethodNotAllowed();
      assert.equal(putRes.status, 405);
      assert.equal(putRes.headers.Allow, 'GET, POST');

      // Vercel Web Request handler integration check
      const vGet = await vercelGet(new Request('https://example.com/api/webhooks/kapso'));
      assert.equal(vGet.status, 200);
      const vPut = await vercelPut();
      assert.equal(vPut.status, 405);
      const vPostBad = await vercelPost(
        new Request('https://example.com/api/webhooks/kapso', {
          method: 'POST',
          body: payload,
        })
      );
      assert.equal(vPostBad.status, 401);
    });
  } finally {
    store.cleanup();
  }
});

test('3. Inbound Kapso v2 payload parsing (audio transcript, media URL, BSUID) + Automatic AI reply via Kapso API', async () => {
  const store = createTempStore();
  try {
    await withMockKapsoServer(
      (req) => {
        if (req.url.includes('/platform/v1/whatsapp/phone_numbers') && req.method === 'GET') {
          return {
            status: 200,
            json: {
              data: [
                {
                  phone_number_id: 'pn_999',
                  display_phone_number: '+91 98200 11223',
                  verified_name: 'HackifyPro Official',
                  waba_id: 'waba_777',
                  status: 'CONNECTED',
                },
              ],
            },
          };
        }
        if (req.url.includes('/platform/v1/whatsapp/phone_numbers/pn_999/webhooks') && req.method === 'POST') {
          return { status: 200, json: { data: { id: 'wh_kapso_01' } } };
        }
        if (req.url.includes('/message_templates')) {
          return {
            status: 200,
            json: {
              data: [
                {
                  name: 'hackifypro_followup_v1',
                  status: 'APPROVED',
                  category: 'UTILITY',
                  language: 'en',
                  components: [{ type: 'BODY', text: 'Hi {{1}}, checking in on your website quote.' }],
                },
              ],
            },
          };
        }
        if (req.url.endsWith('/meta/whatsapp/v24.0/pn_999/messages') && req.method === 'POST') {
          return {
            status: 200,
            json: { messages: [{ id: `wamid.kapso.out.${Date.now()}` }] },
          };
        }
        return { status: 404, json: { error: 'Not found' } };
      },
      async ({ baseUrl, requests }) => {
        await withKapsoEnv(
          {
            KAPSO_API_KEY: 'kapso_secret_api_key_abc',
            KAPSO_PHONE_NUMBER_ID: 'pn_999',
            KAPSO_WEBHOOK_SECRET: 'kapso_wh_secret_123',
            KAPSO_BASE_URL: baseUrl,
          },
          async () => {
            syncApprovedKnowledgeToKapso(
              'Business Website starts at INR 15,000; E-Commerce starts at INR 35,000.',
              'HackifyPro delivers websites in 7-14 days.'
            );

            const health = await refreshKapsoConnectionStatus('master@hackifypro.com');
            assert.equal(health.connected, true);
            assert.equal(health.verifiedName, 'HackifyPro Official');

            const reg = await registerKapsoWebhookEndpoint('https://hackifypro.example.com/api/webhooks/kapso', 'master@hackifypro.com');
            assert.equal(reg.ok, true);
            assert.equal(reg.webhookId, 'wh_kapso_01');

            const tplSync = await syncKapsoTemplatesFromApi('master@hackifypro.com');
            assert.equal(tplSync.ok, true);
            assert.equal(tplSync.templates.length, 1);

            const inboundPayload = JSON.stringify({
              type: 'whatsapp.message.received',
              phone_number_id: 'pn_999',
              conversation: {
                phone_number: '+919876543210',
                business_scoped_user_id: 'US.13491208655302741918',
                contact_name: 'Dr. Rohan Sharma',
              },
              message: {
                id: 'wamid.in.media.001',
                type: 'audio',
                timestamp: String(Math.floor(Date.now() / 1000)),
                kapso: {
                  direction: 'inbound',
                  has_media: true,
                  media_url: 'https://cdn.kapso.ai/media/voice-001.ogg',
                  transcript: { text: 'Mujhe apne dental clinic ke liye website chahiye' },
                },
              },
            });

            const res = await handleKapsoWebhookPost({
              rawBody: Buffer.from(inboundPayload, 'utf8'),
              headers: {
                'x-webhook-signature': signKapso(inboundPayload, 'kapso_wh_secret_123'),
                'x-idempotency-key': 'idem_in_001',
              },
              aiGenerator: basicAi,
            });
            assert.equal(res.status, 200);
            assert.equal(JSON.parse(res.body).enqueued, 1);

            await waitForKapsoPendingJobsForTests();

            const snap = getKapsoWorkspaceSnapshot();
            assert.equal(snap.conversations.length, 1);
            const conv = snap.conversations[0];
            assert.equal(conv.bsuid, 'US.13491208655302741918');
            assert.equal(conv.businessName, 'Sharma Dental Clinic');
            assert.equal(conv.leadStatus, 'Qualified');

            const msgs = snap.messagesByConversation[conv.id];
            assert.equal(msgs.length, 2);
            assert.equal(msgs[0].mediaUrl, 'https://cdn.kapso.ai/media/voice-001.ogg');
            assert.equal(msgs[0].transcript, 'Mujhe apne dental clinic ke liye website chahiye');
            assert.equal(msgs[1].senderType, 'ai');
            assert.equal(msgs[1].deliveryStatus, 'sent');
            assert.ok(msgs[1].externalMessageId?.startsWith('wamid.kapso.out.'));

            // Verify outgoing Kapso API payload and X-API-Key header
            const sendReq = requests.find((r) => r.url.endsWith('/meta/whatsapp/v24.0/pn_999/messages'));
            assert.ok(sendReq);
            assert.equal(sendReq.headers['x-api-key'], 'kapso_secret_api_key_abc');
            assert.equal(sendReq.body?.messaging_product, 'whatsapp');
            assert.equal(sendReq.body?.recipient_type, 'individual');
            assert.equal(sendReq.body?.to, '919876543210');
            assert.equal(sendReq.body?.type, 'text');
          }
        );
      }
    );
  } finally {
    store.cleanup();
  }
});

test('4. Webhook idempotency, delivery status sync, and outbound loop prevention', async () => {
  const store = createTempStore();
  try {
    let outboundCalls = 0;
    await withMockKapsoServer(
      (req) => {
        if (req.url.endsWith('/messages')) {
          outboundCalls++;
          return { status: 200, json: { messages: [{ id: 'wamid.out.track.001' }] } };
        }
        return { status: 200, json: { data: [] } };
      },
      async ({ baseUrl }) => {
        await withKapsoEnv(
          {
            KAPSO_API_KEY: 'kapso_key_1',
            KAPSO_PHONE_NUMBER_ID: 'pn_1',
            KAPSO_WEBHOOK_SECRET: 'kapso_sec_1',
            KAPSO_BASE_URL: baseUrl,
          },
          async () => {
            const inbound = JSON.stringify({
              type: 'whatsapp.message.received',
              conversation: { phone_number: '+919811122233', contact_name: 'Anita Verma' },
              message: { id: 'wamid.in.dup.1', type: 'text', text: { body: 'Need custom ERP software' } },
            });

            // First delivery
            const r1 = await handleKapsoWebhookPost({
              rawBody: Buffer.from(inbound, 'utf8'),
              headers: {
                'x-webhook-signature': signKapso(inbound, 'kapso_sec_1'),
                'x-idempotency-key': 'idem_dup_1',
              },
              aiGenerator: basicAi,
            });
            assert.equal(JSON.parse(r1.body).enqueued, 1);
            await waitForKapsoPendingJobsForTests();
            assert.equal(outboundCalls, 1);

            // Duplicate idempotency key / externalMessageId -> skipped
            const r2 = await handleKapsoWebhookPost({
              rawBody: Buffer.from(inbound, 'utf8'),
              headers: {
                'x-webhook-signature': signKapso(inbound, 'kapso_sec_1'),
                'x-idempotency-key': 'idem_dup_1',
              },
              aiGenerator: basicAi,
            });
            assert.equal(JSON.parse(r2.body).duplicatesSkipped, 1);
            assert.equal(outboundCalls, 1);

            // Outbound direction webhook -> ignored (loop prevention)
            const outboundEcho = JSON.stringify({
              type: 'whatsapp.message.received',
              conversation: { phone_number: '+919811122233' },
              message: {
                id: 'wamid.out.echo.1',
                type: 'text',
                text: { body: 'Echoed reply' },
                kapso: { direction: 'outbound' },
              },
            });
            const rEcho = await handleKapsoWebhookPost({
              rawBody: Buffer.from(outboundEcho, 'utf8'),
              headers: { 'x-webhook-signature': signKapso(outboundEcho, 'kapso_sec_1') },
              aiGenerator: basicAi,
            });
            assert.equal(JSON.parse(rEcho.body).ignored, 1);
            assert.equal(outboundCalls, 1);

            // Delivery status updates: sent -> delivered -> read -> failed
            for (const evType of [
              'whatsapp.message.sent',
              'whatsapp.message.delivered',
              'whatsapp.message.read',
              'whatsapp.message.failed',
            ] as const) {
              const statusBody = JSON.stringify({
                type: evType,
                message: {
                  id: 'wamid.out.track.001',
                  ...(evType === 'whatsapp.message.failed'
                    ? { errors: [{ message: 'Recipient phone not on WhatsApp' }] }
                    : {}),
                },
              });
              const sRes = await handleKapsoWebhookPost({
                rawBody: Buffer.from(statusBody, 'utf8'),
                headers: { 'x-webhook-signature': signKapso(statusBody, 'kapso_sec_1') },
                aiGenerator: basicAi,
              });
              assert.equal(JSON.parse(sRes.body).statusesUpdated, 1);
            }

            await waitForKapsoPendingJobsForTests();
            assert.equal(outboundCalls, 1); // Status events NEVER triggered AI

            const snap = getKapsoWorkspaceSnapshot();
            const conv = snap.conversations[0];
            const outMsg = snap.messagesByConversation[conv.id].find(
              (m) => m.externalMessageId === 'wamid.out.track.001'
            );
            assert.equal(outMsg?.deliveryStatus, 'failed');
            assert.equal(outMsg?.errorDetails, 'Recipient phone not on WhatsApp');
          }
        );
      }
    );
  } finally {
    store.cleanup();
  }
});

test('5. Unapproved pricing guardrail blocks fabricated AI quotes when KB is empty', async () => {
  const store = createTempStore();
  try {
    let apiSent = 0;
    await withMockKapsoServer(
      () => {
        apiSent++;
        return { status: 200, json: { messages: [{ id: 'wamid.should.not.send' }] } };
      },
      async ({ baseUrl }) => {
        await withKapsoEnv(
          {
            KAPSO_API_KEY: 'kapso_key_1',
            KAPSO_PHONE_NUMBER_ID: 'pn_1',
            KAPSO_WEBHOOK_SECRET: 'kapso_sec_1',
            KAPSO_BASE_URL: baseUrl,
          },
          async () => {
            // Deliberately keep approvedKbCache empty
            const hallucinatingAi: AIAutonomousGenerator = async () => ({
              reply: 'Sure, our website package costs INR 9999 with free hosting forever.',
              intent: 'Pricing enquiry',
              confidence: 0.9,
              needsHumanHandoff: false,
              optOutTriggered: false,
              salesStage: 'Proposal Required',
              aiSummary: 'Asked for price',
              extractedFields: {},
            });

            const body = JSON.stringify({
              type: 'whatsapp.message.received',
              conversation: { phone_number: '+919900112233', contact_name: 'Kiran' },
              message: { id: 'wamid.in.price.1', type: 'text', text: { body: 'Website price?' } },
            });
            await handleKapsoWebhookPost({
              rawBody: Buffer.from(body, 'utf8'),
              headers: { 'x-webhook-signature': signKapso(body, 'kapso_sec_1') },
              aiGenerator: hallucinatingAi,
            });
            await waitForKapsoPendingJobsForTests();

            assert.equal(apiSent, 0);
            const snap = getKapsoWorkspaceSnapshot();
            assert.equal(snap.conversations[0].status, 'pending_approval');
            assert.equal(snap.suggestions.length, 1);
            assert.equal(snap.suggestions[0].status, 'pending');
          }
        );
      }
    );
  } finally {
    store.cleanup();
  }
});

test('6. Manual mode and Hybrid mode approval/rejection workflow', async () => {
  const store = createTempStore();
  try {
    let sendCount = 0;
    await withMockKapsoServer(
      () => {
        sendCount++;
        return { status: 200, json: { messages: [{ id: `wamid.hyb.${sendCount}` }] } };
      },
      async ({ baseUrl }) => {
        await withKapsoEnv(
          {
            KAPSO_API_KEY: 'kapso_key_1',
            KAPSO_PHONE_NUMBER_ID: 'pn_1',
            KAPSO_WEBHOOK_SECRET: 'kapso_sec_1',
            KAPSO_BASE_URL: baseUrl,
          },
          async () => {
            // Configure defaultMode = manual
            updateKapsoSettings({ defaultMode: 'manual', globalAiEnabled: true }, 'admin@hackifypro.com');

            const msg1 = JSON.stringify({
              type: 'whatsapp.message.received',
              conversation: { phone_number: '+919822334455', contact_name: 'Priya' },
              message: { id: 'wamid.man.1', type: 'text', text: { body: 'Hi need Android app' } },
            });
            await handleKapsoWebhookPost({
              rawBody: Buffer.from(msg1, 'utf8'),
              headers: { 'x-webhook-signature': signKapso(msg1, 'kapso_sec_1') },
              aiGenerator: basicAi,
            });
            await waitForKapsoPendingJobsForTests();
            assert.equal(sendCount, 0);

            const snap1 = getKapsoWorkspaceSnapshot();
            const convId = snap1.conversations[0].id;
            assert.equal(snap1.conversations[0].mode, 'manual');

            // Switch conversation to hybrid mode
            updateKapsoConversationControls({
              conversationId: convId,
              mode: 'hybrid',
              actorEmail: 'admin@hackifypro.com',
            });

            const msg2 = JSON.stringify({
              type: 'whatsapp.message.received',
              conversation: { phone_number: '+919822334455', contact_name: 'Priya' },
              message: { id: 'wamid.hyb.in.2', type: 'text', text: { body: 'Can you share Android app timeline?' } },
            });
            await handleKapsoWebhookPost({
              rawBody: Buffer.from(msg2, 'utf8'),
              headers: { 'x-webhook-signature': signKapso(msg2, 'kapso_sec_1') },
              aiGenerator: basicAi,
            });
            await waitForKapsoPendingJobsForTests();

            // Hybrid must queue suggestion, NOT auto-send
            assert.equal(sendCount, 0);
            const snap2 = getKapsoWorkspaceSnapshot();
            assert.equal(snap2.suggestions.length, 1);
            const sugId = snap2.suggestions[0].id;

            // Approve & send edited suggestion
            const approval = await approveHybridSuggestion({
              suggestionId: sugId,
              editedReply: 'Hi Priya, HackifyPro builds custom Android apps in 3-6 weeks depending on features.',
              actorEmail: 'admin@hackifypro.com',
            });
            assert.equal(approval.ok, true);
            assert.equal(sendCount, 1);
            assert.equal(approval.message?.senderType, 'owner');

            // Reject a second suggestion on another conversation in hybrid mode
            updateKapsoSettings({ defaultMode: 'hybrid', globalAiEnabled: true }, 'admin@hackifypro.com');
            const msg3 = JSON.stringify({
              type: 'whatsapp.message.received',
              conversation: { phone_number: '+919822334499', contact_name: 'Ritu' },
              message: { id: 'wamid.hyb.in.3', type: 'text', text: { body: 'What about maintenance?' } },
            });
            await handleKapsoWebhookPost({
              rawBody: Buffer.from(msg3, 'utf8'),
              headers: { 'x-webhook-signature': signKapso(msg3, 'kapso_sec_1') },
              aiGenerator: basicAi,
            });
            await waitForKapsoPendingJobsForTests();
            const snap3 = getKapsoWorkspaceSnapshot();
            const pendingSug = snap3.suggestions.find((s) => s.status === 'pending');
            assert.ok(pendingSug);
            assert.equal(rejectHybridSuggestion(pendingSug.id, 'admin@hackifypro.com'), true);
            assert.equal(sendCount, 1);
          }
        );
      }
    );
  } finally {
    store.cleanup();
  }
});

test('7. Customer opt-out cancels follow-ups and blocks manual/AI sends; Emergency STOP halts AI', async () => {
  const store = createTempStore();
  try {
    let sentMessages = 0;
    await withMockKapsoServer(
      () => {
        sentMessages++;
        return { status: 200, json: { messages: [{ id: `wamid.opt.${sentMessages}` }] } };
      },
      async ({ baseUrl }) => {
        await withKapsoEnv(
          {
            KAPSO_API_KEY: 'kapso_key_1',
            KAPSO_PHONE_NUMBER_ID: 'pn_1',
            KAPSO_WEBHOOK_SECRET: 'kapso_sec_1',
            KAPSO_BASE_URL: baseUrl,
          },
          async () => {
            const msg1 = JSON.stringify({
              type: 'whatsapp.message.received',
              conversation: { phone_number: '+919833445566', contact_name: 'Suresh' },
              message: { id: 'wamid.opt.in.1', type: 'text', text: { body: 'Interested in CRM' } },
            });
            await handleKapsoWebhookPost({
              rawBody: Buffer.from(msg1, 'utf8'),
              headers: { 'x-webhook-signature': signKapso(msg1, 'kapso_sec_1') },
              aiGenerator: basicAi,
            });
            await waitForKapsoPendingJobsForTests();
            assert.equal(sentMessages, 1);

            const snap1 = getKapsoWorkspaceSnapshot();
            const contact = snap1.contacts[0];
            const conv = snap1.conversations[0];

            const fu = scheduleKapsoFollowup({
              contactId: contact.id,
              conversationId: conv.id,
              dueAt: new Date(Date.now() + 3600_000).toISOString(),
              reason: 'Send CRM proposal',
              actorEmail: 'admin@hackifypro.com',
            });
            assert.equal(fu.status, 'scheduled');

            // Customer texts STOP -> opts out, cancels follow-up, sends 1 opt-out confirmation
            const stopMsg = JSON.stringify({
              type: 'whatsapp.message.received',
              conversation: { phone_number: '+919833445566' },
              message: { id: 'wamid.opt.in.2', type: 'text', text: { body: 'STOP please' } },
            });
            await handleKapsoWebhookPost({
              rawBody: Buffer.from(stopMsg, 'utf8'),
              headers: { 'x-webhook-signature': signKapso(stopMsg, 'kapso_sec_1') },
              aiGenerator: basicAi,
            });
            await waitForKapsoPendingJobsForTests();

            const snap2 = getKapsoWorkspaceSnapshot();
            assert.equal(snap2.contacts[0].optedOut, true);
            assert.equal(snap2.followups[0].status, 'cancelled_opt_out');
            assert.equal(sentMessages, 2); // 1 initial AI reply + 1 opt-out ack

            // Subsequent manual reply & follow-up are blocked
            await assert.rejects(
              () =>
                sendManualKapsoReply({
                  conversationId: conv.id,
                  body: 'Following up anyway',
                  actorEmail: 'admin@hackifypro.com',
                }),
              /opted out/i
            );
            await assert.rejects(
              () => executeKapsoFollowup(fu.id, 'admin@hackifypro.com'),
              /opted out/i
            );

            // Re-opt-in compliance check & Emergency STOP test on a fresh customer
            setKapsoEmergencyStop(true, 'admin@hackifypro.com');
            const freshMsg = JSON.stringify({
              type: 'whatsapp.message.received',
              conversation: { phone_number: '+919844556677', contact_name: 'Meera' },
              message: { id: 'wamid.emg.in.1', type: 'text', text: { body: 'Hello' } },
            });
            await handleKapsoWebhookPost({
              rawBody: Buffer.from(freshMsg, 'utf8'),
              headers: { 'x-webhook-signature': signKapso(freshMsg, 'kapso_sec_1') },
              aiGenerator: basicAi,
            });
            await waitForKapsoPendingJobsForTests();
            assert.equal(sentMessages, 2); // Emergency stop prevented AI send

            // Admin compliance block also works
            const meeraContact = getKapsoWorkspaceSnapshot().contacts.find((c) => c.phone === '919844556677');
            assert.ok(meeraContact);
            const blocked = setKapsoContactBlockOrOptOut({
              contactId: meeraContact.id,
              blocked: true,
              actorEmail: 'admin@hackifypro.com',
            });
            assert.equal(blocked.blocked, true);
          }
        );
      }
    );
  } finally {
    store.cleanup();
  }
});

test('8. Retry worker recovers transient 500 error and dead-letter jobs can be manually retried', async () => {
  const store = createTempStore();
  try {
    let mode: 'fail_once' | 'always_fail' | 'succeed' = 'fail_once';
    let attemptsSeen = 0;

    await withMockKapsoServer(
      () => {
        attemptsSeen++;
        if (mode === 'always_fail') {
          return { status: 500, json: { error: { message: 'Kapso upstream timeout' } } };
        }
        if (mode === 'fail_once' && attemptsSeen === 1) {
          return { status: 500, json: { error: { message: 'Transient 500 error' } } };
        }
        return { status: 200, json: { messages: [{ id: `wamid.retry.${attemptsSeen}` }] } };
      },
      async ({ baseUrl }) => {
        await withKapsoEnv(
          {
            KAPSO_API_KEY: 'kapso_key_1',
            KAPSO_PHONE_NUMBER_ID: 'pn_1',
            KAPSO_WEBHOOK_SECRET: 'kapso_sec_1',
            KAPSO_BASE_URL: baseUrl,
          },
          async () => {
            // Case A: fail once then succeed on automatic backoff retry
            const body1 = JSON.stringify({
              type: 'whatsapp.message.received',
              conversation: { phone_number: '+919855667788', contact_name: 'Vikram' },
              message: { id: 'wamid.ret.1', type: 'text', text: { body: 'Need website' } },
            });
            await handleKapsoWebhookPost({
              rawBody: Buffer.from(body1, 'utf8'),
              headers: { 'x-webhook-signature': signKapso(body1, 'kapso_sec_1') },
              aiGenerator: basicAi,
            });
            await waitForKapsoPendingJobsForTests();
            assert.equal(attemptsSeen, 2);
            assert.equal(getKapsoWorkspaceSnapshot().deadLetterJobs.length, 0);

            // Case B: exhaust all 3 attempts -> dead-letter queue -> recover via retryKapsoDeadLetterJob
            mode = 'always_fail';
            attemptsSeen = 0;
            const body2 = JSON.stringify({
              type: 'whatsapp.message.received',
              conversation: { phone_number: '+919866778899', contact_name: 'Deepak' },
              message: { id: 'wamid.ret.2', type: 'text', text: { body: 'Need ecommerce site' } },
            });
            await handleKapsoWebhookPost({
              rawBody: Buffer.from(body2, 'utf8'),
              headers: { 'x-webhook-signature': signKapso(body2, 'kapso_sec_1') },
              aiGenerator: basicAi,
            });
            await waitForKapsoPendingJobsForTests();

            const snapDlq = getKapsoWorkspaceSnapshot();
            assert.equal(attemptsSeen, 3);
            assert.equal(snapDlq.deadLetterJobs.length, 1);
            const dlqJobId = snapDlq.deadLetterJobs[0].id;

            // Recover dead-letter job when Kapso comes back online
            mode = 'succeed';
            const requeued = await retryKapsoDeadLetterJob(dlqJobId, basicAi, 'admin@hackifypro.com');
            assert.equal(requeued, true);
            await waitForKapsoPendingJobsForTests();

            const snapRecovered = getKapsoWorkspaceSnapshot();
            assert.equal(snapRecovered.deadLetterJobs.length, 0);
            assert.ok(snapRecovered.stats.aiRepliesSent >= 2);
          }
        );
      }
    );
  } finally {
    store.cleanup();
  }
});

test('9. 24-hour customer service window blocks free-form reply/follow-up and allows approved templates', async () => {
  const store = createTempStore();
  try {
    let sentType: unknown = null;
    await withMockKapsoServer(
      (req) => {
        sentType = req.body?.type;
        return { status: 200, json: { messages: [{ id: 'wamid.tpl.24h.1' }] } };
      },
      async ({ baseUrl }) => {
        await withKapsoEnv(
          {
            KAPSO_API_KEY: 'kapso_key_1',
            KAPSO_PHONE_NUMBER_ID: 'pn_1',
            KAPSO_WEBHOOK_SECRET: 'kapso_sec_1',
            KAPSO_BASE_URL: baseUrl,
          },
          async () => {
            const msg = JSON.stringify({
              type: 'whatsapp.message.received',
              conversation: { phone_number: '+919877889900', contact_name: 'Neha' },
              message: { id: 'wamid.24h.in.1', type: 'text', text: { body: 'Hello' } },
            });
            await handleKapsoWebhookPost({
              rawBody: Buffer.from(msg, 'utf8'),
              headers: { 'x-webhook-signature': signKapso(msg, 'kapso_sec_1') },
              aiGenerator: basicAi,
            });
            await waitForKapsoPendingJobsForTests();

            const snap = getKapsoWorkspaceSnapshot();
            const convId = snap.conversations[0].id;
            const contactId = snap.contacts[0].id;

            // Age lastInboundAt and lastInteractionAt to 30 hours ago on disk and reload store
            const oldIso = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString();
            const rawJson = JSON.parse(fs.readFileSync(store.filePath, 'utf8')) as {
              conversations: Record<string, { lastInboundAt?: string }>;
              contacts: Record<string, { lastInteractionAt?: string }>;
            };
            rawJson.conversations[convId].lastInboundAt = oldIso;
            rawJson.contacts[contactId].lastInteractionAt = oldIso;
            fs.writeFileSync(store.filePath, JSON.stringify(rawJson, null, 2), 'utf8');
            setKapsoStorePathForTests(store.filePath);

            // Free-form reply must be blocked outside 24h
            await assert.rejects(
              () =>
                sendManualKapsoReply({
                  conversationId: convId,
                  body: 'Hi Neha, free-form follow-up',
                  actorEmail: 'admin@hackifypro.com',
                }),
              /24-hour/i
            );

            // Follow-up without template must be blocked outside 24h
            const fuNoTpl = scheduleKapsoFollowup({
              contactId,
              conversationId: convId,
              dueAt: new Date().toISOString(),
              reason: 'Check proposal status',
              actorEmail: 'admin@hackifypro.com',
            });
            assert.equal(fuNoTpl.requiresTemplate, true);
            await assert.rejects(
              () => executeKapsoFollowup(fuNoTpl.id, 'admin@hackifypro.com'),
              /24-hour/i
            );

            // Approved template send succeeds outside 24h
            const tplRes = await sendManualKapsoTemplate({
              conversationId: convId,
              templateName: 'hackifypro_followup_v1',
              languageCode: 'en',
              bodyParams: ['Neha'],
              actorEmail: 'admin@hackifypro.com',
            });
            assert.equal(tplRes.ok, true);
            assert.equal(sentType, 'template');

            // Scheduled follow-up WITH template succeeds outside 24h
            const fuWithTpl = scheduleKapsoFollowup({
              contactId,
              conversationId: convId,
              dueAt: new Date().toISOString(),
              reason: 'Template follow-up',
              templateName: 'hackifypro_followup_v1',
              actorEmail: 'admin@hackifypro.com',
            });
            const fuSent = await executeKapsoFollowup(fuWithTpl.id, 'admin@hackifypro.com');
            assert.equal(fuSent.status, 'sent');
          }
        );
      }
    );
  } finally {
    store.cleanup();
  }
});
