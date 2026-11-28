import fs from 'node:fs';
import path from 'node:path';
import { buildDedupKey } from './dedup';
import type {
  CoverageAreaTask,
  CoverageDiscoveredBusiness,
  CoverageJobRecord,
  ProviderHealthEnum,
  WebsiteClassification,
} from './types';
import { isThirdPartyDirectoryOrSocialUrl } from './websiteVerification';

const GMP_SOLUTION_ID = 'gmp_git_agentskills_v1';
const RUNTIME_DIR = path.join(process.cwd(), '.hackifypro_runtime');
const COVERAGE_STORE_FILE = path.join(RUNTIME_DIR, 'coverage_jobs.json');

// Places Text Search (New) Enterprise field mask (~$35/1000 reqs after free cap)
const TEXT_SEARCH_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.websiteUri',
  'places.nationalPhoneNumber',
  'places.googleMapsUri',
  'places.types',
  'places.primaryType',
  'places.businessStatus',
  'places.rating',
  'places.userRatingCount',
  'nextPageToken',
].join(',');

const NEARBY_SEARCH_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.websiteUri',
  'places.nationalPhoneNumber',
  'places.googleMapsUri',
  'places.types',
  'places.primaryType',
  'places.businessStatus',
  'places.rating',
  'places.userRatingCount',
].join(',');

const PLACE_DETAILS_FIELD_MASK = [
  'id',
  'displayName',
  'formattedAddress',
  'businessStatus',
  'googleMapsUri',
  'websiteUri',
  'nationalPhoneNumber',
  'internationalPhoneNumber',
  'regularOpeningHours',
  'rating',
  'userRatingCount',
  'types',
  'primaryType',
].join(',');

const ESTIMATED_COST_PER_ENTERPRISE_SEARCH_USD = 0.035;
const ESTIMATED_COST_PER_DETAILS_USD = 0.025;

// Google Places Table A primary/included types for HackifyPro categories
const CATEGORY_TO_PLACE_TYPES: Record<string, string[]> = {
  'Restaurants and cafes': ['restaurant', 'cafe'],
  Hotels: ['hotel', 'lodging'],
  'Hospitals and clinics': ['hospital', 'doctor', 'medical_clinic', 'dentist'],
  'Salons and spas': ['beauty_salon', 'hair_salon', 'spa'],
  'Gyms and fitness centres': ['gym', 'fitness_center'],
  'Coaching classes': ['school', 'educational_institution'],
  'Schools and colleges': ['school', 'university', 'secondary_school'],
  'Real estate agencies': ['real_estate_agency'],
  'Travel agencies': ['travel_agency'],
  'Car and bike rental businesses': ['car_rental'],
  'Repair and service centres': ['car_repair', 'electronics_store'],
  Manufacturers: ['store'],
  Wholesalers: ['wholesaler'],
  'Retail shops': ['store', 'clothing_store', 'shopping_mall'],
  'Local service providers': ['electrician', 'plumber', 'locksmith'],
  'Other small and medium businesses': ['store'],
};

const COUNTRY_TO_REGION_CODE: Record<string, string> = {
  India: 'IN',
  'United Arab Emirates': 'AE',
  Singapore: 'SG',
  'United Kingdom': 'GB',
  'United States': 'US',
  Australia: 'AU',
};

export interface GooglePlaceRaw {
  id?: string;
  displayName?: { text?: string; languageCode?: string };
  formattedAddress?: string;
  websiteUri?: string;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  googleMapsUri?: string;
  types?: string[];
  primaryType?: string;
  businessStatus?: string;
  rating?: number;
  userRatingCount?: number;
  regularOpeningHours?: { weekdayDescriptions?: string[]; openNow?: boolean };
}

export interface GoogleMapsHealthResult {
  status: ProviderHealthEnum;
  configured: boolean;
  keySource: 'GOOGLE_MAPS_API_KEY' | 'GOOGLE_PLACES_API_KEY' | 'NONE';
  message: string;
  httpStatus?: number;
}

export function getGoogleMapsApiKey(): {
  key: string;
  source: 'GOOGLE_MAPS_API_KEY' | 'GOOGLE_PLACES_API_KEY' | 'NONE';
} {
  const mapsKey = process.env.GOOGLE_MAPS_API_KEY?.trim();
  if (mapsKey) return { key: mapsKey, source: 'GOOGLE_MAPS_API_KEY' };
  const legacyKey = process.env.GOOGLE_PLACES_API_KEY?.trim();
  if (legacyKey) return { key: legacyKey, source: 'GOOGLE_PLACES_API_KEY' };
  return { key: '', source: 'NONE' };
}

