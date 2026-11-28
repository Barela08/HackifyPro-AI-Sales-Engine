import { buildDedupKey, normalizeDomain, normalizeIndianPhone } from './dedup.js';
import type { ContactEligibility, PermissionStatus, SuppressionRecord } from './types.js';

export function mapPermissionToEligibility(
  permissionStatus?: PermissionStatus,
  contactEligibility?: ContactEligibility
): ContactEligibility {
  if (contactEligibility) return contactEligibility;
  switch (permissionStatus) {
    case 'Opted in':
      return 'CONSENT VERIFIED';
    case 'Opted out':
      return 'OPTED OUT';
    case 'Do not contact':
      return 'DO NOT CONTACT';
    case 'Public business contact':
    case 'Permission pending':
    default:
      return 'CONTACT PERMISSION UNKNOWN';
  }
}

export function mapEligibilityToPermission(eligibility: ContactEligibility): PermissionStatus {
  switch (eligibility) {
    case 'CONSENT VERIFIED':
    case 'CUSTOMER INITIATED':
      return 'Opted in';
    case 'OPTED OUT':
      return 'Opted out';
    case 'DO NOT CONTACT':
      return 'Do not contact';
    case 'CONTACT PERMISSION UNKNOWN':
    default:
      return 'Permission pending';
  }
}

export function isContactBlocked(eligibility: ContactEligibility): boolean {
  return eligibility === 'DO NOT CONTACT' || eligibility === 'OPTED OUT';
}

export function isPromotionalContactAllowed(eligibility: ContactEligibility): boolean {
  return eligibility === 'CONSENT VERIFIED' || eligibility === 'CUSTOMER INITIATED';
}

export function getEligibilityGuidance(eligibility: ContactEligibility): {
  allowedForPrep: boolean;
  approvedForPromotionalSend: boolean;
  warning: string | null;
} {
  if (eligibility === 'OPTED OUT' || eligibility === 'DO NOT CONTACT') {
    return {
      allowedForPrep: false,
      approvedForPromotionalSend: false,
      warning: 'Blocked: Contact opted out or marked DO NOT CONTACT. Promotional outreach and follow-ups are prohibited.',
    };
  }
  if (eligibility === 'CONTACT PERMISSION UNKNOWN') {
    return {
      allowedForPrep: true,
      approvedForPromotionalSend: false,
      warning: 'Permission unknown: Public contact does not grant promotional WhatsApp consent. Verify eligibility before sending.',
    };
  }
  return {
    allowedForPrep: true,
    approvedForPromotionalSend: true,
    warning: null,
  };
}

export function findSuppressedMatch(
  candidate: { businessName: string; city: string; phone?: string; website?: string },
  suppressionList: SuppressionRecord[]
): SuppressionRecord | null {
  const normPhone = normalizeIndianPhone(candidate.phone);
  const normDom = normalizeDomain(candidate.website);
  const dedupKey = buildDedupKey(candidate);

  for (const rec of suppressionList) {
    if (rec.dedupKey === dedupKey) return rec;
    if (normPhone && normPhone.length === 10 && rec.normalizedPhone === normPhone) return rec;
    if (normDom && rec.normalizedDomain === normDom) return rec;
  }
  return null;
}
