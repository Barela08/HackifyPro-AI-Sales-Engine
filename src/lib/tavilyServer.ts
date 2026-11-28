import crypto from 'node:crypto';
import { tavily } from '@tavily/core';
import { validatePublicAuditUrl } from './ssrf';

export const TAVILY_NOT_CONFIGURED_MESSAGE =
  'NOT CONFIGURED — Add TAVILY_API_KEY in Vercel Environment Variables.';

export type TavilyHealthStatus = 'CONNECTED' | 'NOT CONFIGURED' | 'RATE LIMITED' | 'ERROR';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const responseCache = new Map<string, CacheEntry<unknown>>();

const usageState = {
  dayKey: new Date().toISOString().slice(0, 10),
  monthKey: new Date().toISOString().slice(0, 7),
  dailyUsed: 0,
  monthlyUsed: 0,
  cacheHits: 0,
  lastError: null as string | null,
  lastSuccessAt: null as string | null,
  rateLimitedUntil: 0,
};

function rolloverUsageWindows() {
  const today = new Date().toISOString().slice(0, 10);
  const month = new Date().toISOString().slice(0, 7);
  if (usageState.dayKey !== today) {
    usageState.dayKey = today;
    usageState.dailyUsed = 0;
  }
  if (usageState.monthKey !== month) {
    usageState.monthKey = month;
    usageState.monthlyUsed = 0;
  }
}

export function getTavilyLimits(overrides?: { dailyLimit?: number; monthlyLimit?: number }) {
  const dailyLimit = Math.max(
    1,
    overrides?.dailyLimit ?? (Number(process.env.TAVILY_DAILY_LIMIT) || 200)
  );
  const monthlyLimit = Math.max(
    dailyLimit,
    overrides?.monthlyLimit ?? (Number(process.env.TAVILY_MONTHLY_LIMIT) || 4000)
  );
  return { dailyLimit, monthlyLimit };
}

export function isTavilyConfigured(): boolean {
  return Boolean(process.env.TAVILY_API_KEY?.trim());
}

export function getTavilyStatus(overrides?: { dailyLimit?: number; monthlyLimit?: number }): {
  status: TavilyHealthStatus;
  configured: boolean;
  message: string;
  dailyUsed: number;
  dailyLimit: number;
  monthlyUsed: number;
  monthlyLimit: number;
  cacheHits: number;
  lastError: string | null;
  lastSuccessAt: string | null;
} {
  rolloverUsageWindows();
  const { dailyLimit, monthlyLimit } = getTavilyLimits(overrides);
  const configured = isTavilyConfigured();
  if (!configured) {
    return {
      status: 'NOT CONFIGURED',
      configured: false,
      message: TAVILY_NOT_CONFIGURED_MESSAGE,
      dailyUsed: usageState.dailyUsed,
      dailyLimit,
      monthlyUsed: usageState.monthlyUsed,
      monthlyLimit,
      cacheHits: usageState.cacheHits,
      lastError: null,
      lastSuccessAt: null,
    };
  }
  if (
    Date.now() < usageState.rateLimitedUntil ||
    usageState.dailyUsed >= dailyLimit ||
    usageState.monthlyUsed >= monthlyLimit
  ) {
    return {
      status: 'RATE LIMITED',
      configured: true,
      message: 'Tavily usage limit or upstream rate limit reached.',
      dailyUsed: usageState.dailyUsed,
      dailyLimit,
      monthlyUsed: usageState.monthlyUsed,
      monthlyLimit,
      cacheHits: usageState.cacheHits,
      lastError: usageState.lastError,
      lastSuccessAt: usageState.lastSuccessAt,
    };
  }
  if (usageState.lastError && !usageState.lastSuccessAt) {
    return {
      status: 'ERROR',
      configured: true,
      message: usageState.lastError,
      dailyUsed: usageState.dailyUsed,
      dailyLimit,
      monthlyUsed: usageState.monthlyUsed,
      monthlyLimit,
      cacheHits: usageState.cacheHits,
      lastError: usageState.lastError,
      lastSuccessAt: usageState.lastSuccessAt,
    };
  }
  return {
    status: 'CONNECTED',
    configured: true,
    message: 'Tavily API key configured on server.',
    dailyUsed: usageState.dailyUsed,
    dailyLimit,
    monthlyUsed: usageState.monthlyUsed,
    monthlyLimit,
    cacheHits: usageState.cacheHits,
    lastError: usageState.lastError,
    lastSuccessAt: usageState.lastSuccessAt,
  };
}

function makeCacheKey(kind: string, payload: unknown): string {
  return crypto.createHash('sha256').update(`${kind}:${JSON.stringify(payload)}`).digest('hex');
}