export function classifyGooglePlacesApiError(
  httpStatus?: number,
  errorBody?: string
): { status: ProviderHealthEnum; message: string } {
  const raw = (errorBody || '').slice(0, 320);
  const lower = raw.toLowerCase();
  if (httpStatus === 429 || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return { status: 'RATE LIMITED', message: raw || 'Google Places API rate limit or quota exceeded (429).' };
  }
  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    lower.includes('permission_denied') ||
    lower.includes('request_denied') ||
    lower.includes('api key not valid') ||
    lower.includes('has not been used in project') ||
    lower.includes('billing')
  ) {
    return {
      status: 'PERMISSION REQUIRED',
      message: raw || `Google Places API permission/billing restriction (HTTP ${httpStatus ?? 403}).`,
    };
  }
  return {
    status: 'ERROR',
    message: raw || `Google Places API request failed${httpStatus ? ` (HTTP ${httpStatus})` : ''}.`,
  };
}

export async function testGoogleMapsConnection(): Promise<GoogleMapsHealthResult> {
  const { key, source } = getGoogleMapsApiKey();
  if (!key) {
    return {
      status: 'NOT CONFIGURED',
      configured: false,
      keySource: 'NONE',
      message: 'GOOGLE_MAPS_API_KEY is not set in server environment variables.',
    };
  }

  try {
    // Use Text Search Essentials ID-Only SKU (places.id) for lowest-cost connectivity verification
    const resp = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'places.id',
        'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
      },
      body: JSON.stringify({
        textQuery: 'restaurant in Mumbai',
        pageSize: 1,
        regionCode: 'IN',
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      const mapped = classifyGooglePlacesApiError(resp.status, txt);
      return {
        status: mapped.status,
        configured: true,
        keySource: source,
        message: mapped.message,
        httpStatus: resp.status,
      };
    }

    const data = (await resp.json()) as { places?: Array<{ id?: string }> };
    return {
      status: 'CONNECTED',
      configured: true,
      keySource: source,
      message: `Connected via ${source} (${data.places?.length ?? 0} sample Place ID verified).`,
      httpStatus: resp.status,
    };
  } catch (err) {
    return {
      status: 'ERROR',
      configured: true,
      keySource: source,
      message: err instanceof Error ? err.message : 'Network error calling Places API (New).',
    };
  }
}

export async function searchTextNew(params: {
  textQuery: string;
  pageSize?: number;
  pageToken?: string;
  regionCode?: string;
  locationBias?: { lat: number; lng: number; radiusMeters: number };
}): Promise<{ places: GooglePlaceRaw[]; nextPageToken?: string }> {
  const { key } = getGoogleMapsApiKey();
  if (!key) {
    throw new Error('GOOGLE_MAPS_API_KEY is not configured.');
  }

  const body: Record<string, unknown> = {
    textQuery: params.textQuery,
    pageSize: Math.min(20, Math.max(1, params.pageSize ?? 20)),
    languageCode: 'en',
  };
  if (params.pageToken) body.pageToken = params.pageToken;
  if (params.regionCode) body.regionCode = params.regionCode;
  if (params.locationBias) {
    body.locationBias = {
      circle: {
        center: {
          latitude: params.locationBias.lat,
          longitude: params.locationBias.lng,
        },
        radius: Math.min(50000, Math.max(500, params.locationBias.radiusMeters)),
      },
    };
  }

  const resp = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': TEXT_SEARCH_FIELD_MASK,
      'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  });

  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    const classified = classifyGooglePlacesApiError(resp.status, txt);
    const err = new Error(`[${classified.status}] ${classified.message}`);
    (err as Error & { statusCode?: number }).statusCode = resp.status;
    throw err;
  }

  const data = (await resp.json()) as { places?: GooglePlaceRaw[]; nextPageToken?: string };
  return {
    places: data.places || [],
    nextPageToken: data.nextPageToken,
  };
}

