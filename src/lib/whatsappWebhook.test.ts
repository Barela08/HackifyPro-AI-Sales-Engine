import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import { GET, POST, PUT, DELETE } from '../../api/webhooks/whatsapp';
import {
  handleWhatsAppWebhookGet,
  handleWhatsAppWebhookMethodNotAllowed,
  handleWhatsAppWebhookPost,
  MAX_WEBHOOK_BODY_BYTES,
} from './whatsappWebhookHandler';
import {
  getWhatsAppWorkspaceSnapshot,
  setEmergencyStop,
  updateDeliveryStatusFromWebhook,
  type AIAutonomousGenerator,
} from './whatsappCloud';

function signPayload(rawBody: string | Buffer, secret: string): string {
  const buf = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  return 'sha256=' + crypto.createHmac('sha256', secret).update(buf).digest('hex');
}

function withWhatsAppEnv<T>(
  overrides: {
    WHATSAPP_VERIFY_TOKEN?: string;
    WHATSAPP_WEBHOOK_VERIFY_TOKEN?: string;
    META_APP_SECRET?: string;
    WHATSAPP_APP_SECRET?: string;
  },
  fn: () => Promise<T> | T
): Promise<T> {
  const keys = [
    'WHATSAPP_VERIFY_TOKEN',
    'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
    'META_APP_SECRET',
    'WHATSAPP_APP_SECRET',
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

test('GET /api/webhooks/whatsapp (Vercel handler) verifies Meta challenge with WHATSAPP_VERIFY_TOKEN', async () => {
  await withWhatsAppEnv({ WHATSAPP_VERIFY_TOKEN: 'verify_secret_token_2026' }, async () => {
    const req = new Request(
      'https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify_secret_token_2026&hub.challenge=987654321',
      { method: 'GET' }
    );
    const res = await GET(req);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /^text\/plain/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(await res.text(), '987654321');
  });
});

test('GET /api/webhooks/whatsapp rejects invalid tokens, wrong hub.mode, missing challenge, and missing server env', async () => {
  await withWhatsAppEnv({ WHATSAPP_VERIFY_TOKEN: 'verify_secret_token_2026' }, async () => {
    const badToken = await GET(
      new Request(
        'https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong_token&hub.challenge=111'
      )
    );
    assert.equal(badToken.status, 403);

    const badMode = await GET(
      new Request(
        'https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?hub.mode=unsubscribe&hub.verify_token=verify_secret_token_2026&hub.challenge=111'
      )
    );
    assert.equal(badMode.status, 403);

    const missingChallenge = await GET(
      new Request(
        'https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify_secret_token_2026'
      )
    );
    assert.equal(missingChallenge.status, 403);
  });

  await withWhatsAppEnv({}, async () => {
    const unconfigured = await GET(
      new Request(
        'https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=anything&hub.challenge=111'
      )
    );
    assert.equal(unconfigured.status, 503);
    const body = (await unconfigured.json()) as { error?: string };
    assert.match(body.error || '', /WHATSAPP_VERIFY_TOKEN/);
  });
});

test('POST /api/webhooks/whatsapp validates X-Hub-Signature-256 on raw request body with META_APP_SECRET', async () => {
  const secret = 'meta_app_secret_test_999';
  const rawBody = '{\n  "object":  "whatsapp_business_account",\n  "entry": []\n}';

  await withWhatsAppEnv({ META_APP_SECRET: secret }, async () => {
    // Missing signature -> 401
    const missingSig = await POST(
      new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: rawBody,
      })
    );
    assert.equal(missingSig.status, 401);

    // Invalid signature -> 401
    const badSig = await POST(
      new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': 'sha256=' + '0'.repeat(64),
        },
        body: rawBody,
      })
    );
    assert.equal(badSig.status, 401);

    // Tampered body with signature of original rawBody -> 401
    const origSig = signPayload(rawBody, secret);
    const tampered = await POST(
      new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': origSig,
        },
        body: rawBody.replace('[]', '[ ]'),
      })
    );
    assert.equal(tampered.status, 401);

    // Exact raw body with non-canonical whitespace & valid signature -> 200
    const valid = await POST(
      new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': origSig,
        },
        body: rawBody,
      })
    );
    assert.equal(valid.status, 200);
    const validJson = (await valid.json()) as { received: boolean; enqueued: number };
    assert.equal(validJson.received, true);
    assert.equal(validJson.enqueued, 0);

    // Signed malformed JSON -> 400 (proves signature verified BEFORE JSON.parse)
    const malformedRaw = '{"broken_json": ';
    const malformedRes = await POST(
      new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signPayload(malformedRaw, secret),
        },
        body: malformedRaw,
      })
    );
    assert.equal(malformedRes.status, 400);
  });

  // Unconfigured META_APP_SECRET -> 503
  await withWhatsAppEnv({}, async () => {
    const res = await POST(
      new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signPayload(rawBody, secret),
        },
        body: rawBody,
      })
    );
    assert.equal(res.status, 503);
  });
});

