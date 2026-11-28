import React, { useState } from 'react';
import { Globe, Sparkles, GitCompare, ShieldAlert, CheckCircle2 } from 'lucide-react';
import { createRecord, updateRecord } from '../../firebase';
import { authedFetch } from '../../lib/api';
import { computeExplainableLeadScore, getWebsiteDisplayLabel, sortLeadsWebsiteFirst } from '../../lib/scoring';
import { clampNumber, clampOptString, clampString } from '../../lib/validation';
import {
  BUSINESS_CATEGORIES,
  type UserProfile,
  type VerificationState,
  type WebsiteClassification,
} from '../../lib/types';
import type { WorkspaceData } from '../../hooks/useWorkspaceData';

export const LeadIntelligenceView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const [selectedLeadId, setSelectedLeadId] = useState('');
  const [recomputing, setRecomputing] = useState(false);
  const [overrideScore, setOverrideScore] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const sortedLeads = sortLeadsWebsiteFirst(data.leads);
  const selectedLead = sortedLeads.find((l) => l.id === selectedLeadId) || sortedLeads[0];
  const matchedAudit = selectedLead?.website
    ? data.websiteAudits.find((a) => a.url.includes(selectedLead.website!.replace(/^https?:\/\//, '')))
    : undefined;
  const matchedResearch = selectedLead?.businessId
    ? data.researchProfiles.find((r) => r.businessId === selectedLead.businessId)
    : undefined;

  const previewBreakdown = selectedLead
    ? computeExplainableLeadScore({
        category: selectedLead.category,
        hasPhone: Boolean(selectedLead.phone),
        hasEmail: Boolean(selectedLead.email),
        hasAddress: Boolean(selectedLead.city && selectedLead.state),
        websiteUrl: selectedLead.website,
        websiteStatus:
          matchedResearch?.websiteStatus ||
          (matchedAudit ? 'Verified present' : selectedLead.website ? 'Not detected' : 'Verified absent'),
        websiteClassification: selectedLead.websiteStatus || matchedAudit?.websiteClassification,
        mobileResponsive: matchedAudit?.mobileViewport || matchedResearch?.mobileResponsive,
        httpsStatus: matchedAudit
          ? matchedAudit.httpsEnabled
            ? 'Verified present'
            : 'Verified absent'
          : matchedResearch?.httpsStatus,
        bookingOption: matchedAudit?.bookingSignals || matchedResearch?.bookingOption,
        enquiryOption: matchedAudit?.enquirySignals || matchedResearch?.enquiryOption,
      })
    : null;

  const handleRecalculateAndSave = async () => {
    if (!selectedLead || !previewBreakdown) return;
    setRecomputing(true);
    setMsg(null);
    try {
      await updateRecord('leads', selectedLead.id, {
        opportunityScore: previewBreakdown.totalScore,
        confidenceScore: previewBreakdown.confidenceScore,
        leadCategory: previewBreakdown.leadCategory,
        interestedService: previewBreakdown.recommendedService,
        researchEvidence: clampString(previewBreakdown.explanation, 1500),
      });
      await createRecord('leadScores', {
        ownerId: profile.uid,
        leadId: selectedLead.id,
        totalScore: previewBreakdown.totalScore,
        confidence: previewBreakdown.confidence,
        complexity: previewBreakdown.complexity,
        recommendedService: previewBreakdown.recommendedService,
        explanation: clampString(previewBreakdown.explanation, 1500),
      });
      setMsg(
        `Updated explainable score (${previewBreakdown.totalScore}/100 · ${previewBreakdown.leadCategory}) for ${selectedLead.businessName}.`
      );
    } finally {
      setRecomputing(false);
    }
  };

  const handleManualOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLead || !overrideReason.trim()) return;
    const newScore = clampNumber(overrideScore, 0, 100, selectedLead.opportunityScore);
    await updateRecord('leads', selectedLead.id, {
      opportunityScore: newScore,
      manualScoreReason: clampString(overrideReason, 600),
    });
    await createRecord('leadActivities', {
      ownerId: profile.uid,
      leadId: selectedLead.id,
      activityType: 'Manual Score Override',
      summary: clampString(`Score manually adjusted to ${newScore}/100. Reason: ${overrideReason}`, 1200),
    });
    await createRecord('auditLogs', {
      ownerId: profile.uid,
      actorEmail: profile.email,
      action: 'Manual Lead Score Override',
      targetCollection: 'leads',
      details: `${selectedLead.businessName}: ${selectedLead.opportunityScore} -> ${newScore} (${overrideReason})`,
      severity: 'warning',
    });
    setOverrideScore('');
    setOverrideReason('');
    setMsg(`Manual override recorded (${newScore}/100) with audit log.`);
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Explainable Lead Scoring &amp; Qualification Engine
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Scores 0–100 strictly from verified contactability, website status, digital gaps, and HackifyPro service alignment.
            </p>
          </div>
          {selectedLead && (
            <button
              type="button"
              disabled={recomputing}
              onClick={handleRecalculateAndSave}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {recomputing ? 'Recalculating...' : 'Recalculate & Save Score'}
            </button>
          )}
        </div>

        {data.leads.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center">
            No leads available to score yet. Save a business from Opportunity Finder first.
          </p>
        ) : (
          <>
            <div>
              <label htmlFor="li-lead" className="block text-xs font-medium text-slate-700 mb-1">
                Inspect Lead Scoring Breakdown
              </label>
              <select
                id="li-lead"
                value={selectedLead?.id || ''}
                onChange={(e) => setSelectedLeadId(e.target.value)}
                className="w-full max-w-xl px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {data.leads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.businessName} · {l.city} · Score: {l.opportunityScore}/100 ({l.leadCategory || 'Unclassified'})
                  </option>
                ))}
              </select>
            </div>

            {msg && <p className="text-xs font-medium text-emerald-700">{msg}</p>}

            {selectedLead && previewBreakdown && (
              <div className="space-y-4 pt-2 border-t border-slate-100">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                  <div className="border border-slate-200 rounded-lg p-4">
                    <p className="text-xs text-slate-500">Computed Score</p>
                    <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1">
                      {previewBreakdown.totalScore} / 100
                    </p>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-4">
                    <p className="text-xs text-slate-500">Lead Category</p>
                    <p className="text-base font-semibold text-indigo-700 mt-1">{previewBreakdown.leadCategory}</p>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-4">
                    <p className="text-xs text-slate-500">Evidence Confidence</p>
                    <p className="text-base font-semibold text-slate-900 mt-1">
                      {previewBreakdown.confidence} ({previewBreakdown.confidenceScore}%)
                    </p>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-4">
                    <p className="text-xs text-slate-500">Estimated Complexity</p>
                    <p className="text-base font-semibold text-slate-900 mt-1">{previewBreakdown.complexity}</p>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-4">
                    <p className="text-xs text-slate-500">Recommended Service</p>
                    <p className="text-xs font-semibold text-slate-900 mt-1">{previewBreakdown.recommendedService}</p>
                  </div>
                </div>

                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {previewBreakdown.factors.map((f) => (
                    <div key={f.label} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{f.label}</p>
                        <p className="text-xs text-slate-600 mt-0.5">{f.evidence}</p>
                      </div>
                      <span className="font-mono tabular-nums text-sm font-semibold text-slate-900 shrink-0">
                        {f.points} / {f.maxPoints}
                      </span>
                    </div>
                  ))}
                </div>

                <form onSubmit={handleManualOverride} className="bg-slate-50 border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Manual Score (0–100)</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      required
                      value={overrideScore}
                      onChange={(e) => setOverrideScore(e.target.value)}
                      placeholder={String(selectedLead.opportunityScore)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Audit Reason for Manual Override *</label>
                    <input
                      type="text"
                      required
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="e.g. Owner confirmed active budget on phone"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                  >
                    Save Override &amp; Audit
                  </button>
                </form>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
};

export const WebsiteAuditorView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const [url, setUrl] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleRunAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await authedFetch<{
        url: string;
        websiteClassification?: WebsiteClassification;
        httpStatus: number;
        httpsEnabled: boolean;
        loadTimeMs: number;
        pageTitle: string;
        metaDescription: string;
        mobileViewport: VerificationState;
        contactSignals: VerificationState;
        bookingSignals: VerificationState;
        enquirySignals: VerificationState;
        seoSignals?: VerificationState;
        accessibilitySignals?: VerificationState;
        productPresentationSignals?: VerificationState;
        brokenLinksCount?: number;
        reportSummary: string;
      }>('/api/audit-website', {
        method: 'POST',
        body: JSON.stringify({ url, businessName }),
      });

      await createRecord('websiteAudits', {
        ownerId: profile.uid,
        url: clampString(res.url, 400),
        businessName: clampOptString(businessName, 180),
        websiteClassification: res.websiteClassification || 'WEBSITE VERIFIED',
        httpStatus: res.httpStatus,
        httpsEnabled: res.httpsEnabled,
        loadTimeMs: res.loadTimeMs,
        pageTitle: clampOptString(res.pageTitle, 300),
        metaDescription: clampOptString(res.metaDescription, 500),
        mobileViewport: res.mobileViewport,
        contactSignals: res.contactSignals,
        bookingSignals: res.bookingSignals,
        enquirySignals: res.enquirySignals,
        seoSignals: res.seoSignals,
        accessibilitySignals: res.accessibilitySignals,
        productPresentationSignals: res.productPresentationSignals,
        brokenLinksCount: res.brokenLinksCount ?? 0,
        reportSummary: clampString(res.reportSummary, 2000),
      });

      await createRecord('usageMetrics', {
        ownerId: profile.uid,
        service: 'Website Verification',
        creditsUsed: 1,
        status: 'success',
        details: clampString(res.url, 380),
      });

      setSuccessMsg(
        `Live audit completed for ${res.url} (${res.websiteClassification || 'Verified'} · HTTP ${res.httpStatus}, ${res.loadTimeMs}ms).`
      );
      setUrl('');
      setBusinessName('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Website audit failed.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            SSRF-Hardened Live Website Auditor
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Verifies public DNS, blocks loopback/private/metadata IPs, checks HTTPS, mobile viewport, booking/enquiry forms, SEO, accessibility, and broken internal links.
          </p>
        </div>

        <form onSubmit={handleRunAudit} className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
          <div>
            <label htmlFor="wa-url" className="block text-xs font-medium text-slate-700 mb-1">
              Public Website URL *
            </label>
            <input
              id="wa-url"
              type="text"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label htmlFor="wa-biz" className="block text-xs font-medium text-slate-700 mb-1">
              Associated Business Name (Optional)
            </label>
            <input
              id="wa-biz"
              type="text"
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              placeholder="e.g. Spice Garden Pune"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <button
              type="submit"
              disabled={running}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              <Globe className="w-4 h-4" />
              {running ? 'Auditing Live URL...' : 'Run Website Audit'}
            </button>
          </div>
        </form>

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
        {successMsg && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Saved Audit Reports ({data.websiteAudits.length})
          </h3>
        </div>
        {data.websiteAudits.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">No website audits run yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.websiteAudits.map((a) => (
              <div key={a.id} className="p-5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900">{a.businessName || a.url}</p>
                    <p className="text-xs text-slate-500 font-mono">{a.url}</p>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-700">
                    {a.websiteClassification || 'Audited'} · HTTP {a.httpStatus} · {a.httpsEnabled ? 'HTTPS' : 'No HTTPS'} · {a.loadTimeMs}ms
                  </div>
                </div>
                {a.pageTitle && <p className="text-xs text-slate-700">Title: {a.pageTitle}</p>}
                <p className="text-xs text-slate-600">{a.reportSummary}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

export const CompetitorResearchView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const [targetBusiness, setTargetBusiness] = useState('');
  const [city, setCity] = useState('');
  const [category, setCategory] = useState<string>(BUSINESS_CATEGORIES[0]);
  const [competitorNames, setCompetitorNames] = useState('');
  const [findings, setFindings] = useState('');
  const [saving, setSaving] = useState(false);
  const [tavilySearching, setTavilySearching] = useState(false);
  const [tavilyError, setTavilyError] = useState<string | null>(null);

  const localPeers = data.businesses.filter(
    (b) => (!city || b.city.toLowerCase() === city.toLowerCase()) && b.category === category
  );

  const handleTavilyCompetitorLookup = async () => {
    if (!city.trim()) return;
    setTavilySearching(true);
    setTavilyError(null);
    try {
      const res = await authedFetch<{
        results: { title: string; url: string; content: string }[];
      }>('/api/tavily/search', {
        method: 'POST',
        body: JSON.stringify({
          query: `top ${category} in ${city} ${targetBusiness ? `near ${targetBusiness}` : ''}`,
          maxResults: 6,
          searchDepth: 'basic',
        }),
      });
      const names = res.results.map((r) => r.title.split(/[-|–]/)[0].trim()).filter(Boolean);
      setCompetitorNames(names.join(', '));
      setFindings(
        res.results
          .map((r) => `• ${r.title} (${r.url}): ${r.content.slice(0, 180)}`)
          .join('\n')
      );
    } catch (err: unknown) {
      setTavilyError(err instanceof Error ? err.message : 'Tavily competitor lookup failed.');
    } finally {
      setTavilySearching(false);
    }
  };

  const handleSaveComparison = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetBusiness.trim() || !city.trim() || !findings.trim()) return;
    setSaving(true);
    try {
      await createRecord('competitorResearch', {
        ownerId: profile.uid,
        targetBusiness: clampString(targetBusiness, 180),
        city: clampString(city, 100),
        category: clampString(category, 80),
        competitorNames: clampOptString(competitorNames, 600),
        findings: clampString(findings, 2500),
      });
      setTargetBusiness('');
      setCompetitorNames('');
      setFindings('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <GitCompare className="w-4 h-4 text-indigo-600" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Local Competitor Digital Comparison
            </h2>
          </div>
          <button
            type="button"
            disabled={!city.trim() || tavilySearching}
            onClick={handleTavilyCompetitorLookup}
            className="px-3.5 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 rounded-lg hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
          >
            {tavilySearching ? 'Searching Tavily...' : 'Discover Peers via Tavily'}
          </button>
        </div>

        {tavilyError && <p className="text-xs text-rose-700">{tavilyError}</p>}

        <form onSubmit={handleSaveComparison} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <input
            type="text"
            required
            placeholder="Target Business Name *"
            value={targetBusiness}
            onChange={(e) => setTargetBusiness(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <input
            type="text"
            required
            placeholder="City *"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            {BUSINESS_CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Observed Local Competitors (comma separated)"
            value={competitorNames}
            onChange={(e) => setCompetitorNames(e.target.value)}
            className="sm:col-span-3 px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <textarea
            required
            rows={4}
            placeholder="Factual comparison findings (website availability, online booking adoption, contact accessibility)..."
            value={findings}
            onChange={(e) => setFindings(e.target.value)}
            className="sm:col-span-3 px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <div>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Competitor Comparison'}
            </button>
          </div>
        </form>

        {localPeers.length > 0 && (
          <div className="pt-4 border-t border-slate-100 space-y-2">
            <p className="text-xs font-semibold text-slate-700">
              Discovered Directory Peers in {city || 'All Cities'} ({category}):
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {localPeers.slice(0, 6).map((p) => (
                <div key={p.id} className="border border-slate-200 rounded-lg p-3 text-xs space-y-1">
                  <p className="font-semibold text-slate-900">{p.businessName}</p>
                  <p className="text-slate-500">{p.website ? `Website: ${p.website}` : 'No website listed'}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Saved Competitor Reports ({data.competitors.length})
          </h3>
        </div>
        {data.competitors.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">No competitor comparisons saved yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.competitors.map((c) => (
              <div key={c.id} className="p-5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-slate-900">{c.targetBusiness}</p>
                  <span className="text-xs text-slate-500">{c.category} · {c.city}</span>
                </div>
                {c.competitorNames && <p className="text-xs text-slate-600">Peers: {c.competitorNames}</p>}
                <p className="text-xs text-slate-700 whitespace-pre-line">{c.findings}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
