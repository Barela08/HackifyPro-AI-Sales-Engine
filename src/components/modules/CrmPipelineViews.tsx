import React, { useState } from 'react';
import { Download, Trash2, CheckCircle2, Ban, Plus } from 'lucide-react';
import { createRecord, deleteRecord, updateRecord } from '../../firebase';
import {
  findSuppressedMatch,
  isContactBlocked,
  mapPermissionToEligibility,
} from '../../lib/consent';
import { buildDedupKey, normalizeDomain, normalizeIndianPhone } from '../../lib/dedup';
import { exportLeadsToCsv } from '../../lib/csv';
import { canModifyTerminalLead, hasPermission } from '../../lib/rbac';
import { clampNumber, clampOptString, clampString } from '../../lib/validation';
import {
  classifyWebsitePriorityGroup,
  getWebsiteDisplayLabel,
  getWebsitePriorityGroupLabel,
  matchesWebsiteFilterTab,
  sortLeadsWebsiteFirst,
} from '../../lib/scoring';
import {
  LEAD_PIPELINE_STAGES,
  type ContactEligibility,
  type LeadCategory,
  type LeadRecord,
  type LeadStatus,
  type PermissionStatus,
  type UserProfile,
  type WebsiteFilterTab,
} from '../../lib/types';
import type { WorkspaceData } from '../../hooks/useWorkspaceData';

const WEBSITE_FILTER_TABS: { id: WebsiteFilterTab; label: string }[] = [
  { id: 'all', label: 'All Businesses' },
  { id: 'website_available', label: 'Website Available' },
  { id: 'website_not_found', label: 'Website Not Found' },
  { id: 'website_needs_improvement', label: 'Website Needs Improvement' },
  { id: 'website_verification_pending', label: 'Website Verification Pending' },
];

function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

const LEAD_CATEGORIES: LeadCategory[] = ['Hot', 'Warm', 'Cold', 'Needs Verification', 'Not Suitable'];

