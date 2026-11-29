import React, { useCallback, useEffect, useState } from 'react';
import {
  Copy,
  Check,
  Sparkles,
  AlertCircle,
  Send,
  RefreshCw,
  ShieldAlert,
  PauseCircle,
  PlayCircle,
  UserCheck,
  Bot,
  MessageSquarePlus,
  Ban,
  CheckCircle2,
  Clock,
  XCircle,
  RotateCcw,
  OctagonAlert,
  CalendarClock,
  FileText,
  Filter,
  SquareCheck,
} from 'lucide-react';
import { createRecord, updateRecord } from '../../firebase';
import { authedFetch } from '../../lib/api';
import {
  findSuppressedMatch,
  getEligibilityGuidance,
  isPromotionalContactAllowed,
  mapPermissionToEligibility,
} from '../../lib/consent';
import { normalizeIndianPhone } from '../../lib/dedup';
import {
  getWebsiteDisplayLabel,
  matchesWebsiteFilterTab,
  sortLeadsWebsiteFirst,
} from '../../lib/scoring';
import {
  OBJECTION_TYPES,
  RELATIONSHIP_SALES_STAGES,
  RESPONSE_STYLES,
  SUPPORTED_LANGUAGES,
} from '../../lib/salesBrain';
import {
  buildLeadPitchInput,
  buildSalespersonPitch,
  type SalesPitchTone,
} from '../../lib/salesPitchBuilder';
import { clampOptString, clampString } from '../../lib/validation';
import {
  BUSINESS_CATEGORIES,
  LEAD_PIPELINE_STAGES,
  type BulkCampaignBatch,
  type GeneratedMessageRecord,
  type InboxFilterId,
  type KapsoBulkOutreachBatch,
  type LeadRecord,
  type LeadStatus,
  type UserProfile,
  type WebsiteFilterTab,
  type WhatsAppCloudConversation,
  type WhatsAppWorkspaceSnapshot,
} from '../../lib/types';
import type { WorkspaceData } from '../../hooks/useWorkspaceData';

export function buildServicesContext(data: WorkspaceData): string {
  return data.services
    .filter((s) => s.available)
    .map(
      (s) =>
        `${s.name}: Starting INR ${s.startingPriceInr} (${s.pricingModel}, Delivery: ${
          s.deliveryEstimate || 'TBD'
        }). ${s.description}`
    )
    .join('\n')
    .slice(0, 4400);
}

export function buildKbContext(data: WorkspaceData): string {
  return data.knowledgeDocs
    .map((d) => `[${d.category}] ${d.title}: ${d.content.slice(0, 600)}`)
    .join('\n')
    .slice(0, 4400);
}