export async function searchNearbyNew(params: {
  lat: number;
  lng: number;
  radiusMeters: number;
  includedTypes: string[];
  maxResultCount?: number;
}): Promise<{ places: GooglePlaceRaw[] }> {
  const { key } = getGoogleMapsApiKey();
  if (!key) {
    throw new Error('GOOGLE_MAPS_API_KEY is not configured.');
  }

  const body: Record<string, unknown> = {
    locationRestriction: {
      circle: {
        center: {
          latitude: params.lat,
          longitude: params.lng,
        },
        radius: Math.min(50000, Math.max(500, params.radiusMeters)),
      },
    },
    includedTypes: params.includedTypes.slice(0, 10),
    maxResultCount: Math.min(20, Math.max(1, params.maxResultCount ?? 20)),
    rankPreference: 'POPULARITY',
    languageCode: 'en',
  };

  const resp = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': NEARBY_SEARCH_FIELD_MASK,
      'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  });

  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    const classified = classifyGooglePlacesApiError(resp.status, txt);
    const err = new Error(`[${classified.status}] ${classified.message}`);
    (err as Error & { statusCode?: number }).statusCode = resp.status;
    throw err;
  }

  const data = (await resp.json()) as { places?: GooglePlaceRaw[] };
  return { places: data.places || [] };
}

export async function getPlaceDetailsNew(placeId: string): Promise<{
  place: GooglePlaceRaw;
  estimatedCostUsd: number;
}> {
  const { key } = getGoogleMapsApiKey();
  if (!key) {
    throw new Error('GOOGLE_MAPS_API_KEY is not configured.');
  }

  const resp = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId.trim())}`, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': PLACE_DETAILS_FIELD_MASK,
      'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
    },
    signal: AbortSignal.timeout(12000),
  });

  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    const classified = classifyGooglePlacesApiError(resp.status, txt);
    const err = new Error(`[${classified.status}] ${classified.message}`);
    (err as Error & { statusCode?: number }).statusCode = resp.status;
    throw err;
  }

  const place = (await resp.json()) as GooglePlaceRaw;
  return { place, estimatedCostUsd: ESTIMATED_COST_PER_DETAILS_USD };
}

async function geocodeAreaCoordinates(query: string): Promise<{ lat: number; lng: number } | null> {
  try {
    const resp = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`,
      {
        headers: {
          'User-Agent': 'HackifyPro-AI-Sales-Engine/2.0 (B2B Coverage Geocoder)',
          'Accept-Language': 'en',
        },
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!resp.ok) return null;
    const rows = (await resp.json()) as Array<{ lat?: string; lon?: string }>;
    if (!rows.length || !rows[0].lat || !rows[0].lon) return null;
    const lat = Number(rows[0].lat);
    const lng = Number(rows[0].lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng };
  } catch {
    return null;
  }
}

function classifyInitialPlaceWebsiteStatus(websiteUri?: string): {
  websiteStatus: WebsiteClassification;
  website?: string;
  conflictingSignals?: string;
} {
  const cleanUrl = websiteUri?.trim();
  if (!cleanUrl) {
    // Never classify as NO WEBSITE FOUND solely because one listing lacks websiteUri
    return {
      websiteStatus: 'WEBSITE STATUS UNCERTAIN',
      website: undefined,
    };
  }
  if (isThirdPartyDirectoryOrSocialUrl(cleanUrl)) {
    return {
      websiteStatus: 'WEBSITE STATUS UNCERTAIN',
      website: cleanUrl,
      conflictingSignals: 'Google Places websiteUri points to a third-party directory or social profile — run multi-source verification before marking website-less.',
    };
  }
  return {
    websiteStatus: 'MANUAL VERIFICATION REQUIRED',
    website: cleanUrl,
  };
}

function normalizePlaceToCoverageRecord(
  place: GooglePlaceRaw,
  meta: {
    category: string;
    country: string;
    state: string;
    city: string;
    district?: string;
    area?: string;
    pinCode?: string;
  }
): CoverageDiscoveredBusiness | null {
  const name = place.displayName?.text?.trim();
  if (!name) return null;

  const { websiteStatus, website, conflictingSignals } = classifyInitialPlaceWebsiteStatus(place.websiteUri);
  const phone = place.nationalPhoneNumber?.trim() || place.internationalPhoneNumber?.trim();
  const dedupKey = buildDedupKey({
    businessName: name,
    city: meta.city,
    phone,
    website,
    placeId: place.id,
  });

  return {
    placeId: place.id,
    businessName: name,
    category: meta.category,
    country: meta.country,
    state: meta.state,
    city: meta.city,
    district: meta.district,
    area: meta.area,
    pinCode: meta.pinCode,
    address: place.formattedAddress?.trim(),
    phone,
    website,
    googleMapsUri: place.googleMapsUri?.trim(),
    businessStatus: place.businessStatus,
    rating: typeof place.rating === 'number' ? place.rating : undefined,
    userRatingCount: typeof place.userRatingCount === 'number' ? place.userRatingCount : undefined,
    sourceType: 'Google Places',
    sourceAttribution: ['Google Places'],
    websiteStatus,
    conflictingSignals,
    dedupKey,
    discoveredAt: new Date().toISOString(),
  };
}

