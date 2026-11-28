import type {
  LeadCategory,
  VerificationState,
  WebsiteClassification,
  WebsiteFilterTab,
  WebsitePriorityGroup,
} from './types';

export const LEAD_QUALITY_RANK: Record<LeadCategory, number> = {
  Hot: 5,
  Warm: 4,
  Cold: 3,
  'Needs Verification': 2,
  'Not Suitable': 1,
};

/**
 * Website-First Priority Order:
 * Priority 1 — Businesses WITH Websites (verified, outdated, needs improvement, unavailable)
 * Priority 2 — Businesses WITHOUT Websites (no official website found after multi-source research)
 * Priority 3 — Uncertain Businesses (incomplete verification, conflicting data, manual check needed)
 */
export function classifyWebsitePriorityGroup(
  classification?: WebsiteClassification | string,
  websiteUrl?: string
): WebsitePriorityGroup {
  if (
    classification === 'WEBSITE VERIFIED' ||
    classification === 'WEBSITE OUTDATED' ||
    classification === 'WEBSITE NEEDS IMPROVEMENT' ||
    classification === 'WEBSITE UNAVAILABLE'
  ) {
    return 1;
  }
  if (classification === 'NO WEBSITE FOUND') {
    return 2;
  }
  if (
    classification === 'WEBSITE STATUS UNCERTAIN' ||
    classification === 'MANUAL VERIFICATION REQUIRED'
  ) {
    return 3;
  }
  // Fallback when only a URL string exists without classification
  if (websiteUrl && websiteUrl.trim().length > 0) {
    return 1;
  }
  return 3;
}

export function getWebsitePriorityGroupLabel(group: WebsitePriorityGroup): string {
  if (group === 1) return 'Priority 1 — Has Website';
  if (group === 2) return 'Priority 2 — No Website Found';
  return 'Priority 3 — Verification Needed';
}

export function getWebsiteDisplayLabel(
  classification?: WebsiteClassification | string,
  hasConflictingSignals?: boolean
): string {
  if (hasConflictingSignals && classification !== 'WEBSITE VERIFIED') {
    return 'WEBSITE FOUND — VERIFY IDENTITY';
  }
  switch (classification) {
    case 'WEBSITE VERIFIED':
      return 'VERIFIED OFFICIAL WEBSITE';
    case 'MANUAL VERIFICATION REQUIRED':
      return 'WEBSITE FOUND — VERIFY IDENTITY';
    case 'NO WEBSITE FOUND':
      return 'NO WEBSITE FOUND';
    case 'WEBSITE UNAVAILABLE':
      return 'WEBSITE UNAVAILABLE';
    case 'WEBSITE OUTDATED':
      return 'WEBSITE OUTDATED';
    case 'WEBSITE NEEDS IMPROVEMENT':
      return 'WEBSITE NEEDS IMPROVEMENT';
    default:
      return 'UNCERTAIN';
  }
}

export function matchesWebsiteFilterTab(
  classification: WebsiteClassification | string | undefined,
  websiteUrl: string | undefined,
  tab: WebsiteFilterTab
): boolean {
  if (tab === 'all') return true;
  if (tab === 'website_available') {
    return (
      classification === 'WEBSITE VERIFIED' ||
      classification === 'WEBSITE OUTDATED' ||
      classification === 'WEBSITE NEEDS IMPROVEMENT' ||
      classification === 'WEBSITE UNAVAILABLE' ||
      (!classification && Boolean(websiteUrl?.trim()))
    );
  }
  if (tab === 'website_not_found') {
    return classification === 'NO WEBSITE FOUND';
  }
  if (tab === 'website_needs_improvement') {
    return (
      classification === 'WEBSITE OUTDATED' ||
      classification === 'WEBSITE NEEDS IMPROVEMENT' ||
      classification === 'WEBSITE UNAVAILABLE'
    );
  }
  if (tab === 'website_verification_pending') {
    return (
      !classification ||
      classification === 'WEBSITE STATUS UNCERTAIN' ||
      classification === 'MANUAL VERIFICATION REQUIRED'
    );
  }
  return true;
}