export const CustomerCrmView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [websiteTab, setWebsiteTab] = useState<WebsiteFilterTab>('all');
  const [selectedLead, setSelectedLead] = useState<LeadRecord | null>(null);
  const [noteInput, setNoteInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canWrite = hasPermission(profile.role, 'write_crm');
  const canDelete = hasPermission(profile.role, 'delete_records');

  const filtered = sortLeadsWebsiteFirst(
    data.leads.filter((l) => {
      if (l.archived) return false;
      if (!matchesWebsiteFilterTab(l.websiteStatus, l.website, websiteTab)) return false;
      if (statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && (l.leadCategory || 'Needs Verification') !== categoryFilter) return false;
      if (
        search &&
        !l.businessName.toLowerCase().includes(search.toLowerCase()) &&
        !l.city.toLowerCase().includes(search.toLowerCase())
      ) {
        return false;
      }
      return true;
    })
  );

  const handleExportCsv = () => {
    const csv = exportLeadsToCsv(filtered);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hackifypro-crm-leads-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLeadUpdate = async (
    lead: LeadRecord,
    patch: Partial<{
      status: LeadStatus;
      permissionStatus: PermissionStatus;
      contactEligibility: ContactEligibility;
      dealValueInr: number;
      archived: boolean;
    }>
  ) => {
    setErrorMsg(null);
    if (!canModifyTerminalLead(profile.role, lead.status)) {
      setErrorMsg(`Lead "${lead.businessName}" is in terminal status "${lead.status}". Only an Admin can reopen or modify it.`);
      return;
    }
    try {
      const fullPatch = { ...patch };
      if (patch.permissionStatus && !patch.contactEligibility) {
        fullPatch.contactEligibility = mapPermissionToEligibility(patch.permissionStatus);
      }
      await updateRecord('leads', lead.id, fullPatch);

      if (patch.status) {
        await createRecord('leadActivities', {
          ownerId: profile.uid,
          leadId: lead.id,
          activityType: 'Status Change',
          summary: `Pipeline stage updated from ${lead.status} to ${patch.status}.`,
        });
        if (patch.status === 'Won') {
          await createRecord('customers', {
            ownerId: profile.uid,
            leadId: lead.id,
            businessName: lead.businessName,
            phone: clampOptString(lead.phone, 40),
            email: clampOptString(lead.email, 200),
            city: clampOptString(lead.city, 100),
            state: clampOptString(lead.state, 100),
            consentStatus: 'Opted in',
            preferredLanguage: lead.preferredLanguage || 'English',
            totalContractValueInr: Number(patch.dealValueInr ?? lead.dealValueInr) || 0,
          });
        }
      }

      if (patch.permissionStatus === 'Opted out' || patch.permissionStatus === 'Do not contact') {
        const dueTasks = data.followUpTasks.filter((t) => t.leadId === lead.id && t.status === 'Due');
        for (const t of dueTasks) {
          await updateRecord('followUpTasks', t.id, { status: 'Cancelled (Opt-Out)' });
        }

        const existingSuppressed = findSuppressedMatch(
          { businessName: lead.businessName, city: lead.city, phone: lead.phone, website: lead.website },
          data.suppressionList
        );
        if (!existingSuppressed) {
          await createRecord('suppressionList', {
            ownerId: profile.uid,
            businessName: lead.businessName,
            normalizedPhone: normalizeIndianPhone(lead.phone) || undefined,
            normalizedDomain: normalizeDomain(lead.website) || undefined,
            dedupKey: buildDedupKey({ businessName: lead.businessName, city: lead.city, phone: lead.phone, website: lead.website }),
            reason: `CRM permission updated to ${patch.permissionStatus}`,
            eligibility: patch.permissionStatus === 'Opted out' ? 'OPTED OUT' : 'DO NOT CONTACT',
            recordedByEmail: profile.email,
          });
        }
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update lead.');
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLead || !noteInput.trim()) return;
    await createRecord('leadActivities', {
      ownerId: profile.uid,
      leadId: selectedLead.id,
      activityType: 'Note',
      summary: clampString(noteInput, 1200),
    });
    await updateRecord('leads', selectedLead.id, { notes: clampString(noteInput, 2000) });
    setNoteInput('');
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Customer &amp; Lead CRM — Website-First Priority ({filtered.length})
              </h2>
              <p className="text-xs text-slate-500">
                Default sort: Priority 1 (Has Website) → Priority 2 (No Website Found) → Priority 3 (Needs Verification).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                placeholder="Search business or city..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">All Categories</option>
                {LEAD_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">All Stages</option>
                {LEAD_PIPELINE_STAGES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={filtered.length === 0}
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 pt-1" role="tablist" aria-label="CRM Website Status Tabs">
            {WEBSITE_FILTER_TABS.map((tab) => {
              const count = data.leads.filter(
                (l) => !l.archived && matchesWebsiteFilterTab(l.websiteStatus, l.website, tab.id)
              ).length;
              const active = websiteTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setWebsiteTab(tab.id)}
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
          <div className="mx-6 mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
            {errorMsg}
          </div>
        )}

        {filtered.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">No leads match your current filter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Priority &amp; Business</th>
                  <th className="py-2.5 px-4 font-semibold">Contact &amp; Eligibility</th>
                  <th className="py-2.5 px-4 font-semibold">Stage</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Score</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Deal Value (INR)</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((lead) => {
                  const eligibility = mapPermissionToEligibility(lead.permissionStatus, lead.contactEligibility);
                  const priorityGroup = classifyWebsitePriorityGroup(lead.websiteStatus, lead.website);
                  return (
                    <tr key={lead.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-indigo-700">
                          {getWebsitePriorityGroupLabel(priorityGroup)} · {getWebsiteDisplayLabel(lead.websiteStatus, Boolean(lead.conflictingSignals))}
                        </p>
                        <button
                          type="button"
                          onClick={() => setSelectedLead(lead)}
                          className="text-left font-medium text-indigo-700 hover:underline cursor-pointer"
                        >
                          {lead.businessName}
                        </button>
                        <p className="text-xs text-slate-500">
                          {lead.category} · {lead.city}, {lead.state} · {lead.leadCategory || 'Needs Verification'}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs space-y-1">
                        <div className="text-slate-700">
                          {lead.phone || 'No phone'} · <span className="font-mono text-[11px]">{eligibility}</span>
                        </div>
                        <select
                          aria-label={`Permission status for ${lead.businessName}`}
                          disabled={!canWrite}
                          value={lead.permissionStatus}
                          onChange={(e) =>
                            handleLeadUpdate(lead, { permissionStatus: e.target.value as PermissionStatus })
                          }
                          className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                        >
                          <option value="Permission pending">Permission pending</option>
                          <option value="Public business contact">Public business contact</option>
                          <option value="Opted in">Opted in</option>
                          <option value="Opted out">Opted out</option>
                          <option value="Do not contact">Do not contact</option>
                        </select>
                      </td>
                      <td className="py-3 px-4">
                        <select
                          aria-label={`Pipeline stage for ${lead.businessName}`}
                          disabled={!canWrite}
                          value={lead.status}
                          onChange={(e) => handleLeadUpdate(lead, { status: e.target.value as LeadStatus })}
                          className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                        >
                          {LEAD_PIPELINE_STAGES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {lead.opportunityScore}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        <input
                          type="number"
                          aria-label={`Deal value INR for ${lead.businessName}`}
                          disabled={!canWrite}
                          defaultValue={lead.dealValueInr}
                          onBlur={(e) => {
                            const v = clampNumber(e.target.value, 0, 100000000, lead.dealValueInr);
                            if (v !== lead.dealValueInr) {
                              handleLeadUpdate(lead, { dealValueInr: v });
                            }
                          }}
                          className="w-28 px-2 py-1 text-right text-xs border border-slate-300 rounded font-mono tabular-nums"
                        />
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => handleLeadUpdate(lead, { archived: true })}
                              className="text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              Archive
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              aria-label={`Delete ${lead.businessName}`}
                              onClick={() => deleteRecord('leads', lead.id)}
                              className="p-1 text-rose-600 hover:text-rose-800 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedLead && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900">{selectedLead.businessName}</h3>
              <p className="text-xs text-slate-500">
                {selectedLead.interestedService || 'Service discovery pending'} · Score {selectedLead.opportunityScore}/100 ·{' '}
                {selectedLead.leadCategory || 'Needs Verification'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedLead(null)}
              className="text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Close Details
            </button>
          </div>
          {selectedLead.researchEvidence && (
            <p className="text-xs text-slate-700 bg-slate-50 p-3 rounded-lg border border-slate-200">
              Evidence: {selectedLead.researchEvidence}
            </p>
          )}
          <form onSubmit={handleAddNote} className="flex gap-2">
            <input
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="Add activity note..."
              className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer"
            >
              Save Note
            </button>
          </form>
        </section>
      )}

      {/* Converted Customers & Consent Ledger */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Customers &amp; Consent Preferences ({data.customers.length})
          </h3>
        </div>
        {data.customers.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">
            No won customer records yet. Mark a qualified lead as Won to convert it automatically.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.customers.map((c) => (
              <div key={c.id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-sm">
                <div>
                  <p className="font-semibold text-slate-900">{c.businessName}</p>
                  <p className="text-xs text-slate-500">
                    {c.city || ''} · Consent: {c.consentStatus}
                  </p>
                </div>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {formatInr(c.totalContractValueInr)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

export const SalesPipelineView: React.FC<{
  data: WorkspaceData;
}> = ({ data }) => {
  const activeLeads = data.leads.filter((l) => !l.archived);
  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">Sales Pipeline Stages</h2>
          <p className="text-xs text-slate-500">Live view across all {LEAD_PIPELINE_STAGES.length} CRM stages and INR deal values.</p>
        </div>
        <div className="font-mono tabular-nums text-sm font-semibold text-slate-900">
          Total Pipeline Value: {formatInr(activeLeads.reduce((a, b) => a + (b.dealValueInr || 0), 0))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-5 gap-4">
        {LEAD_PIPELINE_STAGES.map((stage) => {
          const items = activeLeads.filter((l) => l.status === stage);
          return (
            <div key={stage} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <h3 className="text-xs font-semibold text-slate-800">{stage}</h3>
                <span className="font-mono tabular-nums text-xs font-semibold text-slate-500">{items.length}</span>
              </div>
              {items.length === 0 ? (
                <p className="text-xs text-slate-400 py-3">No leads</p>
              ) : (
                <div className="space-y-2">
                  {items.map((l) => (
                    <div key={l.id} className="border border-slate-200 rounded-lg p-2.5 text-xs space-y-1">
                      <p className="font-semibold text-slate-900 truncate">{l.businessName}</p>
                      <p className="text-slate-500">
                        {l.city} · Score {l.opportunityScore}
                      </p>
                      <p className="font-mono tabular-nums text-slate-700">{formatInr(l.dealValueInr)}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const ConversationManagerView: React.FC<{
  data: WorkspaceData;
}> = ({ data }) => (
  <div className="space-y-6">
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200">
        <h2 className="font-display text-base font-semibold text-slate-900">
          Logged Customer Conversations ({data.conversations.length})
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Shows CRM-recorded conversations and drafts. Live incoming Meta WhatsApp Cloud API messages appear in WhatsApp AI Inbox.
        </p>
      </div>
      {data.conversations.length === 0 ? (
        <p className="p-6 text-sm text-slate-500 text-center">No CRM conversations logged yet.</p>
      ) : (
        <div className="divide-y divide-slate-100">
          {data.conversations.map((c) => (
            <div key={c.id} className="p-5 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">{c.businessName}</span>
                <span className="text-xs text-slate-500">
                  {c.channel} · {c.language} · {c.markedAsSent ? 'Sent / Logged' : 'Draft Only'}
                </span>
              </div>
              {c.lastCustomerMessage && (
                <p className="text-xs text-slate-600">Customer: {c.lastCustomerMessage}</p>
              )}
              {c.lastSuggestedReply && (
                <p className="text-xs text-slate-800 bg-slate-50 p-2.5 rounded border border-slate-200">
                  Reply: {c.lastSuggestedReply}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </section>

    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200">
        <h3 className="font-display text-base font-semibold text-slate-900">
          Saved Message Drafts ({data.messageDrafts.length})
        </h3>
      </div>
      {data.messageDrafts.length === 0 ? (
        <p className="p-6 text-sm text-slate-500 text-center">No message drafts saved yet.</p>
      ) : (
        <div className="divide-y divide-slate-100">
          {data.messageDrafts.map((d) => (
            <div key={d.id} className="p-5 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-semibold text-slate-900">{d.businessName}</span>
                <span>{d.tone} · {d.language} · {d.status}</span>
              </div>
              <p className="text-xs text-slate-700">{d.content}</p>
            </div>
          ))}
        </div>
      )}
    </section>
  </div>
);

export const FollowUpManagerView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const [leadId, setLeadId] = useState('');
  const [dueDate, setDueDate] = useState(new Date(Date.now() + 86400000).toISOString().slice(0, 10));
  const [priority, setPriority] = useState<'High' | 'Medium' | 'Low'>('Medium');
  const [reason, setReason] = useState('');
  const [draftMessage, setDraftMessage] = useState('');
  const [error, setError] = useState<string | null>(null);

  const selectedLead = data.leads.find((l) => l.id === leadId);

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!selectedLead || !reason.trim()) return;

    const eligibility = mapPermissionToEligibility(selectedLead.permissionStatus, selectedLead.contactEligibility);
    const suppressed = findSuppressedMatch(
      {
        businessName: selectedLead.businessName,
        city: selectedLead.city,
        phone: selectedLead.phone,
        website: selectedLead.website,
      },
      data.suppressionList
    );

    if (isContactBlocked(eligibility) || selectedLead.status === 'Do Not Contact' || suppressed) {
      setError(
        `Blocked: "${selectedLead.businessName}" is suppressed or opted out (${suppressed?.eligibility || eligibility}). Follow-up promotional tasks cannot be scheduled.`
      );
      return;
    }

    await createRecord('followUpTasks', {
      ownerId: profile.uid,
      leadId: selectedLead.id,
      businessName: selectedLead.businessName,
      dueDate,
      priority,
      reason: clampString(reason, 400),
      draftMessage: clampOptString(draftMessage, 1500),
      status: 'Due',
    });
    await updateRecord('leads', selectedLead.id, { nextFollowUp: dueDate });
    setReason('');
    setDraftMessage('');
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Consent-Aware Follow-up Planner
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Automatically enforces opt-out and suppression list exclusions.
          </p>
        </div>

        <form onSubmit={handleCreateTask} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <select
            required
            value={leadId}
            onChange={(e) => setLeadId(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">-- Select Lead --</option>
            {data.leads.map((l) => (
              <option key={l.id} value={l.id}>
                {l.businessName} ({l.permissionStatus})
              </option>
            ))}
          </select>
          <input
            type="date"
            required
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
          />
          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value as 'High' | 'Medium' | 'Low')}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="High">High Priority</option>
            <option value="Medium">Medium Priority</option>
            <option value="Low">Low Priority</option>
          </select>
          <input
            type="text"
            required
            placeholder="Follow-up reason (e.g. Share requested demo link)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="sm:col-span-3 px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <textarea
            rows={2}
            placeholder="Optional polite follow-up draft..."
            value={draftMessage}
            onChange={(e) => setDraftMessage(e.target.value)}
            className="sm:col-span-3 px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Schedule Follow-up
            </button>
          </div>
        </form>

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
            <Ban className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Follow-up Queue ({data.followUpTasks.length})
          </h3>
        </div>
        {data.followUpTasks.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">No follow-up tasks scheduled.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.followUpTasks.map((t) => (
              <div key={t.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-slate-900">{t.businessName}</p>
                  <p className="text-xs text-slate-600">
                    Due: <span className="font-mono">{t.dueDate}</span> · {t.priority} · {t.reason}
                  </p>
                  {t.draftMessage && <p className="text-xs text-slate-500">Draft: {t.draftMessage}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-slate-700">{t.status}</span>
                  {t.status === 'Due' && (
                    <button
                      type="button"
                      onClick={() => updateRecord('followUpTasks', t.id, { status: 'Completed' })}
                      className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Mark Complete
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

export const QuotationManagerView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const [leadId, setLeadId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [amountInr, setAmountInr] = useState('');
  const [deliveryEstimate, setDeliveryEstimate] = useState('');
  const [scopeSummary, setScopeSummary] = useState('');

  const selectedLead = data.leads.find((l) => l.id === leadId);
  const selectedService = data.services.find((s) => s.id === serviceId);

  const handleCreateQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLead || !selectedService) return;
    await createRecord('quotations', {
      ownerId: profile.uid,
      leadId: selectedLead.id,
      businessName: selectedLead.businessName,
      serviceName: selectedService.name,
      amountInr: clampNumber(amountInr || selectedService.startingPriceInr, 0, 100000000),
      deliveryEstimate: clampOptString(deliveryEstimate || selectedService.deliveryEstimate, 120),
      scopeSummary: clampOptString(scopeSummary || selectedService.description, 2000),
      status: 'Draft',
    });
    setScopeSummary('');
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Approved Quotation Manager
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Quotations reference approved HackifyPro Service Catalogue offerings and pricing.
          </p>
        </div>

        <form onSubmit={handleCreateQuote} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <select
            required
            value={leadId}
            onChange={(e) => setLeadId(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">-- Select Lead --</option>
            {data.leads.map((l) => (
              <option key={l.id} value={l.id}>
                {l.businessName} ({l.city})
              </option>
            ))}
          </select>
          <select
            required
            value={serviceId}
            onChange={(e) => {
              const sid = e.target.value;
              setServiceId(sid);
              const found = data.services.find((s) => s.id === sid);
              if (found) {
                setAmountInr(String(found.startingPriceInr));
                setDeliveryEstimate(found.deliveryEstimate || '');
              }
            }}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">-- Select Approved HackifyPro Service --</option>
            {data.services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} (From {formatInr(s.startingPriceInr)})
              </option>
            ))}
          </select>
          <input
            type="number"
            required
            placeholder="Quoted Amount (INR)"
            value={amountInr}
            onChange={(e) => setAmountInr(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
          />
          <input
            type="text"
            placeholder="Delivery Estimate (e.g. 2-3 weeks)"
            value={deliveryEstimate}
            onChange={(e) => setDeliveryEstimate(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <textarea
            rows={2}
            placeholder="Scope summary..."
            value={scopeSummary}
            onChange={(e) => setScopeSummary(e.target.value)}
            className="sm:col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <div>
            <button
              type="submit"
              disabled={!selectedLead || !selectedService}
              className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              Create Quotation
            </button>
          </div>
        </form>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Quotations ({data.quotations.length})
          </h3>
        </div>
        {data.quotations.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">No quotations created yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.quotations.map((q) => (
              <div key={q.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {q.businessName} · {q.serviceName}
                  </p>
                  <p className="text-xs text-slate-500">
                    {q.deliveryEstimate || 'Standard timeline'} · {q.scopeSummary}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono tabular-nums text-sm font-semibold text-slate-900">
                    {formatInr(q.amountInr)}
                  </span>
                  <select
                    aria-label={`Quotation status for ${q.businessName}`}
                    value={q.status}
                    onChange={(e) => updateRecord('quotations', q.id, { status: e.target.value })}
                    className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                  >
                    <option value="Draft">Draft</option>
                    <option value="Sent">Sent</option>
                    <option value="Approved">Approved</option>
                    <option value="Rejected">Rejected</option>
                  </select>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