export const AISalesBrainView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const [selectedLeadId, setSelectedLeadId] = useState('');
  const [language, setLanguage] = useState<string>(profile.preferredLanguage || 'Hinglish (Roman Hindi)');
  const [style, setStyle] = useState<string>('Friendly');
  const [stage, setStage] = useState<string>(RELATIONSHIP_SALES_STAGES[0]);
  const [customerMessage, setCustomerMessage] = useState('');
  const [replyDraft, setReplyDraft] = useState('');
  const [detectedIntent, setDetectedIntent] = useState('');
  const [nextQuestion, setNextQuestion] = useState('');
  const [optOutAlert, setOptOutAlert] = useState(false);
  const [loading, setLoading] = useState(false);
  const [syncingKb, setSyncingKb] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const selectedLead = data.leads.find((l) => l.id === selectedLeadId);
  const activeProviderCfg = data.aiConfigs[0];

  const buildBusinessContext = () => {
    if (!selectedLead) return '';
    return [
      `Business Name: ${selectedLead.businessName}`,
      `Category: ${selectedLead.category}`,
      `City/State: ${selectedLead.city}, ${selectedLead.state}`,
      `Website: ${selectedLead.website || 'None listed'} (${selectedLead.websiteStatus || 'Uncertain'})`,
      `Verified Research Evidence: ${selectedLead.researchEvidence || 'Pending detailed research'}`,
      `Recommended HackifyPro Service: ${selectedLead.interestedService || 'To be discovered'}`,
    ].join('\n');
  };

  const runAiMode = async (
    mode: 'reply' | 'draft_opening' | 'rewrite_shorter' | 'rewrite_friendlier' | 'translate' | 'summarize'
  ) => {
    setLoading(true);
    setError(null);
    setSavedMsg(null);
    try {
      const res = await authedFetch<{
        reply: string;
        detectedIntent: string;
        recommendedStage: string;
        nextQuestion: string;
        optOutTriggered: boolean;
        providerUsed: string;
        modelUsed: string;
      }>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          language,
          style,
          stage,
          businessContext: buildBusinessContext(),
          customerMessage,
          draftText: replyDraft,
          approvedServicesContext: buildServicesContext(data),
          knowledgeBaseContext: buildKbContext(data),
          provider: activeProviderCfg?.provider || 'Gemini',
          model: activeProviderCfg?.model || 'gemini-4-hydrogen',
        }),
      });

      setReplyDraft(res.reply);
      setDetectedIntent(res.detectedIntent);
      setNextQuestion(res.nextQuestion);
      setOptOutAlert(res.optOutTriggered);

      await createRecord('aiUsage', {
        ownerId: profile.uid,
        provider: res.providerUsed,
        model: res.modelUsed,
        feature: `AI Sales Brain (${mode})`,
        estimatedCostUsd: 0.0005,
        status: 'success',
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'AI generation failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSyncKb = async () => {
    setSyncingKb(true);
    setError(null);
    try {
      const res = await authedFetch<{ ok: boolean; updatedAt: string }>('/api/whatsapp/kb-sync', {
        method: 'POST',
        body: JSON.stringify({
          servicesText: buildServicesContext(data),
          kbText: buildKbContext(data),
        }),
      });
      setSavedMsg(`Approved Catalogue & Knowledge Base synced to Autonomous WhatsApp Agent (${res.updatedAt}).`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to sync knowledge base.');
    } finally {
      setSyncingKb(false);
    }
  };

  const handleCopy = async () => {
    if (!replyDraft) return;
    await navigator.clipboard.writeText(replyDraft);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleSaveDraft = async () => {
    if (!replyDraft.trim()) return;
    await createRecord('messageDrafts', {
      ownerId: profile.uid,
      leadId: clampOptString(selectedLead?.id, 128),
      businessName: clampString(selectedLead?.businessName || 'General Prospect', 180),
      tone: style,
      language,
      content: clampString(replyDraft, 3000),
      status: copied ? 'Copied' : 'Draft',
    });
    setSavedMsg('Draft saved to Message Drafts history.');
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              7-Stage Relationship-First AI Sales Brain
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Grounded strictly in your approved HackifyPro Service Catalogue ({data.services.length} services) and Knowledge Base ({data.knowledgeDocs.length} docs).
            </p>
          </div>
          <button
            type="button"
            disabled={syncingKb}
            onClick={handleSyncKb}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingKb ? 'animate-spin' : ''}`} />
            {syncingKb ? 'Syncing...' : 'Sync Approved KB to Server Agent'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label htmlFor="sb-lead" className="block text-xs font-medium text-slate-700 mb-1">
              Business / Lead Context
            </label>
            <select
              id="sb-lead"
              value={selectedLeadId}
              onChange={(e) => setSelectedLeadId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">-- Optional: Select Lead --</option>
              {data.leads.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.businessName} ({l.city})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="sb-lang" className="block text-xs font-medium text-slate-700 mb-1">
              Language ({SUPPORTED_LANGUAGES.length} Supported)
            </label>
            <select
              id="sb-lang"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="sb-style" className="block text-xs font-medium text-slate-700 mb-1">
              Response Style
            </label>
            <select
              id="sb-style"
              value={style}
              onChange={(e) => setStyle(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {RESPONSE_STYLES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="sb-stage" className="block text-xs font-medium text-slate-700 mb-1">
              Relationship Stage
            </label>
            <select
              id="sb-stage"
              value={stage}
              onChange={(e) => setStage(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {RELATIONSHIP_SALES_STAGES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="sb-msg" className="block text-xs font-medium text-slate-700">
              Customer Message / Objection (or leave blank for Stage 1 opening)
            </label>
            <span className="text-[11px] text-slate-400">Quick objection scenario:</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {OBJECTION_TYPES.map((obj) => (
              <button
                key={obj}
                type="button"
                onClick={() => setCustomerMessage(`Customer objection: "${obj}"`)}
                className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
              >
                {obj}
              </button>
            ))}
          </div>
          <textarea
            id="sb-msg"
            rows={3}
            value={customerMessage}
            onChange={(e) => setCustomerMessage(e.target.value)}
            placeholder='e.g. "Abhi website ki zaroorat nahi hai, sab WhatsApp par chal raha hai" or "Price kitna hoga?"'
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={loading}
            onClick={() => runAiMode('reply')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            {loading ? 'Thinking...' : 'Generate Contextual Reply'}
          </button>
          <button
            type="button"
            disabled={loading || !selectedLead}
            onClick={() => runAiMode('draft_opening')}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
          >
            Personalized Opening
          </button>
          <button
            type="button"
            disabled={loading || !replyDraft}
            onClick={() => runAiMode('rewrite_shorter')}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
          >
            Make Shorter
          </button>
          <button
            type="button"
            disabled={loading || !replyDraft}
            onClick={() => runAiMode('rewrite_friendlier')}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
          >
            Make Friendlier
          </button>
          <button
            type="button"
            disabled={loading || (!replyDraft && !customerMessage)}
            onClick={() => runAiMode('translate')}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
          >
            Translate to {language.split(' ')[0]}
          </button>
          <button
            type="button"
            disabled={loading || !customerMessage}
            onClick={() => runAiMode('summarize')}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
          >
            Summarize & Next Step
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {optOutAlert && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
            Opt-out or refusal detected. Stop promotional follow-ups for this contact and update CRM permission status to Opted out.
          </div>
        )}

        <div className="space-y-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="sb-output" className="text-xs font-semibold text-slate-800">
              AI Reply Workspace (Editable)
            </label>
            {detectedIntent && (
              <span className="text-xs text-slate-500">Detected Intent: {detectedIntent}</span>
            )}
          </div>
          <textarea
            id="sb-output"
            rows={5}
            value={replyDraft}
            onChange={(e) => setReplyDraft(e.target.value)}
            placeholder="Generated contextual reply will appear here..."
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-slate-50"
          />
          {nextQuestion && (
            <p className="text-xs text-slate-600">Suggested Next Question: {nextQuestion}</p>
          )}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={!replyDraft}
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Reply'}
            </button>
            <button
              type="button"
              disabled={!replyDraft}
              onClick={handleSaveDraft}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              Save Draft to History
            </button>
            {savedMsg && <span className="text-xs text-emerald-700 font-medium">{savedMsg}</span>}
          </div>
        </div>
      </section>
    </div>
  );
};

interface MetaTemplate {
  name: string;
  status: string;
  category: string;
  language: string;
  bodyPreview: string;
}

interface WhatsAppHealthState {
  connected: boolean;
  configured: boolean;
  missingVars: string[];
  displayPhoneNumber?: string;
  verifiedName?: string;
  qualityRating?: string;
  status?: string;
  error?: string;
}

const INBOX_FILTER_DEFINITIONS: Array<{ id: InboxFilterId; label: string }> = [
  { id: 'all', label: 'All conversations' },
  { id: 'unread', label: 'Unread' },
  { id: 'new_enquiries', label: 'New enquiries' },
  { id: 'ai_handled', label: 'AI handled' },
  { id: 'human_handled', label: 'Human handled' },
  { id: 'interested', label: 'Interested customers' },
  { id: 'pending_handoff', label: 'Pending handoff' },
  { id: 'followup_required', label: 'Follow-up required' },
  { id: 'closed', label: 'Closed conversations' },
];

export function matchesInboxFilter(
  c: WhatsAppCloudConversation,
  filter: InboxFilterId,
  linkedLead?: LeadRecord
): boolean {
  const stage = c.memory.salesStage;
  const isClosed =
    stage === 'Won' || stage === 'Lost' || stage === 'Do Not Contact' || c.memory.optedOut;
  switch (filter) {
    case 'all':
      return true;
    case 'unread':
      return c.unreadCount > 0;
    case 'new_enquiries':
      return stage === 'New' || stage === 'New Lead' || c.messages.length <= 2;
    case 'ai_handled':
      return !c.memory.aiPaused && !c.memory.optedOut && !isClosed;
    case 'human_handled':
      return c.memory.aiPaused && !c.memory.optedOut;
    case 'interested':
      return [
        'Interested',
        'Qualified',
        'Demo Requested',
        'Proposal Required',
        'Proposal Sent',
        'Negotiation',
      ].includes(stage);
    case 'pending_handoff':
      return c.memory.humanHandoff;
    case 'followup_required':
      return (
        ['Contacted', 'Responded', 'Demo Requested', 'Proposal Sent'].includes(stage) ||
        Boolean(linkedLead?.nextFollowUp)
      );
    case 'closed':
      return isClosed;
  }
}

export const WhatsAppCopilotView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const [snapshot, setSnapshot] = useState<WhatsAppWorkspaceSnapshot | null>(null);
  const [health, setHealth] = useState<WhatsAppHealthState | null>(null);
  const [templates, setTemplates] = useState<MetaTemplate[]>([]);
  const [selectedPhone, setSelectedPhone] = useState<string>('');
  const [filterMode, setFilterMode] = useState<InboxFilterId>('all');
  const [searchConv, setSearchConv] = useState('');
  const [activeInspectorTab, setActiveInspectorTab] = useState<'memory' | 'research' | 'webhooks' | 'dlq'>('memory');

  const [replyTab, setReplyTab] = useState<'text' | 'template' | 'media'>('text');
  const [replyText, setReplyText] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [templateLang, setTemplateLang] = useState('en');
  const [templateParams, setTemplateParams] = useState('');
  const [mediaType, setMediaType] = useState<'image' | 'document' | 'audio' | 'video'>('document');
  const [mediaUrl, setMediaUrl] = useState('');
  const [mediaCaption, setMediaCaption] = useState('');

  // CRM Quick Actions in Right Panel
  const [agentNote, setAgentNote] = useState('');
  const [followUpDate, setFollowUpDate] = useState(() =>
    new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  );
  const [followUpPriority, setFollowUpPriority] = useState<'High' | 'Medium' | 'Low'>('High');
  const [followUpReason, setFollowUpReason] = useState('WhatsApp proposal & requirement follow-up');
  const [savingCrm, setSavingCrm] = useState(false);

  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [togglingGlobal, setTogglingGlobal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const loadWorkspace = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const [ws, st] = await Promise.all([
          authedFetch<WhatsAppWorkspaceSnapshot>('/api/whatsapp/workspace'),
          authedFetch<WhatsAppHealthState>('/api/whatsapp/status'),
        ]);
        setSnapshot(ws);
        setHealth(st);
        if (!selectedPhone && ws.conversations.length > 0) {
          setSelectedPhone(ws.conversations[0].phone);
        }
        if (st.configured && templates.length === 0) {
          authedFetch<{ ok: boolean; templates: MetaTemplate[] }>('/api/whatsapp/templates')
            .then((t) => {
              if (t.ok) setTemplates(t.templates);
            })
            .catch(() => {});
        }
      } catch (err: unknown) {
        if (!silent) {
          setError(err instanceof Error ? err.message : 'Unable to load WhatsApp Cloud API workspace.');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [selectedPhone, templates.length]
  );

  useEffect(() => {
    void loadWorkspace(false);
    const timer = setInterval(() => {
      void loadWorkspace(true);
    }, 5000);
    return () => clearInterval(timer);
  }, [loadWorkspace]);

  const findLinkedLead = (conv: WhatsAppCloudConversation | undefined): LeadRecord | undefined => {
    if (!conv) return undefined;
    const normConv = normalizeIndianPhone(conv.phone);
    return data.leads.find(
      (l) =>
        (conv.leadId && l.id === conv.leadId) ||
        (normConv && normalizeIndianPhone(l.phone) === normConv)
    );
  };

  const allConversations = snapshot?.conversations || [];
  const conversations = allConversations.filter((c) => {
    const linked = findLinkedLead(c);
    if (!matchesInboxFilter(c, filterMode, linked)) return false;
    if (!searchConv.trim()) return true;
    const q = searchConv.trim().toLowerCase();
    return (
      (c.memory.businessName || '').toLowerCase().includes(q) ||
      (c.profileName || '').toLowerCase().includes(q) ||
      c.phone.includes(q) ||
      (c.memory.city || '').toLowerCase().includes(q)
    );
  });

  const activeConv: WhatsAppCloudConversation | undefined =
    allConversations.find((c) => c.phone === selectedPhone) || conversations[0];
  const activeLinkedLead = findLinkedLead(activeConv);
  const activeResearchReport = activeConv
    ? data.leadResearchReports.find(
        (r) =>
          (activeLinkedLead && r.leadId === activeLinkedLead.id) ||
          r.businessName.toLowerCase() ===
            (activeConv.memory.businessName || activeConv.profileName || '').toLowerCase()
      )
    : undefined;

  useEffect(() => {
    if (activeLinkedLead?.notes) {
      setAgentNote(activeLinkedLead.notes);
    } else {
      setAgentNote('');
    }
  }, [activeConv?.phone, activeLinkedLead?.notes]);

  const handleToggleGlobalAi = async () => {
    if (!snapshot) return;
    setTogglingGlobal(true);
    setError(null);
    try {
      const res = await authedFetch<{ globalAiEnabled: boolean }>('/api/whatsapp/global-ai', {
        method: 'POST',
        body: JSON.stringify({ enabled: !snapshot.globalAiEnabled }),
      });
      setSnapshot({ ...snapshot, globalAiEnabled: res.globalAiEnabled });
      setActionMsg(`Global Autonomous WhatsApp AI turned ${res.globalAiEnabled ? 'ON' : 'PAUSED'}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update Global AI switch.');
    } finally {
      setTogglingGlobal(false);
    }
  };

  const handleToggleEmergencyStop = async () => {
    if (!snapshot) return;
    setTogglingGlobal(true);
    setError(null);
    try {
      const nextState = !snapshot.emergencyStop;
      const res = await authedFetch<{
        emergencyStop: boolean;
        globalAiEnabled: boolean;
        campaignPaused: boolean;
      }>('/api/whatsapp/emergency-stop', {
        method: 'POST',
        body: JSON.stringify({ enabled: nextState }),
      });
      setSnapshot({
        ...snapshot,
        emergencyStop: res.emergencyStop,
        globalAiEnabled: res.globalAiEnabled,
        campaignPaused: res.campaignPaused,
      });
      setActionMsg(
        res.emergencyStop
          ? 'EMERGENCY STOP ACTIVATED: All automated AI replies and running campaigns halted immediately.'
          : 'Emergency Stop cleared. Re-enable Global AI or resume campaigns when ready.'
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update Emergency Stop.');
    } finally {
      setTogglingGlobal(false);
    }
  };

  const handleToggleCampaignPause = async () => {
    if (!snapshot) return;
    setTogglingGlobal(true);
    setError(null);
    try {
      const res = await authedFetch<{ campaignPaused: boolean }>('/api/whatsapp/campaign-pause', {
        method: 'POST',
        body: JSON.stringify({ paused: !snapshot.campaignPaused }),
      });
      setSnapshot({ ...snapshot, campaignPaused: res.campaignPaused });
      setActionMsg(res.campaignPaused ? 'All outbound campaigns paused.' : 'Campaign execution resumed.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update campaign pause state.');
    } finally {
      setTogglingGlobal(false);
    }
  };

  const handleToggleConversationAi = async (
    conv: WhatsAppCloudConversation,
    aiPaused: boolean,
    humanHandoff?: boolean
  ) => {
    setError(null);
    setActionMsg(null);
    try {
      await authedFetch(`/api/whatsapp/conversation/${encodeURIComponent(conv.phone)}/ai-mode`, {
        method: 'POST',
        body: JSON.stringify({ aiPaused, humanHandoff }),
      });
      await loadWorkspace(true);
      setActionMsg(
        aiPaused
          ? `AI paused for +${conv.phone}. Human takeover active.`
          : `Autonomous AI resumed for +${conv.phone}.`
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update conversation AI state.');
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv) return;
    setSending(true);
    setError(null);
    setActionMsg(null);
    try {
      if (replyTab === 'text') {
        if (!replyText.trim()) return;
        await authedFetch('/api/whatsapp/send', {
          method: 'POST',
          body: JSON.stringify({
            phone: activeConv.phone,
            body: replyText.trim(),
          }),
        });
        setReplyText('');
        setActionMsg('Human reply sent via Official Meta WhatsApp Cloud API.');
      } else if (replyTab === 'template') {
        if (!templateName.trim()) return;
        await authedFetch('/api/whatsapp/send-template', {
          method: 'POST',
          body: JSON.stringify({
            phone: activeConv.phone,
            businessName: activeConv.memory.businessName || activeConv.profileName || activeConv.phone,
            templateName: templateName.trim(),
            languageCode: templateLang.trim() || 'en',
            bodyParams: templateParams
              .split('|')
              .map((s) => s.trim())
              .filter(Boolean),
            eligibility: activeConv.memory.optedOut ? 'OPTED OUT' : 'CUSTOMER INITIATED',
          }),
        });
        setTemplateParams('');
        setActionMsg(`Template "${templateName}" sent via Meta Cloud API.`);
      } else {
        if (!mediaUrl.trim()) return;
        await authedFetch('/api/whatsapp/send-media', {
          method: 'POST',
          body: JSON.stringify({
            phone: activeConv.phone,
            mediaType,
            mediaUrl: mediaUrl.trim(),
            caption: mediaCaption.trim(),
          }),
        });
        setMediaUrl('');
        setMediaCaption('');
        setActionMsg('Media message dispatched via Meta Cloud API.');
      }
      await loadWorkspace(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'WhatsApp Cloud API send failed.');
    } finally {
      setSending(false);
    }
  };

  const handleRetryDeadLetter = async (jobId: string) => {
    setError(null);
    try {
      await authedFetch(`/api/whatsapp/dead-letter/${encodeURIComponent(jobId)}/retry`, {
        method: 'POST',
      });
      setActionMsg(`Re-queued dead-letter job ${jobId} for processing.`);
      await loadWorkspace(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to retry dead-letter job.');
    }
  };

  const handleDraftWithAi = async () => {
    if (!activeConv) return;
    setError(null);
    try {
      const lastInbound =
        [...activeConv.messages].reverse().find((m) => m.direction === 'inbound')?.body || '';
      const res = await authedFetch<{ reply: string }>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'reply',
          language: activeConv.memory.preferredLanguage || 'Hinglish (Roman Hindi)',
          style: 'Friendly',
          stage: activeConv.memory.salesStage || 'Engaged',
          businessContext: `${activeConv.memory.businessName || activeConv.profileName || activeConv.phone} (${activeConv.memory.city || 'India'}). Project: ${activeConv.memory.projectType || 'TBD'}.`,
          customerMessage: lastInbound,
          approvedServicesContext: buildServicesContext(data),
          knowledgeBaseContext: buildKbContext(data),
        }),
      });
      setReplyTab('text');
      setReplyText(res.reply);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'AI draft suggestion failed.');
    }
  };

  const ensureCrmLeadId = async (conv: WhatsAppCloudConversation, stageOverride?: LeadStatus): Promise<string> => {
    const existing = findLinkedLead(conv);
    const stageVal = stageOverride || conv.memory.salesStage || 'Engaged';
    if (existing) {
      await updateRecord('leads', existing.id, {
        status: conv.memory.optedOut ? 'Do Not Contact' : stageVal,
        opportunityScore: conv.memory.leadScore,
        aiSummary: clampOptString(conv.memory.aiSummary, 1500),
        interestedService: clampOptString(conv.memory.projectType, 160),
        permissionStatus: conv.memory.optedOut ? 'Opted out' : 'Opted in',
        contactEligibility: conv.memory.optedOut ? 'OPTED OUT' : 'CUSTOMER INITIATED',
      });
      return existing.id;
    }
    const createdId = await createRecord('leads', {
      ownerId: profile.uid,
      assignedTo: profile.email,
      businessName: clampString(
        conv.memory.businessName || conv.profileName || `WhatsApp +${conv.phone}`,
        180
      ),
      category: 'Other small and medium businesses',
      city: clampString(conv.memory.city || 'India', 100),
      state: 'Other India',
      phone: `+${conv.phone}`,
      source: 'WhatsApp Cloud API Inbound',
      opportunityScore: conv.memory.leadScore,
      leadCategory:
        conv.memory.leadScore >= 70 ? 'Hot' : conv.memory.leadScore >= 45 ? 'Warm' : 'Cold',
      aiSummary: clampOptString(conv.memory.aiSummary, 1500),
      interestedService: clampOptString(conv.memory.projectType, 160),
      permissionStatus: conv.memory.optedOut ? 'Opted out' : 'Opted in',
      contactEligibility: conv.memory.optedOut ? 'OPTED OUT' : 'CUSTOMER INITIATED',
      status: conv.memory.optedOut ? 'Do Not Contact' : stageVal,
      dealValueInr: 25000,
      preferredLanguage: conv.memory.preferredLanguage,
      archived: false,
    });
    return createdId;
  };

  const handleSaveToCrmLead = async (conv: WhatsAppCloudConversation) => {
    setError(null);
    setSavingCrm(true);
    try {
      await ensureCrmLeadId(conv);
      setActionMsg(
        `Synced +${conv.phone} (${conv.memory.businessName || conv.profileName || 'Lead'}) to CRM Pipeline.`
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to sync WhatsApp conversation to CRM.');
    } finally {
      setSavingCrm(false);
    }
  };

  const handleSaveAgentNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || !agentNote.trim()) return;
    setSavingCrm(true);
    setError(null);
    try {
      const leadId = await ensureCrmLeadId(activeConv);
      await updateRecord('leads', leadId, {
        notes: clampString(agentNote.trim(), 2000),
      });
      await createRecord('leadActivities', {
        ownerId: profile.uid,
        leadId,
        actorEmail: profile.email,
        activityType: 'WhatsApp Inbox Note',
        details: clampString(agentNote.trim(), 1000),
      });
      setActionMsg('Agent note saved to CRM Lead & Activity Timeline.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save CRM note.');
    } finally {
      setSavingCrm(false);
    }
  };

  const handleScheduleQuickFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv) return;
    setSavingCrm(true);
    setError(null);
    try {
      const leadId = await ensureCrmLeadId(activeConv);
      const bizName =
        activeConv.memory.businessName || activeConv.profileName || `WhatsApp +${activeConv.phone}`;
      await updateRecord('leads', leadId, {
        nextFollowUp: followUpDate,
      });
      await createRecord('followUpTasks', {
        ownerId: profile.uid,
        leadId,
        businessName: clampString(bizName, 180),
        dueDate: followUpDate,
        priority: followUpPriority,
        reason: clampString(followUpReason, 300),
        status: activeConv.memory.optedOut ? 'Cancelled (Opt-Out)' : 'Due',
      });
      setActionMsg(`Scheduled ${followUpPriority} follow-up for ${bizName} on ${followUpDate}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to schedule follow-up.');
    } finally {
      setSavingCrm(false);
    }
  };

  const handleStageChange = async (nextStage: LeadStatus) => {
    if (!activeConv) return;
    setSavingCrm(true);
    setError(null);
    try {
      await ensureCrmLeadId(activeConv, nextStage);
      setActionMsg(`Updated CRM stage to "${nextStage}".`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update stage.');
    } finally {
      setSavingCrm(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Status & Safety Control Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Official Meta WhatsApp Cloud API Inbox
            </h2>
            {health?.connected ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md">
                <CheckCircle2 className="w-3.5 h-3.5" />
                CONNECTED ({health.displayPhoneNumber})
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-md">
                <AlertCircle className="w-3.5 h-3.5" />
                {health?.configured ? 'GRAPH API ERROR' : 'NOT CONFIGURED'}
              </span>
            )}
            <span className="text-[11px] font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
              Live Sync: 5s
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Webhook: <code className="font-mono text-slate-700">/api/webhooks/whatsapp</code> ·{' '}
            {health?.connected
              ? `Verified: ${health.verifiedName || 'N/A'} · Quality: ${health.qualityRating || 'N/A'}`
              : health?.error ||
                (snapshot?.configStatus.missingVars.length
                  ? `Missing env: ${snapshot.configStatus.missingVars.join(', ')}`
                  : 'Checking Meta Graph API v21.0 status...')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={togglingGlobal || !snapshot}
            onClick={handleToggleGlobalAi}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border cursor-pointer disabled:opacity-50 ${
              snapshot?.globalAiEnabled && !snapshot?.emergencyStop
                ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                : 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
            }`}
          >
            {snapshot?.globalAiEnabled ? <Bot className="w-4 h-4" /> : <PauseCircle className="w-4 h-4" />}
            Global AI: {snapshot?.globalAiEnabled ? 'ON' : 'PAUSED'}
          </button>

          <button
            type="button"
            disabled={togglingGlobal || !snapshot}
            onClick={handleToggleCampaignPause}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border cursor-pointer disabled:opacity-50 ${
              snapshot?.campaignPaused
                ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
            }`}
          >
            {snapshot?.campaignPaused ? <PlayCircle className="w-4 h-4" /> : <PauseCircle className="w-4 h-4" />}
            {snapshot?.campaignPaused ? 'Campaigns: PAUSED' : 'Pause Campaigns'}
          </button>

          <button
            type="button"
            disabled={togglingGlobal || !snapshot}
            onClick={handleToggleEmergencyStop}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-lg border cursor-pointer disabled:opacity-50 ${
              snapshot?.emergencyStop
                ? 'bg-rose-700 text-white border-rose-800 hover:bg-rose-800'
                : 'bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100'
            }`}
          >
            <OctagonAlert className="w-4 h-4" />
            {snapshot?.emergencyStop ? 'EMERGENCY STOP ACTIVE (Reset)' : 'EMERGENCY STOP'}
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadWorkspace(false)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </section>

      {snapshot?.emergencyStop && (
        <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-300 text-xs text-rose-900 flex items-center gap-2 font-medium">
          <OctagonAlert className="w-4 h-4 text-rose-700 shrink-0" />
          <span>
            EMERGENCY STOP IS ACTIVE — All autonomous AI replies and outbound bulk campaigns are halted. Only manual human replies remain available.
          </span>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
      {actionMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{actionMsg}</span>
        </div>
      )}

      {/* Main 4-Zone / 3-Panel Same-App Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Panel 1A: 9-Filter Inbox Sidebar + Conversations List */}
        <section className="xl:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="p-3.5 border-b border-slate-200 space-y-2.5 bg-slate-50/70">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                Inbox Filters &amp; Threads ({conversations.length})
              </h3>
              <span className="text-[11px] font-mono text-slate-500">
                {snapshot?.usageStats.incomingCount ?? 0} in / {snapshot?.usageStats.outgoingCount ?? 0} out
              </span>
            </div>
            <input
              type="search"
              value={searchConv}
              onChange={(e) => setSearchConv(e.target.value)}
              placeholder="Search business, phone, or city..."
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            />
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-2 gap-1 text-[11px]">
              {INBOX_FILTER_DEFINITIONS.map((f) => {
                const count = allConversations.filter((c) =>
                  matchesInboxFilter(c, f.id, findLinkedLead(c))
                ).length;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilterMode(f.id)}
                    className={`px-2 py-1 rounded-md font-medium flex items-center justify-between gap-1 cursor-pointer ${
                      filterMode === f.id
                        ? 'bg-indigo-600 text-white'
                        : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="truncate">{f.label}</span>
                    <span
                      className={`font-mono text-[10px] px-1 rounded ${
                        filterMode === f.id ? 'bg-indigo-700 text-white' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
            {conversations.length === 0 ? (
              <div className="p-6 text-xs text-slate-500 text-center space-y-2">
                <p className="font-medium text-slate-700">No conversations match this filter.</p>
                <p className="text-[11px] text-slate-400">
                  Real customer messages arrive via <span className="font-mono">POST /api/webhooks/whatsapp</span> once Meta Cloud API credentials are active.
                </p>
              </div>
            ) : (
              conversations.map((c) => {
                const isSelected = activeConv?.phone === c.phone;
                const lastMsg = c.messages[c.messages.length - 1];
                const timeLabel = c.lastMessageAt
                  ? c.lastMessageAt.slice(11, 16)
                  : '';
                return (
                  <button
                    key={c.phone}
                    type="button"
                    onClick={() => setSelectedPhone(c.phone)}
                    className={`w-full text-left p-3.5 space-y-1 transition-colors cursor-pointer ${
                      isSelected ? 'bg-indigo-50/80 border-l-2 border-indigo-600' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 truncate">
                        {c.memory.businessName || c.profileName || `+${c.phone}`}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {c.unreadCount > 0 && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold bg-indigo-600 text-white rounded">
                            {c.unreadCount} new
                          </span>
                        )}
                        <span className="font-mono text-[10px] text-slate-400">{timeLabel}</span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span className="truncate">
                        +{c.phone} · {c.memory.preferredLanguage}
                      </span>
                      <span className="font-mono font-semibold text-indigo-700 shrink-0">
                        {c.memory.leadScore}/100
                      </span>
                    </div>
                    {lastMsg && (
                      <p className="text-xs text-slate-600 truncate">{lastMsg.body}</p>
                    )}
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      <span className="text-[10px] font-medium text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded">
                        {c.memory.salesStage}
                      </span>
                      {c.memory.humanHandoff && (
                        <span className="text-[10px] font-semibold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded">
                          Pending Handoff
                        </span>
                      )}
                      {c.memory.aiPaused && !c.memory.optedOut && (
                        <span className="text-[10px] font-semibold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded">
                          Human Mode
                        </span>
                      )}
                      {!c.memory.aiPaused && !c.memory.optedOut && (
                        <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                          AI ON
                        </span>
                      )}
                      {c.memory.optedOut && (
                        <span className="text-[10px] font-semibold text-slate-700 bg-slate-200 px-1.5 py-0.5 rounded">
                          Opted Out
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Panel 2: Main Chat Pane & Reply Composer */}
        <section className="xl:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          {!activeConv ? (
            <div className="p-8 text-center text-sm text-slate-500 my-auto space-y-2">
              <p className="font-semibold text-slate-700">Select or await a WhatsApp Cloud API thread</p>
              <p className="text-xs">
                Incoming customer messages via Meta Cloud API automatically run HackifyPro&apos;s multilingual sales &amp; qualification brain when Global AI is ON.
              </p>
            </div>
          ) : (
            <>
              <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {activeConv.memory.businessName || activeConv.profileName || `+${activeConv.phone}`}
                  </p>
                  <p className="text-xs text-slate-500">
                    +{activeConv.phone} · {activeConv.memory.preferredLanguage} · {activeConv.memory.salesStage}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={savingCrm}
                    onClick={() => void handleSaveToCrmLead(activeConv)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 rounded-lg hover:bg-indigo-100 cursor-pointer"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    Sync CRM
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleToggleConversationAi(activeConv, !activeConv.memory.aiPaused, false)
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                  >
                    {activeConv.memory.aiPaused ? (
                      <>
                        <PlayCircle className="w-3.5 h-3.5 text-emerald-600" />
                        Resume AI
                      </>
                    ) : (
                      <>
                        <PauseCircle className="w-3.5 h-3.5 text-amber-600" />
                        Human Takeover
                      </>
                    )}
                  </button>
                </div>
              </div>

              {activeConv.memory.humanHandoff && (
                <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
                  <span>
                    <strong>Handoff Triggered:</strong> {activeConv.memory.handoffReason || 'Specialist attention requested.'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleToggleConversationAi(activeConv, false, false)}
                    className="px-2 py-1 text-[11px] font-semibold bg-white border border-amber-300 rounded hover:bg-amber-100 shrink-0 cursor-pointer"
                  >
                    Resume AI
                  </button>
                </div>
              )}

              {/* Message Timeline */}
              <div className="flex-1 p-4 space-y-3 max-h-[380px] overflow-y-auto bg-slate-50/40">
                {activeConv.messages.map((m) => {
                  const isInbound = m.direction === 'inbound';
                  return (
                    <div key={m.id} className={`flex flex-col ${isInbound ? 'items-start' : 'items-end'}`}>
                      <div
                        className={`max-w-[88%] rounded-xl px-3.5 py-2.5 text-xs space-y-1 border ${
                          isInbound
                            ? 'bg-white border-slate-200 text-slate-900'
                            : m.senderType === 'ai'
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'bg-slate-900 border-slate-900 text-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3 text-[10px] opacity-80">
                          <span className="font-semibold uppercase">
                            {isInbound ? 'Customer' : m.senderType === 'ai' ? 'HackifyPro AI' : 'Human Agent'}
                          </span>
                          <span>
                            {m.language ? `${m.language} · ` : ''}
                            {m.intent ? `${m.intent} · ` : ''}
                            {m.status}
                          </span>
                        </div>
                        <p className="whitespace-pre-wrap leading-relaxed">{m.body}</p>
                        {m.errorDetails && (
                          <p className="text-[11px] text-rose-200 bg-rose-900/40 px-2 py-1 rounded">
                            Error: {m.errorDetails}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Human Reply Composer */}
              <form onSubmit={handleSendReply} className="p-3.5 border-t border-slate-200 space-y-2.5 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1 text-xs">
                    {(
                      [
                        { id: 'text', label: 'Text Reply' },
                        { id: 'template', label: 'Meta Template' },
                        { id: 'media', label: 'Media URL' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setReplyTab(tab.id)}
                        className={`px-2 py-1 rounded-md font-medium cursor-pointer ${
                          replyTab === tab.id
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDraftWithAi()}
                    className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:underline cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Suggest AI Reply
                  </button>
                </div>

                {replyTab === 'text' && (
                  <textarea
                    rows={2}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    disabled={activeConv.memory.optedOut}
                    placeholder={
                      activeConv.memory.optedOut
                        ? 'Customer opted out — outbound messaging blocked.'
                        : 'Write a manual reply to send via Meta WhatsApp Cloud API...'
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100"
                  />
                )}

                {replyTab === 'template' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {templates.length > 0 ? (
                      <select
                        value={templateName}
                        onChange={(e) => {
                          const found = templates.find((t) => t.name === e.target.value);
                          setTemplateName(e.target.value);
                          if (found) setTemplateLang(found.language);
                        }}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">-- Select Meta Template --</option>
                        {templates.map((t) => (
                          <option key={`${t.name}_${t.language}`} value={t.name}>
                            {t.name} ({t.language} · {t.status})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        placeholder="Approved Meta Template Name"
                        value={templateName}
                        onChange={(e) => setTemplateName(e.target.value)}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                    )}
                    <input
                      type="text"
                      placeholder="Language Code (e.g. en_US, hi)"
                      value={templateLang}
                      onChange={(e) => setTemplateLang(e.target.value)}
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      placeholder="Body parameters separated by | (optional)"
                      value={templateParams}
                      onChange={(e) => setTemplateParams(e.target.value)}
                      className="sm:col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                )}

                {replyTab === 'media' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={mediaType}
                      onChange={(e) => setMediaType(e.target.value as 'image' | 'document' | 'audio' | 'video')}
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="document">Document (PDF)</option>
                      <option value="image">Image</option>
                      <option value="video">Video</option>
                      <option value="audio">Audio</option>
                    </select>
                    <input
                      type="url"
                      placeholder="Public HTTPS Media URL"
                      value={mediaUrl}
                      onChange={(e) => setMediaUrl(e.target.value)}
                      className="sm:col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      placeholder="Optional caption..."
                      value={mediaCaption}
                      onChange={(e) => setMediaCaption(e.target.value)}
                      className="sm:col-span-3 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                )}

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    {health?.connected
                      ? 'Sends directly via Meta Graph API v21.0'
                      : 'Requires Meta Cloud API credentials'}
                  </span>
                  <button
                    type="submit"
                    disabled={sending || activeConv.memory.optedOut}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sending ? 'Sending...' : 'Send via Cloud API'}
                  </button>
                </div>
              </form>
            </>
          )}
        </section>

        {/* Panel 3: Right Panel (CRM Profile, Stage, Follow-up, Notes, 10-Q Research, Webhooks, DLQ) */}
        <section className="xl:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-3 py-2.5 border-b border-slate-200 flex flex-wrap items-center gap-1 text-[11px]">
            {(
              [
                { id: 'memory', label: 'CRM & Memory' },
                { id: 'research', label: '10-Q Research' },
                { id: 'webhooks', label: `Webhooks (${snapshot?.webhookLogs.length ?? 0})` },
                { id: 'dlq', label: `DLQ (${snapshot?.deadLetterJobs.length ?? 0})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveInspectorTab(t.id)}
                className={`px-2 py-1.5 rounded-md font-semibold cursor-pointer ${
                  activeInspectorTab === t.id
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="p-4 space-y-4 overflow-y-auto max-h-[580px]">
            {activeInspectorTab === 'memory' && (
              <>
                {!activeConv ? (
                  <p className="text-xs text-slate-500">
                    Select a conversation to view customer profile, lead score breakdown, stage controls, follow-ups, and agent notes.
                  </p>
                ) : (
                  <div className="space-y-3.5 text-xs">
                    {/* Lead Score & Breakdown */}
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-800">Lead Score &amp; Qualification</span>
                        <span className="font-mono font-bold text-indigo-700">
                          {activeConv.memory.leadScore} / 100
                        </span>
                      </div>
                      <p className="text-slate-600">{activeConv.memory.scoreExplanation}</p>
                    </div>

                    {/* Conversation Summary */}
                    {activeConv.memory.aiSummary && (
                      <div className="p-3 rounded-lg bg-indigo-50/60 border border-indigo-100 space-y-1">
                        <span className="font-semibold text-slate-900">AI Conversation Summary</span>
                        <p className="text-slate-700 leading-relaxed">{activeConv.memory.aiSummary}</p>
                      </div>
                    )}

                    {/* Sales Stage Selector */}
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-slate-700">
                        CRM Sales Stage
                      </label>
                      <select
                        value={(activeLinkedLead?.status as string) || activeConv.memory.salesStage}
                        onChange={(e) => void handleStageChange(e.target.value as LeadStatus)}
                        disabled={savingCrm}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        {LEAD_PIPELINE_STAGES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* 8-Field Profile & Requirements */}
                    <dl className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-100">
                      <div>
                        <dt className="text-[11px] text-slate-400">Customer Name</dt>
                        <dd className="font-medium text-slate-900">{activeConv.memory.customerName || 'Pending'}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-400">Business Name</dt>
                        <dd className="font-medium text-slate-900">{activeConv.memory.businessName || activeLinkedLead?.businessName || 'Pending'}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-400">City &amp; Website</dt>
                        <dd className="font-medium text-slate-900">
                          {activeConv.memory.city || activeLinkedLead?.city || 'Pending'}
                          {activeLinkedLead?.websiteStatus ? ` · ${getWebsiteDisplayLabel(activeLinkedLead.websiteStatus)}` : ''}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-400">Required Service</dt>
                        <dd className="font-medium text-slate-900">{activeConv.memory.projectType || activeLinkedLead?.interestedService || 'Pending'}</dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-[11px] text-slate-400">Captured Requirements</dt>
                        <dd className="font-medium text-slate-900">{activeConv.memory.requirements || 'Pending'}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-400">Budget Range</dt>
                        <dd className="font-medium text-slate-900">{activeConv.memory.budgetRange || 'Pending'}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-400">Timeline</dt>
                        <dd className="font-medium text-slate-900">{activeConv.memory.timeline || 'Pending'}</dd>
                      </div>
                    </dl>

                    {/* Follow-up Quick Scheduler */}
                    <form onSubmit={handleScheduleQuickFollowUp} className="pt-2.5 border-t border-slate-100 space-y-2">
                      <p className="font-semibold text-slate-800 flex items-center gap-1.5">
                        <CalendarClock className="w-3.5 h-3.5 text-indigo-600" />
                        Quick Follow-Up Scheduler
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="date"
                          required
                          value={followUpDate}
                          onChange={(e) => setFollowUpDate(e.target.value)}
                          className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg font-mono"
                        />
                        <select
                          value={followUpPriority}
                          onChange={(e) => setFollowUpPriority(e.target.value as 'High' | 'Medium' | 'Low')}
                          className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="High">High Priority</option>
                          <option value="Medium">Medium Priority</option>
                          <option value="Low">Low Priority</option>
                        </select>
                      </div>
                      <input
                        type="text"
                        value={followUpReason}
                        onChange={(e) => setFollowUpReason(e.target.value)}
                        placeholder="Follow-up action..."
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                      <button
                        type="submit"
                        disabled={savingCrm}
                        className="w-full py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 cursor-pointer"
                      >
                        Schedule Follow-Up Task
                      </button>
                    </form>

                    {/* Agent Notes persisted to CRM */}
                    <form onSubmit={handleSaveAgentNote} className="pt-2.5 border-t border-slate-100 space-y-2">
                      <label className="block font-semibold text-slate-800">
                        Agent Notes (Synced to CRM)
                      </label>
                      <textarea
                        rows={2}
                        value={agentNote}
                        onChange={(e) => setAgentNote(e.target.value)}
                        placeholder="Record call insights, owner preferences, or next steps..."
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                      <button
                        type="submit"
                        disabled={savingCrm || !agentNote.trim()}
                        className="w-full py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                      >
                        Save Agent Note to CRM
                      </button>
                    </form>
                  </div>
                )}
              </>
            )}

            {activeInspectorTab === 'research' && (
              <div className="space-y-3 text-xs">
                {!activeConv ? (
                  <p className="text-slate-500">Select a conversation to view its linked 10-question research report.</p>
                ) : !activeResearchReport ? (
                  <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                    <p className="font-semibold text-slate-800 flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-slate-500" />
                      No 10-Question Research Report Linked Yet
                    </p>
                    <p className="text-slate-600">
                      Run &quot;AI Research (10-Q Report)&quot; from Business Research or Lead Intelligence for{' '}
                      <strong>{activeConv.memory.businessName || activeConv.profileName || activeConv.phone}</strong> to attach verified website &amp; service insights here.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200">
                      <p className="font-semibold text-slate-900">{activeResearchReport.businessName}</p>
                      <p className="text-[11px] text-indigo-800 font-semibold mt-0.5">
                        {getWebsiteDisplayLabel(activeResearchReport.websiteClassification)} · Confidence {activeResearchReport.confidenceScore}%
                      </p>
                    </div>
                    <div className="space-y-2">
                      <div>
                        <p className="font-semibold text-slate-800">What Business Does &amp; Customers</p>
                        <p className="text-slate-600">{activeResearchReport.whatBusinessDoes} ({activeResearchReport.customersServed})</p>
                      </div>
                      <div>
                        <p className="font-semibold text-slate-800">Visible Digital Gaps</p>
                        <p className="text-slate-600">{activeResearchReport.visibleDigitalProblems}</p>
                      </div>
                      <div>
                        <p className="font-semibold text-slate-800">HackifyPro Opportunity &amp; Recommended Service</p>
                        <p className="text-slate-600">
                          <strong>{activeResearchReport.recommendedService}:</strong> {activeResearchReport.hackifyProOpportunity}
                        </p>
                      </div>
                      <div>
                        <p className="font-semibold text-slate-800">Verified Facts</p>
                        <p className="text-slate-600">{activeResearchReport.verifiedFacts}</p>
                      </div>
                      <div>
                        <p className="font-semibold text-slate-800">Needs Human Verification</p>
                        <p className="text-slate-600">{activeResearchReport.needsHumanVerification}</p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeInspectorTab === 'webhooks' && (
              <div className="space-y-2.5 text-xs">
                {!snapshot?.webhookLogs.length ? (
                  <p className="text-slate-500">No Meta webhook requests received in this workspace yet.</p>
                ) : (
                  snapshot.webhookLogs.map((w) => (
                    <div key={w.id} className="p-3 rounded-lg border border-slate-200 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-slate-900">
                          {w.method} · HTTP {w.statusCode}
                        </span>
                        <span className={w.signatureValid ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                          {w.signatureValid ? 'Verified' : 'Invalid / Failed'}
                        </span>
                      </div>
                      <p className="text-slate-700">{w.eventSummary}</p>
                      {w.error && <p className="text-rose-700">{w.error}</p>}
                      <p className="text-[11px] font-mono text-slate-400">{w.receivedAt}</p>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeInspectorTab === 'dlq' && (
              <div className="space-y-3 text-xs">
                <p className="text-slate-500">
                  Queued / Active Jobs: <strong className="font-mono">{snapshot?.queueJobs.length ?? 0}</strong> · Dead-Letter Jobs:{' '}
                  <strong className="font-mono text-rose-700">{snapshot?.deadLetterJobs.length ?? 0}</strong>
                </p>
                {!snapshot?.deadLetterJobs.length ? (
                  <p className="text-slate-500">No dead-letter jobs.</p>
                ) : (
                  snapshot.deadLetterJobs.map((j) => (
                    <div key={j.id} className="p-3 rounded-lg border border-rose-200 bg-rose-50/50 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-slate-900">+{j.phone}</span>
                        <span className="text-rose-700">Attempts: {j.attempts}/{j.maxAttempts}</span>
                      </div>
                      <p className="text-rose-700">{j.lastError || 'Job exhausted retries.'}</p>
                      <button
                        type="button"
                        onClick={() => void handleRetryDeadLetter(j.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 rounded hover:bg-slate-800 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Retry Job
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};

export const WhatsAppOutboundView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const [snapshot, setSnapshot] = useState<WhatsAppWorkspaceSnapshot | null>(null);
  const [templates, setTemplates] = useState<MetaTemplate[]>([]);

  // One-Click Bulk Campaign State
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkCityFilter, setBulkCityFilter] = useState('all');
  const [bulkCategoryFilter, setBulkCategoryFilter] = useState('all');
  const [bulkWebsiteTab, setBulkWebsiteTab] = useState<WebsiteFilterTab>('all');
  const [bulkMinScore, setBulkMinScore] = useState('0');
  const [bulkConsentOnly, setBulkConsentOnly] = useState(false);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [bulkTitle, setBulkTitle] = useState('HackifyPro Business-Tailored Outreach');
  const [bulkChannel, setBulkChannel] = useState<'kapso' | 'meta'>('kapso');
  const [bulkMode, setBulkMode] = useState<'smart' | 'template' | 'freeform_24h'>('smart');
  const [bulkTemplateName, setBulkTemplateName] = useState('');
  const [bulkLangCode, setBulkLangCode] = useState('en');
  const [bulkPitchLanguage, setBulkPitchLanguage] = useState<string>(
    profile.preferredLanguage || 'Hinglish (Roman Hindi)'
  );
  const [bulkPitchTone, setBulkPitchTone] = useState<SalesPitchTone>('Consultative Salesperson');
  const [draftOverrides, setDraftOverrides] = useState<Record<string, string>>({});
  const [pitchAngles, setPitchAngles] = useState<Record<string, { angle: string; service: string }>>({});
  const [activeBatch, setActiveBatch] = useState<BulkCampaignBatch | null>(null);
  const [activeKapsoBatch, setActiveKapsoBatch] = useState<KapsoBulkOutreachBatch | null>(null);
  const [personalizingBulk, setPersonalizingBulk] = useState(false);
  const [preparingBulk, setPreparingBulk] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Single-Recipient Scheduler State
  const [selectedLeadId, setSelectedLeadId] = useState('');
  const [title, setTitle] = useState('HackifyPro Ethical Business Introduction');
  const [businessName, setBusinessName] = useState('');
  const [phone, setPhone] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [languageCode, setLanguageCode] = useState('en');
  const [messageBody, setMessageBody] = useState('');
  const [scheduledAt, setScheduledAt] = useState(new Date().toISOString().slice(0, 16));
  const [dailySendCap, setDailySendCap] = useState('40');
  const [sendImmediately, setSendImmediately] = useState(false);

  const [generating, setGenerating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadOutboundData = useCallback(async () => {
    try {
      const ws = await authedFetch<WhatsAppWorkspaceSnapshot>('/api/whatsapp/workspace');
      setSnapshot(ws);
      if (ws.bulkCampaigns.length > 0) {
        setActiveBatch((prev) =>
          prev ? ws.bulkCampaigns.find((b) => b.id === prev.id) || ws.bulkCampaigns[0] : ws.bulkCampaigns[0]
        );
      }
      if (ws.configStatus.configured && templates.length === 0) {
        authedFetch<{ ok: boolean; templates: MetaTemplate[] }>('/api/whatsapp/templates')
          .then((t) => {
            if (t.ok) setTemplates(t.templates);
          })
          .catch(() => {});
      }
    } catch {
      // handled gracefully
    }
  }, [templates.length]);

  useEffect(() => {
    void loadOutboundData();
  }, [loadOutboundData]);

  // Poll live progress while bulk campaign batch is Running
  useEffect(() => {
    if (activeBatch?.status !== 'Running') return;
    const timer = setInterval(() => {
      void loadOutboundData();
    }, 2500);
    return () => clearInterval(timer);
  }, [activeBatch?.status, loadOutboundData]);

  const distinctCities = Array.from(new Set(data.leads.map((l) => l.city).filter(Boolean))).sort();
  const minScoreNum = Number(bulkMinScore) || 0;

  const filteredBulkLeads = sortLeadsWebsiteFirst(
    data.leads.filter((l) => {
      if (l.archived) return false;
      if (bulkCityFilter !== 'all' && l.city !== bulkCityFilter) return false;
      if (bulkCategoryFilter !== 'all' && l.category !== bulkCategoryFilter) return false;
      if (!matchesWebsiteFilterTab(l.websiteStatus, l.website, bulkWebsiteTab)) return false;
      if (l.opportunityScore < minScoreNum) return false;
      if (bulkSearch.trim()) {
        const q = bulkSearch.trim().toLowerCase();
        if (
          !l.businessName.toLowerCase().includes(q) &&
          !(l.city || '').toLowerCase().includes(q) &&
          !(l.phone || '').includes(q)
        ) {
          return false;
        }
      }
      if (bulkConsentOnly) {
        const suppressed = findSuppressedMatch(
          { businessName: l.businessName, city: l.city, phone: l.phone, website: l.website },
          data.suppressionList
        );
        const elig = suppressed
          ? suppressed.eligibility
          : mapPermissionToEligibility(l.permissionStatus, l.contactEligibility);
        if (!isPromotionalContactAllowed(elig) || !l.phone?.trim()) return false;
      }
      return true;
    })
  );

  const toggleLeadSelection = (id: string) => {
    setSelectedLeadIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSelectAllEligible = () => {
    const eligibleIds = filteredBulkLeads
      .filter((l) => {
        const suppressed = findSuppressedMatch(
          { businessName: l.businessName, city: l.city, phone: l.phone, website: l.website },
          data.suppressionList
        );
        const elig = suppressed
          ? suppressed.eligibility
          : mapPermissionToEligibility(l.permissionStatus, l.contactEligibility);
        return Boolean(l.phone?.trim()) && isPromotionalContactAllowed(elig) && !suppressed;
      })
      .map((l) => l.id);
    setSelectedLeadIds(eligibleIds);
  };

  const buildLeadSalesPitch = (lead: LeadRecord) => {
    const business = data.businesses.find((b) => b.id === lead.businessId);
    const researchReport = data.leadResearchReports.find(
      (r) => r.leadId === lead.id || (lead.businessId && r.businessId === lead.businessId)
    );
    const websiteAudit = data.websiteAudits.find(
      (a) => (lead.businessId && a.businessId === lead.businessId) || (lead.website && a.url === lead.website)
    );
    const input = buildLeadPitchInput({ lead, business, researchReport, websiteAudit });
    const built = buildSalespersonPitch(input, {
      language: bulkPitchLanguage,
      tone: bulkPitchTone,
    });
    return { input, built };
  };

  const handleAiPersonalizeBulk = async () => {
    const targets = filteredBulkLeads.filter((l) => selectedLeadIds.includes(l.id)).slice(0, 50);
    if (targets.length === 0) {
      setError('Select at least 1 lead before clicking 1-Click AI Personalize.');
      return;
    }
    setPersonalizingBulk(true);
    setError(null);
    setStatusMsg(null);
    try {
      const payloadLeads = targets.map((l) => {
        const { input } = buildLeadSalesPitch(l);
        return { id: l.id, ...input };
      });
      const res = await authedFetch<{
        ok: boolean;
        mode: 'ai' | 'smart_template';
        notice?: string;
        results: Array<{
          id?: string;
          businessName: string;
          message: string;
          businessAngle: string;
          recommendedService: string;
        }>;
      }>('/api/ai/batch-sales-pitch', {
        method: 'POST',
        body: JSON.stringify({
          leads: payloadLeads,
          language: bulkPitchLanguage,
          tone: bulkPitchTone,
          approvedServicesContext: buildServicesContext(data),
          knowledgeBaseContext: buildKbContext(data),
        }),
      });
      const nextDrafts = { ...draftOverrides };
      const nextAngles = { ...pitchAngles };
      res.results.forEach((item, idx) => {
        const lid = item.id || targets[idx]?.id;
        if (lid) {
          nextDrafts[lid] = item.message;
          nextAngles[lid] = { angle: item.businessAngle, service: item.recommendedService };
        }
      });
      setDraftOverrides(nextDrafts);
      setPitchAngles(nextAngles);
      setStatusMsg(
        res.mode === 'ai'
          ? `AI tailored ${res.results.length} unique salesperson messages (1 per business).`
          : res.notice || `Generated ${res.results.length} business-tailored salesperson messages.`
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to generate batch salesperson pitches.');
    } finally {
      setPersonalizingBulk(false);
    }
  };

  const handlePrepareBulkCampaign = async () => {
    const selectedLeads = filteredBulkLeads.filter((l) => selectedLeadIds.includes(l.id));
    if (selectedLeads.length === 0) {
      setError('Select at least 1 lead before clicking PREPARE CAMPAIGN.');
      return;
    }
    setPreparingBulk(true);
    setError(null);
    setStatusMsg(null);
    try {
      if (bulkChannel === 'kapso') {
        const kapsoLeads = selectedLeads.map((l) => {
          const { input, built } = buildLeadSalesPitch(l);
          const suppressed = findSuppressedMatch(
            { businessName: l.businessName, city: l.city, phone: l.phone, website: l.website },
            data.suppressionList
          );
          const eligibility = suppressed
            ? suppressed.eligibility
            : mapPermissionToEligibility(l.permissionStatus, l.contactEligibility);
          const angle = pitchAngles[l.id];
          return {
            leadId: l.id,
            businessName: l.businessName,
            phone: l.phone,
            category: l.category,
            city: l.city,
            area: l.area,
            website: l.website,
            websiteStatus: l.websiteStatus,
            rating: input.rating,
            userRatingCount: input.userRatingCount,
            interestedService: l.interestedService,
            visibleDigitalProblems: input.visibleDigitalProblems,
            eligibility,
            personalizedMessage: (draftOverrides[l.id] || '').trim() || built.message,
            businessAngle: angle?.angle || built.businessAngle,
            recommendedService: angle?.service || built.recommendedService,
            templateParams: built.templateParams,
          };
        });

        const res = await authedFetch<{ ok: boolean; batch: KapsoBulkOutreachBatch }>(
          '/api/kapso/bulk-outreach/prepare',
          {
            method: 'POST',
            body: JSON.stringify({
              title: bulkTitle,
              dispatchMode: bulkMode,
              templateName: bulkTemplateName || undefined,
              languageCode: bulkLangCode || 'en',
              pitchLanguage: bulkPitchLanguage,
              pitchTone: bulkPitchTone,
              leads: kapsoLeads,
            }),
          }
        );
        setActiveKapsoBatch(res.batch);
        setActiveBatch(null);
        setStatusMsg(
          `Kapso outreach prepared: ${res.batch.eligibleCount} eligible, ${res.batch.blockedCount} blocked/need verification. Review and click Send All via Kapso.`
        );
        await loadOutboundData();
      } else {
        const payloadLeads = selectedLeads.map((l) => {
          const { built } = buildLeadSalesPitch(l);
          const suppressed = findSuppressedMatch(
            { businessName: l.businessName, city: l.city, phone: l.phone, website: l.website },
            data.suppressionList
          );
          const eligibility = suppressed
            ? suppressed.eligibility
            : mapPermissionToEligibility(l.permissionStatus, l.contactEligibility);
          return {
            leadId: l.id,
            businessName: l.businessName,
            phone: l.phone,
            city: l.city,
            category: l.category,
            websiteStatus: l.websiteStatus,
            eligibility,
            personalizedMessage: (draftOverrides[l.id] || '').trim() || built.message,
          };
        });

        const res = await authedFetch<{ ok: boolean; batch: BulkCampaignBatch }>(
          '/api/whatsapp/campaigns/bulk-prepare',
          {
            method: 'POST',
            body: JSON.stringify({
              title: bulkTitle,
              mode: bulkMode === 'freeform_24h' ? 'freeform_24h' : 'template',
              templateName: bulkTemplateName || undefined,
              languageCode: bulkLangCode || 'en',
              leads: payloadLeads,
            }),
          }
        );
        setActiveBatch(res.batch);
        setActiveKapsoBatch(null);
        setStatusMsg(
          `Meta campaign prepared: ${res.batch.eligibleCount} eligible, ${res.batch.blockedCount} blocked/ineligible. Review recipients below before starting.`
        );
        await loadOutboundData();
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to prepare bulk campaign.');
    } finally {
      setPreparingBulk(false);
    }
  };

  const handleBulkAction = async (action: 'start' | 'resume' | 'pause' | 'cancel') => {
    if (!activeBatch && !activeKapsoBatch) return;
    setBulkBusy(true);
    setError(null);
    setStatusMsg(null);
    try {
      if (activeKapsoBatch) {
        const res = await authedFetch<{ ok: boolean; batch: KapsoBulkOutreachBatch }>(
          `/api/kapso/bulk-outreach/${encodeURIComponent(activeKapsoBatch.id)}/${action}`,
          { method: 'POST', body: JSON.stringify({}) }
        );
        setActiveKapsoBatch(res.batch);
        setStatusMsg(`Kapso batch "${res.batch.title}" updated -> ${res.batch.status}.`);
      } else if (activeBatch) {
        const res = await authedFetch<{ ok: boolean; batch: BulkCampaignBatch }>(
          `/api/whatsapp/campaigns/${encodeURIComponent(activeBatch.id)}/${action}`,
          { method: 'POST' }
        );
        setActiveBatch(res.batch);
        setStatusMsg(`Campaign "${res.batch.title}" updated -> ${res.batch.status}.`);
      }
      await loadOutboundData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : `Campaign ${action} failed.`);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkEmergencyStop = async () => {
    setBulkBusy(true);
    setError(null);
    try {
      await authedFetch('/api/whatsapp/emergency-stop', {
        method: 'POST',
        body: JSON.stringify({ enabled: !snapshot?.emergencyStop }),
      });
      await loadOutboundData();
      setStatusMsg(
        !snapshot?.emergencyStop
          ? 'EMERGENCY STOP ACTIVATED: All running bulk campaigns & automated AI halted.'
          : 'Emergency Stop cleared.'
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Emergency stop update failed.');
    } finally {
      setBulkBusy(false);
    }
  };

  // Single-recipient logic
  const selectedLead = data.leads.find((l) => l.id === selectedLeadId);
  const suppressedMatch = findSuppressedMatch(
    {
      businessName: selectedLead?.businessName || businessName || 'Unknown',
      city: selectedLead?.city || '',
      phone: selectedLead?.phone || phone,
      website: selectedLead?.website,
    },
    data.suppressionList
  );

  const rawEligibility = selectedLead
    ? mapPermissionToEligibility(selectedLead.permissionStatus, selectedLead.contactEligibility)
    : 'CONTACT PERMISSION UNKNOWN';
  const effectiveEligibility = suppressedMatch ? suppressedMatch.eligibility : rawEligibility;
  const eligibilityAllowed = isPromotionalContactAllowed(effectiveEligibility) && !suppressedMatch;
  const guidance = getEligibilityGuidance(effectiveEligibility);

  const handleSelectLead = (id: string) => {
    setSelectedLeadId(id);
    const l = data.leads.find((x) => x.id === id);
    if (l) {
      setBusinessName(l.businessName);
      setPhone(l.phone || '');
    }
  };

  const handleGeneratePersonalDraft = async () => {
    setGenerating(true);
    setError(null);
    const pitchData = selectedLead
      ? buildLeadSalesPitch(selectedLead)
      : {
          input: { businessName: businessName || 'Local Business' },
          built: buildSalespersonPitch(
            { businessName: businessName || 'Local Business' },
            { language: bulkPitchLanguage, tone: bulkPitchTone }
          ),
        };
    try {
      const ctx = selectedLead
        ? `${selectedLead.businessName} (${selectedLead.category}, ${selectedLead.city}). Website status: ${
            selectedLead.websiteStatus || 'Uncertain'
          }. Angle: ${pitchData.built.businessAngle}. Rating: ${pitchData.input.rating ?? 'N/A'} (${
            pitchData.input.userRatingCount ?? 0
          } reviews). Gaps: ${pitchData.input.visibleDigitalProblems || selectedLead.researchEvidence || 'Public listing'}`
        : `${businessName || 'Local SME'} (${phone || 'Business contact'})`;
      const res = await authedFetch<{ reply: string }>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'draft_opening',
          language: selectedLead?.preferredLanguage || bulkPitchLanguage || 'Hinglish (Roman Hindi)',
          style: 'Consultative',
          stage: RELATIONSHIP_SALES_STAGES[0],
          businessContext: ctx,
          approvedServicesContext: buildServicesContext(data),
          knowledgeBaseContext: buildKbContext(data),
        }),
      });
      setMessageBody(res.reply);
    } catch {
      // Seamless fallback to business-tailored salesperson playbook if AI key isn't configured
      setMessageBody(pitchData.built.message);
      setStatusMsg('Generated business-tailored salesperson pitch using HackifyPro industry playbook.');
    } finally {
      setGenerating(false);
    }
  };

  const handleScheduleOrSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await authedFetch<{
        ok: boolean;
        campaign: { status: string; errorMessage?: string; businessName: string };
      }>('/api/whatsapp/outbound/schedule', {
        method: 'POST',
        body: JSON.stringify({
          title,
          phone,
          businessName,
          leadId: selectedLead?.id,
          templateName: templateName || undefined,
          languageCode,
          messageBody,
          eligibility: effectiveEligibility,
          sendImmediately,
          scheduledAt: new Date(scheduledAt).toISOString(),
          dailySendCap: Number(dailySendCap) || 40,
        }),
      });
      if (res.campaign.status === 'Blocked (Eligibility/Opt-Out)' || res.campaign.status === 'Failed') {
        setError(res.campaign.errorMessage || `Campaign status: ${res.campaign.status}`);
      } else {
        setStatusMsg(`Outbound campaign "${res.campaign.businessName}" recorded with status: ${res.campaign.status}.`);
      }
      await loadOutboundData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Outbound campaign request failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* SECTION 1: ONE-CLICK BULK CAMPAIGN PREPARATION & EXECUTION */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              One-Click Bulk WhatsApp Campaign Builder
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Select Website-First CRM leads, personalize drafts, preview Eligible vs Blocked recipients (Meta 24h &amp; opt-out rules), then Approve &amp; Start.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void handleBulkEmergencyStop()}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer ${
                snapshot?.emergencyStop
                  ? 'bg-rose-700 text-white border-rose-800'
                  : 'bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100'
              }`}
            >
              <OctagonAlert className="w-3.5 h-3.5" />
              {snapshot?.emergencyStop ? 'EMERGENCY STOP ACTIVE (Clear)' : 'EMERGENCY STOP'}
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 bg-slate-50 p-3.5 rounded-lg border border-slate-200 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Search</label>
            <input
              type="search"
              value={bulkSearch}
              onChange={(e) => setBulkSearch(e.target.value)}
              placeholder="Name, city, phone..."
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">City</label>
            <select
              value={bulkCityFilter}
              onChange={(e) => setBulkCityFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">All Cities</option>
              {distinctCities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Category</label>
            <select
              value={bulkCategoryFilter}
              onChange={(e) => setBulkCategoryFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">All Categories</option>
              {BUSINESS_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Website Priority Tab</label>
            <select
              value={bulkWebsiteTab}
              onChange={(e) => setBulkWebsiteTab(e.target.value as WebsiteFilterTab)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">All Businesses</option>
              <option value="website_available">Website Available</option>
              <option value="website_not_found">Website Not Found</option>
              <option value="website_needs_improvement">Website Needs Improvement</option>
              <option value="website_verification_pending">Website Verification Pending</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Min Lead Score</label>
            <input
              type="number"
              min="0"
              max="100"
              value={bulkMinScore}
              onChange={(e) => setBulkMinScore(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono"
            />
          </div>
          <label className="flex items-center gap-2 text-slate-700 sm:mt-5 cursor-pointer">
            <input
              type="checkbox"
              checked={bulkConsentOnly}
              onChange={(e) => setBulkConsentOnly(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300"
            />
            <span>Eligible consent only</span>
          </label>
        </div>

        {/* Batch Configuration */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Campaign Title</label>
            <input
              type="text"
              value={bulkTitle}
              onChange={(e) => setBulkTitle(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Channel</label>
            <select
              value={bulkChannel}
              onChange={(e) => setBulkChannel(e.target.value as 'kapso' | 'meta')}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="kapso">Kapso WhatsApp AI API</option>
              <option value="meta">Official Meta Cloud API</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Salesperson Language</label>
            <select
              value={bulkPitchLanguage}
              onChange={(e) => setBulkPitchLanguage(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {lang}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Salesperson Tone</label>
            <select
              value={bulkPitchTone}
              onChange={(e) => setBulkPitchTone(e.target.value as SalesPitchTone)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="Consultative Salesperson">Consultative Salesperson</option>
              <option value="Friendly Advisor">Friendly Advisor</option>
              <option value="Direct Value Pitch">Direct Value Pitch</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Dispatch Mode</label>
            <select
              value={bulkMode}
              onChange={(e) => setBulkMode(e.target.value as 'smart' | 'template' | 'freeform_24h')}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="smart">Smart (24h Free-form / Template outside)</option>
              <option value="template">Approved Template (Business-Initiated)</option>
              <option value="freeform_24h">Free-form Text (Within 24h Window Only)</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Template Name &amp; Lang</label>
            <div className="flex gap-1.5">
              {templates.length > 0 ? (
                <select
                  value={bulkTemplateName}
                  onChange={(e) => {
                    setBulkTemplateName(e.target.value);
                    const found = templates.find((t) => t.name === e.target.value);
                    if (found) setBulkLangCode(found.language);
                  }}
                  className="flex-1 min-w-0 px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">-- Select Template --</option>
                  {templates.map((t) => (
                    <option key={`${t.name}_${t.language}`} value={t.name}>
                      {t.name} ({t.language})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={bulkTemplateName}
                  onChange={(e) => setBulkTemplateName(e.target.value)}
                  placeholder="hackifypro_intro_v1"
                  className="flex-1 min-w-0 px-2.5 py-2 border border-slate-300 rounded-lg"
                />
              )}
              <input
                type="text"
                value={bulkLangCode}
                onChange={(e) => setBulkLangCode(e.target.value)}
                aria-label="Template language code"
                className="w-14 px-2 py-2 border border-slate-300 rounded-lg font-mono text-center"
              />
            </div>
          </div>
        </div>

        {/* Selection Toolbar + Table */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={handleSelectAllEligible}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 cursor-pointer"
            >
              <SquareCheck className="w-3.5 h-3.5" />
              Select All Eligible ({filteredBulkLeads.length} filtered)
            </button>
            <button
              type="button"
              onClick={() => setSelectedLeadIds([])}
              className="px-3 py-1.5 font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
            >
              Clear ({selectedLeadIds.length} selected)
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={personalizingBulk || selectedLeadIds.length === 0}
              onClick={() => void handleAiPersonalizeBulk()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {personalizingBulk ? 'Personalizing...' : `1-CLICK AI PERSONALIZE (${selectedLeadIds.length})`}
            </button>
            <button
              type="button"
              disabled={preparingBulk || selectedLeadIds.length === 0}
              onClick={() => void handlePrepareBulkCampaign()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold uppercase tracking-wide text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              <Filter className="w-3.5 h-3.5" />
              {preparingBulk ? 'Preparing...' : `PREPARE CAMPAIGN (${selectedLeadIds.length})`}
            </button>
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-[300px] overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 sticky top-0">
              <tr>
                <th className="py-2 px-3 w-10">Pick</th>
                <th className="py-2 px-3">Business &amp; Location</th>
                <th className="py-2 px-3">Website Status</th>
                <th className="py-2 px-3">Score</th>
                <th className="py-2 px-3">Phone</th>
                <th className="py-2 px-3">Consent Eligibility</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredBulkLeads.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-5 text-center text-slate-500">
                    No CRM leads match the current filters.
                  </td>
                </tr>
              ) : (
                filteredBulkLeads.slice(0, 80).map((l) => {
                  const suppressed = findSuppressedMatch(
                    { businessName: l.businessName, city: l.city, phone: l.phone, website: l.website },
                    data.suppressionList
                  );
                  const elig = suppressed
                    ? suppressed.eligibility
                    : mapPermissionToEligibility(l.permissionStatus, l.contactEligibility);
                  const isOk = isPromotionalContactAllowed(elig) && Boolean(l.phone?.trim()) && !suppressed;
                  const checked = selectedLeadIds.includes(l.id);

                  return (
                    <tr key={l.id} className={checked ? 'bg-indigo-50/60' : 'hover:bg-slate-50'}>
                      <td className="py-2.5 px-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleLeadSelection(l.id)}
                          aria-label={`Select ${l.businessName}`}
                          className="w-4 h-4 rounded border-slate-300"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <p className="font-semibold text-slate-900">{l.businessName}</p>
                        <p className="text-slate-500">
                          {l.city} · {l.category}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 font-medium text-slate-700">
                        {getWebsiteDisplayLabel(l.websiteStatus, Boolean(l.conflictingSignals))}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-indigo-700">
                        {l.opportunityScore}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-700">
                        {l.phone || 'Missing'}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded font-semibold ${
                            isOk
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {elig}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Editable Draft Overrides for Selected Leads */}
        {selectedLeadIds.length > 0 && !activeBatch && !activeKapsoBatch && (
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
            <p className="font-semibold text-slate-800">
              Business-Tailored Salesperson Preview ({selectedLeadIds.length} selected — customized per business, editable before PREPARE CAMPAIGN)
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-[260px] overflow-y-auto">
              {filteredBulkLeads
                .filter((l) => selectedLeadIds.includes(l.id))
                .slice(0, 12)
                .map((l) => {
                  const { built } = buildLeadSalesPitch(l);
                  const angle = pitchAngles[l.id]?.angle || built.businessAngle;
                  return (
                    <div key={l.id} className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 truncate">{l.businessName}</span>
                        <span className="text-[10px] px-1.5 py-0.5 bg-indigo-50 text-indigo-700 rounded truncate max-w-[160px]">
                          {l.category}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 truncate">{angle}</p>
                      <textarea
                        rows={3}
                        value={draftOverrides[l.id] ?? built.message}
                        onChange={(e) =>
                          setDraftOverrides((prev) => ({ ...prev, [l.id]: e.target.value }))
                        }
                        className="w-full px-2 py-1 text-xs border border-slate-300 rounded"
                      />
                    </div>
                  );
                })}
            </div>
          </div>
        )}

        {/* Prepared Kapso Batch Preview & Execution */}
        {activeKapsoBatch && (
          <div className="border border-emerald-200 bg-emerald-50/30 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Prepared Kapso Sales Batch: {activeKapsoBatch.title} ({activeKapsoBatch.status})
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Selected: <strong className="font-mono">{activeKapsoBatch.totalSelected}</strong> · Eligible:{' '}
                  <strong className="font-mono text-emerald-700">{activeKapsoBatch.eligibleCount}</strong> · Blocked:{' '}
                  <strong className="font-mono text-amber-800">{activeKapsoBatch.blockedCount}</strong> · Sent:{' '}
                  <strong className="font-mono text-indigo-700">{activeKapsoBatch.sentCount}</strong> · Failed:{' '}
                  <strong className="font-mono text-rose-700">{activeKapsoBatch.failedCount}</strong>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {(activeKapsoBatch.status === 'Prepared' || activeKapsoBatch.status === 'Paused') && (
                  <button
                    type="button"
                    disabled={bulkBusy || activeKapsoBatch.eligibleCount === 0}
                    onClick={() =>
                      void handleBulkAction(activeKapsoBatch.status === 'Paused' ? 'resume' : 'start')
                    }
                    className="inline-flex items-center gap-1 px-3.5 py-2 font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    <PlayCircle className="w-3.5 h-3.5" />
                    {activeKapsoBatch.status === 'Paused' ? 'Resume Kapso Send' : 'Send All via Kapso'}
                  </button>
                )}
                {activeKapsoBatch.status === 'Running' && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void handleBulkAction('pause')}
                    className="inline-flex items-center gap-1 px-3 py-2 font-semibold text-amber-900 bg-amber-100 border border-amber-300 rounded-lg hover:bg-amber-200 cursor-pointer"
                  >
                    <PauseCircle className="w-3.5 h-3.5" />
                    Pause
                  </button>
                )}
                {activeKapsoBatch.status !== 'Cancelled' && activeKapsoBatch.status !== 'Completed' && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void handleBulkAction('cancel')}
                    className="inline-flex items-center gap-1 px-3 py-2 font-semibold text-rose-700 bg-white border border-rose-300 rounded-lg hover:bg-rose-50 cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Cancel
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs max-h-[260px] overflow-y-auto">
              {activeKapsoBatch.recipients.map((r, idx) => (
                <div
                  key={`${r.phone}_${idx}`}
                  className={`p-2.5 rounded-lg border bg-white space-y-1 ${
                    r.eligible ? 'border-emerald-200' : 'border-amber-200'
                  }`}
                >
                  <div className="flex items-center justify-between font-semibold text-slate-900">
                    <span>
                      {r.businessName} ({r.phone || 'No phone'})
                    </span>
                    <span className="font-mono text-[11px] text-indigo-700">{r.status}</span>
                  </div>
                  <p className="text-[11px] text-indigo-700">{r.businessAngle}</p>
                  <p className="text-slate-600">{r.personalizedMessage}</p>
                  {r.blockedReason && <p className="text-rose-700">{r.blockedReason}</p>}
                  {r.errorMessage && <p className="text-rose-700">{r.errorMessage}</p>}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Prepared Batch Preview & Execution Dashboard */}
        {activeBatch && (
          <div className="border border-indigo-200 bg-indigo-50/30 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Prepared Campaign: {activeBatch.title} ({activeBatch.status})
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Selected: <strong className="font-mono">{activeBatch.totalSelected}</strong> · Eligible:{' '}
                  <strong className="font-mono text-emerald-700">{activeBatch.eligibleCount}</strong> · Blocked:{' '}
                  <strong className="font-mono text-amber-800">{activeBatch.blockedCount}</strong> · Sent:{' '}
                  <strong className="font-mono text-indigo-700">{activeBatch.sentCount}</strong> · Failed:{' '}
                  <strong className="font-mono text-rose-700">{activeBatch.failedCount}</strong>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {(activeBatch.status === 'Prepared' || activeBatch.status === 'Paused') && (
                  <button
                    type="button"
                    disabled={bulkBusy || activeBatch.eligibleCount === 0}
                    onClick={() =>
                      void handleBulkAction(activeBatch.status === 'Paused' ? 'resume' : 'start')
                    }
                    className="inline-flex items-center gap-1 px-3.5 py-2 font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    <PlayCircle className="w-3.5 h-3.5" />
                    {activeBatch.status === 'Paused' ? 'Resume Campaign' : 'Approve & Start Campaign'}
                  </button>
                )}
                {activeBatch.status === 'Running' && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void handleBulkAction('pause')}
                    className="inline-flex items-center gap-1 px-3 py-2 font-semibold text-amber-900 bg-amber-100 border border-amber-300 rounded-lg hover:bg-amber-200 cursor-pointer"
                  >
                    <PauseCircle className="w-3.5 h-3.5" />
                    Pause
                  </button>
                )}
                {activeBatch.status !== 'Cancelled' && activeBatch.status !== 'Completed' && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void handleBulkAction('cancel')}
                    className="inline-flex items-center gap-1 px-3 py-2 font-semibold text-rose-700 bg-white border border-rose-300 rounded-lg hover:bg-rose-50 cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Cancel
                  </button>
                )}
              </div>
            </div>

            {/* Progress Bar */}
            {activeBatch.eligibleCount > 0 && (
              <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
                <div
                  className="bg-indigo-600 h-2 transition-all"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(
                        ((activeBatch.sentCount + activeBatch.failedCount) / activeBatch.eligibleCount) *
                          100
                      )
                    )}%`,
                  }}
                />
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              {/* Eligible Recipients */}
              <div className="bg-white border border-emerald-200 rounded-lg p-3 space-y-2 max-h-[260px] overflow-y-auto">
                <p className="font-semibold text-emerald-800">
                  Eligible Recipients ({activeBatch.recipients.filter((r) => r.eligible).length})
                </p>
                {activeBatch.recipients.filter((r) => r.eligible).length === 0 ? (
                  <p className="text-slate-500">No eligible recipients in this batch.</p>
                ) : (
                  activeBatch.recipients
                    .filter((r) => r.eligible)
                    .map((r, idx) => (
                      <div key={`${r.phone}_${idx}`} className="p-2.5 rounded border border-slate-100 bg-slate-50 space-y-1">
                        <div className="flex items-center justify-between font-semibold text-slate-900">
                          <span>
                            {r.businessName} (+{r.phone})
                          </span>
                          <span className="font-mono text-[11px] text-indigo-700">{r.status}</span>
                        </div>
                        <p className="text-slate-600">{r.messageBody}</p>
                        {r.errorMessage && <p className="text-rose-700">{r.errorMessage}</p>}
                      </div>
                    ))
                )}
              </div>

              {/* Ineligible / Blocked Recipients */}
              <div className="bg-white border border-amber-200 rounded-lg p-3 space-y-2 max-h-[260px] overflow-y-auto">
                <p className="font-semibold text-amber-800">
                  Ineligible / Blocked Recipients ({activeBatch.recipients.filter((r) => !r.eligible).length})
                </p>
                {activeBatch.recipients.filter((r) => !r.eligible).length === 0 ? (
                  <p className="text-slate-500">Zero blocked recipients.</p>
                ) : (
                  activeBatch.recipients
                    .filter((r) => !r.eligible)
                    .map((r, idx) => (
                      <div key={`${r.businessName}_${idx}`} className="p-2.5 rounded border border-amber-100 bg-amber-50/40 space-y-1">
                        <div className="flex items-center justify-between font-semibold text-slate-900">
                          <span>{r.businessName}</span>
                          <span className="text-[11px] text-amber-800">{r.eligibility}</span>
                        </div>
                        <p className="text-rose-700">{r.blockedReason}</p>
                      </div>
                    ))
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* SECTION 2: SINGLE-RECIPIENT SCHEDULER */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Single-Recipient WhatsApp Campaign Scheduler
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Enforces consent verification, suppression list protection, approved Meta templates, and daily sending caps.
          </p>
        </div>

        <form onSubmit={handleScheduleOrSend} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">CRM Lead</label>
            <select
              value={selectedLeadId}
              onChange={(e) => handleSelectLead(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">-- Select Lead or Enter Manually --</option>
              {data.leads.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.businessName} ({l.phone || 'No phone'}) · {mapPermissionToEligibility(l.permissionStatus, l.contactEligibility)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Business Name *</label>
            <input
              type="text"
              required
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              placeholder="Business name"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">WhatsApp Phone *</label>
            <input
              type="text"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="e.g. 9198XXXXXXXX"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Campaign Label</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Approved Meta Template (Optional)</label>
            {templates.length > 0 ? (
              <select
                value={templateName}
                onChange={(e) => {
                  setTemplateName(e.target.value);
                  const found = templates.find((t) => t.name === e.target.value);
                  if (found) setLanguageCode(found.language);
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">-- Free-form / Select Template --</option>
                {templates.map((t) => (
                  <option key={`${t.name}_${t.language}`} value={t.name}>
                    {t.name} ({t.language})
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                placeholder="Meta template name (optional)"
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Lang Code</label>
              <input
                type="text"
                value={languageCode}
                onChange={(e) => setLanguageCode(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Daily Cap</label>
              <input
                type="number"
                min="1"
                max="1000"
                value={dailySendCap}
                onChange={(e) => setDailySendCap(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>

          <div
            className={`sm:col-span-2 lg:col-span-3 p-3.5 rounded-lg border text-xs flex items-start gap-2.5 ${
              eligibilityAllowed
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold">Contact Eligibility: {effectiveEligibility}</p>
              <p>
                {suppressedMatch
                  ? `Suppressed in Do-Not-Contact ledger (${suppressedMatch.reason}). All outbound messaging is blocked.`
                  : guidance.warning || 'Consent verified / customer initiated — eligible for Cloud API outreach within daily cap.'}
              </p>
            </div>
          </div>

          <div className="sm:col-span-2 lg:col-span-3 space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700">Personalized Message Body</label>
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleGeneratePersonalDraft()}
                className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:underline cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {generating ? 'Drafting...' : 'AI Draft Ethical Opening'}
              </button>
            </div>
            <textarea
              rows={3}
              required={!templateName}
              value={messageBody}
              onChange={(e) => setMessageBody(e.target.value)}
              placeholder="Write or AI-draft a personalized message..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Scheduled Date &amp; Time</label>
            <input
              type="datetime-local"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 sm:mt-6 cursor-pointer">
            <input
              type="checkbox"
              checked={sendImmediately}
              onChange={(e) => setSendImmediately(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300"
            />
            <span>Send immediately via Meta Cloud API (requires verified consent)</span>
          </label>
          <div className="flex items-end justify-end">
            <button
              type="submit"
              disabled={submitting || !eligibilityAllowed}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-4 h-4" />
              {submitting ? 'Processing...' : sendImmediately ? 'Send Outbound Now' : 'Schedule Campaign'}
            </button>
          </div>
        </form>

        {error && <p className="text-xs text-rose-700 font-medium">{error}</p>}
        {statusMsg && <p className="text-xs text-emerald-700 font-medium">{statusMsg}</p>}
      </section>

      {/* Outbound Campaign History */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Outbound Campaign &amp; Delivery Log ({snapshot?.outboundCampaigns.length ?? 0})
          </h3>
          <span className="text-xs text-slate-500">Logged by {profile.email}</span>
        </div>
        {!snapshot?.outboundCampaigns.length ? (
          <p className="p-6 text-sm text-slate-500 text-center">No outbound WhatsApp campaigns scheduled or sent yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {snapshot.outboundCampaigns.map((c) => (
              <div key={c.id} className="p-4 flex flex-wrap items-start justify-between gap-3 text-xs">
                <div className="space-y-1 max-w-2xl">
                  <p className="font-semibold text-slate-900">
                    {c.businessName} (+{c.phone}) · {c.title}
                  </p>
                  <p className="text-slate-600">{c.messageBody || `[Template: ${c.templateName}]`}</p>
                  {c.errorMessage && <p className="text-rose-700">{c.errorMessage}</p>}
                </div>
                <div className="text-right space-y-1">
                  <span
                    className={`inline-block px-2 py-0.5 rounded font-semibold ${
                      c.status === 'Sent'
                        ? 'bg-emerald-50 text-emerald-800'
                        : c.status === 'Scheduled'
                        ? 'bg-indigo-50 text-indigo-800'
                        : 'bg-rose-50 text-rose-700'
                    }`}
                  >
                    {c.status}
                  </span>
                  <p className="font-mono text-[11px] text-slate-400">{c.scheduledAt.slice(0, 16).replace('T', ' ')}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

export const MessageQueueView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const filtered = data.generatedMessages.filter((m) =>
    filterStatus === 'all' ? true : m.reviewStatus === filterStatus
  );

  const handleSaveEdit = async (item: GeneratedMessageRecord) => {
    await updateRecord('generatedMessages', item.id, {
      message: clampString(editText, 3000),
    });
    setEditingId(null);
    setMsg(`Updated prepared message for ${item.businessName}.`);
  };

  const handleReviewStatus = async (
    item: GeneratedMessageRecord,
    reviewStatus: GeneratedMessageRecord['reviewStatus']
  ) => {
    await updateRecord('generatedMessages', item.id, { reviewStatus });
    if (reviewStatus === 'Manually Marked Contacted' && item.leadId) {
      await updateRecord('leads', item.leadId, {
        status: 'Contacted',
        lastContactDate: new Date().toISOString().slice(0, 10),
      });
    }
    setMsg(`Marked "${item.businessName}" message as ${reviewStatus}.`);
  };

  const handleSendViaCloudApi = async (item: GeneratedMessageRecord) => {
    setErr(null);
    setMsg(null);
    if (!item.phone) {
      setErr(`No phone number listed for "${item.businessName}".`);
      return;
    }
    if (!isPromotionalContactAllowed(item.contactEligibility)) {
      setErr(
        `Blocked: "${item.businessName}" has contact eligibility "${item.contactEligibility}". Verify explicit consent or customer initiation in CRM before Cloud API dispatch.`
      );
      return;
    }
    setSendingId(item.id);
    try {
      await authedFetch('/api/whatsapp/send', {
        method: 'POST',
        body: JSON.stringify({
          phone: item.phone,
          body: item.message,
        }),
      });
      await updateRecord('generatedMessages', item.id, { reviewStatus: 'Manually Marked Contacted' });
      if (item.leadId) {
        await updateRecord('leads', item.leadId, {
          status: 'Contacted',
          lastContactDate: new Date().toISOString().slice(0, 10),
        });
      }
      setMsg(`Dispatched approved message to ${item.businessName} via Official Meta WhatsApp Cloud API.`);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Failed to dispatch via Cloud API.');
    } finally {
      setSendingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Preparation Jobs */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              AI Message Preparation Jobs ({data.messagePrepJobs.length})
            </h2>
            <p className="text-xs text-slate-500">
              Every selected business goes through human review &amp; eligibility verification before WhatsApp Cloud API delivery.
            </p>
          </div>
          <span className="text-xs text-slate-500">Reviewer: {profile.displayName}</span>
        </div>
        {data.messagePrepJobs.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.messagePrepJobs.slice(0, 6).map((j) => (
              <div key={j.id} className="p-3 rounded-lg border border-slate-200 text-xs space-y-1">
                <div className="flex items-center justify-between font-semibold text-slate-900">
                  <span className="truncate">{j.title}</span>
                  <span>{j.status}</span>
                </div>
                <p className="text-slate-600">
                  {j.completedCount}/{j.totalSelected} prepared · {j.failedCount} failed · {j.language}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Prepared Messages Review Queue */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Message Review Queue ({filtered.length})
          </h3>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">All Review Statuses</option>
            <option value="Pending Review">Pending Review</option>
            <option value="Approved">Approved</option>
            <option value="Rejected">Rejected</option>
            <option value="Copied">Copied</option>
            <option value="Manually Marked Contacted">Manually Marked Contacted</option>
          </select>
        </div>

        {err && (
          <div className="mx-6 mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
            {err}
          </div>
        )}
        {msg && (
          <div className="mx-6 mt-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
            {msg}
          </div>
        )}

        {filtered.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">
            No messages in queue. Use Search Results &amp; Prep to select businesses and click PREPARE WHATSAPP MESSAGES.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {filtered.map((item) => {
              const isEditing = editingId === item.id;
              const allowed = isPromotionalContactAllowed(item.contactEligibility);
              return (
                <div key={item.id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {item.businessName} · <span className="text-xs font-normal text-slate-500">{item.city || ''} · {item.phone || 'No phone'}</span>
                      </p>
                      <p className="text-xs text-slate-500">
                        {item.websiteStatus || 'Status uncertain'} · {item.language} ·{' '}
                        <span className={allowed ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                          {item.contactEligibility}
                        </span>
                      </p>
                    </div>
                    <span className="px-2.5 py-1 text-xs font-semibold rounded-md bg-slate-100 text-slate-800">
                      {item.reviewStatus}
                    </span>
                  </div>

                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        rows={3}
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(item)}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg cursor-pointer"
                        >
                          Save Changes
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-800 bg-slate-50 p-3 rounded-lg border border-slate-200 whitespace-pre-wrap">
                      {item.message}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(item.id);
                        setEditText(item.message);
                      }}
                      className="px-2.5 py-1.5 font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                    >
                      Edit Text
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReviewStatus(item, 'Approved')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReviewStatus(item, 'Rejected')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Reject
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(item.message);
                        setCopiedId(item.id);
                        setTimeout(() => setCopiedId(null), 1500);
                        await handleReviewStatus(item, 'Copied');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      {copiedId === item.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      Copy
                    </button>
                    <button
                      type="button"
                      disabled={sendingId === item.id || !allowed || !item.phone}
                      onClick={() => handleSendViaCloudApi(item)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                    >
                      {allowed ? <Send className="w-3.5 h-3.5" /> : <Ban className="w-3.5 h-3.5" />}
                      {sendingId === item.id ? 'Sending...' : 'Send via Cloud API'}
                    </button>
                    {!allowed && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-amber-700">
                        <Clock className="w-3 h-3" />
                        Verify consent in CRM to enable Cloud API send
                      </span>
                    )}
                    {item.reviewStatus !== 'Manually Marked Contacted' && (
                      <button
                        type="button"
                        onClick={() => handleReviewStatus(item, 'Manually Marked Contacted')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                      >
                        <MessageSquarePlus className="w-3.5 h-3.5" />
                        Mark Contacted
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