test('POST /api/webhooks/whatsapp processes incoming messages idempotently and handles message status updates', async () => {
  const secret = 'meta_app_secret_events_123';
  const wamid = `wamid.webhook_test_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const statusWamid = `wamid.status_test_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  // Pause automated outbound AI calls during unit test so no external Meta API request fires
  setEmergencyStop(true);
  try {
    await withWhatsAppEnv({ META_APP_SECRET: secret }, async () => {
      // 1. Incoming WhatsApp message event (with Unicode text and extra whitespace)
      const incomingRaw = JSON.stringify(
        {
          object: 'whatsapp_business_account',
          entry: [
            {
              id: 'waba_test_1',
              changes: [
                {
                  field: 'messages',
                  value: {
                    messaging_product: 'whatsapp',
                    contacts: [{ wa_id: '919822001122', profile: { name: 'Nilesh Test' } }],
                    messages: [
                      {
                        from: '919822001122',
                        id: wamid,
                        timestamp: String(Math.floor(Date.now() / 1000)),
                        type: 'text',
                        text: { body: 'नमस्ते, हमें बिज़नेस वेबसाइट चाहिए' },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
        null,
        2
      );

      const firstRes = await POST(
        new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': signPayload(incomingRaw, secret),
          },
          body: incomingRaw,
        })
      );
      assert.equal(firstRes.status, 200);
      const firstJson = (await firstRes.json()) as {
        received: boolean;
        enqueued: number;
        duplicatesSkipped: number;
      };
      assert.equal(firstJson.received, true);
      assert.equal(firstJson.enqueued, 1);
      assert.equal(firstJson.duplicatesSkipped, 0);

      // Duplicate delivery of the exact same wamid is skipped
      const dupRes = await POST(
        new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': signPayload(incomingRaw, secret),
          },
          body: incomingRaw,
        })
      );
      assert.equal(dupRes.status, 200);
      const dupJson = (await dupRes.json()) as { enqueued: number; duplicatesSkipped: number };
      assert.equal(dupJson.enqueued, 0);
      assert.equal(dupJson.duplicatesSkipped, 1);

      // 2. Message status update event (delivered + failed with error details)
      const statusRaw = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba_test_1',
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  statuses: [
                    {
                      id: wamid,
                      status: 'delivered',
                      timestamp: String(Math.floor(Date.now() / 1000)),
                      recipient_id: '919822001122',
                    },
                    {
                      id: statusWamid,
                      status: 'failed',
                      timestamp: String(Math.floor(Date.now() / 1000)),
                      recipient_id: '919822001122',
                      errors: [{ code: 131026, title: 'Message undeliverable', message: 'Receiver unavailable' }],
                    },
                  ],
                },
              },
            ],
          },
        ],
      });

      const statusRes = await POST(
        new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': signPayload(statusRaw, secret),
          },
          body: statusRaw,
        })
      );
      assert.equal(statusRes.status, 200);
      const statusJson = (await statusRes.json()) as {
        received: boolean;
        statusesReceived: number;
        statusesUpdated: number;
      };
      assert.equal(statusJson.received, true);
      assert.equal(statusJson.statusesReceived, 2);
      assert.equal(statusJson.statusesUpdated, 1);

      const snap = getWhatsAppWorkspaceSnapshot();
      const conv = snap.conversations.find((c) => c.phone === '919822001122');
      assert.ok(conv);
      const storedMsg = conv.messages.find((m) => m.wamid === wamid);
      assert.equal(storedMsg?.status, 'delivered');

      // Direct status update helper sanity check
      assert.equal(updateDeliveryStatusFromWebhook(wamid, 'read'), true);

      // 3. Non-WhatsApp object type is acknowledged & ignored safely
      const nonWaRaw = JSON.stringify({ object: 'page', entry: [] });
      const nonWaRes = await POST(
        new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': signPayload(nonWaRaw, secret),
          },
          body: nonWaRaw,
        })
      );
      assert.equal(nonWaRes.status, 200);
      const nonWaJson = (await nonWaRes.json()) as { ignored?: boolean };
      assert.equal(nonWaJson.ignored, true);
    });
  } finally {
    setEmergencyStop(false);
  }
});