// =========================================================================
// COVERAGE JOB STORE (PERSISTENT RUNTIME JSON)
// =========================================================================

const coverageJobsMap = new Map<string, CoverageJobRecord>();
let storeLoaded = false;

function ensureCoverageStoreLoaded() {
  if (storeLoaded) return;
  storeLoaded = true;
  try {
    if (fs.existsSync(COVERAGE_STORE_FILE)) {
      const raw = fs.readFileSync(COVERAGE_STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as CoverageJobRecord[];
      if (Array.isArray(parsed)) {
        for (const job of parsed) {
          if (job?.id) coverageJobsMap.set(job.id, job);
        }
      }
    }
  } catch {
    // Non-fatal
  }
}

function persistCoverageStore() {
  try {
    if (!fs.existsSync(RUNTIME_DIR)) {
      fs.mkdirSync(RUNTIME_DIR, { recursive: true });
    }
    const items = Array.from(coverageJobsMap.values())
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 30);
    fs.writeFileSync(COVERAGE_STORE_FILE, JSON.stringify(items, null, 2), 'utf8');
  } catch {
    // Non-fatal
  }
}

function recomputeCoverageStats(job: CoverageJobRecord) {
  const completedAreas = job.tasks.filter((t) => t.status === 'completed').length;
  const pendingAreas = job.tasks.filter((t) => t.status === 'pending' || t.status === 'running').length;
  const failedAreas = job.tasks.filter((t) => t.status === 'failed').length;
  const resultsReturned = job.tasks.reduce((sum, t) => sum + t.resultsReturned, 0);
  const duplicatesRemoved = job.tasks.reduce((sum, t) => sum + t.duplicatesRemoved, 0);
  const categoriesSearched = new Set(job.tasks.filter((t) => t.status === 'completed').map((t) => t.category)).size;

  job.stats.totalAreas = job.tasks.length;
  job.stats.completedAreas = completedAreas;
  job.stats.pendingAreas = pendingAreas;
  job.stats.failedAreas = failedAreas;
  job.stats.categoriesSearched = categoriesSearched;
  job.stats.resultsReturned = resultsReturned;
  job.stats.uniqueDiscovered = job.results.length;
  job.stats.duplicatesRemoved = duplicatesRemoved;
  job.stats.apiErrors = failedAreas;

  if (pendingAreas > 0) {
    job.status = 'Running';
  } else if (failedAreas > 0) {
    job.status = 'Partial (Errors)';
  } else {
    job.status = 'Completed';
  }
  job.updatedAt = new Date().toISOString();
}

