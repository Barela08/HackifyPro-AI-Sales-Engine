import type { LeadStatus } from '../../src/lib/types.js';
import type { AIAutonomousGenerator } from '../../src/lib/whatsappCloud.js';
import {
  handleWhatsAppWebhookDiagnostic,
  handleWhatsAppWebhookGet,
  handleWhatsAppWebhookMethodNotAllowed,
  handleWhatsAppWebhookPost,
  MAX_WEBHOOK_BODY_BYTES,
  resolveRequestId,
  type WebhookHttpResponse,
} from '../../src/lib/whatsappWebhookHandler.js';

const ALLOWED_STAGES = new Set<LeadStatus>([
  'New',
  'Engaged',
  'Qualified',
  'Interested',
  'Demo Requested',
  'Proposal Required',
  'Proposal Sent',
  'Negotiation',
  'Won',
  'Lost',
  'Do Not Contact',
]);

async function callServerlessAI(systemInstruction: string, userPrompt: string): Promise<string> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    // Lazy dynamic import so GET verification & non-AI requests never load heavy SDKs at cold start
    const { GoogleGenAI, Type } = await import('@google/genai');
    const ai = new GoogleGenAI({
      apiKey: geminiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });
    const schema = {
      type: Type.OBJECT,
      properties: {
        reply: { type: Type.STRING },
        intent: { type: Type.STRING },
        confidence: { type: Type.NUMBER },
        needsHumanHandoff: { type: Type.BOOLEAN },
        handoffReason: { type: Type.STRING },
        optOutTriggered: { type: Type.BOOLEAN },
        salesStage: { type: Type.STRING },
        aiSummary: { type: Type.STRING },
        customerName: { type: Type.STRING },
        businessName: { type: Type.STRING },
        city: { type: Type.STRING },
        projectType: { type: Type.STRING },
        requirements: { type: Type.STRING },
        budgetRange: { type: Type.STRING },
        timeline: { type: Type.STRING },
        contactPreference: { type: Type.STRING },
      },
      required: ['reply', 'intent', 'confidence', 'needsHumanHandoff', 'optOutTriggered', 'salesStage', 'aiSummary'],
    };
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: userPrompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: schema,
      },
    });
    return (response.text ?? '').trim();
  }

  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (openaiKey) {
    const baseUrl = (process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/$/, '');
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(20000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openaiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!resp.ok) {
      throw new Error(`OpenAI-compatible provider returned HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as { choices?: { message?: { content?: string } }[] };
    return data.choices?.[0]?.message?.content?.trim() || '';
  }

  throw new Error('No AI provider API key configured in server environment.');
}

const serverlessAiGenerator: AIAutonomousGenerator = async ({ systemInstruction, userPrompt }) => {
  const rawText = await callServerlessAI(systemInstruction, userPrompt);
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    parsed = {
      reply: rawText,
      intent: 'General enquiry',
      confidence: 0.72,
      needsHumanHandoff: false,
      optOutTriggered: false,
      salesStage: 'Engaged',
      aiSummary: rawText.slice(0, 220),
    };
  }

  const rawStage = String(parsed.salesStage || 'Engaged') as LeadStatus;
  return {
    reply: String(parsed.reply || ''),
    intent: String(parsed.intent || 'General enquiry'),
    confidence: typeof parsed.confidence === 'number' ? Math.max(0, Math.min(1, parsed.confidence)) : 0.75,
    needsHumanHandoff: Boolean(parsed.needsHumanHandoff),
    handoffReason: parsed.handoffReason ? String(parsed.handoffReason) : undefined,
    optOutTriggered: Boolean(parsed.optOutTriggered),
    salesStage: ALLOWED_STAGES.has(rawStage) ? rawStage : 'Engaged',
    aiSummary: String(parsed.aiSummary || ''),
    extractedFields: {
      customerName: parsed.customerName ? String(parsed.customerName) : undefined,
      businessName: parsed.businessName ? String(parsed.businessName) : undefined,
      city: parsed.city ? String(parsed.city) : undefined,
      projectType: parsed.projectType ? String(parsed.projectType) : undefined,
      requirements: parsed.requirements ? String(parsed.requirements) : undefined,
      budgetRange: parsed.budgetRange ? String(parsed.budgetRange) : undefined,
      timeline: parsed.timeline ? String(parsed.timeline) : undefined,
      contactPreference: parsed.contactPreference ? String(parsed.contactPreference) : undefined,
    },
  };
};

function toWebResponse(result: WebhookHttpResponse): Response {
  return new Response(result.body, {
    status: result.status,
    headers: result.headers,
  });
}

function internalErrorResponse(requestId: string, method: string, err: unknown): Response {
  console.error(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      component: 'whatsapp_webhook',
      level: 'error',
      requestId,
      method,
      statusCode: 500,
      event: 'unhandled_webhook_exception',
      message: err instanceof Error ? err.message.slice(0, 200) : 'Unexpected server error',
    })
  );
  return new Response(
    JSON.stringify({ error: 'Internal server error processing webhook.', requestId }),
    {
      status: 500,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'X-Request-Id': requestId,
      },
    }
  );
}

async function readRawBodyWithLimit(request: Request, maxBytes: number): Promise<{ buf?: Buffer; tooLarge?: boolean }> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { tooLarge: true };
    }
  }

  const arrayBuffer = await request.arrayBuffer();
  const buf = Buffer.from(arrayBuffer);
  if (buf.byteLength > maxBytes) {
    return { tooLarge: true };
  }
  return { buf };
}

export async function GET(request: Request): Promise<Response> {
  const requestId = resolveRequestId(request.headers.get('x-request-id'));
  try {
    const url = new URL(request.url);
    const hasHubParams =
      url.searchParams.has('hub.mode') ||
      url.searchParams.has('hub.verify_token') ||
      url.searchParams.has('hub.challenge');
    if (!hasHubParams && url.searchParams.get('diagnostic') === '1') {
      return toWebResponse(handleWhatsAppWebhookDiagnostic(requestId));
    }
    const result = handleWhatsAppWebhookGet({
      mode: url.searchParams.get('hub.mode') ?? undefined,
      token: url.searchParams.get('hub.verify_token') ?? undefined,
      challenge: url.searchParams.get('hub.challenge') ?? undefined,
      requestId,
    });
    return toWebResponse(result);
  } catch (err) {
    return internalErrorResponse(requestId, 'GET', err);
  }
}

export async function POST(request: Request): Promise<Response> {
  const requestId = resolveRequestId(request.headers.get('x-request-id'));
  try {
    const { buf, tooLarge } = await readRawBodyWithLimit(request, MAX_WEBHOOK_BODY_BYTES);
    if (tooLarge) {
      return toWebResponse(
        await handleWhatsAppWebhookPost({
          bodyTooLarge: true,
          signatureHeader: request.headers.get('x-hub-signature-256') ?? undefined,
          aiGenerator: serverlessAiGenerator,
          requestId,
        })
      );
    }

    const result = await handleWhatsAppWebhookPost({
      rawBody: buf,
      signatureHeader: request.headers.get('x-hub-signature-256') ?? undefined,
      aiGenerator: serverlessAiGenerator,
      requestId,
    });
    return toWebResponse(result);
  } catch (err) {
    return internalErrorResponse(requestId, 'POST', err);
  }
}

export async function PUT(request?: Request): Promise<Response> {
  return toWebResponse(handleWhatsAppWebhookMethodNotAllowed(request?.headers.get('x-request-id')));
}

export async function PATCH(request?: Request): Promise<Response> {
  return toWebResponse(handleWhatsAppWebhookMethodNotAllowed(request?.headers.get('x-request-id')));
}

export async function DELETE(request?: Request): Promise<Response> {
  return toWebResponse(handleWhatsAppWebhookMethodNotAllowed(request?.headers.get('x-request-id')));
}

export async function OPTIONS(request?: Request): Promise<Response> {
  return toWebResponse(handleWhatsAppWebhookMethodNotAllowed(request?.headers.get('x-request-id')));
}
