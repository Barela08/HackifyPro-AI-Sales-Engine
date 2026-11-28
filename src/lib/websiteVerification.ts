import type { VerificationState, WebsiteClassification } from './types';

const AGGREGATOR_HOSTS = new Set([
  'justdial.com',
  'sulekha.com',
  'indiamart.com',
  'tradeindia.com',
  'exportersindia.com',
  'zomato.com',
  'swiggy.com',
  'practo.com',
  'lybrate.com',
  'magicpin.in',
  'makemytrip.com',
  'goibibo.com',
  'booking.com',
  'tripadvisor.in',
  'tripadvisor.com',
  '99acres.com',
  'magicbricks.com',
  'nobroker.in',
  'urbancompany.com',
  'shiksha.com',
  'collegedunia.com',
  'facebook.com',
  'm.facebook.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'x.com',
  'twitter.com',
  'wa.me',
  'whatsapp.com',
  'maps.google.com',
  'goo.gl',
  'openstreetmap.org',
  'yellowpages.in',
]);

export function extractDomainHost(rawUrl?: string): string {
  if (!rawUrl || !rawUrl.trim()) return '';
  try {
    const withScheme = /^https?:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : `https://${rawUrl.trim()}`;
    return new URL(withScheme).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function isThirdPartyDirectoryOrSocialUrl(rawUrl?: string): boolean {
  const host = extractDomainHost(rawUrl);
  if (!host) return false;
  if (AGGREGATOR_HOSTS.has(host)) return true;
  for (const agg of AGGREGATOR_HOSTS) {
    if (host.endsWith(`.${agg}`)) return true;
  }
  return false;
}

export function tokenizeBusinessIdentity(name: string): string[] {
  const stopWords = new Set(['the', 'and', 'for', 'pvt', 'ltd', 'private', 'limited', 'llp', 'india', 'clinic', 'hotel', 'restaurant', 'cafe', 'shop', 'store', 'center', 'centre', 'services']);
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !stopWords.has(t));
}

export function doesUrlMatchBusinessIdentity(url: string, businessName: string, pageTitle = ''): boolean {
  if (isThirdPartyDirectoryOrSocialUrl(url)) return false;
  const host = extractDomainHost(url);
  if (!host) return false;
  const tokens = tokenizeBusinessIdentity(businessName);
  if (!tokens.length) return true;
  const haystack = `${host} ${pageTitle.toLowerCase()}`;
  return tokens.some((tok) => haystack.includes(tok));
}

export interface WebsiteClassificationInput {
  candidateUrl?: string;
  businessName: string;
  sourcesCheckedCount: number;
  searchSucceeded: boolean;
  probeAttempted: boolean;
  probeOk: boolean;
  httpStatus?: number;
  httpsEnabled?: boolean;
  loadTimeMs?: number;
  mobileViewport?: VerificationState;
  enquirySignals?: VerificationState;
  bookingSignals?: VerificationState;
  seoSignals?: VerificationState;
  accessibilitySignals?: VerificationState;
  brokenLinksCount?: number;
  identityMatched?: boolean;
}

export interface WebsiteClassificationResult {
  classification: WebsiteClassification;
  confidenceScore: number;
  confidenceLabel: 'High' | 'Medium' | 'Low';
  reasons: string[];
}

export function classifyWebsiteStatus(input: WebsiteClassificationInput): WebsiteClassificationResult {
  const reasons: string[] = [];

  if (!input.candidateUrl) {
    if (!input.searchSucceeded || input.sourcesCheckedCount < 2) {
      reasons.push('Multi-source search incomplete or external search provider unconfigured; cannot verify absence.');
      return {
        classification: 'WEBSITE STATUS UNCERTAIN',
        confidenceScore: 35,
        confidenceLabel: 'Low',
        reasons,
      };
    }
    reasons.push(`Checked ${input.sourcesCheckedCount} public sources without finding an official business domain.`);
    return {
      classification: 'NO WEBSITE FOUND',
      confidenceScore: Math.min(90, 55 + input.sourcesCheckedCount * 10),
      confidenceLabel: input.sourcesCheckedCount >= 3 ? 'High' : 'Medium',
      reasons,
    };
  }

  if (isThirdPartyDirectoryOrSocialUrl(input.candidateUrl)) {
    reasons.push(`Listed URL (${extractDomainHost(input.candidateUrl)}) is a third-party directory or social profile, not an official business website.`);
    return {
      classification: input.sourcesCheckedCount >= 2 && input.searchSucceeded ? 'NO WEBSITE FOUND' : 'WEBSITE STATUS UNCERTAIN',
      confidenceScore: input.sourcesCheckedCount >= 2 ? 75 : 45,
      confidenceLabel: input.sourcesCheckedCount >= 2 ? 'Medium' : 'Low',
      reasons,
    };
  }

  if (!input.probeAttempted) {
    reasons.push('Candidate URL found; live HTTP/HTML check has not run yet.');
    return {
      classification: 'MANUAL VERIFICATION REQUIRED',
      confidenceScore: 40,
      confidenceLabel: 'Low',
      reasons,
    };
  }

  if (!input.probeOk || (input.httpStatus !== undefined && input.httpStatus >= 400)) {
    reasons.push(
      input.httpStatus
        ? `Candidate domain responded with HTTP ${input.httpStatus}.`
        : 'Candidate domain failed to respond within timeout or blocked automated access.'
    );
    return {
      classification: 'WEBSITE UNAVAILABLE',
      confidenceScore: 70,
      confidenceLabel: 'Medium',
      reasons,
    };
  }

  if (input.identityMatched === false) {
    reasons.push('Live site responded, but domain/title did not clearly match business identity tokens.');
    return {
      classification: 'MANUAL VERIFICATION REQUIRED',
      confidenceScore: 45,
      confidenceLabel: 'Low',
      reasons,
    };
  }

  const severeIssues: string[] = [];
  const improvementGaps: string[] = [];

  if (input.httpsEnabled === false) severeIssues.push('HTTPS is not active');
  if (input.mobileViewport === 'Verified absent') severeIssues.push('Mobile viewport meta tag is missing');
  if ((input.loadTimeMs ?? 0) > 4500) severeIssues.push(`Slow page response (${input.loadTimeMs}ms)`);
  if ((input.brokenLinksCount ?? 0) > 0) severeIssues.push(`${input.brokenLinksCount} broken/invalid links detected`);

  if (input.enquirySignals === 'Not detected' || input.enquirySignals === 'Verified absent') {
    improvementGaps.push('Online enquiry form not detected');
  }
  if (input.bookingSignals === 'Not detected' || input.bookingSignals === 'Verified absent') {
    improvementGaps.push('Online booking option not detected');
  }
  if (input.seoSignals === 'Not detected' || input.seoSignals === 'Verified absent') {
    improvementGaps.push('Basic SEO metadata incomplete');
  }
  if (input.accessibilitySignals === 'Not detected' || input.accessibilitySignals === 'Verified absent') {
    improvementGaps.push('Accessibility attributes incomplete');
  }

  if (severeIssues.length >= 2 || (input.httpsEnabled === false && input.mobileViewport === 'Verified absent')) {
    reasons.push(...severeIssues, ...improvementGaps);
    return {
      classification: 'WEBSITE OUTDATED',
      confidenceScore: 88,
      confidenceLabel: 'High',
      reasons,
    };
  }

  if (severeIssues.length === 1 || improvementGaps.length >= 2) {
    reasons.push(...severeIssues, ...improvementGaps);
    return {
      classification: 'WEBSITE NEEDS IMPROVEMENT',
      confidenceScore: 85,
      confidenceLabel: 'High',
      reasons,
    };
  }

  reasons.push('Official website responded with HTTPS, mobile viewport, and core digital elements.');
  return {
    classification: 'WEBSITE VERIFIED',
    confidenceScore: 92,
    confidenceLabel: 'High',
    reasons,
  };
}