test('Unsupported HTTP methods on /api/webhooks/whatsapp return 405 Method Not Allowed', async () => {
  const putRes = await PUT();
  assert.equal(putRes.status, 405);
  assert.equal(putRes.headers.get('allow'), 'GET, POST');

  const delRes = await DELETE();
  assert.equal(delRes.status, 405);
  assert.equal(delRes.headers.get('allow'), 'GET, POST');
});

test('Express HTTP /api/webhooks/whatsapp route verifies GET challenge and POST raw-body signature over real TCP', async () => {
  const secret = 'express_meta_secret_777';
  const verifyToken = 'express_verify_token_777';
  const noopAi: AIAutonomousGenerator = async () => ({
    reply: 'Hello!',
    intent: 'Enquiry',
    confidence: 0.9,
    needsHumanHandoff: false,
    optOutTriggered: false,
    salesStage: 'Engaged',
    aiSummary: 'Test',
    extractedFields: {},
  });

  const app = express();
  app.get('/api/webhooks/whatsapp', (req, res) => {
    const result = handleWhatsAppWebhookGet({
      mode: typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : undefined,
      token: typeof req.query['hub.verify_token'] === 'string' ? req.query['hub.verify_token'] : undefined,
      challenge: typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : undefined,
    });
    res.set(result.headers).status(result.status).send(result.body);
  });
  app.post(
    '/api/webhooks/whatsapp',
    express.raw({ type: '*/*', limit: MAX_WEBHOOK_BODY_BYTES }),
    (req, res) => {
      const result = handleWhatsAppWebhookPost({
        rawBody: Buffer.isBuffer(req.body) ? req.body : undefined,
        signatureHeader: req.header('x-hub-signature-256'),
        aiGenerator: noopAi,
      });
      res.set(result.headers).status(result.status).send(result.body);
    }
  );
  app.all('/api/webhooks/whatsapp', (_req, res) => {
    const result = handleWhatsAppWebhookMethodNotAllowed();
    res.set(result.headers).status(result.status).send(result.body);
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}/api/webhooks/whatsapp`;

  setEmergencyStop(true);
  try {
    await withWhatsAppEnv({ WHATSAPP_VERIFY_TOKEN: verifyToken, META_APP_SECRET: secret }, async () => {
      // GET valid challenge
      const okGet = await fetch(
        `${baseUrl}?hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=challenge_tcp_ok`
      );
      assert.equal(okGet.status, 200);
      assert.equal(await okGet.text(), 'challenge_tcp_ok');

      // GET wrong token
      const badGet = await fetch(
        `${baseUrl}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=challenge_tcp_ok`
      );
      assert.equal(badGet.status, 403);

      // POST invalid signature with malformed JSON still returns 401 (not 400)
      const badPost = await fetch(baseUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': 'sha256=' + 'a'.repeat(64),
        },
        body: '{invalid_json',
      });
      assert.equal(badPost.status, 401);

      // POST valid raw body signature
      const tcpWamid = `wamid.tcp_${Date.now()}`;
      const rawJson = `{\n  "object": "whatsapp_business_account",\n  "entry": [{"changes":[{"value":{"messages":[{"id":"${tcpWamid}","from":"919800001234","type":"text","text":{"body":"Need app quote"}}]}}]}]\n}`;
      const okPost = await fetch(baseUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'x-hub-signature-256': signPayload(rawJson, secret),
        },
        body: rawJson,
      });
      assert.equal(okPost.status, 200);
      const okJson = (await okPost.json()) as { received: boolean; enqueued: number };
      assert.equal(okJson.received, true);
      assert.equal(okJson.enqueued, 1);

      // PUT -> 405
      const putRes = await fetch(baseUrl, { method: 'PUT' });
      assert.equal(putRes.status, 405);
    });
  } finally {
    setEmergencyStop(false);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
