import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import dns from 'node:dns/promises';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import * as cheerio from 'cheerio';
import { GoogleGenAI, Type } from '@google/genai';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { createServer as createViteServer } from 'vite';
import { isBlockedIp, validatePublicAuditUrl } from './src/lib/ssrf';
import {
  buildResearcherSystemInstruction,
  buildSalesBrainSystemInstruction,
  detectCustomerObjection,
  RELATIONSHIP_SALES_STAGES,
} from './src/lib/salesBrain';
import { clampString } from './src/lib/validation';
import {
  classifyWebsiteStatus,
  doesUrlMatchBusinessIdentity,
  extractDomainHost,
  isThirdPartyDirectoryOrSocialUrl,
} from './src/lib/websiteVerification';
import { buildDedupKey } from './src/lib/dedup';
import {
  getTavilyStatus,
  isTavilyConfigured,
  TAVILY_NOT_CONFIGURED_MESSAGE,
  tavilyCrawl,
  tavilyExtract,
  tavilySearch,
  testTavilyConnection,
} from './src/lib/tavilyServer';
import type { ContactEligibility, LeadStatus, VerificationState, WebsiteClassification } from './src/lib/types';
import {
  checkWhatsAppConnectionHealth,
  createAndExecuteOutboundCampaign,
  fetchApprovedTemplates,
  getWhatsAppConfigStatus,
  getWhatsAppWorkspaceSnapshot,
  prepareBulkCampaignBatch,
  retryDeadLetterJob,
  sendHumanWhatsAppMedia,
  sendHumanWhatsAppReply,
  sendHumanWhatsAppTemplate,
  setCampaignPaused,
  setConversationAiMode,
  setEmergencyStop,
  setGlobalAiEnabled,
  syncApprovedKnowledgeToServer,
  startOrResumeBulkCampaign,
  type AIAutonomousGenerator,
} from './src/lib/whatsappCloud';
import {
  getWebhookMonitoringState,
  handleWhatsAppWebhookDiagnostic,
  handleWhatsAppWebhookGet,
  handleWhatsAppWebhookMethodNotAllowed,
  handleWhatsAppWebhookPost,
  MAX_WEBHOOK_BODY_BYTES,
  resolveRequestId,
} from './src/lib/whatsappWebhookHandler';
import {
  expandCoverageJob,
  getCoverageJob,
  getGoogleMapsApiKey,
  getPlaceDetailsNew,
  listCoverageJobs,
  resumeCoverageJob,
  retryFailedCoverageTasks,
  searchTextNew,
  startCoverageJob,
  testGoogleMapsConnection,
} from './src/lib/googlePlaces';
import {
  authenticateQrDevice,
  buildOfficialWaMeLink,
  completeQrPairing,
  disconnectQrDevice,
  getQrMessagingOverview,
  isServerAdmin,
  issueQrPairingToken,
  parsePastedConversation,
  recordQrSecurityEvent,
  removeQrDevice,
  revokeQrDevice,
  rotateQrDeviceToken,
  setQrEmergencyDisable,
  syncServerAdminRoles,
  verifySameOriginRequest,
} from './src/lib/qrMessaging';
import { OfficialWhatsAppAdapter } from './src/lib/officialWhatsAppAdapter';
import { attachSelfHostedChatWsServer } from './src/lib/chatWsHub';
import {
  blockChatIdentifier,
  checkScopedRateLimit,
  createOrGetConversation,
  deleteAutomationRule,
  deleteChatMessage,
  getAdminMessagingControls,
  getConversationMessages,
  getSelfHostedChatSnapshot,
  listAutomations,
  listSelfHostedConversations,
  markChatNotificationRead,
  markConversationRead,
  postSelfHostedMessage,
  processAutonomousSelfHostedReply,
  reportChatMessage,
  resolveChatAttachmentFile,
  setChatEmergencyStopState,
  syncChatKnowledgeCache,
  unblockChatIdentifier,
  updateAdminMessagingControls,
  updateConversationControls,
  upsertAutomationRule,
  validateAndSaveChatAttachment,
  type ChatAiGenerator,
} from './src/lib/selfHostedChat';
import { getKapsoPublicStatus } from './src/lib/kapsoClient';
import {
  approveHybridSuggestion,
  controlKapsoBulkOutreach,
  executeKapsoFollowup,
  getKapsoWorkspaceSnapshot,
  handleKapsoWebhookGet,
  handleKapsoWebhookMethodNotAllowed,
  handleKapsoWebhookPost,
  prepareKapsoBulkOutreach,
  refreshKapsoConnectionStatus,
  registerKapsoWebhookEndpoint,
  rejectHybridSuggestion,
  retryKapsoDeadLetterJob,
  scheduleKapsoFollowup,
  sendManualKapsoMedia,
  sendManualKapsoReply,
  sendManualKapsoTemplate,
  setKapsoBroadcaster,
  setKapsoContactBlockOrOptOut,
  setKapsoEmergencyStop,
  syncApprovedKnowledgeToKapso,
  syncKapsoTemplatesFromApi,
  updateKapsoConversationControls,
  updateKapsoSettings,
} from './src/lib/kapsoAutomation';
import {
  buildSalespersonPitch,
  type SalesPitchLeadInput,
  type SalesPitchTone,
} from './src/lib/salesPitchBuilder';

const PORT = 3000;

// Load Firebase config safely for token verification (verifyIdToken requires no IAM)
const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = fs.existsSync(firebaseConfigPath)
  ? JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8'))
  : { projectId: process.env.FIREBASE_PROJECT_ID || '' };

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

// Shared Gemini SDK client (server-side only)
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface AuthedRequest extends Request {
  user?: {
    uid: string;
    email: string;
    emailVerified: boolean;
  };
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication token required.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication token missing.' });
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'Verified email address required.' });
      return;
    }
    req.user = {
      uid: decoded.uid,
      email: decoded.email || '',
      emailVerified: Boolean(decoded.email_verified),
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user || !isServerAdmin(req.user.email)) {
    res.status(403).json({
      error: 'Admin or Master Admin authorization required for messaging connection management.',
    });
    return;
  }
  next();
}

function requireCsrfGuard(req: Request, res: Response, next: NextFunction) {
  const check = verifySameOriginRequest({
    method: req.method,
    origin: req.header('origin'),
    referer: req.header('referer'),
    host: req.header('host'),
    requestedWith: req.header('x-requested-with'),
  });
  if (!check.ok) {
    res.status(403).json({ error: check.error || 'CSRF check failed.' });
    return;
  }
  next();
}

const serverMetrics = {
  startedAt: new Date().toISOString(),
  apiRequestsTotal: 0,
  rateLimitHits: 0,
  recentErrors: [] as { id: string; timestamp: string; component: string; message: string }[],
};

function recordServerError(component: string, message: string) {
  serverMetrics.recentErrors.unshift({
    id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    component,
    message: message.slice(0, 300),
  });
  if (serverMetrics.recentErrors.length > 30) {
    serverMetrics.recentErrors.pop();
  }
}

async function resolveAndCheckPublicDns(hostname: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records.length) {
      return { ok: false, error: 'DNS resolution returned no addresses.' };
    }
    for (const rec of records) {
      if (isBlockedIp(rec.address)) {
        return { ok: false, error: 'Destination resolves to a private, loopback, or restricted IP address.' };
      }
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Unable to resolve hostname via DNS.' };
  }
}

async function validateAndCheckDnsForUrl(rawUrl: string): Promise<{ valid: boolean; normalizedUrl?: string; error?: string }> {
  const validation = validatePublicAuditUrl(rawUrl);
  if (!validation.valid || !validation.normalizedUrl || !validation.hostname) {
    return { valid: false, error: validation.error || 'Invalid URL.' };
  }
  const dnsCheck = await resolveAndCheckPublicDns(validation.hostname);
  if (!dnsCheck.ok) {
    return { valid: false, error: dnsCheck.error };
  }
  return { valid: true, normalizedUrl: validation.normalizedUrl };
}

async function safePublicFetchHtml(rawUrl: string): Promise<{
  finalUrl: string;
  httpStatus: number;
  httpsEnabled: boolean;
  loadTimeMs: number;
  html: string;
}> {
  let currentUrl = rawUrl;
  const startTime = Date.now();

  for (let hop = 0; hop <= 3; hop++) {
    const validation = validatePublicAuditUrl(currentUrl);
    if (!validation.valid || !validation.normalizedUrl || !validation.hostname) {
      throw new Error(validation.error || 'Invalid URL.');
    }

    const dnsCheck = await resolveAndCheckPublicDns(validation.hostname);
    if (!dnsCheck.ok) {
      throw new Error(dnsCheck.error || 'Blocked network destination.');
    }

    const response = await fetch(validation.normalizedUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
      headers: {
        'User-Agent': 'HackifyPro-WebsiteAuditor/1.0 (+https://hackifypro.in)',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error('Redirect response missing Location header.');
      }
      currentUrl = new URL(location, validation.normalizedUrl).toString();
      continue;
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType && !contentType.includes('text/html') && !contentType.includes('text/plain') && !contentType.includes('application/xhtml+xml')) {
      throw new Error(`Unsupported content type for website audit: ${contentType.split(';')[0]}`);
    }

    const maxBytes = 1_500_000;
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel();
            break;
          }
          chunks.push(value);
        }
      }
    }
    const html = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
    return {
      finalUrl: validation.normalizedUrl,
      httpStatus: response.status,
      httpsEnabled: validation.normalizedUrl.startsWith('https://'),
      loadTimeMs: Date.now() - startTime,
      html,
    };
  }
  throw new Error('Too many HTTP redirects.');
}

async function inspectPublicHtmlSignals(targetUrl: string) {
  const fetched = await safePublicFetchHtml(targetUrl);
  const $ = cheerio.load(fetched.html);

  const pageTitle = $('title').first().text().trim().slice(0, 300);
  const metaDescription = ($('meta[name="description"]').attr('content') || '').trim().slice(0, 500);
  const viewportContent = ($('meta[name="viewport"]').attr('content') || '').trim();
  const hasH1 = $('h1').length > 0;
  const htmlLang = ($('html').attr('lang') || '').trim();
  const imgs = $('img');
  const imgsWithAlt = imgs.filter((_i, el) => Boolean(($(el).attr('alt') || '').trim())).length;
  const navLinksCount = $('nav a, header a').length;

  const bodyText = $('body').text().toLowerCase();
  const rawHrefs = $('a[href]')
    .map((_i, el) => ($(el).attr('href') || '').trim())
    .get();
  const allHrefs = rawHrefs.map((h) => h.toLowerCase());

  const hasTelOrMailOrWa = allHrefs.some(
    (h) => h.startsWith('tel:') || h.startsWith('mailto:') || h.includes('wa.me') || h.includes('whatsapp.com') || h.includes('contact')
  );
  const hasBookingSignal =
    /\b(book now|book appointment|book table|reserve|schedule|appointment)\b/.test(bodyText) ||
    allHrefs.some((h) => /(book|appointment|reserve|schedule)/.test(h));
  const hasFormOrEnquiry =
    $('form').length > 0 ||
    /\b(enquiry|inquiry|request quote|contact us|get a quote)\b/.test(bodyText);
  const hasProductPresentation =
    /\b(services|products|menu|pricing|packages|catalog|catalogue|solutions|courses|rooms)\b/.test(bodyText);

  const mobileViewport: VerificationState = viewportContent ? 'Verified present' : 'Verified absent';
  const contactSignals: VerificationState = hasTelOrMailOrWa ? 'Verified present' : 'Not detected';
  const bookingSignals: VerificationState = hasBookingSignal ? 'Verified present' : 'Not detected';
  const enquirySignals: VerificationState = hasFormOrEnquiry ? 'Verified present' : 'Not detected';
  const seoSignals: VerificationState = pageTitle && metaDescription && hasH1 ? 'Verified present' : pageTitle || hasH1 ? 'Not detected' : 'Verified absent';
  const accessibilitySignals: VerificationState =
    htmlLang && (imgs.length === 0 || imgsWithAlt >= Math.ceil(imgs.length / 2)) ? 'Verified present' : 'Not detected';
  const productPresentationSignals: VerificationState = hasProductPresentation ? 'Verified present' : 'Not detected';

  // Sample up to 4 internal links with SSRF check to detect broken links safely
  const baseHost = extractDomainHost(fetched.finalUrl);
  const internalLinks: string[] = [];
  for (const href of rawHrefs) {
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) continue;
    try {
      const resolved = new URL(href, fetched.finalUrl);
      if (resolved.hostname.replace(/^www\./, '').toLowerCase() === baseHost && !internalLinks.includes(resolved.toString())) {
        internalLinks.push(resolved.toString());
        if (internalLinks.length >= 4) break;
      }
    } catch {
      // ignore malformed href
    }
  }

  let brokenLinksCount = 0;
  for (const link of internalLinks) {
    try {
      const v = await validateAndCheckDnsForUrl(link);
      if (!v.valid || !v.normalizedUrl) continue;
      const r = await fetch(v.normalizedUrl, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(4000),
        headers: { 'User-Agent': 'HackifyPro-WebsiteAuditor/1.0' },
      });
      if (r.status >= 400 && r.status !== 405) {
        brokenLinksCount += 1;
      }
    } catch {
      brokenLinksCount += 1;
    }
  }

  const summaryParts = [
    `HTTP ${fetched.httpStatus} (${fetched.httpsEnabled ? 'HTTPS active' : 'No HTTPS'}) in ${fetched.loadTimeMs}ms.`,
    pageTitle ? `Title detected (${pageTitle.length} chars).` : 'Title tag missing.',
    metaDescription ? 'Meta description verified present.' : 'Meta description verified absent.',
    hasH1 ? 'Primary H1 heading detected.' : 'H1 heading not detected.',
    `Navigation links: ${navLinksCount}. Broken sampled links: ${brokenLinksCount}.`,
    `Mobile viewport: ${mobileViewport}. Contact: ${contactSignals}. Booking: ${bookingSignals}. Enquiry: ${enquirySignals}. SEO: ${seoSignals}. Accessibility: ${accessibilitySignals}.`,
  ];

  return {
    url: fetched.finalUrl,
    httpStatus: fetched.httpStatus,
    httpsEnabled: fetched.httpsEnabled,
    loadTimeMs: fetched.loadTimeMs,
    pageTitle,
    metaDescription,
    mobileViewport,
    contactSignals,
    bookingSignals,
    enquirySignals,
    seoSignals,
    accessibilitySignals,
    productPresentationSignals,
    brokenLinksCount,
    hasH1,
    navLinksCount,
    reportSummary: summaryParts.join(' '),
  };
}