async function executeCoverageTask(job: CoverageJobRecord, task: CoverageAreaTask) {
  task.status = 'running';
  task.error = undefined;
  task.updatedAt = new Date().toISOString();

  const existingKeys = new Set(job.results.map((r) => r.dedupKey));
  const regionCode = COUNTRY_TO_REGION_CODE[job.country] || undefined;

  try {
    let geoCenter: { lat: number; lng: number } | null = null;
    if (task.method === 'nearby' || task.method === 'both') {
      const geoQuery = [task.areaLabel, job.district, job.city, job.state, job.country, job.pinCode]
        .filter(Boolean)
        .join(', ');
      geoCenter = await geocodeAreaCoordinates(geoQuery);
    }

    // 1. Text Search (New) with nextPageToken pagination (up to 3 pages = 60 results per task per Google API limit)
    if (task.method === 'text' || task.method === 'both') {
      const locationStr = [task.areaLabel, job.city, job.district, job.state, job.pinCode, job.country]
        .filter(Boolean)
        .join(', ');
      const keywordPrefix = job.keyword ? `${job.keyword} ` : '';
      const textQuery = `${keywordPrefix}${task.category} in ${locationStr}`;

      let pageToken: string | undefined = task.nextPageToken;
      let pagesThisRun = 0;
      const maxPages = 3;

      while (pagesThisRun < maxPages) {
        const res = await searchTextNew({
          textQuery,
          pageSize: 20,
          pageToken,
          regionCode,
          locationBias: geoCenter ? { ...geoCenter, radiusMeters: job.radiusMeters } : undefined,
        });
        job.stats.apiRequestsCount += 1;
        job.stats.estimatedCostUsd = Number(
          (job.stats.estimatedCostUsd + ESTIMATED_COST_PER_ENTERPRISE_SEARCH_USD).toFixed(4)
        );
        task.pagesFetched += 1;
        pagesThisRun += 1;
        task.resultsReturned += res.places.length;

        for (const raw of res.places) {
          const normalized = normalizePlaceToCoverageRecord(raw, {
            category: task.category,
            country: job.country,
            state: job.state,
            city: job.city,
            district: job.district,
            area: task.areaLabel,
            pinCode: job.pinCode,
          });
          if (!normalized) continue;
          if (existingKeys.has(normalized.dedupKey)) {
            task.duplicatesRemoved += 1;
          } else {
            existingKeys.add(normalized.dedupKey);
            job.results.push(normalized);
            task.uniqueAdded += 1;
          }
        }

        if (!res.nextPageToken) {
          task.nextPageToken = undefined;
          break;
        }
        pageToken = res.nextPageToken;
        task.nextPageToken = pageToken;
        // Google requires a short pause before nextPageToken becomes valid
        await new Promise((r) => setTimeout(r, 400));
      }
    }

    // 2. Nearby Search (New) when method includes 'nearby' and area geocoding succeeded
    if ((task.method === 'nearby' || task.method === 'both') && geoCenter) {
      const includedTypes = CATEGORY_TO_PLACE_TYPES[task.category] || ['store'];
      const nearbyRes = await searchNearbyNew({
        lat: geoCenter.lat,
        lng: geoCenter.lng,
        radiusMeters: job.radiusMeters,
        includedTypes,
        maxResultCount: 20,
      });
      job.stats.apiRequestsCount += 1;
      job.stats.estimatedCostUsd = Number(
        (job.stats.estimatedCostUsd + ESTIMATED_COST_PER_ENTERPRISE_SEARCH_USD).toFixed(4)
      );
      task.pagesFetched += 1;
      task.resultsReturned += nearbyRes.places.length;

      for (const raw of nearbyRes.places) {
        const normalized = normalizePlaceToCoverageRecord(raw, {
          category: task.category,
          country: job.country,
          state: job.state,
          city: job.city,
          district: job.district,
          area: task.areaLabel,
          pinCode: job.pinCode,
        });
        if (!normalized) continue;
        if (existingKeys.has(normalized.dedupKey)) {
          task.duplicatesRemoved += 1;
        } else {
          existingKeys.add(normalized.dedupKey);
          job.results.push(normalized);
          task.uniqueAdded += 1;
        }
      }
    }

    task.status = 'completed';
    task.updatedAt = new Date().toISOString();
  } catch (err) {
    task.status = 'failed';
    task.error = err instanceof Error ? err.message : 'Google Places coverage task failed.';
    task.updatedAt = new Date().toISOString();
  }
}