function getCached<T>(key: string): T | null {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    responseCache.delete(key);
    return null;
  }
  usageState.cacheHits += 1;
  return entry.value as T;
}

function setCached<T>(key: string, value: T) {
  if (responseCache.size > 300) {
    const firstKey = responseCache.keys().next().value;
    if (firstKey) responseCache.delete(firstKey);
  }
  responseCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

function createTavilyError(message: string, code: 'NOT_CONFIGURED' | 'RATE_LIMITED' | 'TAVILY_ERROR') {
  return Object.assign(new Error(message), {
    code,
    missingCredential: code === 'NOT_CONFIGURED' ? 'TAVILY_API_KEY' : undefined,
  });
}

async function withRetries<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('429') ||
        msg.includes('500') ||
        msg.includes('502') ||
        msg.includes('503') ||
        msg.includes('504') ||
        msg.toLowerCase().includes('timeout') ||
        msg.toLowerCase().includes('network');
      if (msg.includes('429')) {
        usageState.rateLimitedUntil = Date.now() + 60_000;
      }
      if (!isTransient || attempt === maxRetries) {
        break;
      }
      const backoffMs = 450 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }
  throw lastErr;
}

function assertTavilyReady(limits?: { dailyLimit?: number; monthlyLimit?: number }) {
  const apiKey = process.env.TAVILY_API_KEY?.trim();
  if (!apiKey) {
    throw createTavilyError(TAVILY_NOT_CONFIGURED_MESSAGE, 'NOT_CONFIGURED');
  }
  rolloverUsageWindows();
  const { dailyLimit, monthlyLimit } = getTavilyLimits(limits);
  if (usageState.dailyUsed >= dailyLimit) {
    throw createTavilyError(`Tavily daily limit (${dailyLimit}) reached.`, 'RATE_LIMITED');
  }
  if (usageState.monthlyUsed >= monthlyLimit) {
    throw createTavilyError(`Tavily monthly limit (${monthlyLimit}) reached.`, 'RATE_LIMITED');
  }
  return tavily({ apiKey });
}

export interface TavilySearchHit {
  title: string;
  url: string;
  content: string;
  score: number;
  publishedDate?: string;
}

export async function tavilySearch(params: {
  query: string;
  maxResults?: number;
  searchDepth?: 'basic' | 'advanced';
  includeAnswer?: boolean;
  dailyLimit?: number;
  monthlyLimit?: number;
}): Promise<{
  query: string;
  answer?: string;
  results: TavilySearchHit[];
  cached: boolean;
  creditsUsed: number;
  responseTime: number;
}> {
  const cleanQuery = params.query.trim().slice(0, 400);
  if (!cleanQuery) {
    throw createTavilyError('Search query is required.', 'TAVILY_ERROR');
  }
  const maxResults = Math.min(15, Math.max(1, params.maxResults ?? 8));
  const searchDepth = params.searchDepth === 'advanced' ? 'advanced' : 'basic';

  const cacheKey = makeCacheKey('search', { cleanQuery, maxResults, searchDepth, includeAnswer: Boolean(params.includeAnswer) });
  const hit = getCached<{
    query: string;
    answer?: string;
    results: TavilySearchHit[];
    creditsUsed: number;
    responseTime: number;
  }>(cacheKey);
  if (hit) {
    return { ...hit, cached: true };
  }

  const client = assertTavilyReady({
    dailyLimit: params.dailyLimit,
    monthlyLimit: params.monthlyLimit,
  });

  try {
    const resp = await withRetries(() =>
      client.search(cleanQuery, {
        searchDepth,
        maxResults,
        includeAnswer: Boolean(params.includeAnswer),
        timeout: 15,
      })
    );

    const creditsUsed = resp.usage?.credits ?? (searchDepth === 'advanced' ? 2 : 1);
    usageState.dailyUsed += creditsUsed;
    usageState.monthlyUsed += creditsUsed;
    usageState.lastError = null;
    usageState.lastSuccessAt = new Date().toISOString();

    const formatted = {
      query: resp.query || cleanQuery,
      answer: resp.answer,
      results: (resp.results || []).map((r) => ({
        title: r.title || '',
        url: r.url || '',
        content: (r.content || '').slice(0, 1200),
        score: Number(r.score || 0),
        publishedDate: r.publishedDate,
      })),
      creditsUsed,
      responseTime: Number(resp.responseTime || 0),
    };
    setCached(cacheKey, formatted);
    return { ...formatted, cached: false };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Tavily search failed.';
    usageState.lastError = msg.slice(0, 240);
    throw err;
  }
}

