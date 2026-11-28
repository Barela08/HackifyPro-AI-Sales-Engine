import React, { useEffect, useState } from 'react';
import { ArrowUpRight, Search, Globe, Users, Smartphone, AlertTriangle } from 'lucide-react';
import { authedFetch } from '../../lib/api';
import { getWebsiteDisplayLabel, sortLeadsWebsiteFirst } from '../../lib/scoring';
import type { ModuleId, WhatsAppWorkspaceSnapshot } from '../../lib/types';
import type { WorkspaceData } from '../../hooks/useWorkspaceData';

interface DashboardViewProps {
  data: WorkspaceData;
  onNavigate: (module: ModuleId) => void;
}

function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export const DashboardView: React.FC<DashboardViewProps> = ({ data, onNavigate }) => {
  const { businesses, leads, followUpTasks, aiUsage, quotations, usageMetrics } = data;
  const [waSnapshot, setWaSnapshot] = useState<WhatsAppWorkspaceSnapshot | null>(null);

  useEffect(() => {
    authedFetch<WhatsAppWorkspaceSnapshot>('/api/whatsapp/workspace')
      .then(setWaSnapshot)
      .catch(() => {});
  }, []);

  const totalBusinesses = businesses.length;
  const newLeads = leads.filter((l) => l.status === 'New' || l.status === 'New Lead').length;
  const qualifiedLeads = leads.filter((l) => l.status === 'Qualified').length;
  const interestedCustomers = leads.filter((l) =>
    ['Interested', 'Demo Requested', 'Proposal Required', 'Proposal Sent', 'Negotiation', 'Won'].includes(l.status)
  ).length;
  const proposalsPendingOrSent =
    leads.filter((l) => l.status === 'Proposal Required' || l.status === 'Proposal Sent').length +
    quotations.filter((q) => q.status === 'Sent').length;
  const followUpsDue = followUpTasks.filter((t) => t.status === 'Due').length;
  const wonDeals = leads.filter((l) => l.status === 'Won');
  const totalRevenueInr = wonDeals.reduce((acc, l) => acc + (Number(l.dealValueInr) || 0), 0);

  const waStats = waSnapshot?.usageStats;
  const waConversations = waSnapshot?.conversations || [];
  const pendingHandoffs = waConversations.filter((c) => c.memory.humanHandoff).length;
  const aiActiveConvs = waConversations.filter((c) => !c.memory.aiPaused && !c.memory.optedOut).length;
  const humanHandledConvs = waConversations.filter((c) => c.memory.aiPaused || c.memory.humanHandoff).length;
  const tavilyCalls = usageMetrics.filter((m) => m.service.startsWith('Tavily')).reduce((a, b) => a + b.creditsUsed, 0);

  const kpis = [
    { label: 'Businesses Discovered', value: totalBusinesses.toString() },
    { label: 'New Leads', value: newLeads.toString() },
    { label: 'Qualified Leads', value: qualifiedLeads.toString() },
    { label: 'Interested / Demos', value: interestedCustomers.toString() },
    { label: 'Proposals Req / Sent', value: proposalsPendingOrSent.toString() },
    { label: 'Won Deals', value: wonDeals.length.toString() },
    { label: 'Won Revenue', value: formatInr(totalRevenueInr) },
    { label: 'WA Incoming Msgs', value: String(waStats?.incomingCount ?? 0) },
    { label: 'WA Outgoing Msgs', value: String(waStats?.outgoingCount ?? 0) },
    { label: 'AI-Handled Chats', value: String(aiActiveConvs) },
    { label: 'Human-Handled Chats', value: String(humanHandledConvs) },
    { label: 'Pending Handoffs', value: String(pendingHandoffs) },
    { label: 'Failed Msgs / Webhooks', value: `${waStats?.failedCount ?? 0} / ${waStats?.webhookErrorCount ?? 0}` },
    { label: 'AI & Tavily Calls', value: `${aiUsage.length} / ${tavilyCalls}` },
  ];

  const categoryCounts = new Map<string, number>();
  businesses.forEach((b) => {
    categoryCounts.set(b.category, (categoryCounts.get(b.category) || 0) + 1);
  });
  const topCategories = Array.from(categoryCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);

  const sourceCounts = new Map<string, number>();
  businesses.forEach((b) => {
    sourceCounts.set(b.sourceType, (sourceCounts.get(b.sourceType) || 0) + 1);
  });
  const sourceList = Array.from(sourceCounts.entries()).sort((a, b) => b[1] - a[1]);

  const funnelCounts = [
    { stage: 'New / Engaged / Researching', count: leads.filter((l) => ['New', 'New Lead', 'Engaged', 'Researching'].includes(l.status)).length },
    { stage: 'Qualified / Message Prepared', count: leads.filter((l) => ['Qualified', 'Message Prepared'].includes(l.status)).length },
    { stage: 'Contacted / Responded', count: leads.filter((l) => ['Contacted', 'Responded', 'Conversation started'].includes(l.status)).length },
    { stage: 'Interested / Demo Requested', count: leads.filter((l) => ['Interested', 'Demo Requested', 'Demo requested'].includes(l.status)).length },
    { stage: 'Proposal / Negotiation', count: leads.filter((l) => ['Proposal Required', 'Proposal Sent', 'Proposal requested', 'Proposal sent', 'Negotiation'].includes(l.status)).length },
    { stage: 'Won', count: wonDeals.length },
  ];
  const maxFunnel = Math.max(1, ...funnelCounts.map((f) => f.count));

  const hasAnyData = totalBusinesses > 0 || leads.length > 0 || aiUsage.length > 0 || waConversations.length > 0;

  return (
    <div className="space-y-6">
      {!hasAnyData && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-slate-900">
              HackifyPro AI Sales Engine — Live Workspace
            </h2>
            <p className="text-sm text-slate-600 max-w-2xl">
              A product of HackifyPro. Every metric on this dashboard reflects live Firestore records and verified Meta WhatsApp Cloud API / Tavily server telemetry—zero simulated numbers.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('business-finder')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors cursor-pointer"
            >
              <Search className="w-4 h-4" />
              Opportunity Finder
            </button>
            <button
              type="button"
              onClick={() => onNavigate('whatsapp-copilot')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer"
            >
              <Smartphone className="w-4 h-4" />
              WhatsApp AI Inbox
            </button>
            <button
              type="button"
              onClick={() => onNavigate('website-auditor')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer"
            >
              <Globe className="w-4 h-4" />
              Website Auditor
            </button>
          </div>
        </section>
      )}

      {pendingHandoffs > 0 && (
        <section className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
            <span>
              <strong>{pendingHandoffs} WhatsApp conversation(s)</strong> require human handoff review. AI automation is paused for those customers until an authorized agent responds or resumes AI.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('whatsapp-copilot')}
            className="px-3.5 py-1.5 text-xs font-semibold text-amber-950 bg-amber-200 rounded-lg hover:bg-amber-300 cursor-pointer"
          >
            Open Handoff Queue
          </button>
        </section>
      )}

      <section aria-label="Sales Intelligence Key Metrics" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-2"
          >
            <span className="text-xs font-medium text-slate-500 leading-snug">{kpi.label}</span>
            <span className="font-mono tabular-nums text-lg font-semibold text-slate-900">
              {data.loading ? '—' : kpi.value}
            </span>
          </div>
        ))}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Lead Conversion Funnel
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('sales-pipeline')}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
            >
              <span>View Pipeline</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {leads.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              No leads in pipeline yet. Discover businesses or sync WhatsApp enquiries to populate the funnel.
            </p>
          ) : (
            <div className="space-y-3">
              {funnelCounts.map((row) => {
                const widthPct = Math.round((row.count / maxFunnel) * 100);
                return (
                  <div key={row.stage} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700">{row.stage}</span>
                      <span className="font-mono tabular-nums text-slate-900 font-semibold">{row.count}</span>
                    </div>
                    <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-indigo-600 rounded-full transition-all"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Business Category Distribution
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('business-finder')}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
            >
              <span>Opportunity Finder</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {topCategories.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              No businesses saved yet. Run a discovery search or CSV import to see category distribution.
            </p>
          ) : (
            <div className="space-y-3">
              {topCategories.map(([cat, count]) => {
                const pct = Math.round((count / Math.max(1, totalBusinesses)) * 100);
                return (
                  <div key={cat} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700">{cat}</span>
                      <span className="font-mono tabular-nums text-slate-600">
                        {count} · {pct}%
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div className="h-full bg-slate-800 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Lead Source Attribution
          </h2>
          {sourceList.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">No source attribution data recorded yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {sourceList.map(([src, count]) => (
                <div key={src} className="py-2.5 flex items-center justify-between text-sm">
                  <span className="text-slate-700 font-medium">{src}</span>
                  <span className="font-mono tabular-nums text-slate-900 font-semibold">{count}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900">
              WhatsApp Cloud API &amp; Follow-up Status
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('ai-providers')}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
            >
              <span>Integration Settings</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
              <p className="text-slate-500">Global Autonomous AI</p>
              <p className={`font-semibold ${waSnapshot?.globalAiEnabled ? 'text-emerald-700' : 'text-amber-700'}`}>
                {waSnapshot?.globalAiEnabled ? 'AI ON' : 'AI PAUSED'}
              </p>
            </div>
            <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
              <p className="text-slate-500">Meta Cloud API Config</p>
              <p className={`font-semibold ${waSnapshot?.configStatus.configured ? 'text-emerald-700' : 'text-amber-700'}`}>
                {waSnapshot?.configStatus.configured ? 'CONFIGURED' : 'MISSING CREDENTIALS'}
              </p>
            </div>
            <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
              <p className="text-slate-500">Follow-ups Due</p>
              <p className="font-mono tabular-nums text-base font-semibold text-slate-900">{followUpsDue}</p>
            </div>
            <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
              <p className="text-slate-500">Dead-Letter Webhook Jobs</p>
              <p className="font-mono tabular-nums text-base font-semibold text-slate-900">
                {waSnapshot?.deadLetterJobs.length ?? 0}
              </p>
            </div>
          </div>
        </section>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-slate-500" />
            <h2 className="font-display text-base font-semibold text-slate-900">Recent CRM Leads</h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('customer-crm')}
            className="text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
          >
            Open Full CRM
          </button>
        </div>
        {leads.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">No leads created yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Business</th>
                  <th className="py-2.5 px-4 font-semibold">Location</th>
                  <th className="py-2.5 px-4 font-semibold">Website Status</th>
                  <th className="py-2.5 px-4 font-semibold">Stage</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Score</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Deal Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortLeadsWebsiteFirst(leads).slice(0, 6).map((lead) => (
                  <tr key={lead.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{lead.businessName}</td>
                    <td className="py-2.5 px-4 text-slate-600">
                      {lead.city}, {lead.state}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600">
                      {getWebsiteDisplayLabel(lead.websiteStatus, Boolean(lead.conflictingSignals))}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">{lead.status}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {lead.opportunityScore}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {formatInr(lead.dealValueInr)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