export interface WebsiteFirstSortable {
  websiteStatus?: WebsiteClassification | string;
  website?: string;
  opportunityScore?: number;
  leadCategory?: LeadCategory;
  confidenceScore?: number;
}

export function sortLeadsWebsiteFirst<T extends WebsiteFirstSortable>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const groupA = classifyWebsitePriorityGroup(a.websiteStatus, a.website);
    const groupB = classifyWebsitePriorityGroup(b.websiteStatus, b.website);
    if (groupA !== groupB) return groupA - groupB;

    const scoreA = Number(a.opportunityScore ?? 0);
    const scoreB = Number(b.opportunityScore ?? 0);
    if (scoreB !== scoreA) return scoreB - scoreA;

    const qualA = a.leadCategory ? LEAD_QUALITY_RANK[a.leadCategory] : 2;
    const qualB = b.leadCategory ? LEAD_QUALITY_RANK[b.leadCategory] : 2;
    if (qualB !== qualA) return qualB - qualA;

    const confA = Number(a.confidenceScore ?? 0);
    const confB = Number(b.confidenceScore ?? 0);
    return confB - confA;
  });
}

export interface ScoreInput {
  category: string;
  hasPhone: boolean;
  hasEmail: boolean;
  hasAddress: boolean;
  websiteUrl?: string;
  websiteStatus: VerificationState;
  websiteClassification?: WebsiteClassification;
  mobileResponsive?: VerificationState;
  httpsStatus?: VerificationState;
  bookingOption?: VerificationState;
  enquiryOption?: VerificationState;
  activeEvidenceSignals?: number; // e.g., openingHours, reviews/news, verified source URLs
  isDuplicateOrUnverifiable?: boolean;
}

export interface ScoreBreakdown {
  totalScore: number;
  confidenceScore: number;
  confidence: 'High' | 'Medium' | 'Low';
  complexity: 'Low' | 'Medium' | 'High';
  leadCategory: LeadCategory;
  recommendedService: string;
  explanation: string;
  factors: { label: string; points: number; maxPoints: number; evidence: string }[];
}

const CATEGORY_SERVICE_MAP: Record<string, { service: string; complexity: 'Low' | 'Medium' | 'High' }> = {
  'Restaurants and cafes': { service: 'Restaurant Management, QR Digital Menu & Table Booking Website', complexity: 'Medium' },
  Restaurants: { service: 'Restaurant Management & Digital Menu Website', complexity: 'Medium' },
  Cafes: { service: 'Cafe Digital Menu & Order Website', complexity: 'Low' },
  Hotels: { service: 'Hotel Booking Website & Reservation CRM', complexity: 'High' },
  'Hospitals and clinics': { service: 'Clinic Appointment Booking & Patient Enquiry CRM', complexity: 'Medium' },
  Clinics: { service: 'Clinic Appointment Booking & Patient Enquiry System', complexity: 'Medium' },
  Hospitals: { service: 'Hospital Portal & Appointment Management System', complexity: 'High' },
  'Salons and spas': { service: 'Salon Appointment Booking & WhatsApp Follow-up CRM', complexity: 'Low' },
  Salons: { service: 'Salon Appointment Booking & WhatsApp Follow-up CRM', complexity: 'Low' },
  'Gyms and fitness centres': { service: 'Gym Membership Portal & Enquiry Automation', complexity: 'Low' },
  Gyms: { service: 'Membership Portal & Enquiry Automation', complexity: 'Low' },
  'Coaching classes': { service: 'Admission Enquiry CRM & Student Portal', complexity: 'Medium' },
  'Coaching institutes': { service: 'Admission Enquiry CRM & Student Portal', complexity: 'Medium' },
  'Schools and colleges': { service: 'Institution Website & Admission Management ERP', complexity: 'High' },
  Schools: { service: 'School Website & Admission Management ERP', complexity: 'High' },
  'Real estate agencies': { service: 'Property Listing Website & Lead CRM', complexity: 'Medium' },
  'Travel agencies': { service: 'Tour Booking Website & Lead Management CRM', complexity: 'Medium' },
  'Car and bike rental businesses': { service: 'Vehicle Inventory & Booking Management Portal', complexity: 'Medium' },
  'Car rental businesses': { service: 'Vehicle Inventory & Booking Management Portal', complexity: 'Medium' },
  'Repair and service centres': { service: 'Service Ticket Tracking & Online Booking Website', complexity: 'Medium' },
  Manufacturers: { service: 'B2B Product Catalogue Website & Custom ERP', complexity: 'High' },
  Wholesalers: { service: 'B2B Order Portal & Inventory Management', complexity: 'High' },
  Distributors: { service: 'Distributor Order & Inventory CRM', complexity: 'High' },
  'Retail shops': { service: 'E-Commerce Storefront & Order Tracking', complexity: 'Medium' },
  'Local service providers': { service: 'Business Website, Service Booking & Enquiry Automation', complexity: 'Low' },
  'Driving schools': { service: 'Batch Scheduling & Admission Enquiry System', complexity: 'Low' },
};