export async function startCoverageJob(input: {
  ownerEmail: string;
  country: string;
  state: string;
  city: string;
  district?: string;
  pinCode?: string;
  keyword?: string;
  radiusMeters: number;
  searchMethod: 'text' | 'nearby' | 'both';
  categories: string[];
  areas: string[];
  maxTasksPerRun?: number;
}): Promise<CoverageJobRecord> {
  ensureCoverageStoreLoaded();
  const areas = input.areas.map((a) => a.trim()).filter(Boolean);
  const effectiveAreas = areas.length ? areas : [input.city];
  const categories = input.categories.map((c) => c.trim()).filter(Boolean);
  const effectiveCategories = categories.length ? categories : ['Restaurants and cafes'];

  const tasks: CoverageAreaTask[] = [];
  for (const areaLabel of effectiveAreas) {
    for (const category of effectiveCategories) {
      tasks.push({
        id: `task_${Date.now()}_${tasks.length}_${Math.random().toString(36).slice(2, 6)}`,
        areaLabel,
        category,
        method: input.searchMethod,
        status: 'pending',
        pagesFetched: 0,
        resultsReturned: 0,
        uniqueAdded: 0,
        duplicatesRemoved: 0,
        updatedAt: new Date().toISOString(),
      });
    }
  }

  const job: CoverageJobRecord = {
    id: `cov_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ownerEmail: input.ownerEmail,
    country: input.country || 'India',
    state: input.state || 'Maharashtra',
    city: input.city,
    district: input.district,
    pinCode: input.pinCode,
    keyword: input.keyword,
    radiusMeters: Math.min(50000, Math.max(500, input.radiusMeters || 5000)),
    searchMethod: input.searchMethod,
    categories: effectiveCategories,
    areas: effectiveAreas,
    status: 'Running',
    tasks,
    stats: {
      totalAreas: tasks.length,
      completedAreas: 0,
      pendingAreas: tasks.length,
      failedAreas: 0,
      categoriesSearched: 0,
      resultsReturned: 0,
      uniqueDiscovered: 0,
      duplicatesRemoved: 0,
      apiErrors: 0,
      apiRequestsCount: 0,
      estimatedCostUsd: 0,
    },
    apiNotice:
      'Google Places API (New) returns up to 20 results per page (max 60 results per area/category query via nextPageToken) and is subject to Google Cloud billing and quota limits. Splitting a city into sub-areas maximizes permitted coverage.',
    results: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  coverageJobsMap.set(job.id, job);

  const batchLimit = Math.max(1, Math.min(25, input.maxTasksPerRun ?? 12));
  const toRun = job.tasks.filter((t) => t.status === 'pending').slice(0, batchLimit);
  for (const task of toRun) {
    await executeCoverageTask(job, task);
  }

  recomputeCoverageStats(job);
  persistCoverageStore();
  return job;
}

export async function resumeCoverageJob(jobId: string, maxTasksPerRun = 12): Promise<CoverageJobRecord> {
  ensureCoverageStoreLoaded();
  const job = coverageJobsMap.get(jobId);
  if (!job) throw new Error('Coverage job not found.');
  const pending = job.tasks.filter((t) => t.status === 'pending').slice(0, maxTasksPerRun);
  for (const task of pending) {
    await executeCoverageTask(job, task);
  }
  recomputeCoverageStats(job);
  persistCoverageStore();
  return job;
}

export async function retryFailedCoverageTasks(jobId: string): Promise<CoverageJobRecord> {
  ensureCoverageStoreLoaded();
  const job = coverageJobsMap.get(jobId);
  if (!job) throw new Error('Coverage job not found.');
  const failed = job.tasks.filter((t) => t.status === 'failed');
  for (const task of failed) {
    await executeCoverageTask(job, task);
  }
  recomputeCoverageStats(job);
  persistCoverageStore();
  return job;
}

export async function expandCoverageJob(
  jobId: string,
  extra: { areas?: string[]; categories?: string[]; radiusMeters?: number }
): Promise<CoverageJobRecord> {
  ensureCoverageStoreLoaded();
  const job = coverageJobsMap.get(jobId);
  if (!job) throw new Error('Coverage job not found.');

  if (extra.radiusMeters && extra.radiusMeters > 0) {
    job.radiusMeters = Math.min(50000, Math.max(500, extra.radiusMeters));
  }

  const newAreas = (extra.areas || []).map((a) => a.trim()).filter(Boolean);
  const newCategories = (extra.categories || []).map((c) => c.trim()).filter(Boolean);

  for (const a of newAreas) {
    if (!job.areas.includes(a)) job.areas.push(a);
  }
  for (const c of newCategories) {
    if (!job.categories.includes(c)) job.categories.push(c);
  }

  const existingPairs = new Set(job.tasks.map((t) => `${t.areaLabel.toLowerCase()}::${t.category.toLowerCase()}`));
  for (const areaLabel of job.areas) {
    for (const category of job.categories) {
      const pairKey = `${areaLabel.toLowerCase()}::${category.toLowerCase()}`;
      if (!existingPairs.has(pairKey)) {
        existingPairs.add(pairKey);
        job.tasks.push({
          id: `task_${Date.now()}_${job.tasks.length}_${Math.random().toString(36).slice(2, 6)}`,
          areaLabel,
          category,
          method: job.searchMethod,
          status: 'pending',
          pagesFetched: 0,
          resultsReturned: 0,
          uniqueAdded: 0,
          duplicatesRemoved: 0,
          updatedAt: new Date().toISOString(),
        });
      }
    }
  }

  const pending = job.tasks.filter((t) => t.status === 'pending').slice(0, 12);
  for (const task of pending) {
    await executeCoverageTask(job, task);
  }

  recomputeCoverageStats(job);
  persistCoverageStore();
  return job;
}

export function listCoverageJobs(): CoverageJobRecord[] {
  ensureCoverageStoreLoaded();
  return Array.from(coverageJobsMap.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getCoverageJob(jobId: string): CoverageJobRecord | undefined {
  ensureCoverageStoreLoaded();
  return coverageJobsMap.get(jobId);
}
