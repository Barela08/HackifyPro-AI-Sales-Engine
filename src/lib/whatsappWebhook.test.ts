import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import express from 'express';
import { GET, POST, PUT, DELETE } from '../../api/webhooks/whatsapp.js';
import {
  getWebhookMonitoringState,
  handleWhatsAppWebhookGet,
  handleWhatsAppWebhookMethodNotAllowed,
  handleWhatsAppWebhookPost,
  MAX_WEBHOOK_BODY_BYTES,
  resetWebhookMonitoringState,
  type WebhookPersistenceAdapter,
} from './whatsappWebhookHandler.js';
import {
  getWhatsAppWorkspaceSnapshot,
  setEmergencyStop,
  type AIAutonomousGenerator,
} from './whatsappCloud.js';

function signPayload(rawBody: string | Buffer, secret: string): string {
  const buf = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  return 'sha256=' + crypto.createHmac('sha256', secret).update(buf).digest('hex');
}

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

test('1. Valid Meta GET verification returns exact hub.challenge as plain text with correlation ID', async () => {
  await withWhatsAppEnv({ WHATSAPP_VERIFY_TOKEN: 'verify_secret_token_2026' }, async () => {
    const req = new Request(
      'https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify_secret_token_2026&hub.challenge=987654321',
      { method: 'GET', headers: { 'x-request-id': 'req_get_valid_01' } }
    );
    const res = await GET(req);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /^text\/plain/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-request-id'), 'req_get_valid_01');
    assert.equal(await res.text(), '987654321');
  });
});

test('1b. WHATSAPP_VERIFY_TOKEN takes precedence over stale legacy WHATSAPP_WEBHOOK_VERIFY_TOKEN and handles accidental whitespace', async () => {
  await withWhatsAppEnv(
    {
      WHATSAPP_VERIFY_TOKEN: '  new_primary_token_2026\n',
      WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'stale_legacy_token_old',
    },
    async () => {
      // Matches primary token even with accidental trailing newline in env and spaces in query
      const okRes = await GET(
        new Request(
          'https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=%20new_primary_token_2026%20&hub.challenge=chal_ws_1'
        )
      );
      assert.equal(okRes.status, 200);
      assert.equal(await okRes.text(), 'chal_ws_1');

      // Stale legacy token is rejected when WHATSAPP_VERIFY_TOKEN is set
      const staleRes = await GET(
        new Request(
          'https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=stale_legacy_token_old&hub.challenge=chal_ws_1'
        )
      );
      assert.equal(staleRes.status, 403);
      const staleBody = await staleRes.text();
      assert.ok(!staleBody.includes('new_primary_token_2026'));
      assert.ok(!staleBody.includes('stale_legacy_token_old'));
      const parsed = JSON.parse(staleBody) as {
        error: string;
        diagnostic: { verifyTokenConfigured: boolean; activeVerifyTokenSource: string };
      };
      assert.equal(parsed.diagnostic.verifyTokenConfigured, true);
      assert.equal(parsed.diagnostic.activeVerifyTokenSource, 'WHATSAPP_VERIFY_TOKEN');
    }
  );

  // Explicit legacy fallback works when WHATSAPP_VERIFY_TOKEN is unset
  await withWhatsAppEnv({ WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'legacy_only_token' }, async () => {
    const legacyRes = await GET(
      new Request(
        'https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=legacy_only_token&hub.challenge=chal_legacy_2'
      )
    );
    assert.equal(legacyRes.status, 200);
    assert.equal(await legacyRes.text(), 'chal_legacy_2');
  });
});

test('1c. Safe diagnostic (?diagnostic=1) reports config status without ever exposing token values', async () => {
  await withWhatsAppEnv(
    { WHATSAPP_VERIFY_TOKEN: 'super_secret_never_leak_999', META_APP_SECRET: 'super_app_secret_888' },
    async () => {
      const diagRes = await GET(
        new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?diagnostic=1')
      );
      assert.equal(diagRes.status, 200);
      const rawText = await diagRes.text();
      assert.ok(!rawText.includes('super_secret_never_leak_999'));
      assert.ok(!rawText.includes('super_app_secret_888'));
      const json = JSON.parse(rawText) as {
        verifyTokenConfigured: boolean;
        primaryVerifyTokenSet: boolean;
        legacyVerifyTokenSet: boolean;
        activeVerifyTokenSource: string;
        appSecretConfigured: boolean;
        status: string;
      };
      assert.equal(json.verifyTokenConfigured, true);
      assert.equal(json.primaryVerifyTokenSet, true);
      assert.equal(json.legacyVerifyTokenSet, false);
      assert.equal(json.activeVerifyTokenSource, 'WHATSAPP_VERIFY_TOKEN');
      assert.equal(json.appSecretConfigured, true);
      assert.equal(json.status, 'configured');
    }
  );

  await withWhatsAppEnv({}, async () => {
    const unconfRes = await GET(
      new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?diagnostic=1')
    );
    assert.equal(unconfRes.status, 200);
    const json = (await unconfRes.json()) as {
      verifyTokenConfigured: boolean;
      activeVerifyTokenSource: string;
      status: string;
    };
    assert.equal(json.verifyTokenConfigured, false);
    assert.equal(json.activeVerifyTokenSource, 'NONE');
    assert.equal(json.status, 'incomplete');
  });
});

