import type { BusinessRecord, LeadRecord } from './types';

export function escapeCsvCell(val: unknown): string {
  const raw = String(val ?? '');
  // Mitigate CSV formula injection in Excel/Sheets
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportLeadsToCsv(leads: LeadRecord[]): string {
  const headers = [
    'Lead ID',
    'Business Name',
    'Category',
    'City',
    'State',
    'Phone',
    'Email',
    'Website',
    'Website Status',
    'Source',
    'Opportunity Score',
    'Lead Category',
    'Contact Eligibility',
    'Permission Status',
    'Pipeline Status',
    'Deal Value (INR)',
    'Next Follow-Up',
  ];

  const rows = leads.map((l) => [
    l.id,
    l.businessName,
    l.category,
    l.city,
    l.state,
    l.phone ?? '',
    l.email ?? '',
    l.website ?? '',
    l.websiteStatus ?? '',
    l.source ?? '',
    l.opportunityScore,
    l.leadCategory ?? '',
    l.contactEligibility ?? '',
    l.permissionStatus,
    l.status,
    l.dealValueInr,
    l.nextFollowUp ?? '',
  ]);

  return [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(','))
    .join('\r\n');
}

export function exportBusinessesToCsv(businesses: BusinessRecord[]): string {
  const headers = [
    'Business Name',
    'Category',
    'Country',
    'State',
    'District',
    'City',
    'Area',
    'PIN Code',
    'Phone',
    'Email',
    'Website',
    'Website Status',
    'Source',
    'Source URL',
    'Verification Status',
  ];

  const rows = businesses.map((b) => [
    b.businessName,
    b.category,
    b.country ?? 'India',
    b.state,
    b.district ?? '',
    b.city,
    b.area ?? '',
    b.pinCode ?? '',
    b.phone ?? '',
    b.email ?? '',
    b.website ?? '',
    b.websiteStatus ?? '',
    b.sourceType,
    b.sourceUrl ?? '',
    b.verificationStatus,
  ]);

  return [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(','))
    .join('\r\n');
}

export interface ParsedBusinessCsvRow {
  businessName: string;
  category: string;
  city: string;
  state: string;
  phone?: string;
  email?: string;
  website?: string;
  address?: string;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        out.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
  }
  out.push(current.trim());
  return out;
}

export function parseBusinessesCsv(csvText: string): { rows: ParsedBusinessCsvRow[]; errors: string[] } {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return { rows: [], errors: ['CSV must include a header row and at least one business row.'] };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idx = {
    businessName: headers.findIndex((h) => h.includes('business') || h === 'name'),
    category: headers.findIndex((h) => h.includes('category') || h.includes('type')),
    city: headers.findIndex((h) => h === 'city'),
    state: headers.findIndex((h) => h === 'state'),
    phone: headers.findIndex((h) => h.includes('phone') || h.includes('mobile')),
    email: headers.findIndex((h) => h.includes('email')),
    website: headers.findIndex((h) => h.includes('website') || h.includes('url')),
    address: headers.findIndex((h) => h.includes('address')),
  };

  if (idx.businessName === -1 || idx.city === -1) {
    return { rows: [], errors: ['CSV headers must include at least "Business Name" and "City".'] };
  }

  const rows: ParsedBusinessCsvRow[] = [];
  const errors: string[] = [];

  for (let i = 1; i < lines.length && rows.length < 500; i++) {
    const cols = splitCsvLine(lines[i]);
    const businessName = cols[idx.businessName] ?? '';
    const city = cols[idx.city] ?? '';
    if (!businessName || !city) {
      errors.push(`Row ${i + 1}: missing required Business Name or City.`);
      continue;
    }
    rows.push({
      businessName: businessName.slice(0, 180),
      category: (idx.category >= 0 ? cols[idx.category] : '') || 'Other small and medium businesses',
      city: city.slice(0, 100),
      state: (idx.state >= 0 ? cols[idx.state] : '') || 'Other India',
      phone: idx.phone >= 0 ? cols[idx.phone] : undefined,
      email: idx.email >= 0 ? cols[idx.email] : undefined,
      website: idx.website >= 0 ? cols[idx.website] : undefined,
      address: idx.address >= 0 ? cols[idx.address] : undefined,
    });
  }

  return { rows, errors };
}
