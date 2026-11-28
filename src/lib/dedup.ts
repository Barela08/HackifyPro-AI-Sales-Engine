import type { BusinessRecord } from './types.js';

export function normalizeBusinessName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(pvt|private|ltd|limited|llp|inc|co|company|services|solutions)\b/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

export function normalizeIndianPhone(phone?: string): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return digits;
}

export function normalizeDomain(website?: string): string {
  if (!website) return '';
  try {
    const withProto = /^https?:\/\//i.test(website.trim()) ? website.trim() : `https://${website.trim()}`;
    const u = new URL(withProto);
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function buildDedupKey(input: {
  businessName: string;
  city: string;
  phone?: string;
  website?: string;
  placeId?: string;
}): string {
  const normPlace = input.placeId?.trim();
  const normName = normalizeBusinessName(input.businessName);
  const normCity = input.city.toLowerCase().replace(/[^a-z0-9]/g, '');
  const normPhone = normalizeIndianPhone(input.phone);
  const normDomain = normalizeDomain(input.website);

  if (normPlace) {
    return `gp:${normPlace}`.slice(0, 220);
  }
  if (normPhone.length === 10) {
    return `ph:${normPhone}`;
  }
  if (normDomain) {
    return `dom:${normDomain}`;
  }
  return `nc:${normName}:${normCity}`.slice(0, 220);
}

export function findDuplicateBusiness(
  candidate: { businessName: string; city: string; phone?: string; website?: string; placeId?: string },
  existing: Pick<BusinessRecord, 'id' | 'businessName' | 'city' | 'phone' | 'website' | 'dedupKey' | 'placeId'>[]
): Pick<BusinessRecord, 'id' | 'businessName'> | null {
  const candidateKey = buildDedupKey(candidate);
  const candidatePlace = candidate.placeId?.trim();
  const candidatePhone = normalizeIndianPhone(candidate.phone);
  const candidateDomain = normalizeDomain(candidate.website);
  const candidateName = normalizeBusinessName(candidate.businessName);
  const candidateCity = candidate.city.toLowerCase().trim();

  for (const item of existing) {
    if (candidatePlace && item.placeId && item.placeId === candidatePlace) {
      return { id: item.id, businessName: item.businessName };
    }
    if (item.dedupKey === candidateKey) {
      return { id: item.id, businessName: item.businessName };
    }
    if (candidatePhone.length === 10 && normalizeIndianPhone(item.phone) === candidatePhone) {
      return { id: item.id, businessName: item.businessName };
    }
    if (candidateDomain && normalizeDomain(item.website) === candidateDomain) {
      return { id: item.id, businessName: item.businessName };
    }
    if (
      candidateName &&
      normalizeBusinessName(item.businessName) === candidateName &&
      item.city.toLowerCase().trim() === candidateCity
    ) {
      return { id: item.id, businessName: item.businessName };
    }
  }
  return null;
}