async function callActiveAI(params: {
  provider?: string;
  model?: string;
  systemInstruction: string;
  userPrompt: string;
  jsonSchema?: Record<string, unknown>;
}): Promise<{ text: string; providerUsed: string; modelUsed: string }> {
  const provider = params.provider === 'OpenAI-Compatible' ? 'OpenAI-Compatible' : 'Gemini';

  if (provider === 'OpenAI-Compatible') {
    const openaiKey = process.env.OPENAI_API_KEY?.trim();
    const baseUrl = (process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/$/, '');
    if (!openaiKey) {
      throw Object.assign(new Error('OPENAI_API_KEY is not configured in server environment secrets.'), {
        code: 'NOT_CONFIGURED',
        missingCredential: 'OPENAI_API_KEY',
      });
    }
    const modelName = params.model?.trim() || 'gpt-4o-mini';
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(25000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openaiKey}`,
      },
      body: JSON.stringify({
        model: modelName,
        messages: [
          { role: 'system', content: params.systemInstruction },
          { role: 'user', content: params.userPrompt },
        ],
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`OpenAI-compatible provider returned ${resp.status}: ${errText.slice(0, 200)}`);
    }
    const data = (await resp.json()) as { choices?: { message?: { content?: string } }[] };
    return {
      text: data.choices?.[0]?.message?.content?.trim() || '',
      providerUsed: 'OpenAI-Compatible',
      modelUsed: modelName,
    };
  }

  const ai = getGeminiClient();
  if (!ai) {
    throw Object.assign(new Error('GEMINI_API_KEY is not configured in server secrets.'), {
      code: 'NOT_CONFIGURED',
      missingCredential: 'GEMINI_API_KEY',
    });
  }
  const allowedGeminiModels = new Set(['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
  const modelName = params.model && allowedGeminiModels.has(params.model) ? params.model : 'gemini-4-hydrogen';

  const config: Record<string, unknown> = {
    systemInstruction: params.systemInstruction,
  };
  if (params.jsonSchema) {
    config.responseMimeType = 'application/json';
    config.responseSchema = params.jsonSchema;
  }

  const response = await ai.models.generateContent({
    model: modelName,
    contents: params.userPrompt,
    config,
  });

  return {
    text: (response.text ?? '').trim(),
    providerUsed: 'Gemini',
    modelUsed: modelName,
  };
}

// Overpass category mapping covering all 16 business categories + legacy names
const OSM_CATEGORY_FILTERS: Record<string, string[]> = {
  'Restaurants and cafes': ['["amenity"="restaurant"]', '["amenity"="cafe"]'],
  Restaurants: ['["amenity"="restaurant"]'],
  Cafes: ['["amenity"="cafe"]'],
  Hotels: ['["tourism"="hotel"]', '["tourism"="guest_house"]'],
  'Hospitals and clinics': ['["amenity"="hospital"]', '["amenity"="clinic"]', '["amenity"="doctors"]', '["amenity"="dentist"]'],
  Clinics: ['["amenity"="clinic"]', '["amenity"="doctors"]', '["amenity"="dentist"]'],
  Hospitals: ['["amenity"="hospital"]'],
  'Salons and spas': ['["shop"="beauty"]', '["shop"="hairdresser"]'],
  Salons: ['["shop"="beauty"]', '["shop"="hairdresser"]'],
  'Gyms and fitness centres': ['["leisure"="fitness_centre"]', '["sport"="fitness"]'],
  Gyms: ['["leisure"="fitness_centre"]', '["sport"="fitness"]'],
  'Coaching classes': ['["amenity"="college"]', '["office"="educational_institution"]', '["amenity"="prep_school"]', '["amenity"="driving_school"]'],
  'Coaching institutes': ['["amenity"="college"]', '["office"="educational_institution"]', '["amenity"="prep_school"]'],
  'Schools and colleges': ['["amenity"="school"]', '["amenity"="college"]'],
  Schools: ['["amenity"="school"]'],
  'Real estate agencies': ['["office"="estate_agent"]'],
  'Travel agencies': ['["shop"="travel_agency"]'],
  'Car and bike rental businesses': ['["amenity"="car_rental"]', '["amenity"="bicycle_rental"]'],
  'Car rental businesses': ['["amenity"="car_rental"]'],
  'Repair and service centres': ['["shop"="car_repair"]', '["shop"="electronics"]', '["craft"="electronics_repair"]'],
  Manufacturers: ['["industrial"]', '["man_made"="works"]'],
  Wholesalers: ['["shop"="wholesale"]', '["office"="company"]'],
  'Retail shops': ['["shop"]'],
  'Local service providers': ['["craft"]', '["office"]', '["shop"="dry_cleaning"]'],
  'Other small and medium businesses': ['["shop"]', '["office"]'],
  'Driving schools': ['["amenity"="driving_school"]'],
};

const COUNTRY_CODES: Record<string, string> = {
  India: 'in',
  'United Arab Emirates': 'ae',
  Singapore: 'sg',
  'United Kingdom': 'gb',
  'United States': 'us',
  Australia: 'au',
};

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);

  const chatWsHub = attachSelfHostedChatWsServer({
    httpServer,
    verifyAgentToken: async (token: string) => {
      try {
        const decoded = await adminAuth.verifyIdToken(token);
        return {
          uid: decoded.uid,
          email: decoded.email || '',
          emailVerified: Boolean(decoded.email_verified),
        };
      } catch {
        return null;
      }
    },
  });

  setKapsoBroadcaster((eventType, payload) => {
    chatWsHub.broadcastToWorkspaceAndDevice({ type: eventType, ...payload });
  });

  app.use(
    helmet({
      frameguard: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", 'https://apis.google.com', 'https://*.firebaseapp.com'],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:', 'https://*.googleusercontent.com', 'https://*.ggpht.com'],
          connectSrc: [
            "'self'",
            'ws:',
            'wss:',
            'https://*.googleapis.com',
            'https://*.google.com',
            'https://*.firebaseio.com',
            'https://*.firebaseapp.com',
            'https://identitytoolkit.googleapis.com',
            'https://securetoken.googleapis.com',
            'wss://*.firebaseio.com',
          ],
          frameSrc: ["'self'", 'https://accounts.google.com', 'https://*.google.com', 'https://*.firebaseapp.com'],
          frameAncestors: ["'self'", 'https://aistudio.google.com', 'https://*.google.com', 'https://*.googleusercontent.com'],
        },
      },
    })
  );

  const jsonBodyParser = express.json({
    limit: '2mb',
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = buf;
    },
  });

  app.use((req, res, next) => {
    if ((req.path === '/api/webhooks/whatsapp' || req.path === '/api/webhooks/kapso') && req.method === 'POST') {
      next();
      return;
    }
    jsonBodyParser(req, res, next);
  });

  const generalApiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 90,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      serverMetrics.rateLimitHits += 1;
      res.status(429).json({ error: 'Rate limit exceeded. Please wait a minute before retrying.' });
    },
  });

  const heavyLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      serverMetrics.rateLimitHits += 1;
      res.status(429).json({ error: 'AI/Research rate limit reached. Progressive cooldown active.' });
    },
  });

  app.use('/api', (_req, _res, next) => {
    serverMetrics.apiRequestsTotal += 1;
    next();
  }, generalApiLimiter);

  // Public health endpoint (non-sensitive operational status only)
  app.get('/api/health', (_req, res) => {
    const tavily = getTavilyStatus();
    const waConfig = getWhatsAppConfigStatus();
    const gMaps = getGoogleMapsApiKey();
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      startedAt: serverMetrics.startedAt,
      apiRequestsTotal: serverMetrics.apiRequestsTotal,
      rateLimitHits: serverMetrics.rateLimitHits,
      recentErrors: serverMetrics.recentErrors,
      providers: {
        firebaseProjectConfigured: Boolean(firebaseConfig.projectId),
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
        openaiCompatibleConfigured: Boolean(process.env.OPENAI_API_KEY?.trim()),
        tavilyConfigured: tavily.configured,
        tavilyStatus: tavily.status,
        tavilyMessage: tavily.message,
        googlePlacesConfigured: Boolean(gMaps.key),
        googleMapsKeySource: gMaps.source,
        serperConfigured: Boolean(process.env.SERPER_API_KEY?.trim()),
        openStreetMapAvailable: true,
        whatsappConfigured: waConfig.configured,
        whatsappMissingVars: waConfig.missingVars,
        kapsoConfigured: getKapsoPublicStatus().configured,
        kapsoMissingVars: getKapsoPublicStatus().missingVars,
      },
      tavily,
      whatsapp: waConfig,
      kapso: getKapsoPublicStatus(),
      webhookMonitoring: getWebhookMonitoringState(),
    });
  });

  // Protected provider status endpoint
  app.get('/api/providers/status', requireAuth, (_req, res) => {
    const tavily = getTavilyStatus();
    const waConfig = getWhatsAppConfigStatus();
    const gMaps = getGoogleMapsApiKey();
    const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
    const openaiConfigured = Boolean(process.env.OPENAI_API_KEY?.trim());

    res.json({
      gemini: {
        configured: geminiConfigured,
        status: geminiConfigured ? 'CONNECTED' : 'NOT CONFIGURED',
        credentialEnv: 'GEMINI_API_KEY',
        supportedModels: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
      },
      openaiCompatible: {
        configured: openaiConfigured,
        status: openaiConfigured ? 'CONNECTED' : 'NOT CONFIGURED',
        credentialEnv: 'OPENAI_API_KEY',
        baseUrlConfigured: Boolean(process.env.OPENAI_BASE_URL?.trim()),
      },
      tavily: {
        ...tavily,
        providerHealth: tavily.status,
        credentialEnv: 'TAVILY_API_KEY',
      },
      whatsapp: {
        ...waConfig,
        providerHealth: waConfig.configured ? 'CONNECTED' : 'NOT CONFIGURED',
      },
      kapso: {
        ...getKapsoPublicStatus(),
        providerHealth: getKapsoPublicStatus().sendConfigured ? 'CONNECTED' : 'NOT CONFIGURED',
      },
      googleMaps: {
        configured: Boolean(gMaps.key),
        keySource: gMaps.source,
        status: gMaps.key ? 'CONNECTED' : 'NOT CONFIGURED',
        credentialEnv: 'GOOGLE_MAPS_API_KEY',
      },
      searchProviders: {
        openStreetMap: { configured: true, label: 'OpenStreetMap Nominatim + Overpass (Public Open Data)' },
        tavilyResearch: {
          configured: tavily.configured,
          status: tavily.status,
          message: tavily.message,
          credentialEnv: 'TAVILY_API_KEY',
        },
        googlePlaces: {
          configured: Boolean(gMaps.key),
          keySource: gMaps.source,
          credentialEnv: 'GOOGLE_MAPS_API_KEY',
        },
        serper: { configured: Boolean(process.env.SERPER_API_KEY?.trim()), credentialEnv: 'SERPER_API_KEY' },
      },
    });
  });

  // Real provider connection test (never simulates success)
  app.post('/api/providers/test', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    const provider = clampString(req.body?.provider, 40) || 'Gemini';
    const model = clampString(req.body?.model, 80);
    const start = Date.now();
    try {
      if (provider === 'Google Maps' || provider === 'Google Places') {
        const gRes = await testGoogleMapsConnection();
        if (gRes.status !== 'CONNECTED') {
          const httpCode =
            gRes.status === 'NOT CONFIGURED'
              ? 503
              : gRes.status === 'RATE LIMITED'
                ? 429
                : gRes.status === 'PERMISSION REQUIRED'
                  ? 403
                  : 502;
          res.status(httpCode).json({
            ok: false,
            configured: gRes.configured,
            providerStatus: gRes.status,
            missingCredential: gRes.configured ? undefined : 'GOOGLE_MAPS_API_KEY',
            error: gRes.message,
          });
          return;
        }
        res.json({
          ok: true,
          provider: 'Google Places API (New)',
          providerStatus: gRes.status,
          model: gRes.keySource,
          latencyMs: Date.now() - start,
          replyPreview: gRes.message,
        });
        return;
      }

      if (provider === 'Tavily') {
        const tavRes = await testTavilyConnection();
        res.json({
          ok: true,
          provider: 'Tavily',
          providerStatus: 'CONNECTED',
          model: 'tavily-search-basic',
          latencyMs: tavRes.latencyMs,
          replyPreview: tavRes.replyPreview,
        });
        return;
      }

      if (provider === 'WhatsApp') {
        const waHealth = await checkWhatsAppConnectionHealth();
        if (!waHealth.connected) {
          res.status(waHealth.configured ? 502 : 503).json({
            ok: false,
            configured: waHealth.configured,
            providerStatus: waHealth.providerStatus,
            missingCredential: waHealth.missingVars.join(', '),
            error: waHealth.error || 'WhatsApp Cloud API connection check failed.',
          });
          return;
        }
        res.json({
          ok: true,
          provider: 'WhatsApp Cloud API',
          providerStatus: waHealth.providerStatus,
          model: waHealth.verifiedName || waHealth.displayPhoneNumber || 'Graph API v21.0',
          latencyMs: Date.now() - start,
          replyPreview: `Connected: ${waHealth.displayPhoneNumber || ''} (${waHealth.verifiedName || 'Verified'})`,
        });
        return;
      }

      const result = await callActiveAI({
        provider,
        model,
        systemInstruction: 'Respond with exactly the word OK.',
        userPrompt: 'Connection check.',
      });
      res.json({
        ok: true,
        provider: result.providerUsed,
        providerStatus: 'CONNECTED',
        model: result.modelUsed,
        latencyMs: Date.now() - start,
        replyPreview: result.text.slice(0, 60),
      });
    } catch (err: unknown) {
      const e = err as Error & { code?: string; missingCredential?: string };
      recordServerError('Provider Connection Test', e.message);
      const statusCode = e.code === 'NOT_CONFIGURED' ? 503 : e.code === 'RATE_LIMITED' ? 429 : 502;
      res.status(statusCode).json({
        ok: false,
        configured: e.code !== 'NOT_CONFIGURED',
        providerStatus: e.code === 'NOT_CONFIGURED' ? 'NOT CONFIGURED' : e.code === 'RATE_LIMITED' ? 'RATE LIMITED' : 'ERROR',
        missingCredential: e.missingCredential,
        error: e.message,
      });
    }
  });

  // Official Tavily Search / Extract / Crawl endpoints (server-only key, rate-limited, cached)
  app.post('/api/tavily/search', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const query = clampString(req.body?.query, 400);
      const maxResults = Math.min(15, Math.max(1, Number(req.body?.maxResults) || 8));
      const searchDepth = req.body?.searchDepth === 'advanced' ? 'advanced' : 'basic';
      const includeAnswer = Boolean(req.body?.includeAnswer);
      const dailyLimit = Number(req.body?.dailyLimit) || undefined;
      const monthlyLimit = Number(req.body?.monthlyLimit) || undefined;

      const result = await tavilySearch({
        query,
        maxResults,
        searchDepth,
        includeAnswer,
        dailyLimit,
        monthlyLimit,
      });
      res.json(result);
    } catch (err: unknown) {
      const e = err as Error & { code?: string; missingCredential?: string };
      recordServerError('Tavily Search', e.message);
      const code = e.code === 'NOT_CONFIGURED' ? 503 : e.code === 'RATE_LIMITED' ? 429 : 502;
      res.status(code).json({
        configured: e.code !== 'NOT_CONFIGURED',
        missingCredential: e.missingCredential,
        error: e.message,
      });
    }
  });

  app.post('/api/tavily/extract', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const rawUrls = Array.isArray(req.body?.urls) ? req.body.urls : [];
      const validatedUrls: string[] = [];
      for (const u of rawUrls.slice(0, 5)) {
        const check = await validateAndCheckDnsForUrl(clampString(u, 400));
        if (check.valid && check.normalizedUrl) {
          validatedUrls.push(check.normalizedUrl);
        }
      }
      if (!validatedUrls.length) {
        res.status(400).json({ error: 'No valid public URLs provided for extraction.' });
        return;
      }
      const result = await tavilyExtract({
        urls: validatedUrls,
        extractDepth: req.body?.extractDepth === 'advanced' ? 'advanced' : 'basic',
      });
      res.json(result);
    } catch (err: unknown) {
      const e = err as Error & { code?: string; missingCredential?: string };
      recordServerError('Tavily Extract', e.message);
      const code = e.code === 'NOT_CONFIGURED' ? 503 : e.code === 'RATE_LIMITED' ? 429 : 502;
      res.status(code).json({
        configured: e.code !== 'NOT_CONFIGURED',
        missingCredential: e.missingCredential,
        error: e.message,
      });
    }
  });

  app.post('/api/tavily/crawl', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const rawUrl = clampString(req.body?.url, 400);
      const check = await validateAndCheckDnsForUrl(rawUrl);
      if (!check.valid || !check.normalizedUrl) {
        res.status(400).json({ error: check.error || 'Invalid public URL.' });
        return;
      }
      const result = await tavilyCrawl({
        url: check.normalizedUrl,
        instructions: clampString(req.body?.instructions, 300),
        limit: Math.min(5, Math.max(1, Number(req.body?.limit) || 3)),
      });
      res.json(result);
    } catch (err: unknown) {
      const e = err as Error & { code?: string; missingCredential?: string };
      recordServerError('Tavily Crawl', e.message);
      const code = e.code === 'NOT_CONFIGURED' ? 503 : e.code === 'RATE_LIMITED' ? 429 : 502;
      res.status(code).json({
        configured: e.code !== 'NOT_CONFIGURED',
        missingCredential: e.missingCredential,
        error: e.message,
      });
    }
  });

  // 8-Step Website Detection and Verification Engine
  app.post('/api/verify-website', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const businessName = clampString(req.body?.businessName, 180);
      const city = clampString(req.body?.city, 100);
      const state = clampString(req.body?.state, 100);
      const country = clampString(req.body?.country, 80) || 'India';
      const category = clampString(req.body?.category, 80);
      const knownWebsite = clampString(req.body?.knownWebsite, 400);

      if (!businessName || !city) {
        res.status(400).json({ error: 'businessName and city are required for website verification.' });
        return;
      }

      const sourcesChecked: string[] = [];
      const socialAndDirectoryLinks: string[] = [];
      let candidateUrl = knownWebsite && !isThirdPartyDirectoryOrSocialUrl(knownWebsite) ? knownWebsite : '';
      if (knownWebsite) {
        sourcesChecked.push('Directory / Business Listing URL');
        if (isThirdPartyDirectoryOrSocialUrl(knownWebsite)) {
          socialAndDirectoryLinks.push(knownWebsite);
        }
      }

      let searchSucceeded = false;
      let tavilyNotice: string | null = null;
      const evidenceSnippets: { title: string; url: string; content: string }[] = [];

      if (isTavilyConfigured()) {
        try {
          const searchQ = `"${businessName}" ${city} ${category || ''} official website`.trim();
          const tRes = await tavilySearch({
            query: searchQ,
            maxResults: 6,
            searchDepth: 'basic',
          });
          sourcesChecked.push('Tavily Multi-Source Web Search');
          searchSucceeded = true;

          for (const hit of tRes.results) {
            if (!hit.url) continue;
            evidenceSnippets.push({
              title: hit.title,
              url: hit.url,
              content: hit.content.slice(0, 400),
            });
            if (isThirdPartyDirectoryOrSocialUrl(hit.url)) {
              if (!socialAndDirectoryLinks.includes(hit.url)) {
                socialAndDirectoryLinks.push(hit.url);
              }
              sourcesChecked.push(`Profile (${extractDomainHost(hit.url)})`);
            } else if (!candidateUrl && doesUrlMatchBusinessIdentity(hit.url, businessName, hit.title)) {
              candidateUrl = hit.url;
              sourcesChecked.push(`Candidate Domain (${extractDomainHost(hit.url)})`);
            }
          }
        } catch (err: unknown) {
          tavilyNotice = err instanceof Error ? err.message : 'Tavily verification search failed.';
        }
      } else {
        tavilyNotice = TAVILY_NOT_CONFIGURED_MESSAGE;
      }

      // Probe candidate domain if one exists (and is not just a third-party directory)
      let probeAttempted = false;
      let probeOk = false;
      let identityMatched: boolean | undefined;
      let auditSignals: Awaited<ReturnType<typeof inspectPublicHtmlSignals>> | null = null;

      if (candidateUrl) {
        probeAttempted = true;
        try {
          auditSignals = await inspectPublicHtmlSignals(candidateUrl);
          probeOk = auditSignals.httpStatus < 400;
          identityMatched = doesUrlMatchBusinessIdentity(auditSignals.url, businessName, auditSignals.pageTitle);
          sourcesChecked.push('Direct SSRF-Safe Live HTTP/HTML Probe');
        } catch {
          probeOk = false;
          sourcesChecked.push('Direct Live HTTP Probe (Failed / Unreachable)');
        }
      }

      const uniqueSources = Array.from(new Set(sourcesChecked));
      const classificationResult = classifyWebsiteStatus({
        candidateUrl: candidateUrl || knownWebsite || undefined,
        businessName,
        sourcesCheckedCount: uniqueSources.length,
        searchSucceeded,
        probeAttempted,
        probeOk,
        httpStatus: auditSignals?.httpStatus,
        httpsEnabled: auditSignals?.httpsEnabled,
        loadTimeMs: auditSignals?.loadTimeMs,
        mobileViewport: auditSignals?.mobileViewport,
        enquirySignals: auditSignals?.enquirySignals,
        bookingSignals: auditSignals?.bookingSignals,
        seoSignals: auditSignals?.seoSignals,
        accessibilitySignals: auditSignals?.accessibilitySignals,
        brokenLinksCount: auditSignals?.brokenLinksCount,
        identityMatched,
      });

      res.json({
        businessName,
        city,
        state,
        country,
        classification: classificationResult.classification,
        confidenceScore: classificationResult.confidenceScore,
        confidenceLabel: classificationResult.confidenceLabel,
        reasons: classificationResult.reasons,
        officialWebsiteCandidate: candidateUrl || null,
        socialAndDirectoryLinks: socialAndDirectoryLinks.slice(0, 8),
        sourcesChecked: uniqueSources,
        auditSignals,
        evidenceSnippets: evidenceSnippets.slice(0, 5),
        tavilyNotice,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Website verification failed.';
      recordServerError('Website Verification Engine', msg);
      res.status(500).json({ error: msg });
    }
  });

  // AI Business Researcher — 10-question structured report strictly separating Verified Facts, AI Analysis, Assumptions
  app.post('/api/ai/research-report', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const businessName = clampString(req.body?.businessName, 180);
      const category = clampString(req.body?.category, 80);
      const location = clampString(req.body?.location, 180);
      const websiteClassification = clampString(req.body?.websiteClassification, 60) as WebsiteClassification;
      const websiteUrl = clampString(req.body?.websiteUrl, 300);
      const phone = clampString(req.body?.phone, 40);
      const email = clampString(req.body?.email, 200);
      const address = clampString(req.body?.address, 350);
      const auditSummary = clampString(req.body?.auditSummary, 1800);
      const tavilySnippets = clampString(req.body?.tavilySnippets, 2500);
      const approvedServicesContext = clampString(req.body?.approvedServicesContext, 3000);
      const provider = clampString(req.body?.provider, 40) || 'Gemini';
      const model = clampString(req.body?.model, 80) || 'gemini-4-hydrogen';

      if (!businessName || !location) {
        res.status(400).json({ error: 'businessName and location are required.' });
        return;
      }

      const systemInstruction = buildResearcherSystemInstruction(approvedServicesContext);
      const userPrompt = [
        `Business Name: ${businessName}`,
        `Category: ${category || 'Unknown'}`,
        `Location: ${location}`,
        `Website URL: ${websiteUrl || 'None detected'}`,
        `Website Classification: ${websiteClassification || 'WEBSITE STATUS UNCERTAIN'}`,
        `Public Phone: ${phone || 'Not listed'}`,
        `Public Email: ${email || 'Not listed'}`,
        `Public Address: ${address || 'Not listed'}`,
        `Audit / Probe Findings: ${auditSummary || 'No live website probe data available.'}`,
        `Tavily / Public Evidence Snippets:\n${tavilySnippets || 'None supplied.'}`,
        '',
        'Return a structured JSON research report answering all 10 required questions, strictly separating Verified Facts, AI Analysis, and Assumptions / Needs Human Verification. Never invent revenue, owner names, customer counts, or unverified contacts.',
      ].join('\n');

      const jsonSchema = {
        type: Type.OBJECT,
        properties: {
          whatBusinessDoes: { type: Type.STRING },
          customersServed: { type: Type.STRING },
          servicesOffered: { type: Type.STRING },
          hasOfficialWebsite: { type: Type.STRING },
          websiteEvidence: { type: Type.STRING },
          visibleDigitalProblems: { type: Type.STRING },
          hackifyProOpportunity: { type: Type.STRING },
          recommendedService: { type: Type.STRING },
          relevantFirstConversation: { type: Type.STRING },
          needsHumanVerification: { type: Type.STRING },
          verifiedFacts: { type: Type.STRING },
          aiAnalysis: { type: Type.STRING },
          assumptions: { type: Type.STRING },
        },
        required: [
          'whatBusinessDoes',
          'customersServed',
          'servicesOffered',
          'hasOfficialWebsite',
          'websiteEvidence',
          'visibleDigitalProblems',
          'hackifyProOpportunity',
          'recommendedService',
          'relevantFirstConversation',
          'needsHumanVerification',
          'verifiedFacts',
          'aiAnalysis',
          'assumptions',
        ],
      };

      const aiRes = await callActiveAI({
        provider,
        model,
        systemInstruction,
        userPrompt,
        jsonSchema: provider === 'Gemini' ? jsonSchema : undefined,
      });

      let parsed: Record<string, string>;
      try {
        parsed = JSON.parse(aiRes.text) as Record<string, string>;
      } catch {
        parsed = {
          whatBusinessDoes: `${businessName} operates in ${category} at ${location}.`,
          customersServed: 'Local and regional customers (verify exact customer segment manually).',
          servicesOffered: 'Standard category offerings (needs human verification).',
          hasOfficialWebsite: websiteClassification || 'WEBSITE STATUS UNCERTAIN',
          websiteEvidence: auditSummary || 'See recorded verification sources.',
          visibleDigitalProblems: aiRes.text.slice(0, 600),
          hackifyProOpportunity: 'Website / digital enquiry modernization.',
          recommendedService: 'Business Website & Enquiry System',
          relevantFirstConversation: 'Polite introduction asking how customers currently enquire or book.',
          needsHumanVerification: 'Confirm decision-maker, current booking process, and official domain.',
          verifiedFacts: `Name: ${businessName}, Location: ${location}, Website URL: ${websiteUrl || 'None'}`,
          aiAnalysis: aiRes.text.slice(0, 800),
          assumptions: 'Exact team size, revenue, and internal software stack require direct confirmation.',
        };
      }

      res.json({
        ...parsed,
        providerUsed: aiRes.providerUsed,
        modelUsed: aiRes.modelUsed,
      });
    } catch (err: unknown) {
      const e = err as Error & { code?: string; missingCredential?: string };
      recordServerError('AI Business Researcher', e.message);
      res.status(e.code === 'NOT_CONFIGURED' ? 503 : 502).json({
        error: e.message,
        configured: e.code !== 'NOT_CONFIGURED',
        missingCredential: e.missingCredential,
      });
    }
  });

  // AI Sales Brain / Chat / Objection / Rewrite / Translation endpoint (7-stage relationship-first)
  app.post('/api/ai/chat', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const {
        mode = 'reply',
        language = 'English',
        style = 'Friendly',
        stage = RELATIONSHIP_SALES_STAGES[0],
        businessContext = '',
        customerMessage = '',
        draftText = '',
        approvedServicesContext = '',
        knowledgeBaseContext = '',
        provider = 'Gemini',
        model = 'gemini-4-hydrogen',
      } = req.body ?? {};

      const cleanCustomerMsg = clampString(customerMessage, 2500);
      const cleanDraft = clampString(draftText, 2500);
      const cleanBiz = clampString(businessContext, 2500);
      const detectedObjection = cleanCustomerMsg ? detectCustomerObjection(cleanCustomerMsg) : null;

      const systemInstruction = buildSalesBrainSystemInstruction({
        language: clampString(language, 40) || 'English',
        style: clampString(style, 40) || 'Friendly',
        stage: clampString(stage, 80),
        approvedServicesContext: clampString(approvedServicesContext, 3500),
        knowledgeBaseContext: clampString(knowledgeBaseContext, 3500),
      });

      let taskPrompt = '';
      if (mode === 'rewrite_shorter') {
        taskPrompt = `Rewrite the following sales reply to be concise (2-3 sentences max) while remaining polite and non-pushy:\n\n${cleanDraft}`;
      } else if (mode === 'rewrite_friendlier') {
        taskPrompt = `Rewrite the following sales reply to sound warmer, more conversational, and naturally helpful:\n\n${cleanDraft}`;
      } else if (mode === 'translate') {
        taskPrompt = `Translate the following message accurately into ${language}, keeping a natural respectful Indian B2B conversational tone:\n\n${cleanDraft || cleanCustomerMsg}`;
      } else if (mode === 'summarize') {
        taskPrompt = `Summarize the verified customer situation and suggest the next respectful follow-up action based ONLY on the facts below (do not invent any agreement):\n\nBusiness Context: ${cleanBiz}\nCustomer Message: ${cleanCustomerMsg}`;
      } else if (mode === 'draft_opening') {
        taskPrompt = `Write a sharp, natural, consultative WhatsApp opening message as a real B2B salesperson from HackifyPro.
Rules:
1. Tailor it specifically to the recipient's exact business category, city/area, and verified website status/problems below.
2. Open with a relevant observation (their Google rating/review trust if provided, or their local business presence).
3. Explain one specific revenue/enquiry outcome HackifyPro can unlock for their exact type of business (e.g., direct clinic bookings, commission-free restaurant orders, showroom catalogue + WhatsApp inquiries, B2B RFQ portal) without sounding robotic or spammy.
4. End with one low-friction, conversational salesperson question (e.g., offering a 2-minute tailored sample layout on WhatsApp).
5. Use ONLY verified facts below. Never invent prices, discounts, fake audits, or fake client metrics.

Verified Business Context:
${cleanBiz}`;
      } else {
        taskPrompt = `Business Context:\n${cleanBiz || 'No specific business record attached.'}\n\nCustomer Message:\n${cleanCustomerMsg || 'Start an initial friendly Stage 1 greeting.'}\n\n${
          detectedObjection ? `Detected Objection/Signal: ${detectedObjection}. Respond respectfully without arguing.` : ''
        }\n\nProvide a contextual, helpful reply plus 1 suggested follow-up question.`;
      }

      const jsonSchema = {
        type: Type.OBJECT,
        properties: {
          reply: { type: Type.STRING, description: 'The main message ready to copy or review.' },
          detectedIntent: { type: Type.STRING, description: 'Factual intent detected from customer message.' },
          recommendedStage: { type: Type.STRING, description: 'Next appropriate stage in the 7-stage relationship flow.' },
          nextQuestion: { type: Type.STRING, description: 'One natural follow-up question to understand business needs.' },
          optOutTriggered: { type: Type.BOOLEAN, description: 'True if customer refused or asked not to be contacted.' },
        },
        required: ['reply', 'detectedIntent', 'recommendedStage', 'nextQuestion', 'optOutTriggered'],
      };

      const aiRes = await callActiveAI({
        provider,
        model,
        systemInstruction,
        userPrompt: taskPrompt,
        jsonSchema: provider === 'Gemini' ? jsonSchema : undefined,
      });

      let parsed: {
        reply: string;
        detectedIntent: string;
        recommendedStage: string;
        nextQuestion: string;
        optOutTriggered: boolean;
      };

      try {
        const jsonObj = JSON.parse(aiRes.text);
        parsed = {
          reply: String(jsonObj.reply || aiRes.text),
          detectedIntent: String(jsonObj.detectedIntent || detectedObjection || 'General enquiry'),
          recommendedStage: String(jsonObj.recommendedStage || stage),
          nextQuestion: String(jsonObj.nextQuestion || ''),
          optOutTriggered: Boolean(jsonObj.optOutTriggered) || detectedObjection === 'Opt-out / Do not contact',
        };
      } catch {
        parsed = {
          reply: aiRes.text,
          detectedIntent: detectedObjection || 'General conversation',
          recommendedStage: stage,
          nextQuestion: '',
          optOutTriggered: detectedObjection === 'Opt-out / Do not contact',
        };
      }

      res.json({
        ...parsed,
        providerUsed: aiRes.providerUsed,
        modelUsed: aiRes.modelUsed,
      });
    } catch (err: unknown) {
      const e = err as Error & { code?: string; missingCredential?: string };
      recordServerError('AI Chat', e.message);
      res.status(e.code === 'NOT_CONFIGURED' ? 503 : 502).json({
        error: e.message,
        configured: e.code !== 'NOT_CONFIGURED',
        missingCredential: e.missingCredential,
      });
    }
  });

  // One-click Batch Salesperson Pitch Generator (tailors each business uniquely; falls back cleanly to category-aware playbook)
  app.post('/api/ai/batch-sales-pitch', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const rawLeads = Array.isArray(req.body?.leads) ? req.body.leads : [];
      if (!rawLeads.length) {
        res.status(400).json({ error: 'Provide at least 1 business lead to generate personalized salesperson pitches.' });
        return;
      }

      const language = clampString(req.body?.language, 60) || 'Hinglish (Roman Hindi)';
      const rawTone = clampString(req.body?.tone, 60);
      const tone: SalesPitchTone =
        rawTone === 'Friendly Advisor' || rawTone === 'Direct Value Pitch'
          ? rawTone
          : 'Consultative Salesperson';
      const approvedServicesContext = clampString(req.body?.approvedServicesContext, 3500);
      const knowledgeBaseContext = clampString(req.body?.knowledgeBaseContext, 3500);
      const provider = clampString(req.body?.provider, 40) || 'Gemini';
      const model = clampString(req.body?.model, 80);

      const leadsInput: Array<SalesPitchLeadInput & { id?: string }> = rawLeads.slice(0, 50).map((item: Record<string, unknown>) => ({
        id: clampString(item.id, 128) || undefined,
        businessName: clampString(item.businessName, 180) || 'Business',
        category: clampString(item.category, 100) || undefined,
        city: clampString(item.city, 100) || undefined,
        area: clampString(item.area, 120) || undefined,
        state: clampString(item.state, 100) || undefined,
        website: clampString(item.website, 300) || undefined,
        websiteStatus: clampString(item.websiteStatus, 60) as WebsiteClassification | undefined,
        rating: typeof item.rating === 'number' ? item.rating : undefined,
        userRatingCount: typeof item.userRatingCount === 'number' ? item.userRatingCount : undefined,
        interestedService: clampString(item.interestedService, 200) || undefined,
        researchEvidence: clampString(item.researchEvidence, 800) || undefined,
        visibleDigitalProblems: clampString(item.visibleDigitalProblems, 600) || undefined,
        hackifyProOpportunity: clampString(item.hackifyProOpportunity, 600) || undefined,
        auditSummary: clampString(item.auditSummary, 600) || undefined,
        preferredLanguage: clampString(item.preferredLanguage, 60) || language,
      }));

      const baselines = leadsInput.map((lead) => ({
        id: lead.id || '',
        businessName: lead.businessName,
        ...buildSalespersonPitch(lead, { language, tone }),
      }));

      const hasAiKey =
        provider === 'OpenAI-Compatible'
          ? Boolean(process.env.OPENAI_API_KEY?.trim())
          : Boolean(process.env.GEMINI_API_KEY?.trim());

      if (!hasAiKey) {
        res.json({
          ok: true,
          mode: 'smart_template',
          notice: 'Generated tailored salesperson pitches using HackifyPro industry playbooks (server AI key not configured for LLM rewrite).',
          results: baselines,
        });
        return;
      }

      try {
        const systemInstruction = `You are a seasoned, persuasive, consultative Indian B2B salesperson working for HackifyPro (websites, e-commerce, Android apps, CRM/ERP, booking automation, WhatsApp AI bots).
Your job is to craft ONE unique WhatsApp opening message per business in the batch so EVERY business receives a pitch written specifically for THAT exact business.
Rules:
- Language: ${language}. Tone: ${tone}.
- Sound like a real experienced salesperson on WhatsApp: crisp (3 short lines/paragraphs max), warm, specific to their industry & city, focused on customer enquiries/bookings/direct revenue — NOT generic "Dear Sir/Madam" spam.
- Reference ONLY verified facts from each business object (category, city/area, Google rating/review count if present, website presence/gap, visibleDigitalProblems, hackifyProOpportunity).
- NEVER invent prices, percentages, fake discounts, or fake case-study numbers.
- If approvedServicesContext is provided, align service names accurately.
${approvedServicesContext ? `\nApproved HackifyPro Services:\n${approvedServicesContext}` : ''}
${knowledgeBaseContext ? `\nKnowledge Base:\n${knowledgeBaseContext}` : ''}`;

        const promptItems = leadsInput.map((l, idx) => ({
          index: idx,
          businessName: l.businessName,
          category: l.category || 'Local Business',
          location: [l.area, l.city, l.state].filter(Boolean).join(', ') || 'India',
          websiteStatus: l.websiteStatus || 'Uncertain',
          website: l.website || 'None',
          rating: l.rating,
          reviews: l.userRatingCount,
          verifiedGaps: l.visibleDigitalProblems || l.auditSummary || l.researchEvidence || '',
          recommendedService: baselines[idx].recommendedService,
        }));

        const jsonSchema = {
          type: Type.OBJECT,
          properties: {
            pitches: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  index: { type: Type.INTEGER },
                  businessAngle: { type: Type.STRING },
                  recommendedService: { type: Type.STRING },
                  message: { type: Type.STRING },
                },
                required: ['index', 'businessAngle', 'recommendedService', 'message'],
              },
            },
          },
          required: ['pitches'],
        };

        const aiRes = await callActiveAI({
          provider,
          model,
          systemInstruction,
          userPrompt: `Generate distinct salesperson WhatsApp messages for these ${promptItems.length} businesses:\n${JSON.stringify(promptItems, null, 2)}`,
          jsonSchema: provider === 'Gemini' ? jsonSchema : undefined,
        });

        const parsed = JSON.parse(aiRes.text) as {
          pitches?: Array<{
            index?: number;
            businessAngle?: string;
            recommendedService?: string;
            message?: string;
          }>;
        };

        const byIndex = new Map<number, { businessAngle?: string; recommendedService?: string; message?: string }>();
        for (const p of parsed.pitches || []) {
          if (typeof p.index === 'number') byIndex.set(p.index, p);
        }

        const merged = baselines.map((base, idx) => {
          const aiItem = byIndex.get(idx);
          const aiMsg = clampString(aiItem?.message, 3000);
          return {
            ...base,
            businessAngle: clampString(aiItem?.businessAngle, 220) || base.businessAngle,
            recommendedService: clampString(aiItem?.recommendedService, 180) || base.recommendedService,
            message: aiMsg.length >= 25 ? aiMsg : base.message,
          };
        });

        res.json({
          ok: true,
          mode: 'ai',
          providerUsed: aiRes.providerUsed,
          modelUsed: aiRes.modelUsed,
          results: merged,
        });
      } catch (aiErr: unknown) {
        const msg = aiErr instanceof Error ? aiErr.message : 'AI rewrite unavailable';
        res.json({
          ok: true,
          mode: 'smart_template',
          notice: `Fallback to industry salesperson playbooks (${msg.slice(0, 120)}).`,
          results: baselines,
        });
      }
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Batch sales pitch generation failed.' });
    }
  });

  // SSRF-Hardened Real Website Auditor
  app.post('/api/audit-website', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    const rawUrl = clampString(req.body?.url, 400);
    const businessName = clampString(req.body?.businessName, 180);
    const validation = validatePublicAuditUrl(rawUrl);
    if (!validation.valid || !validation.normalizedUrl) {
      res.status(400).json({ error: validation.error || 'Invalid URL.' });
      return;
    }

    try {
      const signals = await inspectPublicHtmlSignals(validation.normalizedUrl);
      const cls = classifyWebsiteStatus({
        candidateUrl: signals.url,
        businessName: businessName || extractDomainHost(signals.url),
        sourcesCheckedCount: 1,
        searchSucceeded: false,
        probeAttempted: true,
        probeOk: signals.httpStatus < 400,
        httpStatus: signals.httpStatus,
        httpsEnabled: signals.httpsEnabled,
        loadTimeMs: signals.loadTimeMs,
        mobileViewport: signals.mobileViewport,
        enquirySignals: signals.enquirySignals,
        bookingSignals: signals.bookingSignals,
        seoSignals: signals.seoSignals,
        accessibilitySignals: signals.accessibilitySignals,
        brokenLinksCount: signals.brokenLinksCount,
        identityMatched: businessName
          ? doesUrlMatchBusinessIdentity(signals.url, businessName, signals.pageTitle)
          : true,
      });

      res.json({
        ...signals,
        websiteClassification: cls.classification,
        confidenceScore: cls.confidenceScore,
        classificationReasons: cls.reasons,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Website audit failed.';
      recordServerError('Website Auditor', message);
      res.status(400).json({ error: message });
    }
  });

  // Advanced Multi-Location & Multi-Category Business Opportunity Finder
  app.post('/api/discover-businesses', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const country = clampString(req.body?.country, 80) || 'India';
      const rawCities: string[] = Array.isArray(req.body?.cities)
        ? req.body.cities.map((c: unknown) => clampString(c, 100)).filter(Boolean)
        : [clampString(req.body?.city, 100)].filter(Boolean);
      const rawStates: string[] = Array.isArray(req.body?.states)
        ? req.body.states.map((s: unknown) => clampString(s, 100)).filter(Boolean)
        : [clampString(req.body?.state, 100)].filter(Boolean);
      const rawCategories: string[] = Array.isArray(req.body?.categories)
        ? req.body.categories.map((c: unknown) => clampString(c, 80)).filter(Boolean)
        : [clampString(req.body?.category, 80)].filter(Boolean);

      const district = clampString(req.body?.district, 100);
      const area = clampString(req.body?.area, 120);
      const pinCode = clampString(req.body?.pinCode, 12);
      const businessNameFilter = clampString(req.body?.businessName, 140);
      const keyword = clampString(req.body?.keyword, 120);
      const opportunityMode = clampString(req.body?.opportunityMode, 60) || 'without_website';
      const provider = clampString(req.body?.provider, 40) || 'OpenStreetMap';
      const page = Math.max(1, Number(req.body?.page) || 1);
      const pageSize = Math.min(30, Math.max(5, Number(req.body?.pageSize || req.body?.limit) || 15));

      const cities = rawCities.length ? rawCities.slice(0, 4) : [''];
      const states = rawStates.length ? rawStates : ['Maharashtra'];
      const categories = rawCategories.length ? rawCategories.slice(0, 5) : ['Restaurants and cafes'];

      if (!cities[0] && !pinCode && !businessNameFilter && !keyword) {
        res.status(400).json({ error: 'Please specify at least a City, PIN code, Business Name, or Keyword.' });
        return;
      }

      const collected: {
        businessName: string;
        category: string;
        country: string;
        city: string;
        district?: string;
        state: string;
        area?: string;
        pinCode?: string;
        address?: string;
        website?: string;
        websiteStatus: WebsiteClassification;
        phone?: string;
        email?: string;
        socialLinks?: string;
        openingHours?: string;
        placeId?: string;
        rating?: number;
        userRatingCount?: number;
        sourceType: 'OpenStreetMap' | 'Tavily Research' | 'Google Places' | 'Serper Search';
        sourceAttribution?: string;
        sourceUrl?: string;
        verificationStatus: 'Unverified public listing';
      }[] = [];

      const seenKeys = new Set<string>();
      const pushUnique = (item: (typeof collected)[number]) => {
        const key = buildDedupKey(item);
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        if (businessNameFilter && !item.businessName.toLowerCase().includes(businessNameFilter.toLowerCase())) {
          return;
        }
        collected.push(item);
      };

      if (provider === 'Tavily Research') {
        if (!isTavilyConfigured()) {
          res.status(503).json({
            configured: false,
            missingCredential: 'TAVILY_API_KEY',
            error: TAVILY_NOT_CONFIGURED_MESSAGE,
          });
          return;
        }
        const locLabel = [area, cities[0], district, states[0], pinCode, country].filter(Boolean).join(', ');
        const q = `${businessNameFilter || ''} ${keyword || ''} ${categories.join(' OR ')} in ${locLabel}`.trim();
        const tavRes = await tavilySearch({ query: q, maxResults: 12, searchDepth: 'basic' });
        for (const hit of tavRes.results) {
          const isDirectory = isThirdPartyDirectoryOrSocialUrl(hit.url);
          const cleanTitle = (hit.title || 'Public Listing').split(/[-|–]/)[0].trim().slice(0, 180);
          pushUnique({
            businessName: cleanTitle || 'Public Business Listing',
            category: categories[0],
            country,
            city: cities[0] || district || area || country,
            district,
            state: states[0],
            area,
            pinCode,
            address: hit.content.slice(0, 220),
            website: isDirectory ? '' : hit.url,
            websiteStatus: isDirectory ? 'WEBSITE STATUS UNCERTAIN' : 'MANUAL VERIFICATION REQUIRED',
            socialLinks: isDirectory ? hit.url : '',
            sourceType: 'Tavily Research',
            sourceUrl: hit.url,
            verificationStatus: 'Unverified public listing',
          });
        }
      } else if (provider === 'Google Places') {
        const { key: gKey } = getGoogleMapsApiKey();
        if (!gKey) {
          res.status(503).json({
            configured: false,
            missingCredential: 'GOOGLE_MAPS_API_KEY',
            error: 'GOOGLE_MAPS_API_KEY is not configured in server secrets. Switch source to OpenStreetMap or configure the key.',
          });
          return;
        }
        const regionCode = COUNTRY_CODES[country]?.toUpperCase();
        for (const cityItem of cities.slice(0, 2)) {
          for (const catItem of categories.slice(0, 3)) {
            const q = `${businessNameFilter || ''} ${keyword || ''} ${catItem} in ${area ? area + ', ' : ''}${cityItem} ${states[0]} ${pinCode} ${country}`.trim();
            const firstPage = await searchTextNew({ textQuery: q, pageSize: 20, regionCode });
            const allPlaces = [...firstPage.places];
            if (firstPage.nextPageToken) {
              await new Promise((r) => setTimeout(r, 350));
              const secondPage = await searchTextNew({
                textQuery: q,
                pageSize: 20,
                pageToken: firstPage.nextPageToken,
                regionCode,
              });
              allPlaces.push(...secondPage.places);
            }
            for (const p of allPlaces) {
              const rawSite = p.websiteUri || '';
              const isDir = isThirdPartyDirectoryOrSocialUrl(rawSite);
              pushUnique({
                placeId: p.id,
                businessName: p.displayName?.text || 'Unnamed Business',
                category: catItem,
                country,
                city: cityItem || area || country,
                district,
                state: states[0],
                area,
                pinCode,
                address: p.formattedAddress || '',
                website: isDir ? '' : rawSite,
                websiteStatus: !rawSite || isDir ? 'WEBSITE STATUS UNCERTAIN' : 'MANUAL VERIFICATION REQUIRED',
                socialLinks: isDir ? rawSite : '',
                phone: p.nationalPhoneNumber || '',
                rating: p.rating,
                userRatingCount: p.userRatingCount,
                sourceType: 'Google Places',
                sourceAttribution: 'Google Places',
                sourceUrl: p.googleMapsUri || 'https://maps.google.com',
                verificationStatus: 'Unverified public listing',
              });
            }
          }
        }
      } else if (provider === 'Serper Search') {
        const sKey = process.env.SERPER_API_KEY?.trim();
        if (!sKey) {
          res.status(503).json({
            configured: false,
            missingCredential: 'SERPER_API_KEY',
            error: 'SERPER_API_KEY is not configured in server secrets. Switch source to OpenStreetMap or configure the key.',
          });
          return;
        }
        const q = `${businessNameFilter || ''} ${keyword || ''} ${categories[0]} in ${area ? area + ' ' : ''}${cities[0]} ${states[0]} ${pinCode} ${country}`.trim();
        const serperResp = await fetch('https://google.serper.dev/places', {
          method: 'POST',
          signal: AbortSignal.timeout(12000),
          headers: { 'Content-Type': 'application/json', 'X-API-KEY': sKey },
          body: JSON.stringify({ q, gl: COUNTRY_CODES[country] || 'in' }),
        });
        if (!serperResp.ok) {
          throw new Error(`Serper API returned ${serperResp.status}`);
        }
        const serperJson = (await serperResp.json()) as {
          places?: { title?: string; address?: string; phoneNumber?: string; website?: string; cid?: string }[];
        };
        for (const p of serperJson.places || []) {
          const rawSite = p.website || '';
          const isDir = isThirdPartyDirectoryOrSocialUrl(rawSite);
          pushUnique({
            businessName: p.title || 'Unnamed Business',
            category: categories[0],
            country,
            city: cities[0] || area || country,
            district,
            state: states[0],
            area,
            pinCode,
            address: p.address || '',
            website: isDir ? '' : rawSite,
            websiteStatus: !rawSite || isDir ? 'WEBSITE STATUS UNCERTAIN' : 'MANUAL VERIFICATION REQUIRED',
            socialLinks: isDir ? rawSite : '',
            phone: p.phoneNumber || '',
            sourceType: 'Serper Search',
            sourceUrl: p.cid ? `https://maps.google.com/?cid=${p.cid}` : 'https://google.com',
            verificationStatus: 'Unverified public listing',
          });
        }
      } else {
        // Real OpenStreetMap Nominatim + Overpass multi-location / multi-category search
        const countryCode = COUNTRY_CODES[country] || '';
        for (const cityItem of cities.slice(0, 3)) {
          const locationQuery = [area, cityItem, district, states[0], pinCode, country].filter(Boolean).join(', ');
          const ccParam = countryCode ? `&countrycodes=${countryCode}` : '';
          const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&limit=1${ccParam}&q=${encodeURIComponent(locationQuery)}`;
          const nomResp = await fetch(nomUrl, {
            signal: AbortSignal.timeout(10000),
            headers: { 'User-Agent': 'HackifyPro-AISalesEngine/1.0 (contact@hackifypro.in)' },
          });
          if (!nomResp.ok) {
            throw new Error(`Geocoding service returned HTTP ${nomResp.status}.`);
          }
          const nomResults = (await nomResp.json()) as { lat: string; lon: string; display_name: string }[];
          if (!nomResults.length) continue;

          const lat = Number(nomResults[0].lat);
          const lon = Number(nomResults[0].lon);
          const radiusMeters = pinCode || area ? 3500 : 6500;
          const allFilters = new Set<string>();
          for (const catItem of categories) {
            const list = OSM_CATEGORY_FILTERS[catItem] || ['["shop"]', '["office"]'];
            list.forEach((f) => allFilters.add(f));
          }

          const unionBody = Array.from(allFilters)
            .slice(0, 8)
            .map((f) => `node${f}(around:${radiusMeters},${lat},${lon});way${f}(around:${radiusMeters},${lat},${lon});`)
            .join('\n');

          const overpassQuery = `[out:json][timeout:16];(\n${unionBody}\n);out center 50;`;
          const overResp = await fetch('https://overpass-api.de/api/interpreter', {
            method: 'POST',
            signal: AbortSignal.timeout(16000),
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              'User-Agent': 'HackifyPro-AISalesEngine/1.0',
            },
            body: `data=${encodeURIComponent(overpassQuery)}`,
          });

          if (!overResp.ok) {
            throw new Error(`OpenStreetMap Overpass API returned HTTP ${overResp.status}. Please retry shortly.`);
          }

          const overData = (await overResp.json()) as {
            elements?: { type: string; id: number; tags?: Record<string, string> }[];
          };

          for (const el of overData.elements || []) {
            const tags = el.tags || {};
            if (!tags.name) continue;
            if (keyword) {
              const hay = `${tags.name} ${Object.values(tags).join(' ')}`.toLowerCase();
              if (!hay.includes(keyword.toLowerCase())) continue;
            }
            const rawWebsite = (tags.website || tags['contact:website'] || '').slice(0, 300);
            const isDirectory = isThirdPartyDirectoryOrSocialUrl(rawWebsite);
            const socialLink = tags['contact:instagram'] || tags['contact:facebook'] || (isDirectory ? rawWebsite : '');
            const addrParts = [
              tags['addr:housenumber'],
              tags['addr:street'],
              tags['addr:suburb'] || tags['addr:neighbourhood'],
              tags['addr:city'] || cityItem,
              tags['addr:postcode'] || pinCode,
            ].filter(Boolean);

            pushUnique({
              businessName: tags.name.slice(0, 180),
              category: categories[0],
              country,
              city: (tags['addr:city'] || cityItem || district || area || country).slice(0, 100),
              district: district || undefined,
              state: (tags['addr:state'] || states[0] || 'Other').slice(0, 100),
              area: (tags['addr:suburb'] || area || '').slice(0, 140),
              pinCode: (tags['addr:postcode'] || pinCode || '').slice(0, 12),
              address: addrParts.join(', ').slice(0, 350),
              website: isDirectory ? '' : rawWebsite,
              websiteStatus: !rawWebsite || isDirectory ? 'WEBSITE STATUS UNCERTAIN' : 'MANUAL VERIFICATION REQUIRED',
              phone: (tags.phone || tags['contact:phone'] || tags['contact:mobile'] || '').slice(0, 40),
              email: (tags.email || tags['contact:email'] || '').slice(0, 200),
              socialLinks: socialLink ? socialLink.slice(0, 300) : undefined,
              openingHours: (tags.opening_hours || '').slice(0, 200),
              sourceType: 'OpenStreetMap',
              sourceUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
              verificationStatus: 'Unverified public listing',
            });
          }
        }
      }

      // Filter by opportunity mode if requested
      let modeFiltered = collected;
      if (opportunityMode === 'without_website') {
        const noSite = collected.filter((c) => !c.website);
        if (noSite.length > 0) modeFiltered = noSite;
      } else if (opportunityMode === 'outdated_website' || opportunityMode === 'needs_improvement') {
        const withSite = collected.filter((c) => Boolean(c.website));
        if (withSite.length > 0) modeFiltered = withSite;
      }

      const totalCount = modeFiltered.length;
      const startIdx = (page - 1) * pageSize;
      const pagedResults = modeFiltered.slice(startIdx, startIdx + pageSize);

      res.json({
        provider,
        querySummary: `${categories.join(', ')} in ${[area, cities.filter(Boolean).join('/'), district, states.join('/'), pinCode, country].filter(Boolean).join(', ')} (${opportunityMode})`,
        page,
        pageSize,
        totalCount,
        totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
        results: pagedResults,
        message:
          totalCount === 0
            ? 'No matching businesses found from the public directory query. Try broadening city/category or switching discovery source.'
            : undefined,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Business discovery failed.';
      recordServerError('Business Discovery', msg);
      res.status(502).json({ error: msg });
    }
  });

  // Safe file upload validation & text extraction for Knowledge Base
  app.post('/api/knowledge/extract', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const fileName = clampString(req.body?.fileName, 160);
      const mimeType = clampString(req.body?.mimeType, 100).toLowerCase();
      const base64Data = typeof req.body?.base64Data === 'string' ? req.body.base64Data : '';

      if (!fileName || !base64Data) {
        res.status(400).json({ error: 'File name and file contents are required.' });
        return;
      }

      const ext = path.extname(fileName).toLowerCase();
      const allowedExts = new Set(['.txt', '.csv', '.md', '.json', '.pdf', '.docx']);
      if (!allowedExts.has(ext)) {
        res.status(400).json({ error: `File extension "${ext}" is not permitted. Allowed: TXT, CSV, MD, JSON, PDF, DOCX.` });
        return;
      }

      const buf = Buffer.from(base64Data, 'base64');
      if (buf.byteLength === 0 || buf.byteLength > 1_000_000) {
        res.status(400).json({ error: 'File size must be between 1 byte and 1 MB.' });
        return;
      }

      const headerHex = buf.subarray(0, 4).toString('hex');
      if (headerHex.startsWith('4d5a') || headerHex === '7f454c46') {
        recordServerError('Knowledge Upload Security', `Blocked executable signature in upload ${fileName}`);
        res.status(400).json({ error: 'Malicious or executable binary signature detected and blocked.' });
        return;
      }

      if (ext === '.pdf' && !buf.subarray(0, 5).toString('ascii').startsWith('%PDF-')) {
        res.status(400).json({ error: 'Invalid PDF file signature.' });
        return;
      }
      if (ext === '.docx' && !buf.subarray(0, 2).toString('ascii').startsWith('PK')) {
        res.status(400).json({ error: 'Invalid DOCX archive signature.' });
        return;
      }

      let extractedText = '';
      if (ext === '.txt' || ext === '.csv' || ext === '.md' || ext === '.json') {
        extractedText = buf.toString('utf8').replace(/\0/g, '').trim();
        if (/<script[\s>]/i.test(extractedText)) {
          res.status(400).json({ error: 'Unsafe script tags detected inside text upload.' });
          return;
        }
      } else {
        const raw = buf.toString('latin1');
        const matches = raw.match(/[A-Za-z0-9 ,.;:!?@#%&()\-_/+'"₹\n]{6,}/g) || [];
        extractedText = matches
          .filter((s) => !s.includes('obj') && !s.includes('endobj') && !s.includes('stream'))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (extractedText.length < 20) {
          res.status(422).json({
            error: `Uploaded ${ext.toUpperCase()} is compressed or scanned without plain-text streams. Please paste the extracted text or upload TXT/CSV/MD.`,
          });
          return;
        }
      }

      res.json({
        fileName,
        mimeType: mimeType || 'text/plain',
        fileType: ext.replace('.', '').toUpperCase(),
        extractedText: extractedText.slice(0, 14500),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'File validation failed.';
      res.status(400).json({ error: msg });
    }
  });

  // Autonomous WhatsApp AI Response Generator using configured Gemini / OpenAI-Compatible provider
  const autonomousAiGenerator: AIAutonomousGenerator = async ({ systemInstruction, userPrompt }) => {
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

    const aiRes = await callActiveAI({
      provider: process.env.GEMINI_API_KEY?.trim() ? 'Gemini' : 'OpenAI-Compatible',
      model: process.env.GEMINI_API_KEY?.trim() ? 'gemini-4-hydrogen' : 'gpt-4o-mini',
      systemInstruction,
      userPrompt,
      jsonSchema: process.env.GEMINI_API_KEY?.trim() ? schema : undefined,
    });

    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(aiRes.text) as Record<string, unknown>;
    } catch {
      parsed = {
        reply: aiRes.text,
        intent: 'General enquiry',
        confidence: 0.72,
        needsHumanHandoff: false,
        optOutTriggered: false,
        salesStage: 'Engaged',
        aiSummary: aiRes.text.slice(0, 220),
      };
    }

    const allowedStages = new Set<LeadStatus>([
      'New', 'Engaged', 'Qualified', 'Interested', 'Demo Requested',
      'Proposal Required', 'Proposal Sent', 'Negotiation', 'Won', 'Lost', 'Do Not Contact',
    ]);
    const rawStage = String(parsed.salesStage || 'Engaged') as LeadStatus;

    return {
      reply: String(parsed.reply || ''),
      intent: String(parsed.intent || 'General enquiry'),
      confidence: typeof parsed.confidence === 'number' ? Math.max(0, Math.min(1, parsed.confidence)) : 0.75,
      needsHumanHandoff: Boolean(parsed.needsHumanHandoff),
      handoffReason: parsed.handoffReason ? String(parsed.handoffReason) : undefined,
      optOutTriggered: Boolean(parsed.optOutTriggered),
      salesStage: allowedStages.has(rawStage) ? rawStage : 'Engaged',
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

  // Google Places (New) On-Demand Fresh Place Details & Multi-Area Coverage Engine
  app.get('/api/places/details/:placeId', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const placeId = clampString(req.params.placeId, 200);
      if (!placeId) {
        res.status(400).json({ error: 'placeId is required.' });
        return;
      }
      const result = await getPlaceDetailsNew(placeId);
      res.json({ ok: true, ...result });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch Place Details.';
      recordServerError('Google Place Details', msg);
      res.status(502).json({ error: msg });
    }
  });

  app.get('/api/coverage/jobs', requireAuth, (_req, res) => {
    res.json({ jobs: listCoverageJobs() });
  });

  app.get('/api/coverage/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const job = getCoverageJob(clampString(req.params.id, 120));
    if (!job) {
      res.status(404).json({ error: 'Coverage job not found.' });
      return;
    }
    res.json({ job });
  });

  app.post('/api/coverage/start', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const { key } = getGoogleMapsApiKey();
      if (!key) {
        res.status(503).json({
          configured: false,
          missingCredential: 'GOOGLE_MAPS_API_KEY',
          error: 'GOOGLE_MAPS_API_KEY is not configured in server secrets.',
        });
        return;
      }
      const city = clampString(req.body?.city, 100);
      if (!city) {
        res.status(400).json({ error: 'City is required for coverage discovery.' });
        return;
      }
      const areas = Array.isArray(req.body?.areas)
        ? req.body.areas.map((a: unknown) => clampString(a, 120)).filter(Boolean)
        : [];
      const categories = Array.isArray(req.body?.categories)
        ? req.body.categories.map((c: unknown) => clampString(c, 80)).filter(Boolean)
        : [];
      const searchMethod =
        req.body?.searchMethod === 'nearby' || req.body?.searchMethod === 'both' ? req.body.searchMethod : 'text';

      const job = await startCoverageJob({
        ownerEmail: req.user?.email || 'agent',
        country: clampString(req.body?.country, 80) || 'India',
        state: clampString(req.body?.state, 100) || 'Maharashtra',
        city,
        district: clampString(req.body?.district, 100) || undefined,
        pinCode: clampString(req.body?.pinCode, 16) || undefined,
        keyword: clampString(req.body?.keyword, 100) || undefined,
        radiusMeters: Number(req.body?.radiusMeters) || 5000,
        searchMethod,
        categories,
        areas,
        maxTasksPerRun: Number(req.body?.maxTasksPerRun) || 12,
      });
      res.json({ ok: true, job });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Coverage search failed.';
      recordServerError('Coverage Engine', msg);
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/coverage/:id/resume', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const job = await resumeCoverageJob(clampString(req.params.id, 120), Number(req.body?.maxTasksPerRun) || 12);
      res.json({ ok: true, job });
    } catch (err: unknown) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Coverage resume failed.' });
    }
  });

  app.post('/api/coverage/:id/retry-failed', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const job = await retryFailedCoverageTasks(clampString(req.params.id, 120));
      res.json({ ok: true, job });
    } catch (err: unknown) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Retry failed.' });
    }
  });

  app.post('/api/coverage/:id/expand', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const areas = Array.isArray(req.body?.areas)
        ? req.body.areas.map((a: unknown) => clampString(a, 120)).filter(Boolean)
        : [];
      const categories = Array.isArray(req.body?.categories)
        ? req.body.categories.map((c: unknown) => clampString(c, 80)).filter(Boolean)
        : [];
      const radiusMeters = Number(req.body?.radiusMeters) || undefined;
      const job = await expandCoverageJob(clampString(req.params.id, 120), { areas, categories, radiusMeters });
      res.json({ ok: true, job });
    } catch (err: unknown) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Expand failed.' });
    }
  });

  // Official Meta WhatsApp Cloud API Webhook Challenge Verification (GET)
  app.get('/api/webhooks/whatsapp', (req: Request, res: Response) => {
    const hasHubParams =
      'hub.mode' in req.query || 'hub.verify_token' in req.query || 'hub.challenge' in req.query;
    if (!hasHubParams && req.query.diagnostic === '1') {
      const diag = handleWhatsAppWebhookDiagnostic(req.header('x-request-id'));
      res.set(diag.headers).status(diag.status).send(diag.body);
      return;
    }
    const result = handleWhatsAppWebhookGet({
      mode: typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : undefined,
      token: typeof req.query['hub.verify_token'] === 'string' ? req.query['hub.verify_token'] : undefined,
      challenge: typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : undefined,
      requestId: req.header('x-request-id'),
    });
    res.set(result.headers).status(result.status).send(result.body);
  });

  // Official Meta WhatsApp Cloud API Incoming Message & Delivery Status Webhook (POST)
  app.post(
    '/api/webhooks/whatsapp',
    express.raw({ type: '*/*', limit: MAX_WEBHOOK_BODY_BYTES }),
    async (req: Request, res: Response) => {
      const requestId = resolveRequestId(req.header('x-request-id'));
      try {
        const rawBody = Buffer.isBuffer(req.body)
          ? req.body
          : (req as Request & { rawBody?: Buffer }).rawBody;
        const result = await handleWhatsAppWebhookPost({
          rawBody,
          signatureHeader: req.header('x-hub-signature-256'),
          aiGenerator: autonomousAiGenerator,
          requestId,
          onSecurityError: (reason) => recordServerError('WhatsApp Webhook Security', reason),
        });
        res.set(result.headers).status(result.status).send(result.body);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unexpected webhook processing error.';
        recordServerError('WhatsApp Webhook Runtime', msg);
        res
          .set({ 'X-Request-Id': requestId, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
          .status(500)
          .json({ error: 'Internal server error processing webhook.', requestId });
      }
    }
  );

  app.all('/api/webhooks/whatsapp', (req: Request, res: Response) => {
    const result = handleWhatsAppWebhookMethodNotAllowed(req.header('x-request-id'));
    res.set(result.headers).status(result.status).send(result.body);
  });

  // Authenticated WhatsApp Cloud API Endpoints
  app.get('/api/whatsapp/status', requireAuth, async (_req, res) => {
    const health = await checkWhatsAppConnectionHealth();
    res.json(health);
  });

  app.get('/api/whatsapp/templates', requireAuth, async (_req, res) => {
    const result = await fetchApprovedTemplates();
    res.status(result.ok ? 200 : 503).json(result);
  });

  app.get('/api/whatsapp/workspace', requireAuth, (_req, res) => {
    res.json(getWhatsAppWorkspaceSnapshot());
  });

  app.post('/api/whatsapp/global-ai', requireAuth, (req: AuthedRequest, res: Response) => {
    const enabled = Boolean(req.body?.enabled);
    const current = setGlobalAiEnabled(enabled);
    res.json({ globalAiEnabled: current });
  });

  app.post('/api/whatsapp/conversation/:phone/ai-mode', requireAuth, (req: AuthedRequest, res: Response) => {
    const phone = clampString(req.params.phone, 30);
    const aiPaused = Boolean(req.body?.aiPaused);
    const humanHandoff = typeof req.body?.humanHandoff === 'boolean' ? req.body.humanHandoff : undefined;
    const conv = setConversationAiMode(phone, { aiPaused, humanHandoff });
    res.json({ ok: true, conversation: conv });
  });

  app.post('/api/whatsapp/send', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const phone = clampString(req.body?.phone, 30);
      const body = clampString(req.body?.body, 4000);
      if (!phone || !body) {
        res.status(400).json({ error: 'phone and message body are required.' });
        return;
      }
      const result = await sendHumanWhatsAppReply({
        phone,
        body,
        actorEmail: req.user?.email || 'agent',
      });
      res.status(result.ok ? 200 : 502).json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to send WhatsApp message.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/whatsapp/send-template', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const phone = clampString(req.body?.phone, 30);
      const templateName = clampString(req.body?.templateName, 120);
      const languageCode = clampString(req.body?.languageCode, 20) || 'en';
      const businessName = clampString(req.body?.businessName, 180);
      const eligibility = (clampString(req.body?.eligibility, 40) || 'CONTACT PERMISSION UNKNOWN') as ContactEligibility;
      const bodyParams = Array.isArray(req.body?.bodyParams)
        ? req.body.bodyParams.map((p: unknown) => clampString(p, 300)).filter(Boolean)
        : [];

      if (!phone || !templateName) {
        res.status(400).json({ error: 'phone and templateName are required.' });
        return;
      }

      const result = await sendHumanWhatsAppTemplate({
        phone,
        businessName,
        templateName,
        languageCode,
        bodyParams,
        eligibility,
      });
      res.status(result.ok ? 200 : 502).json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Template send blocked or failed.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/whatsapp/send-media', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const phone = clampString(req.body?.phone, 30);
      const mediaType = clampString(req.body?.mediaType, 20) as 'image' | 'document' | 'audio' | 'video';
      const mediaUrl = clampString(req.body?.mediaUrl, 500);
      const caption = clampString(req.body?.caption, 1000);
      if (!phone || !mediaUrl || !['image', 'document', 'audio', 'video'].includes(mediaType)) {
        res.status(400).json({ error: 'phone, valid mediaType, and public HTTPS mediaUrl are required.' });
        return;
      }
      const check = await validateAndCheckDnsForUrl(mediaUrl);
      if (!check.valid || !check.normalizedUrl) {
        res.status(400).json({ error: check.error || 'Invalid media URL.' });
        return;
      }
      const result = await sendHumanWhatsAppMedia({
        phone,
        mediaType,
        mediaUrl: check.normalizedUrl,
        caption,
      });
      res.status(result.ok ? 200 : 502).json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Media send failed.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/whatsapp/outbound/schedule', requireAuth, heavyLimiter, async (req: AuthedRequest, res: Response) => {
    try {
      const title = clampString(req.body?.title, 160) || 'WhatsApp Outbound Outreach';
      const phone = clampString(req.body?.phone, 30);
      const businessName = clampString(req.body?.businessName, 180);
      const leadId = clampString(req.body?.leadId, 128);
      const templateName = clampString(req.body?.templateName, 120) || undefined;
      const languageCode = clampString(req.body?.languageCode, 20) || 'en';
      const messageBody = clampString(req.body?.messageBody, 3000);
      const eligibility = (clampString(req.body?.eligibility, 40) || 'CONTACT PERMISSION UNKNOWN') as ContactEligibility;
      const sendImmediately = Boolean(req.body?.sendImmediately);
      const scheduledAt = clampString(req.body?.scheduledAt, 40) || new Date().toISOString();
      const dailySendCap = Number(req.body?.dailySendCap) || 50;

      if (!phone || !businessName || (!messageBody && !templateName)) {
        res.status(400).json({ error: 'phone, businessName, and messageBody or templateName are required.' });
        return;
      }

      const campaign = await createAndExecuteOutboundCampaign({
        title,
        phone,
        businessName,
        leadId,
        templateName,
        languageCode,
        messageBody,
        eligibility,
        sendImmediately,
        scheduledAt,
        createdByEmail: req.user?.email || 'agent',
        dailySendCap,
      });
      res.json({ ok: true, campaign });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to schedule outbound campaign.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/whatsapp/kb-sync', requireAuth, (req: AuthedRequest, res: Response) => {
    const servicesText = clampString(req.body?.servicesText, 4500);
    const kbText = clampString(req.body?.kbText, 4500);
    const updatedAt = syncApprovedKnowledgeToServer(servicesText, kbText);
    syncChatKnowledgeCache(servicesText, kbText);
    syncApprovedKnowledgeToKapso(servicesText, kbText);
    res.json({ ok: true, updatedAt });
  });

  app.post('/api/whatsapp/dead-letter/:id/retry', requireAuth, async (req: AuthedRequest, res: Response) => {
    const ok = await retryDeadLetterJob(clampString(req.params.id, 120), autonomousAiGenerator);
    if (!ok) {
      res.status(404).json({ error: 'Dead-letter job not found or missing inbound message.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/whatsapp/emergency-stop', requireAuth, (req: AuthedRequest, res: Response) => {
    const enabled = Boolean(req.body?.enabled);
    res.json(setEmergencyStop(enabled));
  });

  app.post('/api/whatsapp/campaign-pause', requireAuth, (req: AuthedRequest, res: Response) => {
    const paused = Boolean(req.body?.paused);
    res.json(setCampaignPaused(paused));
  });

  app.post('/api/whatsapp/campaigns/bulk-prepare', requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const title = clampString(req.body?.title, 160) || 'Bulk Personalized Campaign';
      const mode = req.body?.mode === 'freeform_24h' ? 'freeform_24h' : 'template';
      const templateName = clampString(req.body?.templateName, 120) || undefined;
      const languageCode = clampString(req.body?.languageCode, 20) || 'en';
      const rawLeads = Array.isArray(req.body?.leads) ? req.body.leads : [];
      if (!rawLeads.length) {
        res.status(400).json({ error: 'Select at least 1 lead to prepare a campaign.' });
        return;
      }
      const leads = rawLeads.slice(0, 100).map((item: Record<string, unknown>) => ({
        leadId: clampString(item.leadId, 128) || undefined,
        businessName: clampString(item.businessName, 180) || 'Business',
        phone: clampString(item.phone, 40) || undefined,
        city: clampString(item.city, 100) || undefined,
        category: clampString(item.category, 80) || undefined,
        websiteStatus: clampString(item.websiteStatus, 40) as WebsiteClassification | undefined,
        eligibility: (clampString(item.eligibility, 40) || 'CONTACT PERMISSION UNKNOWN') as ContactEligibility,
        personalizedMessage: clampString(item.personalizedMessage, 3000),
      }));

      const batch = prepareBulkCampaignBatch({
        title,
        mode,
        templateName,
        languageCode,
        createdByEmail: req.user?.email || 'agent',
        leads,
      });
      res.json({ ok: true, batch });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Bulk preparation failed.' });
    }
  });

  app.post('/api/whatsapp/campaigns/:id/:action', requireAuth, heavyLimiter, (req: AuthedRequest, res: Response) => {
    const action = clampString(req.params.action, 20);
    if (!['start', 'resume', 'pause', 'cancel'].includes(action)) {
      res.status(400).json({ error: 'Invalid campaign action. Use start, resume, pause, or cancel.' });
      return;
    }
    try {
      const batch = startOrResumeBulkCampaign(
        clampString(req.params.id, 120),
        action as 'start' | 'resume' | 'pause' | 'cancel'
      );
      res.json({ ok: true, batch });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Campaign action failed.' });
    }
  });

  // --- Kapso WhatsApp Business AI Automation Webhook & Workspace APIs ---
  app.get('/api/webhooks/kapso', (req: Request, res: Response) => {
    const result = handleKapsoWebhookGet({
      mode: typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : undefined,
      token: typeof req.query['hub.verify_token'] === 'string' ? req.query['hub.verify_token'] : undefined,
      challenge: typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : undefined,
    });
    res.set(result.headers).status(result.status).send(result.body);
  });

  app.post(
    '/api/webhooks/kapso',
    express.raw({ type: '*/*', limit: MAX_WEBHOOK_BODY_BYTES }),
    async (req: Request, res: Response) => {
      try {
        const rawBody = Buffer.isBuffer(req.body)
          ? req.body
          : (req as Request & { rawBody?: Buffer }).rawBody;
        const result = await handleKapsoWebhookPost({
          rawBody,
          headers: req.headers,
          aiGenerator: autonomousAiGenerator,
        });
        res.set(result.headers).status(result.status).send(result.body);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unexpected Kapso webhook error.';
        recordServerError('Kapso Webhook Runtime', msg);
        res.status(500).json({ error: 'Internal server error processing Kapso webhook.' });
      }
    }
  );

  app.all('/api/webhooks/kapso', (_req: Request, res: Response) => {
    const result = handleKapsoWebhookMethodNotAllowed();
    res.set(result.headers).status(result.status).send(result.body);
  });

  app.get('/api/kapso/status', requireAuth, (_req: AuthedRequest, res: Response) => {
    res.json(getKapsoPublicStatus());
  });

  app.get('/api/kapso/snapshot', requireAuth, (_req: AuthedRequest, res: Response) => {
    res.json(getKapsoWorkspaceSnapshot());
  });

  app.post('/api/kapso/test-connection', requireAuth, requireAdmin, heavyLimiter, requireCsrfGuard, async (req: AuthedRequest, res: Response) => {
    const health = await refreshKapsoConnectionStatus(req.user!.email);
    res.status(health.connected ? 200 : health.providerStatus === 'NOT CONFIGURED' ? 503 : 502).json(health);
  });

  app.post('/api/kapso/register-webhook', requireAuth, requireAdmin, heavyLimiter, requireCsrfGuard, async (req: AuthedRequest, res: Response) => {
    const proto = req.header('x-forwarded-proto') || req.protocol || 'https';
    const host = req.header('x-forwarded-host') || req.header('host') || `localhost:${PORT}`;
    const defaultUrl = `${process.env.APP_URL?.trim() || `${proto}://${host}`}/api/webhooks/kapso`;
    const webhookUrl = clampString(req.body?.webhookUrl, 400) || defaultUrl;
    const result = await registerKapsoWebhookEndpoint(webhookUrl, req.user!.email);
    res.status(result.ok ? 200 : 400).json({ ...result, webhookUrl });
  });

  app.post('/api/kapso/templates/sync', requireAuth, requireAdmin, heavyLimiter, requireCsrfGuard, async (req: AuthedRequest, res: Response) => {
    const result = await syncKapsoTemplatesFromApi(req.user!.email);
    res.status(result.ok ? 200 : 502).json(result);
  });

  app.post('/api/kapso/settings', requireAuth, requireAdmin, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    const b = req.body || {};
    const patch: Record<string, unknown> = {};
    if (typeof b.globalAiEnabled === 'boolean') patch.globalAiEnabled = b.globalAiEnabled;
    if (b.defaultMode === 'automatic' || b.defaultMode === 'manual' || b.defaultMode === 'hybrid') {
      patch.defaultMode = b.defaultMode;
    }
    if (typeof b.requireHumanApproval === 'boolean') patch.requireHumanApproval = b.requireHumanApproval;
    if (['Professional', 'Consultative', 'Friendly', 'Concise'].includes(b.aiPersonality)) {
      patch.aiPersonality = b.aiPersonality;
    }
    if (typeof b.maxRepliesPerConversation === 'number') {
      patch.maxRepliesPerConversation = Math.max(1, Math.min(500, Math.round(b.maxRepliesPerConversation)));
    }
    if (typeof b.minReplyIntervalSeconds === 'number') {
      patch.minReplyIntervalSeconds = Math.max(0, Math.min(3600, Math.round(b.minReplyIntervalSeconds)));
    }
    if (typeof b.perCustomerRateLimitPerHour === 'number') {
      patch.perCustomerRateLimitPerHour = Math.max(1, Math.min(500, Math.round(b.perCustomerRateLimitPerHour)));
    }
    if (typeof b.businessHoursEnabled === 'boolean') patch.businessHoursEnabled = b.businessHoursEnabled;
    if (typeof b.businessHoursStartHour === 'number') {
      patch.businessHoursStartHour = Math.max(0, Math.min(23, Math.round(b.businessHoursStartHour)));
    }
    if (typeof b.businessHoursEndHour === 'number') {
      patch.businessHoursEndHour = Math.max(1, Math.min(24, Math.round(b.businessHoursEndHour)));
    }
    if (typeof b.businessHoursAllowWeekends === 'boolean') patch.businessHoursAllowWeekends = b.businessHoursAllowWeekends;
    if (typeof b.businessHoursSummary === 'string') patch.businessHoursSummary = clampString(b.businessHoursSummary, 200);
    const updated = updateKapsoSettings(patch, req.user!.email);
    res.json({ ok: true, settings: updated });
  });

  app.post('/api/kapso/emergency-stop', requireAuth, requireAdmin, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    const enabled = Boolean(req.body?.enabled);
    const settings = setKapsoEmergencyStop(enabled, req.user!.email);
    res.json({ ok: true, settings });
  });

  app.post('/api/kapso/conversations/:id/controls', requireAuth, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    try {
      const b = req.body || {};
      const conv = updateKapsoConversationControls({
        conversationId: clampString(req.params.id, 128),
        mode: b.mode === 'automatic' || b.mode === 'manual' || b.mode === 'hybrid' ? b.mode : undefined,
        aiEnabled: typeof b.aiEnabled === 'boolean' ? b.aiEnabled : undefined,
        paused: typeof b.paused === 'boolean' ? b.paused : undefined,
        humanTakeover: typeof b.humanTakeover === 'boolean' ? b.humanTakeover : undefined,
        markRead: Boolean(b.markRead),
        leadStatus: typeof b.leadStatus === 'string' ? clampString(b.leadStatus, 60) : undefined,
        actorEmail: req.user!.email,
      });
      res.json({ ok: true, conversation: conv });
    } catch (err: unknown) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Conversation update failed.' });
    }
  });

  app.post('/api/kapso/conversations/:id/reply', requireAuth, heavyLimiter, requireCsrfGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const body = clampString(req.body?.body, 4000);
      if (!body) {
        res.status(400).json({ error: 'Message body is required.' });
        return;
      }
      const result = await sendManualKapsoReply({
        conversationId: clampString(req.params.id, 128),
        body,
        actorEmail: req.user!.email,
      });
      res.status(result.ok ? 200 : 502).json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to send Kapso reply.' });
    }
  });

  app.post('/api/kapso/conversations/:id/template', requireAuth, heavyLimiter, requireCsrfGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const templateName = clampString(req.body?.templateName, 140);
      const languageCode = clampString(req.body?.languageCode, 40) || 'en';
      const bodyParams = Array.isArray(req.body?.bodyParams)
        ? req.body.bodyParams.map((p: unknown) => clampString(p, 300)).filter(Boolean)
        : [];
      if (!templateName) {
        res.status(400).json({ error: 'templateName is required.' });
        return;
      }
      const result = await sendManualKapsoTemplate({
        conversationId: clampString(req.params.id, 128),
        templateName,
        languageCode,
        bodyParams,
        actorEmail: req.user!.email,
      });
      res.status(result.ok ? 200 : 502).json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to send Kapso template.' });
    }
  });

  app.post('/api/kapso/conversations/:id/media', requireAuth, heavyLimiter, requireCsrfGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const mediaType = clampString(req.body?.mediaType, 20) as 'image' | 'document' | 'audio' | 'video';
      const mediaUrl = clampString(req.body?.mediaUrl, 500);
      const caption = clampString(req.body?.caption, 1000);
      if (!['image', 'document', 'audio', 'video'].includes(mediaType) || !mediaUrl) {
        res.status(400).json({ error: 'Valid mediaType and public HTTPS mediaUrl are required.' });
        return;
      }
      const check = await validateAndCheckDnsForUrl(mediaUrl);
      if (!check.valid || !check.normalizedUrl) {
        res.status(400).json({ error: check.error || 'Unsafe or invalid media URL.' });
        return;
      }
      const result = await sendManualKapsoMedia({
        conversationId: clampString(req.params.id, 128),
        mediaType,
        mediaUrl: check.normalizedUrl,
        caption,
        actorEmail: req.user!.email,
      });
      res.status(result.ok ? 200 : 502).json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to send media via Kapso.' });
    }
  });

  app.post('/api/kapso/suggestions/:id/approve', requireAuth, heavyLimiter, requireCsrfGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const editedReply = typeof req.body?.editedReply === 'string' ? clampString(req.body.editedReply, 4000) : undefined;
      const result = await approveHybridSuggestion({
        suggestionId: clampString(req.params.id, 128),
        editedReply,
        actorEmail: req.user!.email,
      });
      res.status(result.ok ? 200 : 502).json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Approval failed.' });
    }
  });

  app.post('/api/kapso/suggestions/:id/reject', requireAuth, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    const ok = rejectHybridSuggestion(clampString(req.params.id, 128), req.user!.email);
    res.status(ok ? 200 : 404).json({ ok });
  });

  app.post('/api/kapso/contacts/:id/compliance', requireAuth, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    try {
      const contact = setKapsoContactBlockOrOptOut({
        contactId: clampString(req.params.id, 128),
        optedOut: typeof req.body?.optedOut === 'boolean' ? req.body.optedOut : undefined,
        blocked: typeof req.body?.blocked === 'boolean' ? req.body.blocked : undefined,
        actorEmail: req.user!.email,
      });
      res.json({ ok: true, contact });
    } catch (err: unknown) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Compliance update failed.' });
    }
  });

  app.post('/api/kapso/followups', requireAuth, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    try {
      const contactId = clampString(req.body?.contactId, 128);
      const conversationId = clampString(req.body?.conversationId, 128) || undefined;
      const dueAt = clampString(req.body?.dueAt, 60) || new Date(Date.now() + 86400_000).toISOString();
      const reason = clampString(req.body?.reason, 400);
      const templateName = clampString(req.body?.templateName, 140) || undefined;
      if (!contactId || !reason) {
        res.status(400).json({ error: 'contactId and reason are required.' });
        return;
      }
      const followup = scheduleKapsoFollowup({
        contactId,
        conversationId,
        dueAt,
        reason,
        templateName,
        actorEmail: req.user!.email,
      });
      res.json({ ok: true, followup });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to schedule follow-up.' });
    }
  });

  app.post('/api/kapso/followups/:id/execute', requireAuth, heavyLimiter, requireCsrfGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const followup = await executeKapsoFollowup(clampString(req.params.id, 128), req.user!.email);
      res.json({ ok: true, followup });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to send follow-up.' });
    }
  });

  app.post('/api/kapso/dead-letter/:id/retry', requireAuth, requireAdmin, requireCsrfGuard, async (req: AuthedRequest, res: Response) => {
    const ok = await retryKapsoDeadLetterJob(
      clampString(req.params.id, 128),
      autonomousAiGenerator,
      req.user!.email
    );
    if (!ok) {
      res.status(404).json({ error: 'Dead-letter retry job not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/kapso/bulk-outreach/prepare', requireAuth, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    try {
      const b = req.body || {};
      const rawLeads = Array.isArray(b.leads) ? b.leads : [];
      if (!rawLeads.length) {
        res.status(400).json({ error: 'Select at least 1 business before preparing Kapso bulk outreach.' });
        return;
      }

      const dispatchMode =
        b.dispatchMode === 'template' || b.dispatchMode === 'freeform_24h' ? b.dispatchMode : 'smart';
      const pitchTone: SalesPitchTone =
        b.pitchTone === 'Friendly Advisor' || b.pitchTone === 'Direct Value Pitch'
          ? b.pitchTone
          : 'Consultative Salesperson';

      const leads = rawLeads.slice(0, 100).map((item: Record<string, unknown>) => ({
        leadId: clampString(item.leadId, 128) || undefined,
        businessName: clampString(item.businessName, 180) || 'Business',
        phone: clampString(item.phone, 40) || undefined,
        category: clampString(item.category, 100) || undefined,
        city: clampString(item.city, 100) || undefined,
        area: clampString(item.area, 120) || undefined,
        website: clampString(item.website, 300) || undefined,
        websiteStatus: (clampString(item.websiteStatus, 60) || undefined) as WebsiteClassification | undefined,
        rating: typeof item.rating === 'number' ? item.rating : undefined,
        userRatingCount: typeof item.userRatingCount === 'number' ? item.userRatingCount : undefined,
        interestedService: clampString(item.interestedService, 200) || undefined,
        visibleDigitalProblems: clampString(item.visibleDigitalProblems, 600) || undefined,
        eligibility: (clampString(item.eligibility, 60) || 'CONTACT PERMISSION UNKNOWN') as ContactEligibility,
        personalizedMessage: clampString(item.personalizedMessage, 3000) || undefined,
        businessAngle: clampString(item.businessAngle, 220) || undefined,
        recommendedService: clampString(item.recommendedService, 180) || undefined,
        templateParams: Array.isArray(item.templateParams)
          ? item.templateParams.map((p: unknown) => clampString(p, 240)).filter(Boolean)
          : undefined,
      }));

      const batch = prepareKapsoBulkOutreach({
        title: clampString(b.title, 180) || `Kapso Sales Outreach (${leads.length} businesses)`,
        dispatchMode,
        templateName: clampString(b.templateName, 140) || undefined,
        languageCode: clampString(b.languageCode, 32) || 'en',
        pitchLanguage: clampString(b.pitchLanguage, 60) || 'Hinglish (Roman Hindi)',
        pitchTone,
        createdByEmail: req.user!.email,
        leads,
      });

      res.json({ ok: true, batch });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Kapso bulk preparation failed.' });
    }
  });

  app.post('/api/kapso/bulk-outreach/:id/:action', requireAuth, heavyLimiter, requireCsrfGuard, async (req: AuthedRequest, res: Response) => {
    const action = clampString(req.params.action, 20);
    if (!['start', 'resume', 'pause', 'cancel'].includes(action)) {
      res.status(400).json({ error: 'Invalid Kapso bulk action. Use start, resume, pause, or cancel.' });
      return;
    }
    try {
      const batch = await controlKapsoBulkOutreach({
        batchId: clampString(req.params.id, 128),
        action: action as 'start' | 'resume' | 'pause' | 'cancel',
        actorEmail: req.user!.email,
      });
      res.json({ ok: true, batch });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Kapso bulk outreach control failed.' });
    }
  });

  // Admin Role Sync (keeps server-side Admin authorization aligned with Firestore Admin roles)
  app.post('/api/admin/roles-sync', requireAuth, requireAdmin, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    try {
      const rawEmails = Array.isArray(req.body?.adminEmails) ? req.body.adminEmails : [];
      const emails = rawEmails
        .map((e: unknown) => clampString(e, 254))
        .filter((e: string) => e.includes('@'));
      const synced = syncServerAdminRoles(req.user!.email, emails);
      res.json({ ok: true, adminCount: synced.length });
    } catch (err: unknown) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Role sync denied.' });
    }
  });

  // Self-Hosted QR Messaging Client Connection Management (Strictly HackifyPro service only)
  app.get('/api/qr-messaging/overview', requireAuth, (_req: AuthedRequest, res: Response) => {
    const adapterCfg = OfficialWhatsAppAdapter.getProviderConfig();
    res.json(
      getQrMessagingOverview({
        configured: adapterCfg.configured,
        sendEnabled: adapterCfg.sendEnabled,
        webhookPath: adapterCfg.webhookPath,
        missingVars: adapterCfg.missingVars,
      })
    );
  });

  app.post('/api/qr-messaging/pair-token', requireAuth, requireAdmin, heavyLimiter, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    try {
      const deviceLabel = clampString(req.body?.deviceLabel, 80) || 'Mobile Companion';
      const proto = req.header('x-forwarded-proto') || req.protocol || 'http';
      const host = req.header('x-forwarded-host') || req.header('host') || `localhost:${PORT}`;
      const originUrl = process.env.APP_URL?.trim() || `${proto}://${host}`;
      const issued = issueQrPairingToken({
        createdByEmail: req.user!.email,
        deviceLabel,
        originUrl,
      });
      res.json({ ok: true, ...issued });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to issue QR pairing token.' });
    }
  });

  app.post('/api/qr-messaging/pair-complete', heavyLimiter, requireCsrfGuard, (req: Request, res: Response) => {
    try {
      const rawToken = clampString(req.body?.token, 200);
      const deviceName = clampString(req.body?.deviceName, 80) || 'HackifyPro Mobile Client';
      const clientPlatform = clampString(req.body?.clientPlatform, 60) || 'Mobile Web Client';
      const paired = completeQrPairing({
        rawToken,
        deviceName,
        clientPlatform,
      });
      res.json({
        ok: true,
        serviceName: 'HackifyPro Self-Hosted Messaging Client',
        device: paired.device,
        deviceSecret: paired.deviceSecret,
      });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Device pairing failed.' });
    }
  });

  app.get('/api/qr-messaging/client-session', (req: Request, res: Response) => {
    const deviceId = clampString(req.header('x-device-id'), 80);
    const deviceSecret = clampString(req.header('x-device-token'), 200);
    const authResult = authenticateQrDevice(deviceId, deviceSecret);
    if (!authResult.valid) {
      res.status(401).json({ ok: false, error: authResult.reason || 'Invalid or revoked device session.' });
      return;
    }
    res.json({
      ok: true,
      serviceName: 'HackifyPro Self-Hosted Messaging Client',
      device: authResult.device,
    });
  });

  app.post('/api/qr-messaging/rotate-token', heavyLimiter, requireCsrfGuard, (req: Request, res: Response) => {
    try {
      const deviceId = clampString(req.header('x-device-id') || req.body?.deviceId, 80);
      const currentSecret = clampString(req.header('x-device-token') || req.body?.deviceToken, 200);
      const rotated = rotateQrDeviceToken({ deviceId, currentSecret });
      chatWsHub.broadcastToWorkspaceAndDevice(
        { type: 'device:status', device: rotated.device },
        rotated.device.id
      );
      res.json({
        ok: true,
        device: rotated.device,
        deviceSecret: rotated.deviceSecret,
      });
    } catch (err: unknown) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Token rotation failed.' });
    }
  });

  app.post('/api/qr-messaging/devices/:id/disconnect', requireAuth, requireAdmin, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    try {
      const device = disconnectQrDevice(clampString(req.params.id, 80), req.user!.email);
      chatWsHub.closeAllForDevice(device.id, 'Disconnected by administrator.');
      chatWsHub.broadcastToWorkspaceAndDevice({ type: 'device:status', device }, device.id);
      res.json({ ok: true, device });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Disconnect failed.' });
    }
  });

  app.post('/api/qr-messaging/devices/:id/revoke', requireAuth, requireAdmin, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    try {
      const device = revokeQrDevice(clampString(req.params.id, 80), req.user!.email);
      chatWsHub.closeAllForDevice(device.id, 'Device credentials revoked by administrator.');
      chatWsHub.broadcastToWorkspaceAndDevice({ type: 'device:status', device }, device.id);
      res.json({ ok: true, device });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Revocation failed.' });
    }
  });

  app.delete('/api/qr-messaging/devices/:id', requireAuth, requireAdmin, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    try {
      const id = clampString(req.params.id, 80);
      const result = removeQrDevice(id, req.user!.email);
      chatWsHub.closeAllForDevice(id, 'Device removed by administrator.');
      chatWsHub.broadcastToWorkspaceAndDevice({ type: 'device:removed', deviceId: id }, id);
      res.json({ ok: true, ...result });
    } catch (err: unknown) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Device removal failed.' });
    }
  });

  app.post('/api/qr-messaging/emergency-stop', requireAuth, requireAdmin, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    try {
      const enabled = Boolean(req.body?.enabled);
      const qrStopped = setQrEmergencyDisable(enabled, req.user!.email);
      const waState = setEmergencyStop(enabled);
      const chatControls = setChatEmergencyStopState(enabled, req.user!.email);
      if (enabled) {
        for (const d of getQrMessagingOverview({
          configured: false,
          sendEnabled: false,
          webhookPath: '/api/webhooks/whatsapp',
          missingVars: [],
        }).devices) {
          chatWsHub.closeAllForDevice(d.id, 'Emergency STOP activated by administrator.');
        }
      }
      chatWsHub.broadcastToWorkspaceAndDevice({ type: 'controls:updated', controls: chatControls });
      res.json({
        ok: true,
        emergencyDisabled: qrStopped,
        whatsappEmergencyStop: waState.emergencyStop,
        chatControls,
      });
    } catch (err: unknown) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Emergency stop toggle denied.' });
    }
  });

  // Self-Hosted Real-Time Chat Server, File Uploads, Automations & Autonomous AI Assistant
  const chatAiGenerator: ChatAiGenerator = async ({ systemInstruction, userPrompt, detectedLanguage }) => {
    const schema = {
      type: Type.OBJECT,
      properties: {
        replyText: { type: Type.STRING },
        detectedIntent: { type: Type.STRING },
        detectedLanguage: { type: Type.STRING },
        leadQualificationScore: { type: Type.INTEGER },
        recommendedService: { type: Type.STRING },
        recommendedOffer: { type: Type.STRING },
        crmSummary: { type: Type.STRING },
        leadStatus: { type: Type.STRING },
        confidence: { type: Type.NUMBER },
        needsHumanHandoff: { type: Type.BOOLEAN },
        handoffReason: { type: Type.STRING },
        optOutTriggered: { type: Type.BOOLEAN },
      },
      required: [
        'replyText',
        'detectedIntent',
        'detectedLanguage',
        'leadQualificationScore',
        'crmSummary',
        'leadStatus',
        'confidence',
        'needsHumanHandoff',
      ],
    };

    const aiRes = await callActiveAI({
      provider: process.env.GEMINI_API_KEY?.trim() ? 'Gemini' : 'OpenAI-Compatible',
      model: process.env.GEMINI_API_KEY?.trim() ? 'gemini-4-hydrogen' : 'gpt-4o-mini',
      systemInstruction,
      userPrompt,
      jsonSchema: process.env.GEMINI_API_KEY?.trim() ? schema : undefined,
    });

    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(aiRes.text) as Record<string, unknown>;
    } catch {
      parsed = {
        replyText: aiRes.text,
        detectedIntent: 'General Enquiry',
        detectedLanguage,
        leadQualificationScore: 55,
        crmSummary: aiRes.text.slice(0, 220),
        leadStatus: 'Engaged',
        confidence: 0.72,
        needsHumanHandoff: false,
      };
    }

    const allowedStages = new Set<LeadStatus>([
      'New', 'Engaged', 'Qualified', 'Interested', 'Demo Requested',
      'Proposal Required', 'Proposal Sent', 'Negotiation', 'Won', 'Lost', 'Do Not Contact',
    ]);
    const rawStage = String(parsed.leadStatus || 'Engaged') as LeadStatus;

    return {
      replyText: String(parsed.replyText || ''),
      detectedIntent: String(parsed.detectedIntent || 'General Enquiry'),
      detectedLanguage: String(parsed.detectedLanguage || detectedLanguage),
      leadQualificationScore: Number(parsed.leadQualificationScore) || 55,
      recommendedService: parsed.recommendedService ? String(parsed.recommendedService) : undefined,
      recommendedOffer: parsed.recommendedOffer ? String(parsed.recommendedOffer) : undefined,
      crmSummary: String(parsed.crmSummary || ''),
      leadStatus: allowedStages.has(rawStage) ? rawStage : 'Engaged',
      confidence: typeof parsed.confidence === 'number' ? Math.max(0, Math.min(1, parsed.confidence)) : 0.75,
      needsHumanHandoff: Boolean(parsed.needsHumanHandoff),
      handoffReason: parsed.handoffReason ? String(parsed.handoffReason) : undefined,
      optOutTriggered: Boolean(parsed.optOutTriggered),
    };
  };

  interface ChatCaller {
    kind: 'agent' | 'device';
    uid?: string;
    email?: string;
    deviceId?: string;
    deviceName?: string;
  }

  async function resolveChatCaller(req: Request, res: Response): Promise<ChatCaller | null> {
    const authHeader = req.header('authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      try {
        const decoded = await adminAuth.verifyIdToken(token);
        if (!decoded.email_verified) {
          res.status(403).json({ error: 'Verified email address required.' });
          return null;
        }
        return { kind: 'agent', uid: decoded.uid, email: decoded.email || 'agent' };
      } catch {
        res.status(401).json({ error: 'Invalid or expired authentication token.' });
        return null;
      }
    }

    const deviceId = clampString(req.header('x-device-id'), 80);
    const deviceSecret = clampString(req.header('x-device-token'), 200);
    if (deviceId && deviceSecret) {
      const check = authenticateQrDevice(deviceId, deviceSecret);
      if (!check.valid || !check.device) {
        res.status(401).json({ error: check.reason || 'Invalid or revoked device session.' });
        return null;
      }
      return { kind: 'device', deviceId: check.device.id, deviceName: check.device.deviceName };
    }

    res.status(401).json({ error: 'Authentication or paired device session required.' });
    return null;
  }

  function enforceChatRateLimits(req: Request, caller: ChatCaller, res: Response): boolean {
    const controls = getAdminMessagingControls();
    const ip = req.ip || req.socket.remoteAddress || 'unknown-ip';
    const ipLimit = checkScopedRateLimit('ip', ip, Math.max(30, controls.maxMessagesPerMinutePerDevice * 2));
    if (!ipLimit.allowed) {
      recordQrSecurityEvent({
        eventType: 'rate_limit_triggered',
        actorEmail: caller.email || caller.deviceId || 'unknown',
        deviceId: caller.deviceId,
        summary: `IP rate limit triggered (${ip}).`,
        severity: 'warning',
      });
      res.status(429).json({ error: `IP rate limit exceeded. Retry in ${ipLimit.retryAfterSeconds}s.` });
      return false;
    }

    if (caller.kind === 'agent' && caller.uid) {
      const userLimit = checkScopedRateLimit('user', caller.uid, 90);
      if (!userLimit.allowed) {
        res.status(429).json({ error: `User rate limit exceeded. Retry in ${userLimit.retryAfterSeconds}s.` });
        return false;
      }
    }

    if (caller.kind === 'device' && caller.deviceId) {
      const devLimit = checkScopedRateLimit('device', caller.deviceId, controls.maxMessagesPerMinutePerDevice);
      if (!devLimit.allowed) {
        recordQrSecurityEvent({
          eventType: 'rate_limit_triggered',
          actorEmail: 'qr-device',
          deviceId: caller.deviceId,
          summary: `Device rate limit exceeded (${controls.maxMessagesPerMinutePerDevice}/min) for ${caller.deviceId}.`,
          severity: 'warning',
        });
        res.status(429).json({ error: `Device message limit exceeded. Retry in ${devLimit.retryAfterSeconds}s.` });
        return false;
      }
    }
    return true;
  }

  app.get('/api/chat/snapshot', requireAuth, (_req: AuthedRequest, res: Response) => {
    res.json({
      ...getSelfHostedChatSnapshot(),
      wsConnected: chatWsHub.getConnectedCount(),
    });
  });

  app.get('/api/chat/conversations', async (req: Request, res: Response) => {
    const caller = await resolveChatCaller(req, res);
    if (!caller) return;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const conversations = listSelfHostedConversations({
      search,
      deviceId: caller.kind === 'device' ? caller.deviceId : undefined,
    });
    res.json({ ok: true, conversations });
  });

  app.post('/api/chat/conversations', requireCsrfGuard, async (req: Request, res: Response) => {
    const caller = await resolveChatCaller(req, res);
    if (!caller) return;
    if (!enforceChatRateLimits(req, caller, res)) return;

    const conv = createOrGetConversation({
      conversationId: clampString(req.body?.conversationId, 120) || undefined,
      customerName:
        clampString(req.body?.customerName, 120) || caller.deviceName || 'Customer Client',
      customerPhone: clampString(req.body?.customerPhone, 30) || undefined,
      businessName: clampString(req.body?.businessName, 160) || undefined,
      city: clampString(req.body?.city, 80) || undefined,
      leadId: clampString(req.body?.leadId, 120) || undefined,
      deviceId: caller.kind === 'device' ? caller.deviceId : clampString(req.body?.deviceId, 80) || undefined,
      assignedTo: caller.kind === 'agent' ? caller.email : undefined,
    });
    chatWsHub.broadcastToWorkspaceAndDevice(
      { type: 'conversation:updated', conversation: conv },
      conv.deviceId,
      conv.id
    );
    res.json({ ok: true, conversation: conv });
  });

  app.get('/api/chat/conversations/:id/messages', async (req: Request, res: Response) => {
    const caller = await resolveChatCaller(req, res);
    if (!caller) return;
    const convId = clampString(req.params.id, 120);
    const snap = getSelfHostedChatSnapshot(caller.kind === 'device' ? caller.deviceId : undefined);
    const conv = snap.conversations.find((c) => c.id === convId);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found or unauthorized.' });
      return;
    }
    res.json({ ok: true, conversation: conv, messages: getConversationMessages(convId) });
  });

  app.post('/api/chat/conversations/:id/messages', requireCsrfGuard, async (req: Request, res: Response) => {
    const caller = await resolveChatCaller(req, res);
    if (!caller) return;
    if (!enforceChatRateLimits(req, caller, res)) return;

    const convId = clampString(req.params.id, 120);
    const snap = getSelfHostedChatSnapshot(caller.kind === 'device' ? caller.deviceId : undefined);
    const targetConv = snap.conversations.find((c) => c.id === convId);
    if (!targetConv) {
      res.status(404).json({ error: 'Conversation not found or unauthorized.' });
      return;
    }

    try {
      const senderType = caller.kind === 'device' ? 'customer' : 'agent';
      const senderName =
        caller.kind === 'device'
          ? targetConv.customerName || caller.deviceName || 'Mobile Client'
          : caller.email || 'HackifyPro Agent';

      const posted = postSelfHostedMessage({
        conversationId: convId,
        clientMessageId: clampString(req.body?.clientMessageId, 120) || undefined,
        senderType,
        senderName,
        deviceId: caller.deviceId,
        body: typeof req.body?.body === 'string' ? req.body.body : '',
        attachmentIds: Array.isArray(req.body?.attachmentIds)
          ? req.body.attachmentIds.map((x: unknown) => clampString(x, 60)).filter(Boolean)
          : undefined,
      });

      chatWsHub.broadcastToWorkspaceAndDevice(
        {
          type: 'message:new',
          conversationId: convId,
          message: posted.message,
          conversation: posted.conversation,
        },
        posted.conversation.deviceId,
        convId
      );

      res.json({
        ok: true,
        deduplicated: posted.deduplicated,
        message: posted.message,
        conversation: posted.conversation,
      });

      // Trigger Autonomous AI Reply + Automations asynchronously on non-duplicate inbound customer messages
      if (senderType === 'customer' && !posted.deduplicated) {
        void (async () => {
          try {
            const aiOutcome = await processAutonomousSelfHostedReply({
              conversationId: convId,
              inboundMessage: posted.message,
              aiGenerator: chatAiGenerator,
            });
            if (aiOutcome.replyMessage) {
              chatWsHub.broadcastToWorkspaceAndDevice(
                {
                  type: 'message:new',
                  conversationId: convId,
                  message: aiOutcome.replyMessage,
                  conversation: aiOutcome.conversation,
                },
                aiOutcome.conversation.deviceId,
                convId
              );
            } else {
              chatWsHub.broadcastToWorkspaceAndDevice(
                {
                  type: 'conversation:updated',
                  conversation: aiOutcome.conversation,
                },
                aiOutcome.conversation.deviceId,
                convId
              );
            }
            for (const notif of aiOutcome.notifications) {
              chatWsHub.broadcastToWorkspaceAndDevice({ type: 'notification:new', notification: notif });
            }
          } catch (aiErr: unknown) {
            recordServerError(
              'Self-Hosted Chat AI',
              aiErr instanceof Error ? aiErr.message : 'Autonomous reply error.'
            );
          }
        })();
      }
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to send message.' });
    }
  });

  app.post('/api/chat/conversations/:id/read', requireCsrfGuard, async (req: Request, res: Response) => {
    const caller = await resolveChatCaller(req, res);
    if (!caller) return;
    const convId = clampString(req.params.id, 120);
    const snap = getSelfHostedChatSnapshot(caller.kind === 'device' ? caller.deviceId : undefined);
    if (!snap.conversations.some((c) => c.id === convId)) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    const readerType = caller.kind === 'device' ? 'customer' : 'agent';
    const result = markConversationRead(convId, readerType);
    chatWsHub.broadcastToWorkspaceAndDevice(
      {
        type: 'message:read',
        conversationId: convId,
        readerType,
        messageIds: result.updatedMessageIds,
        conversation: result.conversation,
      },
      result.conversation.deviceId,
      convId
    );
    res.json({ ok: true, ...result });
  });

  app.post('/api/chat/conversations/:id/control', requireAuth, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    try {
      const conv = updateConversationControls(clampString(req.params.id, 120), {
        aiEnabled: typeof req.body?.aiEnabled === 'boolean' ? req.body.aiEnabled : undefined,
        mode: req.body?.mode === 'manual' || req.body?.mode === 'automatic' ? req.body.mode : undefined,
        humanEscalated: typeof req.body?.humanEscalated === 'boolean' ? req.body.humanEscalated : undefined,
        escalationReason: typeof req.body?.escalationReason === 'string' ? req.body.escalationReason : undefined,
        assignedTo: typeof req.body?.assignedTo === 'string' ? req.body.assignedTo : undefined,
        leadStatus: typeof req.body?.leadStatus === 'string' ? (req.body.leadStatus as LeadStatus) : undefined,
        optedOut: typeof req.body?.optedOut === 'boolean' ? req.body.optedOut : undefined,
        blocked: typeof req.body?.blocked === 'boolean' ? req.body.blocked : undefined,
      });
      chatWsHub.broadcastToWorkspaceAndDevice(
        { type: 'conversation:updated', conversation: conv },
        conv.deviceId,
        conv.id
      );
      res.json({ ok: true, conversation: conv });
    } catch (err: unknown) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Update failed.' });
    }
  });

  app.delete('/api/chat/messages/:msgId', requireAuth, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    try {
      const result = deleteChatMessage(clampString(req.params.msgId, 120), req.user!.email);
      chatWsHub.broadcastToWorkspaceAndDevice(
        {
          type: 'message:deleted',
          conversationId: result.conversationId,
          message: result.message,
        },
        undefined,
        result.conversationId
      );
      res.json({ ok: true, ...result });
    } catch (err: unknown) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Message not found.' });
    }
  });

  app.post('/api/chat/messages/:msgId/report', requireCsrfGuard, async (req: Request, res: Response) => {
    const caller = await resolveChatCaller(req, res);
    if (!caller) return;
    try {
      const report = reportChatMessage({
        messageId: clampString(req.params.msgId, 120),
        reportedBy: caller.email || caller.deviceId || 'user',
        reason: clampString(req.body?.reason, 400) || 'Inappropriate message content',
      });
      recordQrSecurityEvent({
        eventType: 'abuse_reported',
        actorEmail: caller.email || 'qr-device',
        deviceId: caller.deviceId,
        summary: `Message ${report.messageId} reported: ${report.reason}`,
        severity: 'warning',
      });
      chatWsHub.broadcastToWorkspaceAndDevice({ type: 'report:new', report });
      res.json({ ok: true, report });
    } catch (err: unknown) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Report failed.' });
    }
  });

  app.post('/api/chat/upload', requireCsrfGuard, async (req: Request, res: Response) => {
    const caller = await resolveChatCaller(req, res);
    if (!caller) return;
    if (!enforceChatRateLimits(req, caller, res)) return;

    const conversationId = clampString(req.body?.conversationId, 120);
    const snap = getSelfHostedChatSnapshot(caller.kind === 'device' ? caller.deviceId : undefined);
    if (!snap.conversations.some((c) => c.id === conversationId)) {
      res.status(404).json({ error: 'Conversation not found or unauthorized for upload.' });
      return;
    }

    try {
      const attachment = validateAndSaveChatAttachment({
        conversationId,
        fileName: clampString(req.body?.fileName, 160),
        base64Content: typeof req.body?.base64Content === 'string' ? req.body.base64Content : '',
        uploadedBy: caller.email || caller.deviceId || 'user',
      });
      res.json({ ok: true, attachment });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'File upload rejected.' });
    }
  });

  app.get('/api/chat/attachments/:id', async (req: Request, res: Response) => {
    const caller = await resolveChatCaller(req, res);
    if (!caller) return;
    const found = resolveChatAttachmentFile(clampString(req.params.id, 80));
    if (!found) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }
    if (caller.kind === 'device') {
      const snap = getSelfHostedChatSnapshot(caller.deviceId);
      if (!snap.conversations.some((c) => c.id === found.meta.conversationId)) {
        res.status(403).json({ error: 'Access denied to this attachment.' });
        return;
      }
    }
    const isImage = found.meta.mimeType.startsWith('image/');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', found.meta.mimeType);
    res.setHeader(
      'Content-Disposition',
      `${isImage ? 'inline' : 'attachment'}; filename="${found.meta.originalFileName}"`
    );
    res.sendFile(found.filePath);
  });

  app.get('/api/chat/admin-controls', requireAuth, (_req: AuthedRequest, res: Response) => {
    res.json({ ok: true, controls: getAdminMessagingControls() });
  });

  app.post('/api/chat/admin-controls', requireAuth, requireAdmin, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    const controls = updateAdminMessagingControls(req.body || {}, req.user!.email);
    if (typeof req.body?.emergencyStop === 'boolean') {
      setQrEmergencyDisable(req.body.emergencyStop, req.user!.email);
      setEmergencyStop(req.body.emergencyStop);
    }
    chatWsHub.broadcastToWorkspaceAndDevice({ type: 'controls:updated', controls });
    res.json({ ok: true, controls });
  });

  app.post('/api/chat/block', requireAuth, requireAdmin, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    try {
      const record = blockChatIdentifier({
        identifier: clampString(req.body?.identifier, 120),
        reason: clampString(req.body?.reason, 300) || 'Blocked by admin',
        blockedByEmail: req.user!.email,
        conversationId: clampString(req.body?.conversationId, 120) || undefined,
      });
      res.json({ ok: true, record });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Block failed.' });
    }
  });

  app.delete('/api/chat/block/:id', requireAuth, requireAdmin, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    const ok = unblockChatIdentifier(clampString(req.params.id, 80));
    res.status(ok ? 200 : 404).json({ ok });
  });

  app.get('/api/chat/automations', requireAuth, (_req: AuthedRequest, res: Response) => {
    res.json({ ok: true, automations: listAutomations() });
  });

  app.post('/api/chat/automations', requireAuth, requireAdmin, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    try {
      const rule = upsertAutomationRule(req.body);
      res.json({ ok: true, rule });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save automation rule.' });
    }
  });

  app.delete('/api/chat/automations/:id', requireAuth, requireAdmin, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    const ok = deleteAutomationRule(clampString(req.params.id, 80));
    res.status(ok ? 200 : 404).json({ ok });
  });

  app.post('/api/chat/notifications/:id/read', requireAuth, requireCsrfGuard, (req: AuthedRequest, res: Response) => {
    const notif = markChatNotificationRead(clampString(req.params.id, 80));
    res.status(notif ? 200 : 404).json({ ok: Boolean(notif), notification: notif });
  });

  // WhatsApp Companion AI Conversation Analyzer & Draft Generator (Human Review & Manual wa.me Workflow)
  app.post('/api/ai/whatsapp-companion', requireAuth, heavyLimiter, requireCsrfGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const {
        pastedConversation = '',
        language = 'Hinglish (Roman Hindi)',
        style = 'Friendly',
        businessContext = '',
        phone = '',
        eligibility = 'CONTACT PERMISSION UNKNOWN',
        approvedServicesContext = '',
        knowledgeBaseContext = '',
        provider = 'Gemini',
        model = 'gemini-4-hydrogen',
      } = req.body ?? {};

      const cleanConversation = clampString(pastedConversation, 4000);
      const cleanBiz = clampString(businessContext, 2500);
      const parsedTurns = cleanConversation ? parsePastedConversation(cleanConversation) : [];
      const latestCustomerTurn =
        [...parsedTurns].reverse().find((t) => t.speaker === 'Customer')?.text || cleanConversation;
      const detectedObj = latestCustomerTurn ? detectCustomerObjection(latestCustomerTurn) : null;

      const systemInstruction = buildSalesBrainSystemInstruction({
        language: clampString(language, 40) || 'Hinglish (Roman Hindi)',
        style: clampString(style, 40) || 'Friendly',
        stage: 'Stage 2 — Discovery & Needs Check',
        approvedServicesContext: clampString(approvedServicesContext, 3500),
        knowledgeBaseContext: clampString(knowledgeBaseContext, 3500),
      });

      const taskPrompt = `You are HackifyPro's WhatsApp Companion AI Copilot. The user is manually assisting a sales conversation (never auto-sending without review).
Analyze the verified business context and pasted customer conversation below. Do NOT fabricate facts, discounts, or client testimonials.

Verified Business Context:
${cleanBiz || 'No linked CRM business record yet.'}

Manually Pasted WhatsApp Conversation:
${cleanConversation || 'No incoming message pasted yet — generate an initial polite opening message referencing verified facts.'}

${detectedObj ? `Detected Signal/Objection: ${detectedObj}` : ''}

Return structured JSON with:
- replyDraft: Personalized, natural reply in ${language} ready for human review/copy/wa.me
- detectedIntent: Short label of customer intent
- detectedLanguage: Detected customer language
- customerRequirements: Concise summary of customer requirements mentioned (or "Not yet specified")
- qualificationSummary: 2-sentence CRM conversation summary & qualification readiness
- recommendedLeadStatus: One of ["New", "Engaged", "Qualified", "Interested", "Demo Requested", "Proposal Required", "Lost", "Do Not Contact"]
- suggestedFollowUpDays: Integer 1..30 for next follow-up (or 0 if opted out)
- followUpReason: Short next step reminder
- optOutTriggered: Boolean true if customer asked not to be contacted`;

      const jsonSchema = {
        type: Type.OBJECT,
        properties: {
          replyDraft: { type: Type.STRING },
          detectedIntent: { type: Type.STRING },
          detectedLanguage: { type: Type.STRING },
          customerRequirements: { type: Type.STRING },
          qualificationSummary: { type: Type.STRING },
          recommendedLeadStatus: { type: Type.STRING },
          suggestedFollowUpDays: { type: Type.INTEGER },
          followUpReason: { type: Type.STRING },
          optOutTriggered: { type: Type.BOOLEAN },
        },
        required: [
          'replyDraft',
          'detectedIntent',
          'detectedLanguage',
          'customerRequirements',
          'qualificationSummary',
          'recommendedLeadStatus',
          'suggestedFollowUpDays',
          'followUpReason',
          'optOutTriggered',
        ],
      };

      const aiRes = await callActiveAI({
        provider,
        model,
        systemInstruction,
        userPrompt: taskPrompt,
        jsonSchema: provider === 'Gemini' ? jsonSchema : undefined,
      });

      let analysis = {
        replyDraft: aiRes.text,
        detectedIntent: detectedObj || 'General business enquiry',
        detectedLanguage: String(language),
        customerRequirements: 'To be confirmed in discovery reply',
        qualificationSummary: 'Initial manual WhatsApp companion review prepared.',
        recommendedLeadStatus: 'Engaged',
        suggestedFollowUpDays: 2,
        followUpReason: 'Follow up after manual WhatsApp reply',
        optOutTriggered: detectedObj === 'Opt-out / Do not contact',
      };

      try {
        const obj = JSON.parse(aiRes.text) as Record<string, unknown>;
        analysis = {
          replyDraft: String(obj.replyDraft || aiRes.text),
          detectedIntent: String(obj.detectedIntent || analysis.detectedIntent),
          detectedLanguage: String(obj.detectedLanguage || language),
          customerRequirements: String(obj.customerRequirements || 'Not yet specified'),
          qualificationSummary: String(obj.qualificationSummary || analysis.qualificationSummary),
          recommendedLeadStatus: String(obj.recommendedLeadStatus || 'Engaged'),
          suggestedFollowUpDays: Math.max(0, Math.min(30, Number(obj.suggestedFollowUpDays) || 2)),
          followUpReason: String(obj.followUpReason || analysis.followUpReason),
          optOutTriggered: Boolean(obj.optOutTriggered) || detectedObj === 'Opt-out / Do not contact',
        };
      } catch {
        // Use fallback parsed text
      }

      const waLink = buildOfficialWaMeLink({
        phone: clampString(phone, 30),
        message: analysis.replyDraft,
        eligibility: clampString(eligibility, 40) as ContactEligibility,
        optedOut: analysis.optOutTriggered,
      });

      res.json({
        ...analysis,
        parsedTurns,
        waMeLink: waLink.ok ? waLink.url : null,
        waMeBlockedReason: waLink.ok ? null : waLink.error,
        providerUsed: aiRes.providerUsed,
        modelUsed: aiRes.modelUsed,
      });
    } catch (err: unknown) {
      const e = err as Error & { code?: string; missingCredential?: string };
      recordServerError('WhatsApp Companion AI', e.message);
      res.status(e.code === 'NOT_CONFIGURED' ? 503 : 502).json({
        error: e.message,
        configured: e.code !== 'NOT_CONFIGURED',
        missingCredential: e.missingCredential,
      });
    }
  });



  // Safe JSON error handler for /api/* routes (prevents leaking stack traces or Express HTML)
  app.use('/api', (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const requestId = resolveRequestId(req.header('x-request-id'));
    const bodyErr = err as { type?: string; status?: number; message?: string };
    if (bodyErr?.type === 'entity.too.large' || bodyErr?.status === 413) {
      res.set('X-Request-Id', requestId).status(413).json({
        error: 'Request payload exceeds maximum allowed size.',
        requestId,
      });
      return;
    }
    if (bodyErr?.type === 'entity.parse.failed' || bodyErr?.status === 400) {
      res.set('X-Request-Id', requestId).status(400).json({
        error: 'Malformed JSON request body.',
        requestId,
      });
      return;
    }
    recordServerError('API Runtime', bodyErr?.message || 'Unhandled API error');
    res.set('X-Request-Id', requestId).status(500).json({
      error: 'Internal server error.',
      requestId,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`HackifyPro AI Sales Engine listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