test('2 & 3. GET verification rejects invalid token with 403 and missing/malformed params with 400', async () => {
  await withWhatsAppEnv({ WHATSAPP_VERIFY_TOKEN: 'verify_secret_token_2026' }, async () => {
    // Invalid verification token -> 403
    const badToken = await GET(
      new Request(
        'https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong_token&hub.challenge=111'
      )
    );
    assert.equal(badToken.status, 403);

    // Whitespace-only hub.verify_token -> 400
    const blankToken = await GET(
      new Request(
        'https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=%20%20%20&hub.challenge=111'
      )
    );
    assert.equal(blankToken.status, 400);

    // Missing all verification parameters -> 400
    const missingAll = await GET(
      new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp')
    );
    assert.equal(missingAll.status, 400);

    // Missing hub.challenge -> 400
    const missingChallenge = await GET(
      new Request(
        'https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify_secret_token_2026'
      )
    );
    assert.equal(missingChallenge.status, 400);

    // Invalid hub.mode -> 400
    const badMode = await GET(
      new Request(
        'https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?hub.mode=unsubscribe&hub.verify_token=verify_secret_token_2026&hub.challenge=111'
      )
    );
    assert.equal(badMode.status, 400);
  });
});

test('4, 5 & 6. POST validates X-Hub-Signature-256 against exact raw body and rejects malformed payloads', async () => {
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

    // Tampered body with original signature -> 401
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
    const validJson = (await valid.json()) as { received: boolean; enqueued: number; requestId: string };
    assert.equal(validJson.received, true);
    assert.equal(validJson.enqueued, 0);
    assert.ok(validJson.requestId);

    // Signed malformed JSON -> 400 (signature checked before JSON.parse)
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

    // Invalid payload structure (entry is not an array) -> 400
    const invalidStructureRaw = JSON.stringify({ object: 'whatsapp_business_account', entry: 'not-an-array' });
    const invalidStructureRes = await POST(
      new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signPayload(invalidStructureRaw, secret),
        },
        body: invalidStructureRaw,
      })
    );
    assert.equal(invalidStructureRes.status, 400);

    // Invalid payload structure (changes is not an array) -> 400
    const invalidChangesRaw = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: '1', changes: 'bad' }],
    });
    const invalidChangesRes = await POST(
      new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signPayload(invalidChangesRaw, secret),
        },
        body: invalidChangesRaw,
      })
    );
    assert.equal(invalidChangesRes.status, 400);
  });
});