export function computeLeadCategory(
  totalScore: number,
  confidence: 'High' | 'Medium' | 'Low',
  isDuplicateOrUnverifiable?: boolean
): LeadCategory {
  if (isDuplicateOrUnverifiable) return 'Not Suitable';
  if (confidence === 'Low' && totalScore < 55) return 'Needs Verification';
  if (totalScore >= 75 && confidence !== 'Low') return 'Hot';
  if (totalScore >= 55) return 'Warm';
  if (confidence === 'Low') return 'Needs Verification';
  return 'Cold';
}

export function computeExplainableLeadScore(input: ScoreInput): ScoreBreakdown {
  if (input.isDuplicateOrUnverifiable) {
    return {
      totalScore: 0,
      confidenceScore: 15,
      confidence: 'Low',
      complexity: 'Low',
      leadCategory: 'Not Suitable',
      recommendedService: 'Manual Verification Only',
      explanation: 'Duplicate or unverifiable business record — excluded from qualified scoring.',
      factors: [
        {
          label: 'Qualification Gate',
          points: 0,
          maxPoints: 100,
          evidence: 'Marked as duplicate or unverifiable business',
        },
      ],
    };
  }

  const factors: ScoreBreakdown['factors'] = [];

  // 1. Active Business & Contactability Evidence (0–25 pts)
  let contactPts = 0;
  const contactEvidence: string[] = [];
  if (input.hasPhone) {
    contactPts += 12;
    contactEvidence.push('public phone present');
  }
  if (input.hasEmail) {
    contactPts += 5;
    contactEvidence.push('public email present');
  }
  if (input.hasAddress) {
    contactPts += 4;
    contactEvidence.push('address recorded');
  }
  if ((input.activeEvidenceSignals ?? 0) > 0) {
    contactPts += 4;
    contactEvidence.push('additional public activity signals observed');
  }
  factors.push({
    label: 'Active Business & Contactability',
    points: contactPts,
    maxPoints: 25,
    evidence: contactEvidence.length ? contactEvidence.join(', ') : 'No public contact fields verified yet',
  });

  // 2. Website & Digital Gap Opportunity (0–50 pts)
  let digitalPts = 0;
  let digitalEvidence = '';
  const cls = input.websiteClassification;

  if (cls === 'NO WEBSITE FOUND' || (!input.websiteUrl && input.websiteStatus === 'Verified absent')) {
    digitalPts = 45;
    digitalEvidence = 'No official website listed/verified — strong greenfield website & booking opportunity';
  } else if (cls === 'WEBSITE OUTDATED') {
    digitalPts = 42;
    digitalEvidence = 'Website verified outdated (missing HTTPS/mobile viewport or slow/broken links)';
  } else if (cls === 'WEBSITE UNAVAILABLE') {
    digitalPts = 36;
    digitalEvidence = 'Listed website is unavailable or returning HTTP error';
  } else if (cls === 'WEBSITE NEEDS IMPROVEMENT') {
    digitalPts = 32;
    const gaps: string[] = [];
    if (input.enquiryOption === 'Not detected' || input.enquiryOption === 'Verified absent') gaps.push('missing enquiry form');
    if (input.bookingOption === 'Not detected' || input.bookingOption === 'Verified absent') gaps.push('missing booking flow');
    if (input.mobileResponsive === 'Verified absent') gaps.push('mobile viewport absent');
    if (input.httpsStatus === 'Verified absent') gaps.push('HTTPS absent');
    digitalEvidence = gaps.length ? `Website needs improvement (${gaps.join(', ')})` : 'Website needs modernization & conversion flow';
  } else if (cls === 'WEBSITE VERIFIED' || input.websiteStatus === 'Verified present') {
    digitalPts += 12;
    const gaps: string[] = [];
    if (input.httpsStatus === 'Verified absent') {
      digitalPts += 10;
      gaps.push('HTTPS verified absent');
    }
    if (input.mobileResponsive === 'Verified absent') {
      digitalPts += 10;
      gaps.push('mobile viewport verified absent');
    }
    if (input.bookingOption === 'Not detected' || input.bookingOption === 'Verified absent') {
      digitalPts += 8;
      gaps.push('online booking not detected');
    }
    if (input.enquiryOption === 'Not detected' || input.enquiryOption === 'Verified absent') {
      digitalPts += 8;
      gaps.push('online enquiry form not detected');
    }
    digitalEvidence = gaps.length
      ? `Website verified present with observable gaps: ${gaps.join(', ')}`
      : 'Website verified present with core digital signals';
  } else {
    digitalPts = 18;
    digitalEvidence = `Website status is "${cls || input.websiteStatus}" — requires verification`;
  }
  factors.push({
    label: 'Verified Digital Opportunity',
    points: digitalPts,
    maxPoints: 50,
    evidence: digitalEvidence,
  });

  // 3. Service-Category Relevance (0–25 pts)
  const match = CATEGORY_SERVICE_MAP[input.category] ?? {
    service: 'Custom Business Website & CRM Automation',
    complexity: 'Medium' as const,
  };
  const relevancePts = CATEGORY_SERVICE_MAP[input.category] ? 25 : 15;
  factors.push({
    label: 'HackifyPro Service Alignment',
    points: relevancePts,
    maxPoints: 25,
    evidence: `Category "${input.category}" aligns with ${match.service}`,
  });

  const totalScore = Math.min(100, factors.reduce((acc, f) => acc + f.points, 0));

  const verifiedChecksCount =
    (input.hasPhone ? 1 : 0) +
    (input.hasAddress ? 1 : 0) +
    (input.websiteStatus === 'Verified present' || input.websiteStatus === 'Verified absent' || Boolean(cls && cls !== 'WEBSITE STATUS UNCERTAIN' && cls !== 'MANUAL VERIFICATION REQUIRED') ? 1 : 0);

  const confidence: ScoreBreakdown['confidence'] =
    verifiedChecksCount >= 3 ? 'High' : verifiedChecksCount === 2 ? 'Medium' : 'Low';
  const confidenceScore = verifiedChecksCount >= 3 ? 85 : verifiedChecksCount === 2 ? 62 : 35;

  const leadCategory = computeLeadCategory(totalScore, confidence, input.isDuplicateOrUnverifiable);
  const explanation = factors.map((f) => `${f.label} (${f.points}/${f.maxPoints}): ${f.evidence}`).join(' | ');

  return {
    totalScore,
    confidenceScore,
    confidence,
    complexity: match.complexity,
    leadCategory,
    recommendedService: match.service,
    explanation,
    factors,
  };
}