export async function tavilyExtract(params: {
  urls: string[];
  extractDepth?: 'basic' | 'advanced';
  dailyLimit?: number;
  monthlyLimit?: number;
}): Promise<{
  results: { url: string; title: string | null; rawContent: string }[];
  failedResults: { url: string; error: string }[];
  creditsUsed: number;
  cached: boolean;
}> {
  const safeUrls: string[] = [];
  for (const raw of params.urls.slice(0, 5)) {
    const v = validatePublicAuditUrl(raw);
    if (v.valid && v.normalizedUrl) {
      safeUrls.push(v.normalizedUrl);
    }
  }
  if (!safeUrls.length) {
    throw createTavilyError('At least one valid public URL is required for Tavily Extract.', 'TAVILY_ERROR');
  }

  const cacheKey = makeCacheKey('extract', { safeUrls, extractDepth: params.extractDepth || 'basic' });
  const hit = getCached<{
    results: { url: string; title: string | null; rawContent: string }[];
    failedResults: { url: string; error: string }[];
    creditsUsed: number;
  }>(cacheKey);
  if (hit) {
    return { ...hit, cached: true };
  }

  const client = assertTavilyReady({
    dailyLimit: params.dailyLimit,
    monthlyLimit: params.monthlyLimit,
  });

  try {
    const resp = await withRetries(() =>
      client.extract(safeUrls, {
        extractDepth: params.extractDepth === 'advanced' ? 'advanced' : 'basic',
        format: 'text',
        timeout: 15,
      })
    );
    const creditsUsed = resp.usage?.credits ?? 1;
    usageState.dailyUsed += creditsUsed;
    usageState.monthlyUsed += creditsUsed;
    usageState.lastError = null;
    usageState.lastSuccessAt = new Date().toISOString();

    const formatted = {
      results: (resp.results || []).map((r) => ({
        url: r.url,
        title: r.title,
        rawContent: (r.rawContent || '').slice(0, 5000),
      })),
      failedResults: resp.failedResults || [],
      creditsUsed,
    };
    setCached(cacheKey, formatted);
    return { ...formatted, cached: false };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Tavily extract failed.';
    usageState.lastError = msg.slice(0, 240);
    throw err;
  }
}

export async function tavilyCrawl(params: {
  url: string;
  instructions?: string;
  limit?: number;
  dailyLimit?: number;
  monthlyLimit?: number;
}): Promise<{
  baseUrl: string;
  results: { url: string; rawContent: string }[];
  creditsUsed: number;
  cached: boolean;
}> {
  const v = validatePublicAuditUrl(params.url);
  if (!v.valid || !v.normalizedUrl) {
    throw createTavilyError(v.error || 'Invalid URL for Tavily Crawl.', 'TAVILY_ERROR');
  }

  const limit = Math.min(5, Math.max(1, params.limit ?? 3));
  const instructions = params.instructions?.trim().slice(0, 300);
  const cacheKey = makeCacheKey('crawl', { url: v.normalizedUrl, limit, instructions });
  const hit = getCached<{
    baseUrl: string;
    results: { url: string; rawContent: string }[];
    creditsUsed: number;
  }>(cacheKey);
  if (hit) {
    return { ...hit, cached: true };
  }

  const client = assertTavilyReady({
    dailyLimit: params.dailyLimit,
    monthlyLimit: params.monthlyLimit,
  });

  try {
    const resp = await withRetries(() =>
      client.crawl(v.normalizedUrl!, {
        maxDepth: 1,
        limit,
        instructions: instructions || 'Inspect contact, services, booking, and enquiry pages.',
        format: 'text',
        timeout: 20,
      })
    );
    const creditsUsed = resp.usage?.credits ?? 2;
    usageState.dailyUsed += creditsUsed;
    usageState.monthlyUsed += creditsUsed;
    usageState.lastError = null;
    usageState.lastSuccessAt = new Date().toISOString();

    const formatted = {
      baseUrl: resp.baseUrl || v.normalizedUrl,
      results: (resp.results || []).map((r) => ({
        url: r.url,
        rawContent: (r.rawContent || '').slice(0, 4000),
      })),
      creditsUsed,
    };
    setCached(cacheKey, formatted);
    return { ...formatted, cached: false };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Tavily crawl failed.';
    usageState.lastError = msg.slice(0, 240);
    throw err;
  }
}

export async function testTavilyConnection(): Promise<{
  ok: boolean;
  latencyMs: number;
  replyPreview: string;
}> {
  const start = Date.now();
  const res = await tavilySearch({
    query: 'HackifyPro software development Pune',
    maxResults: 1,
    searchDepth: 'basic',
  });
  return {
    ok: true,
    latencyMs: Date.now() - start,
    replyPreview: `Returned ${res.results.length} real result(s) in ${res.responseTime}s`,
  };
}