test('7, 8, 9, 10 & 11. Incoming text, unsupported message types, delivered/read statuses, and duplicate idempotency', async () => {
  const secret = 'meta_app_secret_events_123';
  const textWamid = `wamid.text_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const stickerWamid = `wamid.sticker_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const failedWamid = `wamid.failed_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  setEmergencyStop(true);
  try {
    await withWhatsAppEnv({ META_APP_SECRET: secret }, async () => {
      // 7. Incoming text message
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
                        id: textWamid,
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

      // 11. Duplicate webhook event -> idempotently skipped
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

      // 8. Incoming unsupported message type (sticker) handled safely
      const unsupportedRaw = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba_test_1',
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  messages: [
                    {
                      from: '919822001122',
                      id: stickerWamid,
                      timestamp: String(Math.floor(Date.now() / 1000)),
                      type: 'sticker',
                      sticker: { id: 'stk_001', mime_type: 'image/webp' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
      const unsupportedRes = await POST(
        new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': signPayload(unsupportedRaw, secret),
          },
          body: unsupportedRaw,
        })
      );
      assert.equal(unsupportedRes.status, 200);
      const unsupportedJson = (await unsupportedRes.json()) as { received: boolean; enqueued: number };
      assert.equal(unsupportedJson.received, true);
      assert.equal(unsupportedJson.enqueued, 1);

      // 9. Delivery & failed status update
      const deliveredRaw = JSON.stringify({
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
                      id: textWamid,
                      status: 'delivered',
                      timestamp: String(Math.floor(Date.now() / 1000)),
                      recipient_id: '919822001122',
                    },
                    {
                      id: failedWamid,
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
      const deliveredRes = await POST(
        new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': signPayload(deliveredRaw, secret),
          },
          body: deliveredRaw,
        })
      );
      assert.equal(deliveredRes.status, 200);
      const deliveredJson = (await deliveredRes.json()) as {
        statusesReceived: number;
        statusesUpdated: number;
      };
      assert.equal(deliveredJson.statusesReceived, 2);
      assert.equal(deliveredJson.statusesUpdated, 1);

      let snap = getWhatsAppWorkspaceSnapshot();
      let conv = snap.conversations.find((c) => c.phone === '919822001122');
      assert.equal(conv?.messages.find((m) => m.wamid === textWamid)?.status, 'delivered');
      assert.equal(conv?.messages.find((m) => m.wamid === stickerWamid)?.body, '[sticker message received]');

      // 10. Read status update
      const readRaw = JSON.stringify({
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
                      id: textWamid,
                      status: 'read',
                      timestamp: String(Math.floor(Date.now() / 1000)),
                      recipient_id: '919822001122',
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
      const readRes = await POST(
        new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': signPayload(readRaw, secret),
          },
          body: readRaw,
        })
      );
      assert.equal(readRes.status, 200);
      const readJson = (await readRes.json()) as { statusesReceived: number; statusesUpdated: number };
      assert.equal(readJson.statusesReceived, 1);
      assert.equal(readJson.statusesUpdated, 1);

      snap = getWhatsAppWorkspaceSnapshot();
      conv = snap.conversations.find((c) => c.phone === '919822001122');
      assert.equal(conv?.messages.find((m) => m.wamid === textWamid)?.status, 'read');

      // Non-WhatsApp object type acknowledged and ignored safely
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

test('12. Firebase / persistence unavailable returns 503 (never fake 200) and triggers repeated-failure monitoring', async () => {
  const secret = 'meta_secret_firebase_down';
  const rawBody = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [] }), 'utf8');
  const sig = signPayload(rawBody, secret);

  const failingAdapter: WebhookPersistenceAdapter = {
    persistWebhookEvent: async () => {
      throw new Error('Firebase Firestore unavailable: DEADLINE_EXCEEDED');
    },
  };

  resetWebhookMonitoringState();
  await withWhatsAppEnv({ META_APP_SECRET: secret }, async () => {
    for (let i = 1; i <= 5; i++) {
      const res = await handleWhatsAppWebhookPost({
        rawBody,
        signatureHeader: sig,
        aiGenerator: noopAi,
        persistenceAdapter: failingAdapter,
        requestId: `req_fb_down_${i}`,
      });
      assert.equal(res.status, 503);
      assert.equal(res.requestId, `req_fb_down_${i}`);
      const parsed = JSON.parse(res.body) as { error?: string; requestId?: string };
      assert.match(parsed.error || '', /unavailable/i);
      assert.equal(parsed.requestId, `req_fb_down_${i}`);
    }

    const mon = getWebhookMonitoringState();
    assert.equal(mon.consecutiveFailures, 5);
    assert.equal(mon.alertActive, true);
  });
  resetWebhookMonitoringState();
});

test('13. Missing server environment variables return 503 on GET and POST', async () => {
  await withWhatsAppEnv({}, async () => {
    const getRes = await GET(
      new Request(
        'https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=tok&hub.challenge=123'
      )
    );
    assert.equal(getRes.status, 503);
    const getJson = (await getRes.json()) as { error?: string };
    assert.match(getJson.error || '', /WHATSAPP_VERIFY_TOKEN/);

    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
    const postRes = await POST(
      new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signPayload(raw, 'any_secret'),
        },
        body: raw,
      })
    );
    assert.equal(postRes.status, 503);
    const postJson = (await postRes.json()) as { error?: string };
    assert.match(postJson.error || '', /META_APP_SECRET/);
  });
});

test('14. Compiled Vercel Serverless Function executes cleanly in pure Node.js ESM (no ERR_MODULE_NOT_FOUND)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hackifypro-vercel-esm-'));
  try {
    const tscBin = path.resolve(process.cwd(), 'node_modules/.bin/tsc');
    execFileSync(
      tscBin,
      [
        '--ignoreConfig',
        '--outDir',
        tmpDir,
        '--module',
        'ESNext',
        '--moduleResolution',
        'bundler',
        '--target',
        'ES2022',
        '--skipLibCheck',
        '--esModuleInterop',
        'api/webhooks/whatsapp.ts',
      ],
      { cwd: process.cwd(), stdio: 'pipe' }
    );
    fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({ type: 'module' }));
    fs.symlinkSync(
      path.resolve(process.cwd(), 'node_modules'),
      path.join(tmpDir, 'node_modules'),
      'dir'
    );

    const compiledPath = path.join(tmpDir, 'api/webhooks/whatsapp.js');
    const output = execFileSync(
      process.execPath,
      [
        '-e',
        `
        import(${JSON.stringify(compiledPath)}).then(async (mod) => {
          const r1 = await mod.GET(new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=esm_tok&hub.challenge=esm_ok_77'));
          const t1 = await r1.text();
          const r2 = await mod.GET(new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=bad&hub.challenge=esm_ok_77'));
          const r3 = await mod.POST(new Request('https://hackifyproaiengine.nileshbarela.site/api/webhooks/whatsapp', { method: 'POST', body: '{}' }));
          console.log(JSON.stringify({ s1: r1.status, t1, s2: r2.status, s3: r3.status }));
        }).catch((err) => { console.error(err); process.exit(1); });
        `,
      ],
      {
        env: {
          ...process.env,
          VERCEL: '1',
          WHATSAPP_VERIFY_TOKEN: 'esm_tok',
          META_APP_SECRET: 'esm_secret',
        },
        encoding: 'utf8',
      }
    );

    const lines = output.trim().split('\n');
    const result = JSON.parse(lines[lines.length - 1]) as {
      s1: number;
      t1: string;
      s2: number;
      s3: number;
    };
    assert.equal(result.s1, 200);
    assert.equal(result.t1, 'esm_ok_77');
    assert.equal(result.s2, 403);
    assert.equal(result.s3, 401);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('15. Unsupported HTTP methods return 405 and Express TCP route handles GET/POST/PUT end-to-end', async () => {
  const putRes = await PUT();
  assert.equal(putRes.status, 405);
  assert.equal(putRes.headers.get('allow'), 'GET, POST');

  const delRes = await DELETE();
  assert.equal(delRes.status, 405);
  assert.equal(delRes.headers.get('allow'), 'GET, POST');

  const secret = 'express_meta_secret_777';
  const verifyToken = 'express_verify_token_777';

  const app = express();
  app.get('/api/webhooks/whatsapp', (req, res) => {
    const result = handleWhatsAppWebhookGet({
      mode: typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : undefined,
      token: typeof req.query['hub.verify_token'] === 'string' ? req.query['hub.verify_token'] : undefined,
      challenge: typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : undefined,
      requestId: req.header('x-request-id'),
    });
    res.set(result.headers).status(result.status).send(result.body);
  });
  app.post(
    '/api/webhooks/whatsapp',
    express.raw({ type: '*/*', limit: MAX_WEBHOOK_BODY_BYTES }),
    async (req, res) => {
      const result = await handleWhatsAppWebhookPost({
        rawBody: Buffer.isBuffer(req.body) ? req.body : undefined,
        signatureHeader: req.header('x-hub-signature-256'),
        aiGenerator: noopAi,
        requestId: req.header('x-request-id'),
      });
      res.set(result.headers).status(result.status).send(result.body);
    }
  );
  app.all('/api/webhooks/whatsapp', (req, res) => {
    const result = handleWhatsAppWebhookMethodNotAllowed(req.header('x-request-id'));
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
      const okGet = await fetch(
        `${baseUrl}?hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=challenge_tcp_ok`
      );
      assert.equal(okGet.status, 200);
      assert.equal(await okGet.text(), 'challenge_tcp_ok');

      const badGet = await fetch(
        `${baseUrl}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=challenge_tcp_ok`
      );
      assert.equal(badGet.status, 403);

      const badPost = await fetch(baseUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': 'sha256=' + 'a'.repeat(64),
        },
        body: '{invalid_json',
      });
      assert.equal(badPost.status, 401);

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

      const putTcp = await fetch(baseUrl, { method: 'PUT' });
      assert.equal(putTcp.status, 405);
    });
  } finally {
    setEmergencyStop(false);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
