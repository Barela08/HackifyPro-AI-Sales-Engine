import React, { useState } from 'react';
import {
  Search,
  Plus,
  Upload,
  Download,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Bookmark,
  Sparkles,
  Globe,
  ShieldAlert,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { createRecord, updateRecord } from '../../firebase';
import { authedFetch } from '../../lib/api';
import { buildDedupKey, findDuplicateBusiness } from '../../lib/dedup';
import { findSuppressedMatch, mapPermissionToEligibility } from '../../lib/consent';
import {
  classifyWebsitePriorityGroup,
  computeExplainableLeadScore,
  getWebsiteDisplayLabel,
  getWebsitePriorityGroupLabel,
  matchesWebsiteFilterTab,
  sortLeadsWebsiteFirst,
} from '../../lib/scoring';
import { exportBusinessesToCsv, parseBusinessesCsv } from '../../lib/csv';
import { buildLeadPitchInput, buildSalespersonPitch } from '../../lib/salesPitchBuilder';
import { clampOptString, clampString } from '../../lib/validation';
import {
  BUSINESS_CATEGORIES,
  INDIAN_STATES,
  OPPORTUNITY_SEARCH_MODES,
  SUPPORTED_COUNTRIES,
  type BusinessRecord,
  type CoverageDiscoveredBusiness,
  type CoverageJobRecord,
  type ModuleId,
  type OpportunitySearchMode,
  type UserProfile,
  type VerificationState,
  type WebsiteClassification,
  type WebsiteFilterTab,
} from '../../lib/types';
import type { WorkspaceData } from '../../hooks/useWorkspaceData';

interface DiscoveredCandidate {
  placeId?: string;
  businessName: string;
  category: string;
  country?: string;
  city: string;
  district?: string;
  state: string;
  area?: string;
  pinCode?: string;
  address?: string;
  website?: string;
  websiteStatus?: WebsiteClassification;
  phone?: string;
  email?: string;
  socialLinks?: string;
  openingHours?: string;
  rating?: number;
  userRatingCount?: number;
  sourceType: 'OpenStreetMap' | 'Tavily Research' | 'Google Places' | 'Serper Search';
  sourceAttribution?: string;
  conflictingSignals?: string;
  sourceUrl?: string;
  verificationStatus: 'Unverified public listing';
}

const WEBSITE_FILTER_TABS: { id: WebsiteFilterTab; label: string }[] = [
  { id: 'all', label: 'All Businesses' },
  { id: 'website_available', label: 'Website Available' },
  { id: 'website_not_found', label: 'Website Not Found' },
  { id: 'website_needs_improvement', label: 'Website Needs Improvement' },
  { id: 'website_verification_pending', label: 'Website Verification Pending' },
];

export const BusinessFinderView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
  onNavigate?: (module: ModuleId) => void;
}> = ({ data, profile, onNavigate }) => {
  const [country, setCountry] = useState<string>('India');
  const [state, setState] = useState<string>('Maharashtra');
  const [citiesInput, setCitiesInput] = useState<string>('Pune');
  const [district, setDistrict] = useState('');
  const [area, setArea] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [businessNameFilter, setBusinessNameFilter] = useState('');
  const [keyword, setKeyword] = useState('');
  const [selectedCategories, setSelectedCategories] = useState<string[]>(['Restaurants and cafes']);
  const [opportunityMode, setOpportunityMode] = useState<OpportunitySearchMode>('all');
  const [sourceProvider, setSourceProvider] = useState<'OpenStreetMap' | 'Tavily Research' | 'Google Places' | 'Serper Search'>('Google Places');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [saveAsPreset, setSaveAsPreset] = useState(false);

  // Google Places Maximum Permitted Coverage Engine controls
  const [coverageMode, setCoverageMode] = useState(false);
  const [coverageAreasInput, setCoverageAreasInput] = useState('Kothrud, Baner, Viman Nagar, Hinjewadi');
  const [coverageRadiusMeters, setCoverageRadiusMeters] = useState(5000);
  const [coverageMethod, setCoverageMethod] = useState<'text' | 'nearby' | 'both'>('both');
  const [activeCoverageJob, setActiveCoverageJob] = useState<CoverageJobRecord | null>(null);
  const [coverageBusy, setCoverageBusy] = useState(false);
  const [expandAreaInput, setExpandAreaInput] = useState('');
  const [expandCategoryInput, setExpandCategoryInput] = useState('');

  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<DiscoveredCandidate[]>([]);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  // Manual entry form
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualCategory, setManualCategory] = useState<string>(BUSINESS_CATEGORIES[0]);
  const [manualCity, setManualCity] = useState('');
  const [manualState, setManualState] = useState('Maharashtra');
  const [manualPhone, setManualPhone] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [manualWebsite, setManualWebsite] = useState('');
  const [manualAddress, setManualAddress] = useState('');

  const toggleCategory = (cat: string) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? (prev.length > 1 ? prev.filter((c) => c !== cat) : prev) : [...prev, cat]
    );
  };

  const runSearch = async (targetPage = 1) => {
    setSearching(true);
    setSearchError(null);
    setActionMsg(null);
    const cities = citiesInput
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);

    try {
      const jobId = await createRecord('searchJobs', {
        ownerId: profile.uid,
        queryLabel: clampString(`${selectedCategories.join(', ')} in ${cities.join(', ') || pinCode || state}`, 260),
        status: 'Running',
        page: targetPage,
        resultCount: 0,
      });

      const res = await authedFetch<{
        provider: string;
        querySummary: string;
        page: number;
        totalCount: number;
        totalPages: number;
        results: DiscoveredCandidate[];
        message?: string;
      }>('/api/discover-businesses', {
        method: 'POST',
        body: JSON.stringify({
          country,
          states: [state],
          cities,
          district,
          area,
          pinCode,
          businessName: businessNameFilter,
          keyword,
          categories: selectedCategories,
          opportunityMode,
          provider: sourceProvider,
          page: targetPage,
          pageSize: 15,
        }),
      });

      setCandidates(res.results || []);
      setPage(res.page || targetPage);
      setTotalCount(res.totalCount || 0);
      setTotalPages(res.totalPages || 1);

      await updateRecord('searchJobs', jobId, {
        status: 'Completed',
        resultCount: (res.results || []).length,
      });

      await createRecord('searchHistory', {
        ownerId: profile.uid,
        queryLabel: clampString(res.querySummary, 260),
        country: clampString(country, 80),
        locations: clampString([area, cities.join(', '), district, state, pinCode].filter(Boolean).join(', ') || country, 300),
        categories: clampString(selectedCategories.join(', '), 300),
        opportunityMode,
        providersUsed: res.provider,
        resultCount: res.totalCount || (res.results || []).length,
        savedAsPreset: saveAsPreset,
      });

      await createRecord('usageMetrics', {
        ownerId: profile.uid,
        service: sourceProvider === 'Tavily Research' ? 'Tavily Search' : 'Business Discovery',
        creditsUsed: 1,
        status: 'success',
        details: clampString(res.querySummary, 380),
      });

      if (res.message) setActionMsg(res.message);
    } catch (err: unknown) {
      setSearchError(err instanceof Error ? err.message : 'Discovery query failed.');
    } finally {
      setSearching(false);
    }
  };

  const mapCoverageResultsToCandidates = (rows: CoverageDiscoveredBusiness[]): DiscoveredCandidate[] =>
    rows.map((r) => ({
      placeId: r.placeId,
      businessName: r.businessName,
      category: r.category,
      country: r.country,
      city: r.city,
      district: r.district,
      state: r.state,
      area: r.area,
      pinCode: r.pinCode,
      address: r.address,
      website: r.website,
      websiteStatus: r.websiteStatus,
      phone: r.phone,
      rating: r.rating,
      userRatingCount: r.userRatingCount,
      sourceType: 'Google Places',
      sourceAttribution: r.sourceAttribution.join(', '),
      conflictingSignals: r.conflictingSignals,
      sourceUrl: r.googleMapsUri,
      verificationStatus: 'Unverified public listing',
    }));

  const runCoverageDiscovery = async () => {
    setSearching(true);
    setCoverageBusy(true);
    setSearchError(null);
    setActionMsg(null);
    const city = citiesInput.split(',').map((c) => c.trim()).filter(Boolean)[0] || 'Pune';
    const areas = coverageAreasInput.split(',').map((a) => a.trim()).filter(Boolean);

    try {
      const res = await authedFetch<{ ok: boolean; job: CoverageJobRecord }>('/api/coverage/start', {
        method: 'POST',
        body: JSON.stringify({
          country,
          state,
          city,
          district,
          pinCode,
          keyword,
          radiusMeters: coverageRadiusMeters,
          searchMethod: coverageMethod,
          categories: selectedCategories,
          areas: areas.length ? areas : area ? [area] : [city],
          maxTasksPerRun: 12,
        }),
      });
      setActiveCoverageJob(res.job);
      const mapped = mapCoverageResultsToCandidates(res.job.results);
      setCandidates(mapped);
      setTotalCount(mapped.length);
      setTotalPages(1);
      setPage(1);
      setActionMsg(
        `Google Places Coverage Run: ${res.job.stats.uniqueDiscovered} unique businesses discovered across ${res.job.stats.completedAreas}/${res.job.stats.totalAreas} area-category cells (${res.job.stats.duplicatesRemoved} duplicates removed).`
      );
    } catch (err: unknown) {
      setSearchError(err instanceof Error ? err.message : 'Google Places coverage discovery failed.');
    } finally {
      setSearching(false);
      setCoverageBusy(false);
    }
  };

  const handleCoverageAction = async (action: 'resume' | 'retry-failed' | 'expand') => {
    if (!activeCoverageJob) return;
    setCoverageBusy(true);
    setSearchError(null);
    try {
      const endpoint =
        action === 'resume'
          ? `/api/coverage/${activeCoverageJob.id}/resume`
          : action === 'retry-failed'
            ? `/api/coverage/${activeCoverageJob.id}/retry-failed`
            : `/api/coverage/${activeCoverageJob.id}/expand`;
      const body =
        action === 'expand'
          ? {
              areas: expandAreaInput.split(',').map((a) => a.trim()).filter(Boolean),
              categories: expandCategoryInput ? [expandCategoryInput] : [],
              radiusMeters: coverageRadiusMeters,
            }
          : { maxTasksPerRun: 12 };

      const res = await authedFetch<{ ok: boolean; job: CoverageJobRecord }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setActiveCoverageJob(res.job);
      const mapped = mapCoverageResultsToCandidates(res.job.results);
      setCandidates(mapped);
      setTotalCount(mapped.length);
      setExpandAreaInput('');
      setExpandCategoryInput('');
      setActionMsg(
        `Coverage updated (${res.job.status}): ${res.job.stats.uniqueDiscovered} unique businesses · ${res.job.stats.completedAreas}/${res.job.stats.totalAreas} cells done.`
      );
    } catch (err: unknown) {
      setSearchError(err instanceof Error ? err.message : 'Coverage action failed.');
    } finally {
      setCoverageBusy(false);
    }
  };

  const handleDiscover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (coverageMode) {
      await runCoverageDiscovery();
      return;
    }
    await runSearch(1);
  };

  const saveBusinessAndPromote = async (item: {
    placeId?: string;
    businessName: string;
    category: string;
    country?: string;
    city: string;
    district?: string;
    state: string;
    area?: string;
    pinCode?: string;
    address?: string;
    website?: string;
    websiteStatus?: WebsiteClassification;
    phone?: string;
    email?: string;
    socialLinks?: string;
    openingHours?: string;
    rating?: number;
    userRatingCount?: number;
    sourceType: BusinessRecord['sourceType'];
    sourceAttribution?: string;
    conflictingSignals?: string;
    sourceUrl?: string;
    verificationStatus: BusinessRecord['verificationStatus'];
  }) => {
    const suppressed = findSuppressedMatch(item, data.suppressionList);
    if (suppressed) {
      setActionMsg(`Suppressed contact: "${item.businessName}" is on the Do-Not-Contact / Opted-Out list (${suppressed.reason}).`);
      return;
    }

    const dup = findDuplicateBusiness(item, data.businesses);
    if (dup) {
      setActionMsg(`Duplicate prevented: "${dup.businessName}" already exists in your directory.`);
      return;
    }

    const dedupKey = buildDedupKey(item);
    setSavingKey(dedupKey);
    try {
      const classification: WebsiteClassification =
        item.websiteStatus || (item.website ? 'MANUAL VERIFICATION REQUIRED' : 'WEBSITE STATUS UNCERTAIN');

      const bizId = await createRecord('businesses', {
        ownerId: profile.uid,
        businessName: clampString(item.businessName, 180),
        category: clampString(item.category, 80),
        country: clampOptString(item.country || country, 80),
        city: clampString(item.city, 100),
        district: clampOptString(item.district, 100),
        state: clampString(item.state, 100),
        area: clampOptString(item.area, 140),
        pinCode: clampOptString(item.pinCode, 12),
        address: clampOptString(item.address, 350),
        website: clampOptString(item.website, 300),
        websiteStatus: classification,
        phone: clampOptString(item.phone, 40),
        email: clampOptString(item.email, 200),
        socialLinks: clampOptString(item.socialLinks, 500),
        openingHours: clampOptString(item.openingHours, 200),
        placeId: clampOptString(item.placeId, 200),
        rating: typeof item.rating === 'number' ? item.rating : undefined,
        userRatingCount: typeof item.userRatingCount === 'number' ? item.userRatingCount : undefined,
        sourceType: item.sourceType,
        sourceAttribution: clampOptString(item.sourceAttribution || item.sourceType, 300),
        conflictingSignals: clampOptString(item.conflictingSignals, 600),
        sourceUrl: clampOptString(item.sourceUrl, 400),
        verificationStatus: item.verificationStatus,
        researchStatus: 'Pending',
        dedupKey,
      });

      const score = computeExplainableLeadScore({
        category: item.category,
        hasPhone: Boolean(item.phone),
        hasEmail: Boolean(item.email),
        hasAddress: Boolean(item.address),
        activeEvidenceSignals: item.openingHours || item.socialLinks ? 1 : 0,
        websiteUrl: item.website,
        websiteStatus: item.website ? 'Not detected' : 'Unable to verify',
        websiteClassification: classification,
      });

      const leadId = await createRecord('leads', {
        ownerId: profile.uid,
        assignedTo: profile.uid,
        businessId: bizId,
        placeId: clampOptString(item.placeId, 200),
        businessName: clampString(item.businessName, 180),
        category: clampString(item.category, 80),
        country: clampOptString(item.country || country, 80),
        city: clampString(item.city, 100),
        state: clampString(item.state, 100),
        area: clampOptString(item.area, 140),
        phone: clampOptString(item.phone, 40),
        email: clampOptString(item.email, 200),
        website: clampOptString(item.website, 300),
        socialLinks: clampOptString(item.socialLinks, 500),
        source: item.sourceType,
        sourceAttribution: clampOptString(item.sourceAttribution || item.sourceType, 300),
        conflictingSignals: clampOptString(item.conflictingSignals, 600),
        sourceUrls: clampOptString(item.sourceUrl, 1000),
        websiteStatus: classification,
        researchEvidence: clampString(score.explanation, 1500),
        opportunityScore: score.totalScore,
        confidenceScore: score.confidenceScore,
        leadCategory: score.leadCategory,
        interestedService: score.recommendedService,
        permissionStatus: 'Permission pending',
        contactEligibility: 'CONTACT PERMISSION UNKNOWN',
        status: 'New',
        dealValueInr: 0,
        archived: false,
      });

      await createRecord('leadScores', {
        ownerId: profile.uid,
        leadId,
        totalScore: score.totalScore,
        confidence: score.confidence,
        complexity: score.complexity,
        recommendedService: score.recommendedService,
        explanation: clampString(score.explanation, 1500),
      });

      if (score.totalScore >= 75) {
        await createRecord('notifications', {
          ownerId: profile.uid,
          eventType: 'High-Opportunity Lead',
          title: `High-opportunity lead: ${item.businessName}`,
          message: `${item.businessName} (${item.city}) scored ${score.totalScore}/100 for ${score.recommendedService}.`,
          severity: 'info',
          read: false,
        });
      }

      setActionMsg(`Saved "${item.businessName}" to Directory & Leads (Score: ${score.totalScore}/100 · ${score.leadCategory}).`);
    } catch (err: unknown) {
      setSearchError(err instanceof Error ? err.message : 'Failed to save business.');
    } finally {
      setSavingKey(null);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualName.trim() || !manualCity.trim()) return;
    await saveBusinessAndPromote({
      businessName: manualName,
      category: manualCategory,
      country,
      city: manualCity,
      state: manualState,
      phone: manualPhone || undefined,
      email: manualEmail || undefined,
      website: manualWebsite || undefined,
      websiteStatus: manualWebsite ? 'MANUAL VERIFICATION REQUIRED' : 'NO WEBSITE FOUND',
      address: manualAddress || undefined,
      sourceType: 'Manual Entry',
      verificationStatus: 'Manual entry',
    });
    setManualName('');
    setManualCity('');
    setManualPhone('');
    setManualEmail('');
    setManualWebsite('');
    setManualAddress('');
    setShowManualForm(false);
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseBusinessesCsv(text);
    if (parsed.errors.length && !parsed.rows.length) {
      setSearchError(parsed.errors.join(' '));
      return;
    }
    let imported = 0;
    let skipped = 0;
    for (const row of parsed.rows) {
      const dup = findDuplicateBusiness(row, data.businesses);
      const sup = findSuppressedMatch(row, data.suppressionList);
      if (dup || sup) {
        skipped++;
        continue;
      }
      await saveBusinessAndPromote({
        ...row,
        sourceType: 'CSV Import',
        verificationStatus: 'Manual entry',
      });
      imported++;
    }
    setActionMsg(`CSV Import complete: ${imported} imported, ${skipped} duplicates/suppressed skipped.`);
    e.target.value = '';
  };

  const handleExportBusinesses = () => {
    const csv = exportBusinessesToCsv(data.businesses);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hackifypro-businesses-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Website Opportunity Finder (HackifyPro)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Discover genuine businesses without official websites, outdated sites, or missing booking/enquiry systems using OpenStreetMap, Tavily Research, Google Places, or Serper.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowManualForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Manual Entry
            </button>
            <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>Import CSV</span>
              <input type="file" accept=".csv" onChange={handleCsvUpload} className="sr-only" />
            </label>
            <button
              type="button"
              onClick={handleExportBusinesses}
              disabled={data.businesses.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('search-results')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 rounded-lg hover:bg-indigo-100 cursor-pointer"
              >
                Saved Directory ({data.businesses.length})
              </button>
            )}
          </div>
        </div>

        <form onSubmit={handleDiscover} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label htmlFor="bf-country" className="block text-xs font-medium text-slate-700 mb-1">Country</label>
              <select
                id="bf-country"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900"
              >
                {SUPPORTED_COUNTRIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bf-state" className="block text-xs font-medium text-slate-700 mb-1">State / Region</label>
              <select
                id="bf-state"
                value={state}
                onChange={(e) => setState(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900"
              >
                {INDIAN_STATES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bf-cities" className="block text-xs font-medium text-slate-700 mb-1">
                City / Cities (comma separated)
              </label>
              <input
                id="bf-cities"
                type="text"
                value={citiesInput}
                onChange={(e) => setCitiesInput(e.target.value)}
                placeholder="e.g. Pune, Nashik"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900"
              />
            </div>
            <div>
              <label htmlFor="bf-area" className="block text-xs font-medium text-slate-700 mb-1">
                District / Area / Locality
              </label>
              <input
                id="bf-area"
                type="text"
                value={area}
                onChange={(e) => {
                  setArea(e.target.value);
                  setDistrict(e.target.value);
                }}
                placeholder="e.g. Kothrud, Indiranagar"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900"
              />
            </div>

            <div>
              <label htmlFor="bf-pin" className="block text-xs font-medium text-slate-700 mb-1">PIN Code</label>
              <input
                id="bf-pin"
                type="text"
                value={pinCode}
                onChange={(e) => setPinCode(e.target.value)}
                placeholder="e.g. 411038"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 font-mono"
              />
            </div>
            <div>
              <label htmlFor="bf-bizname" className="block text-xs font-medium text-slate-700 mb-1">Business Name Filter</label>
              <input
                id="bf-bizname"
                type="text"
                value={businessNameFilter}
                onChange={(e) => setBusinessNameFilter(e.target.value)}
                placeholder="Optional exact/partial name"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900"
              />
            </div>
            <div>
              <label htmlFor="bf-keyword" className="block text-xs font-medium text-slate-700 mb-1">Keyword</label>
              <input
                id="bf-keyword"
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="e.g. dental, banquet, coaching"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900"
              />
            </div>
            <div>
              <label htmlFor="bf-mode" className="block text-xs font-medium text-slate-700 mb-1">Opportunity Filter</label>
              <select
                id="bf-mode"
                value={opportunityMode}
                onChange={(e) => setOpportunityMode(e.target.value as OpportunitySearchMode)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900"
              >
                {OPPORTUNITY_SEARCH_MODES.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-medium text-slate-700">
              Select Business Categories (Multi-select · {selectedCategories.length} selected)
            </span>
            <div className="flex flex-wrap gap-2">
              {BUSINESS_CATEGORIES.map((cat) => {
                const active = selectedCategories.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => toggleCategory(cat)}
                    className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                      active
                        ? 'bg-indigo-600 text-white border-indigo-600 font-medium'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={coverageMode}
                  onChange={(e) => {
                    setCoverageMode(e.target.checked);
                    if (e.target.checked) setSourceProvider('Google Places');
                  }}
                  className="w-4 h-4 rounded border-slate-300"
                />
                <span>Enable Multi-Area Google Places (New) Coverage Engine</span>
              </label>
              <span className="text-[11px] text-slate-500">
                Uses official Text Search + Nearby Search + nextPageToken pagination across sub-areas
              </span>
            </div>

            {coverageMode && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200">
                <div className="sm:col-span-2">
                  <label htmlFor="cov-areas" className="block text-xs font-medium text-slate-700 mb-1">
                    Sub-Areas / Localities (comma separated — maximizes permitted coverage)
                  </label>
                  <input
                    id="cov-areas"
                    type="text"
                    value={coverageAreasInput}
                    onChange={(e) => setCoverageAreasInput(e.target.value)}
                    placeholder="e.g. Kothrud, Baner, Viman Nagar, Koregaon Park"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="cov-method" className="block text-xs font-medium text-slate-700 mb-1">Method</label>
                    <select
                      id="cov-method"
                      value={coverageMethod}
                      onChange={(e) => setCoverageMethod(e.target.value as 'text' | 'nearby' | 'both')}
                      className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="both">Text + Nearby</option>
                      <option value="text">Text Search (New)</option>
                      <option value="nearby">Nearby Search (New)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="cov-radius" className="block text-xs font-medium text-slate-700 mb-1">Radius (m)</label>
                    <input
                      id="cov-radius"
                      type="number"
                      min={500}
                      max={50000}
                      step={500}
                      value={coverageRadiusMeters}
                      onChange={(e) => setCoverageRadiusMeters(Number(e.target.value) || 5000)}
                      className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white font-mono"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-end justify-between gap-4 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <label htmlFor="bf-provider" className="block text-xs font-medium text-slate-700 mb-1">
                  Discovery Provider
                </label>
                <select
                  id="bf-provider"
                  value={sourceProvider}
                  onChange={(e) => setSourceProvider(e.target.value as typeof sourceProvider)}
                  className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900"
                >
                  <option value="Google Places">Google Places API (New)</option>
                  <option value="OpenStreetMap">OpenStreetMap (Live Open Data)</option>
                  <option value="Tavily Research">Tavily Research (Requires TAVILY_API_KEY)</option>
                  <option value="Serper Search">Serper Places API (Requires Server Key)</option>
                </select>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 pt-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveAsPreset}
                  onChange={(e) => setSaveAsPreset(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300"
                />
                <Bookmark className="w-3.5 h-3.5 text-slate-500" />
                <span>Save search as preset</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={searching}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <Search className="w-4 h-4" />
              {searching
                ? 'Searching Public Listings...'
                : coverageMode
                  ? 'Run Multi-Area Coverage Search'
                  : 'Find Website Opportunities'}
            </button>
          </div>
        </form>

        {activeCoverageJob && (
          <div className="p-4 rounded-xl border border-indigo-200 bg-indigo-50/50 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Google Places Coverage Dashboard — {activeCoverageJob.city} ({activeCoverageJob.status})
                </h3>
                <p className="text-[11px] text-slate-600">{activeCoverageJob.apiNotice}</p>
              </div>
              <span className="text-xs font-mono font-semibold text-indigo-800">
                API Reqs: {activeCoverageJob.stats.apiRequestsCount} · Est. ${activeCoverageJob.stats.estimatedCostUsd.toFixed(3)}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-xs">
              <div className="bg-white border border-slate-200 rounded-lg p-2.5">
                <span className="text-slate-500 block">Total Cells</span>
                <span className="font-mono font-semibold text-slate-900">{activeCoverageJob.stats.totalAreas}</span>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-2.5">
                <span className="text-slate-500 block">Completed</span>
                <span className="font-mono font-semibold text-emerald-700">{activeCoverageJob.stats.completedAreas}</span>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-2.5">
                <span className="text-slate-500 block">Pending</span>
                <span className="font-mono font-semibold text-amber-700">{activeCoverageJob.stats.pendingAreas}</span>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-2.5">
                <span className="text-slate-500 block">Failed</span>
                <span className="font-mono font-semibold text-rose-700">{activeCoverageJob.stats.failedAreas}</span>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-2.5">
                <span className="text-slate-500 block">Returned</span>
                <span className="font-mono font-semibold text-slate-900">{activeCoverageJob.stats.resultsReturned}</span>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-2.5">
                <span className="text-slate-500 block">Unique</span>
                <span className="font-mono font-semibold text-indigo-700">{activeCoverageJob.stats.uniqueDiscovered}</span>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-2.5">
                <span className="text-slate-500 block">Deduped</span>
                <span className="font-mono font-semibold text-slate-700">{activeCoverageJob.stats.duplicatesRemoved}</span>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-2.5">
                <span className="text-slate-500 block">Categories</span>
                <span className="font-mono font-semibold text-slate-900">{activeCoverageJob.stats.categoriesSearched}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeCoverageJob.stats.pendingAreas > 0 && (
                <button
                  type="button"
                  disabled={coverageBusy}
                  onClick={() => handleCoverageAction('resume')}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                >
                  Resume / Search Remaining Areas ({activeCoverageJob.stats.pendingAreas})
                </button>
              )}
              {activeCoverageJob.stats.failedAreas > 0 && (
                <button
                  type="button"
                  disabled={coverageBusy}
                  onClick={() => handleCoverageAction('retry-failed')}
                  className="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-200 rounded-lg hover:bg-amber-300 disabled:opacity-50 cursor-pointer"
                >
                  Retry Failed Areas ({activeCoverageJob.stats.failedAreas})
                </button>
              )}
              <input
                type="text"
                placeholder="Add areas (comma sep)..."
                value={expandAreaInput}
                onChange={(e) => setExpandAreaInput(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              />
              <select
                value={expandCategoryInput}
                onChange={(e) => setExpandCategoryInput(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">+ Add Category</option>
                {BUSINESS_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <button
                type="button"
                disabled={coverageBusy || (!expandAreaInput.trim() && !expandCategoryInput)}
                onClick={() => handleCoverageAction('expand')}
                className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                Expand Search Area / Category
              </button>
            </div>
          </div>
        )}

        {searchError && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{searchError}</span>
          </div>
        )}
        {actionMsg && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{actionMsg}</span>
          </div>
        )}
      </section>

      {showManualForm && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h3 className="font-display text-sm font-semibold text-slate-900">Add Business Manually</h3>
          <form onSubmit={handleManualSubmit} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <input
              type="text"
              required
              placeholder="Business Name *"
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <select
              value={manualCategory}
              onChange={(e) => setManualCategory(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {BUSINESS_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <input
              type="text"
              required
              placeholder="City *"
              value={manualCity}
              onChange={(e) => setManualCity(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <select
              value={manualState}
              onChange={(e) => setManualState(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {INDIAN_STATES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Public Phone"
              value={manualPhone}
              onChange={(e) => setManualPhone(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="email"
              placeholder="Public Email"
              value={manualEmail}
              onChange={(e) => setManualEmail(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Website URL (if any)"
              value={manualWebsite}
              onChange={(e) => setManualWebsite(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Address"
              value={manualAddress}
              onChange={(e) => setManualAddress(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <div className="sm:col-span-2 lg:col-span-4 flex items-center gap-3">
              <button
                type="submit"
                className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer"
              >
                Save &amp; Score Lead
              </button>
              <button
                type="button"
                onClick={() => setShowManualForm(false)}
                className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {candidates.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Discovered Results (Page {page} of {totalPages} · {totalCount} unique businesses)
              </h3>
              <p className="text-xs text-slate-500">Deduplicated automatically. Click Save Lead to add to CRM &amp; verify website.</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1 || searching}
                onClick={() => runSearch(page - 1)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-lg disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <button
                type="button"
                disabled={page >= totalPages || searching}
                onClick={() => runSearch(page + 1)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-lg disabled:opacity-40 cursor-pointer"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Business Name</th>
                  <th className="py-2.5 px-4 font-semibold">Location</th>
                  <th className="py-2.5 px-4 font-semibold">Contact &amp; Website Signal</th>
                  <th className="py-2.5 px-4 font-semibold">Source</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {candidates.map((c, idx) => {
                  const key = buildDedupKey(c);
                  const alreadySaved = Boolean(findDuplicateBusiness(c, data.businesses));
                  const suppressed = Boolean(findSuppressedMatch(c, data.suppressionList));
                  return (
                    <tr key={`${key}-${idx}`} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{c.businessName}</p>
                        <p className="text-xs text-slate-500">{c.category} · {c.verificationStatus}</p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                        {c.address || `${c.city}, ${c.state}`}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 space-y-0.5">
                        <div>Phone: {c.phone || 'Not listed'}</div>
                        <div>Website: {c.website || 'Not listed (Needs verification)'}</div>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        {c.sourceUrl ? (
                          <a
                            href={c.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-indigo-600 hover:underline"
                          >
                            <span>{c.sourceType}</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : (
                          <span>{c.sourceType}</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {suppressed ? (
                          <span className="text-xs font-semibold text-rose-700">Suppressed / Opted Out</span>
                        ) : alreadySaved ? (
                          <span className="text-xs font-medium text-emerald-700">Saved in Directory</span>
                        ) : (
                          <button
                            type="button"
                            disabled={savingKey === key}
                            onClick={() => saveBusinessAndPromote(c)}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                          >
                            {savingKey === key ? 'Saving...' : 'Save Lead'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};

export const SearchResultsView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
  onNavigate?: (module: ModuleId) => void;
}> = ({ data, profile, onNavigate }) => {
  const [filterName, setFilterName] = useState('');
  const [activeWebsiteTab, setActiveWebsiteTab] = useState<WebsiteFilterTab>('all');
  const [filterContact, setFilterContact] = useState<'all' | 'has_phone'>('all');
  const [selectedBizIds, setSelectedBizIds] = useState<string[]>([]);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [refreshingPlaceId, setRefreshingPlaceId] = useState<string | null>(null);
  const [preparingBulk, setPreparingBulk] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filteredBusinesses = sortLeadsWebsiteFirst(
    data.businesses.filter((b) => {
      if (
        filterName &&
        !b.businessName.toLowerCase().includes(filterName.toLowerCase()) &&
        !b.city.toLowerCase().includes(filterName.toLowerCase())
      ) {
        return false;
      }
      if (!matchesWebsiteFilterTab(b.websiteStatus, b.website, activeWebsiteTab)) return false;
      if (filterContact === 'has_phone' && !b.phone) return false;
      return true;
    }).map((b) => {
      const linkedLead = data.leads.find((l) => l.businessId === b.id);
      return {
        ...b,
        opportunityScore: linkedLead?.opportunityScore ?? (b.website ? 55 : 45),
        leadCategory: linkedLead?.leadCategory,
        confidenceScore: linkedLead?.confidenceScore ?? 50,
      };
    })
  );

  const toggleSelect = (id: string) => {
    setSelectedBizIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleRefreshPlaceDetails = async (biz: BusinessRecord) => {
    if (!biz.placeId) return;
    setRefreshingPlaceId(biz.id);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await authedFetch<{
        ok: boolean;
        place: {
          displayName?: { text?: string };
          formattedAddress?: string;
          nationalPhoneNumber?: string;
          websiteUri?: string;
          rating?: number;
          userRatingCount?: number;
          businessStatus?: string;
        };
      }>(`/api/places/details/${encodeURIComponent(biz.placeId)}`);
      const p = res.place;
      const updates: Record<string, unknown> = {
        address: clampOptString(p.formattedAddress || biz.address, 350),
        phone: clampOptString(p.nationalPhoneNumber || biz.phone, 40),
        website: clampOptString(p.websiteUri || biz.website, 300),
        rating: typeof p.rating === 'number' ? p.rating : biz.rating,
        userRatingCount: typeof p.userRatingCount === 'number' ? p.userRatingCount : biz.userRatingCount,
        sourceAttribution: clampOptString(
          Array.from(new Set([...(biz.sourceAttribution || biz.sourceType).split(',').map((s) => s.trim()), 'Google Places'])).join(', '),
          300
        ),
      };
      await updateRecord('businesses', biz.id, updates);
      setStatusMsg(`Refreshed fresh Place Details for "${biz.businessName}" (Status: ${p.businessStatus || 'Verified'}).`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to refresh Place Details.');
    } finally {
      setRefreshingPlaceId(null);
    }
  };

  const handleVerifyWebsite = async (biz: BusinessRecord) => {
    setVerifyingId(biz.id);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await authedFetch<{
        classification: WebsiteClassification;
        confidenceScore: number;
        reasons: string[];
        officialWebsiteCandidate: string | null;
        sourcesChecked: string[];
        tavilyNotice?: string | null;
      }>('/api/verify-website', {
        method: 'POST',
        body: JSON.stringify({
          businessName: biz.businessName,
          city: biz.city,
          state: biz.state,
          country: biz.country || 'India',
          category: biz.category,
          knownWebsite: biz.website,
        }),
      });

      const mergedAttribution = Array.from(
        new Set([
          ...(biz.sourceAttribution || biz.sourceType).split(',').map((s) => s.trim()).filter(Boolean),
          'Tavily Research',
          res.officialWebsiteCandidate ? 'Official Website' : 'AI Analysis',
        ])
      ).join(', ');

      await updateRecord('businesses', biz.id, {
        websiteStatus: res.classification,
        website: res.officialWebsiteCandidate || biz.website || '',
        sourceAttribution: clampOptString(mergedAttribution, 300),
        researchStatus: 'Researched',
        verificationStatus: 'Verified present',
      });

      const linkedLead = data.leads.find((l) => l.businessId === biz.id);
      if (linkedLead) {
        const updatedScore = computeExplainableLeadScore({
          category: biz.category,
          hasPhone: Boolean(biz.phone),
          hasEmail: Boolean(biz.email),
          hasAddress: Boolean(biz.address || biz.city),
          websiteUrl: res.officialWebsiteCandidate || biz.website,
          websiteStatus: res.classification === 'NO WEBSITE FOUND' ? 'Verified absent' : 'Verified present',
          websiteClassification: res.classification,
        });
        await updateRecord('leads', linkedLead.id, {
          websiteStatus: res.classification,
          website: res.officialWebsiteCandidate || biz.website || '',
          sourceAttribution: clampOptString(mergedAttribution, 300),
          confidenceScore: res.confidenceScore,
          opportunityScore: updatedScore.totalScore,
          leadCategory: updatedScore.leadCategory,
          researchEvidence: clampString(res.reasons.join(' | '), 1500),
          status: 'Researching',
        });
      }

      setStatusMsg(
        `Verified "${biz.businessName}": ${getWebsiteDisplayLabel(res.classification)} (${res.confidenceScore}% confidence).${
          res.tavilyNotice ? ` Note: ${res.tavilyNotice}` : ''
        }`
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setVerifyingId(null);
    }
  };

  const handlePrepareWhatsAppMessages = async () => {
    if (!selectedBizIds.length) return;
    setPreparingBulk(true);
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      const selectedBusinesses = data.businesses.filter((b) => selectedBizIds.includes(b.id));
      const jobId = await createRecord('messagePreparationJobs', {
        ownerId: profile.uid,
        title: `WhatsApp Draft Prep (${selectedBusinesses.length} businesses)`,
        totalSelected: selectedBusinesses.length,
        completedCount: 0,
        failedCount: 0,
        language: profile.preferredLanguage || 'Hinglish (Roman Hindi)',
        status: 'Running',
      });

      let completed = 0;
      let fallbackCount = 0;
      let blocked = 0;
      const targetLanguage = profile.preferredLanguage || 'Hinglish (Roman Hindi)';
      const servicesCtx = data.services
        .filter((s) => s.available)
        .map((s) => `${s.name}: From INR ${s.startingPriceInr}`)
        .join('\n');
      const kbCtx = data.knowledgeDocs.map((d) => `${d.title}: ${d.content.slice(0, 300)}`).join('\n');

      for (const biz of selectedBusinesses) {
        const linkedLead = data.leads.find((l) => l.businessId === biz.id);
        const researchReport = data.leadResearchReports.find(
          (r) => r.businessId === biz.id || (linkedLead && r.leadId === linkedLead.id)
        );
        const websiteAudit = data.websiteAudits.find(
          (a) => a.businessId === biz.id || (biz.website && a.url === biz.website)
        );
        const suppressed = findSuppressedMatch(biz, data.suppressionList);
        const eligibility = suppressed
          ? suppressed.eligibility
          : mapPermissionToEligibility(linkedLead?.permissionStatus, linkedLead?.contactEligibility);

        if (eligibility === 'OPTED OUT' || eligibility === 'DO NOT CONTACT') {
          blocked++;
          continue;
        }

        const pitchInput = buildLeadPitchInput({
          lead: linkedLead,
          business: biz,
          researchReport,
          websiteAudit,
        });
        const smartPitch = buildSalespersonPitch(pitchInput, {
          language: targetLanguage,
          tone: 'Consultative Salesperson',
        });

        let finalMessage = smartPitch.message;
        try {
          const aiRes = await authedFetch<{ reply: string }>('/api/ai/chat', {
            method: 'POST',
            body: JSON.stringify({
              mode: 'draft_opening',
              language: targetLanguage,
              style: 'Consultative',
              stage: 'Stage 1: Friendly Introduction',
              businessContext: `${biz.businessName} (${biz.category}, ${
                [biz.area, biz.city, biz.state].filter(Boolean).join(', ')
              }). Website status: ${biz.websiteStatus || 'WEBSITE STATUS UNCERTAIN'}. Website URL: ${
                biz.website || 'None'
              }. Rating: ${biz.rating ?? 'N/A'} (${biz.userRatingCount ?? 0} reviews). Recommended HackifyPro angle: ${
                smartPitch.businessAngle
              }. Research/Audit gaps: ${
                pitchInput.visibleDigitalProblems || pitchInput.auditSummary || pitchInput.researchEvidence || 'Standard public listing'
              }.`,
              approvedServicesContext: servicesCtx,
              knowledgeBaseContext: kbCtx,
            }),
          });
          if (aiRes.reply?.trim()) {
            finalMessage = aiRes.reply.trim();
          }
        } catch {
          fallbackCount++;
        }

        await createRecord('generatedMessages', {
          ownerId: profile.uid,
          jobId,
          leadId: linkedLead?.id || biz.id,
          businessName: biz.businessName,
          city: biz.city,
          category: biz.category,
          phone: biz.phone || '',
          websiteStatus: biz.websiteStatus || 'WEBSITE STATUS UNCERTAIN',
          contactEligibility: eligibility,
          language: targetLanguage,
          stage: 'Stage 1: Friendly Introduction',
          message: clampString(finalMessage, 3000),
          reviewStatus: 'Pending Review',
        });

        if (linkedLead) {
          await updateRecord('leads', linkedLead.id, { status: 'Message Prepared' });
        }
        completed++;
      }

      await updateRecord('messagePreparationJobs', jobId, {
        status: 'Completed',
        completedCount: completed,
        failedCount: 0,
      });

      setSelectedBizIds([]);
      setStatusMsg(
        `Prepared ${completed} business-tailored salesperson draft(s) in Message Review Queue (${blocked} opted-out skipped${
          fallbackCount > 0 ? `, ${fallbackCount} generated via smart salesperson playbook` : ''
        }).`
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Bulk message preparation failed.');
    } finally {
      setPreparingBulk(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Saved Business Directory — Website-First Priority ({filteredBusinesses.length})
              </h2>
              <p className="text-xs text-slate-500">
                Sorted by Priority 1 (Businesses with Websites) → Priority 2 (No Website Found) → Priority 3 (Needs Verification).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                placeholder="Filter name or city..."
                value={filterName}
                onChange={(e) => setFilterName(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <select
                value={filterContact}
                onChange={(e) => setFilterContact(e.target.value as typeof filterContact)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">All Contacts</option>
                <option value="has_phone">Has Public Phone</option>
              </select>
              <button
                type="button"
                disabled={selectedBizIds.length === 0 || preparingBulk}
                onClick={handlePrepareWhatsAppMessages}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {preparingBulk ? 'Preparing...' : `PREPARE WHATSAPP MESSAGES (${selectedBizIds.length})`}
              </button>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('whatsapp-outbound')}
                  className="px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 rounded-lg hover:bg-indigo-100 cursor-pointer"
                >
                  Bulk Campaign Queue
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 pt-1" role="tablist" aria-label="Website Status Tabs">
            {WEBSITE_FILTER_TABS.map((tab) => {
              const count = data.businesses.filter((b) =>
                matchesWebsiteFilterTab(b.websiteStatus, b.website, tab.id)
              ).length;
              const active = activeWebsiteTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveWebsiteTab(tab.id)}
                  className={`px-3 py-1.5 text-xs rounded-lg border transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900 font-semibold'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {tab.label} ({count})
                </button>
              );
            })}
          </div>
        </div>

        {errorMsg && (
          <div className="mx-6 mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
        {statusMsg && (
          <div className="mx-6 mt-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}

        {filteredBusinesses.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">
            No matching businesses in this category yet. Run Opportunity Finder or switch tabs.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 w-10">
                    <input
                      type="checkbox"
                      aria-label="Select all businesses"
                      checked={selectedBizIds.length === filteredBusinesses.length && filteredBusinesses.length > 0}
                      onChange={(e) =>
                        setSelectedBizIds(e.target.checked ? filteredBusinesses.map((b) => b.id) : [])
                      }
                      className="w-4 h-4 rounded border-slate-300"
                    />
                  </th>
                  <th className="py-2.5 px-4 font-semibold">Priority &amp; Business</th>
                  <th className="py-2.5 px-4 font-semibold">Location &amp; Sources</th>
                  <th className="py-2.5 px-4 font-semibold">Contact &amp; Website</th>
                  <th className="py-2.5 px-4 font-semibold">Website Verification</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredBusinesses.map((b) => {
                  const priorityGroup = classifyWebsitePriorityGroup(b.websiteStatus, b.website);
                  const displayLabel = getWebsiteDisplayLabel(b.websiteStatus, Boolean(b.conflictingSignals));
                  return (
                    <tr key={b.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <input
                          type="checkbox"
                          aria-label={`Select ${b.businessName}`}
                          checked={selectedBizIds.includes(b.id)}
                          onChange={() => toggleSelect(b.id)}
                          className="w-4 h-4 rounded border-slate-300"
                        />
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-indigo-700">
                          {getWebsitePriorityGroupLabel(priorityGroup)}
                        </p>
                        <p className="font-medium text-slate-900">{b.businessName}</p>
                        <p className="text-xs text-slate-500">
                          {b.category} {b.rating ? `· ★ ${b.rating} (${b.userRatingCount ?? 0})` : ''}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 space-y-0.5">
                        <div>
                          {b.city}, {b.state} {b.pinCode ? `· ${b.pinCode}` : ''}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Sources: {b.sourceAttribution || b.sourceType}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 space-y-0.5">
                        <div>{b.phone || 'No phone'}</div>
                        <div className="truncate max-w-xs">{b.website || 'No website URL'}</div>
                      </td>
                      <td className="py-3 px-4 text-xs space-y-1">
                        <span className="font-semibold text-slate-800 block">{displayLabel}</span>
                        {b.conflictingSignals && (
                          <span className="text-[11px] text-amber-700 block">{b.conflictingSignals}</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                        {b.placeId && (
                          <button
                            type="button"
                            disabled={refreshingPlaceId === b.id}
                            onClick={() => handleRefreshPlaceDetails(b)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
                          >
                            {refreshingPlaceId === b.id ? 'Refreshing...' : 'Place Details'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={verifyingId === b.id}
                          onClick={() => handleVerifyWebsite(b)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-indigo-700 bg-indigo-50 rounded-lg hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
                        >
                          <Globe className="w-3 h-3" />
                          {verifyingId === b.id ? 'Checking...' : 'Verify Site'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

export const SearchHistoryView: React.FC<{
  data: WorkspaceData;
}> = ({ data }) => {
  const presets = data.searchHistory.filter((s) => s.savedAsPreset);
  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Saved Search Presets ({presets.length})
          </h2>
        </div>
        {presets.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">No search presets saved yet. Check "Save search as preset" in Opportunity Finder.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {presets.map((s) => (
              <div key={s.id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-semibold text-slate-900">{s.queryLabel}</p>
                  <p className="text-slate-500">{s.locations} · {s.categories} · {s.providersUsed}</p>
                </div>
                <span className="font-mono tabular-nums font-semibold text-slate-900">{s.resultCount} hits</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Recent Search History ({data.searchHistory.length})
          </h3>
        </div>
        {data.searchHistory.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">No searches recorded yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.searchHistory.map((s) => (
              <div key={s.id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-semibold text-slate-900">{s.queryLabel}</p>
                  <p className="text-slate-500">
                    {s.country} · {s.opportunityMode} · {s.providersUsed}
                  </p>
                </div>
                <span className="font-mono tabular-nums font-semibold text-slate-900">{s.resultCount} results</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

export const BusinessResearchView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const [selectedBizId, setSelectedBizId] = useState('');
  const [runningAiReport, setRunningAiReport] = useState(false);
  const [servicesOffered, setServicesOffered] = useState('');
  const [websiteStatus, setWebsiteStatus] = useState<VerificationState>('Not detected');
  const [mobileResponsive, setMobileResponsive] = useState<VerificationState>('Unable to verify');
  const [httpsStatus, setHttpsStatus] = useState<VerificationState>('Unable to verify');
  const [bookingOption, setBookingOption] = useState<VerificationState>('Not detected');
  const [enquiryOption, setEnquiryOption] = useState<VerificationState>('Not detected');
  const [evidenceSummary, setEvidenceSummary] = useState('');
  const [confidence, setConfidence] = useState<'High' | 'Medium' | 'Low'>('Medium');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedBiz = data.businesses.find((b) => b.id === selectedBizId);

  const handleRun10QuestionResearch = async () => {
    if (!selectedBiz) return;
    setRunningAiReport(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const verify = await authedFetch<{
        classification: WebsiteClassification;
        confidenceScore: number;
        officialWebsiteCandidate: string | null;
        auditSignals?: { reportSummary?: string } | null;
        evidenceSnippets?: { title: string; url: string; content: string }[];
        sourcesChecked: string[];
        tavilyNotice?: string | null;
      }>('/api/verify-website', {
        method: 'POST',
        body: JSON.stringify({
          businessName: selectedBiz.businessName,
          city: selectedBiz.city,
          state: selectedBiz.state,
          country: selectedBiz.country || 'India',
          category: selectedBiz.category,
          knownWebsite: selectedBiz.website,
        }),
      });

      const snippetsText = (verify.evidenceSnippets || [])
        .map((s) => `${s.title} (${s.url}): ${s.content}`)
        .join('\n');

      const report = await authedFetch<Record<string, string>>('/api/ai/research-report', {
        method: 'POST',
        body: JSON.stringify({
          businessName: selectedBiz.businessName,
          category: selectedBiz.category,
          location: `${selectedBiz.city}, ${selectedBiz.state}`,
          websiteClassification: verify.classification,
          websiteUrl: verify.officialWebsiteCandidate || selectedBiz.website || '',
          phone: selectedBiz.phone || '',
          email: selectedBiz.email || '',
          address: selectedBiz.address || '',
          auditSummary: verify.auditSignals?.reportSummary || '',
          tavilySnippets: snippetsText,
          approvedServicesContext: data.services
            .filter((s) => s.available)
            .map((s) => `${s.name}: From INR ${s.startingPriceInr}`)
            .join('\n'),
        }),
      });

      const linkedLead = data.leads.find((l) => l.businessId === selectedBiz.id);
      await createRecord('leadResearch', {
        ownerId: profile.uid,
        leadId: linkedLead?.id || '',
        businessId: selectedBiz.id,
        businessName: selectedBiz.businessName,
        websiteClassification: verify.classification,
        confidenceScore: verify.confidenceScore,
        whatBusinessDoes: clampString(report.whatBusinessDoes || '', 1000),
        customersServed: clampString(report.customersServed || '', 800),
        servicesOffered: clampString(report.servicesOffered || '', 1000),
        hasOfficialWebsite: clampString(report.hasOfficialWebsite || verify.classification, 500),
        websiteEvidence: clampString(report.websiteEvidence || '', 1500),
        visibleDigitalProblems: clampString(report.visibleDigitalProblems || '', 1500),
        hackifyProOpportunity: clampString(report.hackifyProOpportunity || '', 1200),
        recommendedService: clampString(report.recommendedService || '', 300),
        relevantFirstConversation: clampString(report.relevantFirstConversation || '', 1200),
        needsHumanVerification: clampString(report.needsHumanVerification || '', 1200),
        verifiedFacts: clampString(report.verifiedFacts || '', 2000),
        aiAnalysis: clampString(report.aiAnalysis || '', 2000),
        assumptions: clampString(report.assumptions || '', 1500),
        sourceUrls: clampString(verify.sourcesChecked.join(', '), 1000),
      });

      await createRecord('usageMetrics', {
        ownerId: profile.uid,
        service: 'AI Research',
        creditsUsed: 1,
        status: 'success',
        details: clampString(`10Q research for ${selectedBiz.businessName}`, 380),
      });

      setStatusMsg(
        `10-Question Research Report saved for ${selectedBiz.businessName} (${verify.classification}).${
          verify.tavilyNotice ? ` Notice: ${verify.tavilyNotice}` : ''
        }`
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : '10-question research failed.');
    } finally {
      setRunningAiReport(false);
    }
  };

  const handleSaveResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBiz) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      await createRecord('businessResearch', {
        ownerId: profile.uid,
        businessId: selectedBiz.id,
        businessName: selectedBiz.businessName,
        servicesOffered: clampOptString(servicesOffered, 800),
        websiteStatus,
        websiteClassification: selectedBiz.websiteStatus || 'WEBSITE STATUS UNCERTAIN',
        mobileResponsive,
        httpsStatus,
        bookingOption,
        enquiryOption,
        evidenceSummary: clampOptString(evidenceSummary, 2000),
        confidence,
      });
      await updateRecord('businesses', selectedBiz.id, {
        researchStatus: 'Researched',
        verificationStatus: 'Verified present',
      });
      setStatusMsg(`Manual research profile saved for ${selectedBiz.businessName}.`);
      setServicesOffered('');
      setEvidenceSummary('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              10-Question AI Business Researcher &amp; Verification
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Runs 8-step website verification + Tavily evidence + AI analysis strictly separating Verified Facts, AI Analysis, and Assumptions.
            </p>
          </div>
          <button
            type="button"
            disabled={!selectedBiz || runningAiReport}
            onClick={handleRun10QuestionResearch}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {runningAiReport ? 'Running 10Q Research...' : 'Run 10-Question AI Research'}
          </button>
        </div>

        <form onSubmit={handleSaveResearch} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="sm:col-span-2 lg:col-span-3">
            <label htmlFor="br-biz" className="block text-xs font-medium text-slate-700 mb-1">
              Select Saved Business *
            </label>
            <select
              id="br-biz"
              required
              value={selectedBizId}
              onChange={(e) => {
                const id = e.target.value;
                setSelectedBizId(id);
                const found = data.businesses.find((b) => b.id === id);
                if (found) {
                  setWebsiteStatus(found.website ? 'Verified present' : 'Verified absent');
                }
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">-- Choose a business from Directory --</option>
              {data.businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.businessName} ({b.city} · {b.category})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Website Status</label>
            <select
              value={websiteStatus}
              onChange={(e) => setWebsiteStatus(e.target.value as VerificationState)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="Verified present">Verified present</option>
              <option value="Verified absent">Verified absent</option>
              <option value="Not detected">Not detected</option>
              <option value="Unable to verify">Unable to verify</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Mobile Responsiveness</label>
            <select
              value={mobileResponsive}
              onChange={(e) => setMobileResponsive(e.target.value as VerificationState)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="Verified present">Verified present</option>
              <option value="Verified absent">Verified absent</option>
              <option value="Not detected">Not detected</option>
              <option value="Unable to verify">Unable to verify</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">HTTPS Status</label>
            <select
              value={httpsStatus}
              onChange={(e) => setHttpsStatus(e.target.value as VerificationState)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="Verified present">Verified present</option>
              <option value="Verified absent">Verified absent</option>
              <option value="Not detected">Not detected</option>
              <option value="Unable to verify">Unable to verify</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Booking Functionality</label>
            <select
              value={bookingOption}
              onChange={(e) => setBookingOption(e.target.value as VerificationState)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="Verified present">Verified present</option>
              <option value="Verified absent">Verified absent</option>
              <option value="Not detected">Not detected</option>
              <option value="Unable to verify">Unable to verify</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Online Enquiry Option</label>
            <select
              value={enquiryOption}
              onChange={(e) => setEnquiryOption(e.target.value as VerificationState)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="Verified present">Verified present</option>
              <option value="Verified absent">Verified absent</option>
              <option value="Not detected">Not detected</option>
              <option value="Unable to verify">Unable to verify</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Research Confidence</label>
            <select
              value={confidence}
              onChange={(e) => setConfidence(e.target.value as 'High' | 'Medium' | 'Low')}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
          </div>

          <div className="sm:col-span-2 lg:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">Products &amp; Services Offered</label>
            <input
              type="text"
              value={servicesOffered}
              onChange={(e) => setServicesOffered(e.target.value)}
              placeholder="e.g. Dine-in, takeaway, banquet catering"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">Factual Evidence &amp; Source URLs *</label>
            <textarea
              required
              rows={3}
              value={evidenceSummary}
              onChange={(e) => setEvidenceSummary(e.target.value)}
              placeholder="Document exact observed findings and source URLs..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <button
              type="submit"
              disabled={saving || !selectedBiz}
              className="px-5 py-2 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Manual Verification Profile'}
            </button>
          </div>
        </form>

        {errorMsg && <p className="text-xs text-rose-700 font-medium">{errorMsg}</p>}
        {statusMsg && <p className="text-xs text-emerald-700 font-medium">{statusMsg}</p>}
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="font-display text-base font-semibold text-slate-900">
            10-Question AI Research Reports ({data.leadResearchReports.length})
          </h3>
        </div>
        {data.leadResearchReports.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">No 10-question AI research reports generated yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.leadResearchReports.map((r) => (
              <div key={r.id} className="p-5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">{r.businessName}</span>
                  <span className="font-mono text-indigo-700 font-semibold">
                    {r.websiteClassification} · {r.confidenceScore}% confidence
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="bg-emerald-50/60 border border-emerald-200 rounded-lg p-3 space-y-1">
                    <p className="font-semibold text-emerald-900">Verified Facts</p>
                    <p className="text-slate-700">{r.verifiedFacts}</p>
                  </div>
                  <div className="bg-indigo-50/60 border border-indigo-200 rounded-lg p-3 space-y-1">
                    <p className="font-semibold text-indigo-900">AI Analysis &amp; Recommended Service</p>
                    <p className="text-slate-700">{r.aiAnalysis}</p>
                    <p className="font-semibold text-indigo-800 pt-1">Service: {r.recommendedService}</p>
                  </div>
                  <div className="bg-amber-50/60 border border-amber-200 rounded-lg p-3 space-y-1">
                    <p className="font-semibold text-amber-900">Assumptions / Needs Human Verification</p>
                    <p className="text-slate-700">{r.assumptions}</p>
                  </div>
                </div>
                <p className="text-slate-600">
                  <strong>Suggested Opener:</strong> {r.relevantFirstConversation}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
