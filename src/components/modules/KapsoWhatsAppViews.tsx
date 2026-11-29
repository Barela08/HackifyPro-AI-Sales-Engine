import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Bot,
  CalendarClock,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Filter,
  Image as ImageIcon,
  OctagonAlert,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  SquareCheck,
  UserCheck,
  Webhook,
  XCircle,
} from 'lucide-react';
import { auth, setRecordWithId, updateRecord } from '../../firebase';
import { authedFetch } from '../../lib/api';
import {
  findSuppressedMatch,
  isPromotionalContactAllowed,
  mapPermissionToEligibility,
} from '../../lib/consent';
import {
  buildLeadPitchInput,
  buildSalespersonPitch,
  type SalesPitchTone,
} from '../../lib/salesPitchBuilder';
import { SUPPORTED_LANGUAGES } from '../../lib/salesBrain';
import {
  getWebsiteDisplayLabel,
  matchesWebsiteFilterTab,
  sortLeadsWebsiteFirst,
} from '../../lib/scoring';
import { clampOptString, clampString } from '../../lib/validation';
import {
  BUSINESS_CATEGORIES,
  LEAD_PIPELINE_STAGES,
  type KapsoAutomationMode,
  type KapsoAutomationSettingsRecord,
  type KapsoBulkOutreachBatch,
  type KapsoContactRecord,
  type KapsoConversationRecord,
  type KapsoHybridSuggestion,
  type KapsoMessageRecord,
  type KapsoWorkspaceSnapshot,
  type LeadRecord,
  type ModuleId,
  type UserProfile,
  type WebsiteFilterTab,
} from '../../lib/types';
import type { WorkspaceData } from '../../hooks/useWorkspaceData';

function formatTs(iso?: unknown): string {
  if (!iso || typeof iso !== 'string') return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getWsUrl(): string {
  if (typeof window === 'undefined') return '';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/chat`;
}

function isWithin24hClient(lastInboundAt?: string): boolean {
  if (!lastInboundAt) return false;
  const ts = Date.parse(lastInboundAt);
  if (!Number.isFinite(ts)) return false;
  return Date.now() - ts <= 24 * 60 * 60 * 1000;
}

function statusBadgeClass(status: string): string {
  if (status === 'CONNECTED' || status === 'configured' || status === 'processed' || status === 'sent' || status === 'delivered' || status === 'read') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (status === 'NOT CONFIGURED' || status === 'unconfigured' || status === 'pending_approval' || status === 'duplicate' || status === 'ignored') {
    return 'bg-amber-50 text-amber-700 border-amber-200';
  }
  if (status === 'ERROR' || status === 'RATE LIMITED' || status === 'PERMISSION REQUIRED' || status === 'escalated' || status === 'failed' || status === 'rejected') {
    return 'bg-rose-50 text-rose-700 border-rose-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

function useKapsoFirestoreMirror(
  snapshot: KapsoWorkspaceSnapshot | null,
  data: WorkspaceData,
  profile: UserProfile
) {
  const syncedDigestsRef = useRef<Record<string, string>>({});

  useEffect(() => {
    if (!snapshot || !profile.uid) return;
    const isAdmin = profile.role === 'Master Admin' || profile.role === 'Admin';
    const uid = profile.uid;

    const existingContactIds = new Set(data.whatsappContacts.map((x) => x.id));
    const existingConvIds = new Set(data.whatsappConversations.map((x) => x.id));
    const existingMsgIds = new Set(data.whatsappMessages.map((x) => x.id));
    const existingEventIds = new Set(data.whatsappWebhookEvents.map((x) => x.id));
    const existingFollowupIds = new Set(data.whatsappFollowups.map((x) => x.id));
    const existingTemplateIds = new Set(data.whatsappTemplates.map((x) => x.id));
    const existingAuditIds = new Set(data.whatsappAuditLogs.map((x) => x.id));
    const existingConnIds = new Set(data.whatsappConnections.map((x) => x.id));
    const existingSettingsIds = new Set(data.whatsappAutomationSettings.map((x) => x.id));

    const runSync = async () => {
      try {
        if (isAdmin) {
          const conn = snapshot.connection;
          const connDigest = `${conn.connectionStatus}|${conn.webhookStatus}|${conn.lastWebhookAt || ''}|${conn.lastMessageAt || ''}|${conn.lastApiError || ''}`;
          if (syncedDigestsRef.current[`conn_${conn.id}`] !== connDigest) {
            syncedDigestsRef.current[`conn_${conn.id}`] = connDigest;
            const patch = {
              phoneNumberId: clampOptString(conn.phoneNumberId, 120),
              displayPhoneNumber: clampOptString(conn.displayPhoneNumber, 40),
              verifiedName: clampOptString(conn.verifiedName, 180),
              webhookUrl: clampOptString(conn.webhookUrl, 400),
              webhookStatus: conn.webhookStatus,
              connectionStatus: conn.connectionStatus,
              maskedApiKeyHint: clampOptString(conn.maskedApiKeyHint, 32),
              lastWebhookAt: clampOptString(conn.lastWebhookAt, 60),
              lastMessageAt: clampOptString(conn.lastMessageAt, 60),
              lastApiError: clampOptString(conn.lastApiError, 500),
            };
            if (!existingConnIds.has(conn.id)) {
              await setRecordWithId('whatsapp_connections', conn.id, {
                ownerId: uid,
                provider: 'Kapso',
                ...patch,
              });
            } else {
              await updateRecord('whatsapp_connections', conn.id, patch);
            }
          }

          const st = snapshot.settings;
          const stDigest = `${st.globalAiEnabled}|${st.defaultMode}|${st.emergencyStop}|${st.requireHumanApproval}|${st.aiPersonality}|${st.maxRepliesPerConversation}`;
          if (syncedDigestsRef.current[`set_${st.id}`] !== stDigest) {
            syncedDigestsRef.current[`set_${st.id}`] = stDigest;
            const patch = {
              globalAiEnabled: st.globalAiEnabled,
              defaultMode: st.defaultMode,
              emergencyStop: st.emergencyStop,
              requireHumanApproval: st.requireHumanApproval,
              aiPersonality: clampOptString(st.aiPersonality, 60),
              maxRepliesPerConversation: st.maxRepliesPerConversation,
              minReplyIntervalSeconds: st.minReplyIntervalSeconds,
              perCustomerRateLimitPerHour: st.perCustomerRateLimitPerHour,
              businessHoursEnabled: st.businessHoursEnabled,
              businessHoursSummary: clampOptString(st.businessHoursSummary, 200),
            };
            if (!existingSettingsIds.has(st.id)) {
              await setRecordWithId('whatsapp_automation_settings', st.id, { ownerId: uid, ...patch });
            } else {
              await updateRecord('whatsapp_automation_settings', st.id, patch);
            }
          }
        }

        for (const c of snapshot.contacts.slice(0, 40)) {
          const digest = `${c.name}|${c.leadScore}|${c.leadStatus}|${c.optedOut}|${c.blocked}|${c.requirements || ''}`;
          if (syncedDigestsRef.current[`ct_${c.id}`] === digest) continue;
          syncedDigestsRef.current[`ct_${c.id}`] = digest;
          const patch = {
            phone: clampOptString(c.phone, 40),
            bsuid: clampOptString(c.bsuid, 160),
            name: clampString(c.name, 160) || 'WhatsApp Contact',
            businessName: clampOptString(c.businessName, 180),
            requirements: clampOptString(c.requirements, 1500),
            conversationSummary: clampOptString(c.conversationSummary, 1500),
            leadScore: Math.max(0, Math.min(100, Math.round(c.leadScore))),
            leadStatus: clampString(c.leadStatus, 60) || 'New',
            lastInteractionAt: clampOptString(c.lastInteractionAt, 60),
            nextFollowUpAt: clampOptString(c.nextFollowUpAt, 60),
            optedOut: Boolean(c.optedOut),
            blocked: Boolean(c.blocked),
            consentStatus: c.consentStatus,
          };
          if (!existingContactIds.has(c.id)) {
            await setRecordWithId('whatsapp_contacts', c.id, {
              ownerId: uid,
              leadSource: clampString(c.leadSource, 60) || 'Kapso WhatsApp Inbound',
              ...patch,
            });
          } else {
            await updateRecord('whatsapp_contacts', c.id, patch);
          }
        }

        for (const cv of snapshot.conversations.slice(0, 40)) {
          const digest = `${cv.mode}|${cv.aiEnabled}|${cv.paused}|${cv.humanTakeover}|${cv.status}|${cv.unreadCount}|${cv.lastMessageAt || ''}`;
          if (syncedDigestsRef.current[`cv_${cv.id}`] === digest) continue;
          syncedDigestsRef.current[`cv_${cv.id}`] = digest;
          const patch = {
            phone: clampOptString(cv.phone, 40),
            bsuid: clampOptString(cv.bsuid, 160),
            contactName: clampString(cv.contactName, 160) || 'WhatsApp Contact',
            businessName: clampOptString(cv.businessName, 180),
            mode: cv.mode,
            aiEnabled: Boolean(cv.aiEnabled),
            paused: Boolean(cv.paused),
            humanTakeover: Boolean(cv.humanTakeover),
            takeoverReason: clampOptString(cv.takeoverReason, 400),
            status: cv.status,
            unreadCount: Math.max(0, Math.round(cv.unreadCount || 0)),
            detectedLanguage: clampOptString(cv.detectedLanguage, 60),
            detectedIntent: clampOptString(cv.detectedIntent, 160),
            leadScore: Math.max(0, Math.min(100, Math.round(cv.leadScore || 0))),
            leadStatus: clampOptString(cv.leadStatus, 60),
            summary: clampOptString(cv.summary, 1500),
            lastMessagePreview: clampOptString(cv.lastMessagePreview, 500),
            lastMessageAt: clampOptString(cv.lastMessageAt, 60),
            optedOut: Boolean(cv.optedOut),
            blocked: Boolean(cv.blocked),
          };
          if (!existingConvIds.has(cv.id)) {
            await setRecordWithId('whatsapp_conversations', cv.id, {
              ownerId: uid,
              contactId: cv.contactId,
              ...patch,
            });
          } else {
            await updateRecord('whatsapp_conversations', cv.id, patch);
          }
        }

        for (const msgs of Object.values(snapshot.messagesByConversation)) {
          for (const m of msgs.slice(-25)) {
            const digest = `${m.deliveryStatus}|${m.errorDetails || ''}`;
            if (syncedDigestsRef.current[`msg_${m.id}`] === digest) continue;
            syncedDigestsRef.current[`msg_${m.id}`] = digest;
            if (!existingMsgIds.has(m.id)) {
              await setRecordWithId('whatsapp_messages', m.id, {
                ownerId: uid,
                conversationId: m.conversationId,
                externalMessageId: clampOptString(m.externalMessageId, 160),
                direction: m.direction,
                senderType: m.senderType,
                messageType: m.messageType,
                body: clampString(m.body, 4000),
                mediaUrl: clampOptString(m.mediaUrl, 800),
                deliveryStatus: m.deliveryStatus,
                errorDetails: clampOptString(m.errorDetails, 500),
                language: clampOptString(m.language, 60),
                sentAt: clampOptString(m.sentAt, 60),
              });
            } else {
              await updateRecord('whatsapp_messages', m.id, {
                deliveryStatus: m.deliveryStatus,
                errorDetails: clampOptString(m.errorDetails, 500),
              });
            }
          }
        }

        for (const tpl of snapshot.templates.slice(0, 40)) {
          const digest = `${tpl.status}|${tpl.bodyPreview || ''}`;
          if (syncedDigestsRef.current[`tpl_${tpl.id}`] === digest) continue;
          syncedDigestsRef.current[`tpl_${tpl.id}`] = digest;
          if (!existingTemplateIds.has(tpl.id)) {
            await setRecordWithId('whatsapp_templates', tpl.id, {
              ownerId: uid,
              name: clampString(tpl.name, 140),
              category: clampString(tpl.category, 60),
              language: clampString(tpl.language, 40),
              status: clampString(tpl.status, 40),
              bodyPreview: clampOptString(tpl.bodyPreview, 2000),
            });
          }
        }

        for (const fu of snapshot.followups.slice(0, 30)) {
          const digest = `${fu.status}|${fu.dueAt}`;
          if (syncedDigestsRef.current[`fu_${fu.id}`] === digest) continue;
          syncedDigestsRef.current[`fu_${fu.id}`] = digest;
          if (!existingFollowupIds.has(fu.id)) {
            await setRecordWithId('whatsapp_followups', fu.id, {
              ownerId: uid,
              contactId: fu.contactId,
              conversationId: clampOptString(fu.conversationId, 128),
              contactName: clampString(fu.contactName, 160),
              phone: clampOptString(fu.phone, 40),
              dueAt: clampString(fu.dueAt, 60),
              reason: clampString(fu.reason, 400),
              templateName: clampOptString(fu.templateName, 140),
              status: fu.status,
              requiresTemplate: Boolean(fu.requiresTemplate),
            });
          } else {
            await updateRecord('whatsapp_followups', fu.id, {
              status: fu.status,
              dueAt: clampString(fu.dueAt, 60),
            });
          }
        }

        // Immutable collections: create only when absent
        for (const ev of snapshot.webhookEvents.slice(0, 25)) {
          if (existingEventIds.has(ev.id) || syncedDigestsRef.current[`ev_${ev.id}`]) continue;
          syncedDigestsRef.current[`ev_${ev.id}`] = '1';
          await setRecordWithId('whatsapp_webhook_events', ev.id, {
            ownerId: uid,
            idempotencyKey: clampOptString(ev.idempotencyKey, 160),
            eventType: clampString(ev.eventType, 120),
            externalMessageId: clampOptString(ev.externalMessageId, 160),
            signatureValid: Boolean(ev.signatureValid),
            processingStatus: ev.processingStatus,
            summary: clampString(ev.summary, 600),
            error: clampOptString(ev.error, 500),
            receivedAt: clampString(ev.receivedAt, 60),
          });
        }

        for (const lg of snapshot.auditLogs.slice(0, 25)) {
          if (existingAuditIds.has(lg.id) || syncedDigestsRef.current[`aud_${lg.id}`]) continue;
          syncedDigestsRef.current[`aud_${lg.id}`] = '1';
          await setRecordWithId('whatsapp_audit_logs', lg.id, {
            ownerId: uid,
            actor: clampString(lg.actor, 254),
            action: clampString(lg.action, 120),
            targetId: clampOptString(lg.targetId, 160),
            details: clampString(lg.details, 1000),
            severity: lg.severity,
          });
        }
      } catch {
        // Non-blocking background sync to Firestore
      }
    };

    void runSync();
  }, [snapshot, profile.uid, profile.role, data]);
}

export const KapsoWhatsAppInboxView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
  onNavigate: (m: ModuleId) => void;
}> = ({ data, profile, onNavigate }) => {
  const [snapshot, setSnapshot] = useState<KapsoWorkspaceSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedConvId, setSelectedConvId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'unread' | 'pending_approval' | 'escalated'>('all');
  const [replyText, setReplyText] = useState('');
  const [composerTab, setComposerTab] = useState<'text' | 'template' | 'media'>('text');
  const [templateName, setTemplateName] = useState('');
  const [templateLang, setTemplateLang] = useState('en');
  const [mediaType, setMediaType] = useState<'image' | 'document' | 'audio' | 'video'>('image');
  const [mediaUrl, setMediaUrl] = useState('');
  const [mediaCaption, setMediaCaption] = useState('');
  const [editingSuggestion, setEditingSuggestion] = useState<{ id: string; text: string } | null>(null);
  const [followupDueAt, setFollowupDueAt] = useState('');
  const [followupReason, setFollowupReason] = useState('');
  const [followupTemplate, setFollowupTemplate] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // One-Click Business-Tailored Kapso Outreach state
  const [showBulkPanel, setShowBulkPanel] = useState(false);
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkCityFilter, setBulkCityFilter] = useState('all');
  const [bulkCategoryFilter, setBulkCategoryFilter] = useState('all');
  const [bulkWebsiteTab, setBulkWebsiteTab] = useState<WebsiteFilterTab>('all');
  const [bulkEligibleOnly, setBulkEligibleOnly] = useState(false);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [bulkDispatchMode, setBulkDispatchMode] = useState<'smart' | 'template' | 'freeform_24h'>('smart');
  const [bulkTemplateName, setBulkTemplateName] = useState('');
  const [bulkTemplateLang, setBulkTemplateLang] = useState('en');
  const [bulkPitchLanguage, setBulkPitchLanguage] = useState<string>(
    profile.preferredLanguage || 'Hinglish (Roman Hindi)'
  );
  const [bulkPitchTone, setBulkPitchTone] = useState<SalesPitchTone>('Consultative Salesperson');
  const [bulkTitle, setBulkTitle] = useState('HackifyPro Business-Tailored Kapso Outreach');
  const [bulkDraftOverrides, setBulkDraftOverrides] = useState<Record<string, string>>({});
  const [bulkAngles, setBulkAngles] = useState<Record<string, { angle: string; service: string }>>({});
  const [activeBulkBatchId, setActiveBulkBatchId] = useState<string>('');
  const [personalizingBulk, setPersonalizingBulk] = useState(false);
  const [preparingBulk, setPreparingBulk] = useState(false);

  const loadSnapshot = useCallback(async () => {
    try {
      const res = await authedFetch<KapsoWorkspaceSnapshot>('/api/kapso/snapshot');
      setSnapshot(res);
      setSelectedConvId((prev) => {
        if (prev && res.conversations.some((c) => c.id === prev)) return prev;
        return res.conversations[0]?.id || '';
      });
      if (res.bulkOutreachBatches?.length) {
        setActiveBulkBatchId((prev) => prev || res.bulkOutreachBatches[0].id);
      }
      if (res.templates?.length) {
        setBulkTemplateName((prev) => prev || res.templates[0]?.name || '');
      }
    } catch (err: unknown) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to load Kapso WhatsApp workspace.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
    const poll = setInterval(() => void loadSnapshot(), 8000);
    return () => clearInterval(poll);
  }, [loadSnapshot]);

  // Real-time WebSocket updates for Kapso webhook & status events
  useEffect(() => {
    let ws: WebSocket | null = null;
    let cancelled = false;
    const connect = async () => {
      try {
        const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
        if (!token || cancelled) return;
        ws = new WebSocket(getWsUrl());
        ws.onopen = () => {
          ws?.send(JSON.stringify({ type: 'auth', firebaseToken: token }));
        };
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as { type?: string };
            if (msg.type?.startsWith('kapso:')) {
              void loadSnapshot();
            }
          } catch {
            // Ignore
          }
        };
      } catch {
        // Polling fallback remains active
      }
    };
    void connect();
    return () => {
      cancelled = true;
      ws?.close();
    };
  }, [loadSnapshot]);

  useKapsoFirestoreMirror(snapshot, data, profile);

  const filteredConversations = useMemo(() => {
    const list = snapshot?.conversations || [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((c) => {
      if (statusFilter === 'unread' && c.unreadCount <= 0) return false;
      if (statusFilter === 'pending_approval' && c.status !== 'pending_approval') return false;
      if (statusFilter === 'escalated' && c.status !== 'escalated' && !c.humanTakeover) return false;
      if (!q) return true;
      return (
        c.contactName.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.bsuid || '').toLowerCase().includes(q) ||
        (c.businessName || '').toLowerCase().includes(q)
      );
    });
  }, [snapshot?.conversations, searchQuery, statusFilter]);

  const selectedConv: KapsoConversationRecord | undefined = useMemo(
    () => snapshot?.conversations.find((c) => c.id === selectedConvId),
    [snapshot?.conversations, selectedConvId]
  );

  const selectedContact: KapsoContactRecord | undefined = useMemo(
    () => (selectedConv ? snapshot?.contacts.find((ct) => ct.id === selectedConv.contactId) : undefined),
    [snapshot?.contacts, selectedConv]
  );

  const selectedMessages: KapsoMessageRecord[] = useMemo(
    () => (selectedConv ? snapshot?.messagesByConversation[selectedConv.id] || [] : []),
    [snapshot?.messagesByConversation, selectedConv]
  );

  const pendingSuggestions: KapsoHybridSuggestion[] = useMemo(
    () =>
      selectedConv
        ? (snapshot?.suggestions || []).filter(
            (s) => s.conversationId === selectedConv.id && s.status === 'pending'
          )
        : [],
    [snapshot?.suggestions, selectedConv]
  );

  const in24hWindow = isWithin24hClient(selectedConv?.lastInboundAt);

  const handleSelectConversation = async (conv: KapsoConversationRecord) => {
    setSelectedConvId(conv.id);
    if (conv.unreadCount > 0) {
      await authedFetch(`/api/kapso/conversations/${encodeURIComponent(conv.id)}/controls`, {
        method: 'POST',
        body: JSON.stringify({ markRead: true }),
      }).catch(() => {});
      void loadSnapshot();
    }
  };

  const handleUpdateControls = async (patch: {
    mode?: KapsoAutomationMode;
    aiEnabled?: boolean;
    paused?: boolean;
    humanTakeover?: boolean;
    leadStatus?: string;
  }) => {
    if (!selectedConv) return;
    setBusyAction(true);
    setBanner(null);
    try {
      await authedFetch(`/api/kapso/conversations/${encodeURIComponent(selectedConv.id)}/controls`, {
        method: 'POST',
        body: JSON.stringify(patch),
      });
      await loadSnapshot();
      setBanner({ type: 'ok', text: 'Conversation automation controls updated.' });
    } catch (err: unknown) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Control update failed.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConv) return;
    setBusyAction(true);
    setBanner(null);
    try {
      if (composerTab === 'text') {
        await authedFetch(`/api/kapso/conversations/${encodeURIComponent(selectedConv.id)}/reply`, {
          method: 'POST',
          body: JSON.stringify({ body: replyText }),
        });
        setReplyText('');
        setBanner({ type: 'ok', text: 'Message sent via Kapso WhatsApp API.' });
      } else if (composerTab === 'template') {
        await authedFetch(`/api/kapso/conversations/${encodeURIComponent(selectedConv.id)}/template`, {
          method: 'POST',
          body: JSON.stringify({ templateName, languageCode: templateLang }),
        });
        setBanner({ type: 'ok', text: `Template "${templateName}" sent via Kapso.` });
      } else {
        await authedFetch(`/api/kapso/conversations/${encodeURIComponent(selectedConv.id)}/media`, {
          method: 'POST',
          body: JSON.stringify({ mediaType, mediaUrl, caption: mediaCaption }),
        });
        setMediaUrl('');
        setMediaCaption('');
        setBanner({ type: 'ok', text: 'Media message sent via Kapso.' });
      }
      await loadSnapshot();
    } catch (err: unknown) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Failed to send message.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleApproveSuggestion = async (sug: KapsoHybridSuggestion) => {
    setBusyAction(true);
    setBanner(null);
    try {
      const editedReply = editingSuggestion?.id === sug.id ? editingSuggestion.text : sug.suggestedReply;
      await authedFetch(`/api/kapso/suggestions/${encodeURIComponent(sug.id)}/approve`, {
        method: 'POST',
        body: JSON.stringify({ editedReply }),
      });
      setEditingSuggestion(null);
      await loadSnapshot();
      setBanner({ type: 'ok', text: 'Approved AI reply sent via Kapso.' });
    } catch (err: unknown) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Failed to send approved draft.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleRejectSuggestion = async (sugId: string) => {
    setBusyAction(true);
    try {
      await authedFetch(`/api/kapso/suggestions/${encodeURIComponent(sugId)}/reject`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setEditingSuggestion(null);
      await loadSnapshot();
    } finally {
      setBusyAction(false);
    }
  };

  const handleCompliance = async (patch: { optedOut?: boolean; blocked?: boolean }) => {
    if (!selectedContact) return;
    setBusyAction(true);
    setBanner(null);
    try {
      await authedFetch(`/api/kapso/contacts/${encodeURIComponent(selectedContact.id)}/compliance`, {
        method: 'POST',
        body: JSON.stringify(patch),
      });
      await loadSnapshot();
      setBanner({ type: 'ok', text: 'Contact compliance & automation status updated.' });
    } catch (err: unknown) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Compliance update failed.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleScheduleFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedContact || !followupReason.trim()) return;
    setBusyAction(true);
    setBanner(null);
    try {
      await authedFetch('/api/kapso/followups', {
        method: 'POST',
        body: JSON.stringify({
          contactId: selectedContact.id,
          conversationId: selectedConv?.id,
          dueAt: followupDueAt || new Date(Date.now() + 86400_000).toISOString(),
          reason: followupReason.trim(),
          templateName: followupTemplate.trim() || undefined,
        }),
      });
      setFollowupReason('');
      setFollowupDueAt('');
      await loadSnapshot();
      setBanner({ type: 'ok', text: 'Follow-up scheduled with 24h window & opt-out guard.' });
    } catch (err: unknown) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Follow-up scheduling failed.' });
    } finally {
      setBusyAction(false);
    }
  };

  const activeBulkBatch: KapsoBulkOutreachBatch | undefined = useMemo(
    () =>
      snapshot?.bulkOutreachBatches?.find((b) => b.id === activeBulkBatchId) ||
      snapshot?.bulkOutreachBatches?.[0],
    [snapshot?.bulkOutreachBatches, activeBulkBatchId]
  );

  const distinctCities = useMemo(
    () => Array.from(new Set(data.leads.map((l) => l.city).filter(Boolean))).sort(),
    [data.leads]
  );

  const getLeadEligibility = useCallback(
    (lead: LeadRecord) => {
      const suppressed = findSuppressedMatch(
        { businessName: lead.businessName, city: lead.city, phone: lead.phone, website: lead.website },
        data.suppressionList
      );
      const eligibility = suppressed
        ? suppressed.eligibility
        : mapPermissionToEligibility(lead.permissionStatus, lead.contactEligibility);
      const hasValidPhone = Boolean((lead.phone || '').replace(/\D/g, '').length >= 10);
      const allowed = hasValidPhone && isPromotionalContactAllowed(eligibility) && !suppressed;
      return { eligibility, suppressed, hasValidPhone, allowed };
    },
    [data.suppressionList]
  );

  const filteredBulkLeads = useMemo(
    () =>
      sortLeadsWebsiteFirst(
        data.leads.filter((l) => {
          if (l.archived) return false;
          if (bulkCityFilter !== 'all' && l.city !== bulkCityFilter) return false;
          if (bulkCategoryFilter !== 'all' && l.category !== bulkCategoryFilter) return false;
          if (!matchesWebsiteFilterTab(l.websiteStatus, l.website, bulkWebsiteTab)) return false;
          if (bulkSearch.trim()) {
            const q = bulkSearch.trim().toLowerCase();
            if (
              !l.businessName.toLowerCase().includes(q) &&
              !(l.city || '').toLowerCase().includes(q) &&
              !(l.category || '').toLowerCase().includes(q) &&
              !(l.phone || '').includes(q)
            ) {
              return false;
            }
          }
          if (bulkEligibleOnly && !getLeadEligibility(l).allowed) return false;
          return true;
        })
      ),
    [data.leads, bulkCityFilter, bulkCategoryFilter, bulkWebsiteTab, bulkSearch, bulkEligibleOnly, getLeadEligibility]
  );

  const buildPitchForLead = useCallback(
    (lead: LeadRecord) => {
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
    },
    [data.businesses, data.leadResearchReports, data.websiteAudits, bulkPitchLanguage, bulkPitchTone]
  );

  const handleToggleLeadSelect = (id: string) => {
    setSelectedLeadIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSelectEligibleLeads = () => {
    const ids = filteredBulkLeads.filter((l) => getLeadEligibility(l).allowed).map((l) => l.id);
    setSelectedLeadIds(ids);
  };

  const handleSelectFilteredLeads = () => {
    setSelectedLeadIds(filteredBulkLeads.slice(0, 50).map((l) => l.id));
  };

  const handleAiPersonalizeAll = async () => {
    const targets = filteredBulkLeads.filter((l) => selectedLeadIds.includes(l.id)).slice(0, 50);
    if (targets.length === 0) {
      setBanner({ type: 'err', text: 'Select at least 1 business first to generate tailored salesperson pitches.' });
      return;
    }
    setPersonalizingBulk(true);
    setBanner(null);
    try {
      const servicesCtx = data.services
        .filter((s) => s.available)
        .map((s) => `${s.name}: Starting INR ${s.startingPriceInr} (${s.pricingModel})`)
        .join('\n')
        .slice(0, 3200);
      const kbCtx = data.knowledgeDocs
        .map((d) => `[${d.category}] ${d.title}: ${d.content.slice(0, 400)}`)
        .join('\n')
        .slice(0, 3200);

      const payloadLeads = targets.map((l) => {
        const { input } = buildPitchForLead(l);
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
          approvedServicesContext: servicesCtx,
          knowledgeBaseContext: kbCtx,
        }),
      });

      const nextDrafts: Record<string, string> = { ...bulkDraftOverrides };
      const nextAngles: Record<string, { angle: string; service: string }> = { ...bulkAngles };
      res.results.forEach((item, idx) => {
        const lid = item.id || targets[idx]?.id;
        if (lid) {
          nextDrafts[lid] = item.message;
          nextAngles[lid] = { angle: item.businessAngle, service: item.recommendedService };
        }
      });
      setBulkDraftOverrides(nextDrafts);
      setBulkAngles(nextAngles);
      setBanner({
        type: 'ok',
        text:
          res.mode === 'ai'
            ? `AI crafted ${res.results.length} unique business-tailored salesperson messages.`
            : res.notice || `Generated ${res.results.length} business-tailored salesperson pitches.`,
      });
    } catch (err: unknown) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to generate personalized sales pitches.',
      });
    } finally {
      setPersonalizingBulk(false);
    }
  };

  const handleMarkLeadOptedIn = async (lead: LeadRecord) => {
    try {
      await updateRecord('leads', lead.id, {
        permissionStatus: 'Opted in',
        contactEligibility: 'CONSENT VERIFIED',
      });
      setBanner({
        type: 'ok',
        text: `Marked "${lead.businessName}" as Consent Verified (Opted in) for Kapso outreach.`,
      });
    } catch (err: unknown) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not update lead consent status.',
      });
    }
  };

  const handlePrepareKapsoBulk = async () => {
    const selected = filteredBulkLeads.filter((l) => selectedLeadIds.includes(l.id));
    if (selected.length === 0) {
      setBanner({ type: 'err', text: 'Select at least 1 business before preparing Kapso bulk outreach.' });
      return;
    }
    setPreparingBulk(true);
    setBanner(null);
    try {
      const leadsPayload = selected.map((l) => {
        const { input, built } = buildPitchForLead(l);
        const { eligibility } = getLeadEligibility(l);
        const customAngle = bulkAngles[l.id];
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
          personalizedMessage: (bulkDraftOverrides[l.id] || '').trim() || built.message,
          businessAngle: customAngle?.angle || built.businessAngle,
          recommendedService: customAngle?.service || built.recommendedService,
          templateParams: built.templateParams,
        };
      });

      const res = await authedFetch<{ ok: boolean; batch: KapsoBulkOutreachBatch }>(
        '/api/kapso/bulk-outreach/prepare',
        {
          method: 'POST',
          body: JSON.stringify({
            title: bulkTitle,
            dispatchMode: bulkDispatchMode,
            templateName: bulkTemplateName || undefined,
            languageCode: bulkTemplateLang || 'en',
            pitchLanguage: bulkPitchLanguage,
            pitchTone: bulkPitchTone,
            leads: leadsPayload,
          }),
        }
      );

      setActiveBulkBatchId(res.batch.id);
      await loadSnapshot();
      setBanner({
        type: 'ok',
        text: `Kapso batch prepared: ${res.batch.eligibleCount} ready to send, ${res.batch.blockedCount} blocked/need verification. Review and click "Send All via Kapso".`,
      });
    } catch (err: unknown) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to prepare Kapso bulk outreach.',
      });
    } finally {
      setPreparingBulk(false);
    }
  };

  const handleControlKapsoBulk = async (
    batchId: string,
    action: 'start' | 'resume' | 'pause' | 'cancel'
  ) => {
    setBusyAction(true);
    setBanner(null);
    try {
      const res = await authedFetch<{ ok: boolean; batch: KapsoBulkOutreachBatch }>(
        `/api/kapso/bulk-outreach/${encodeURIComponent(batchId)}/${action}`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      setActiveBulkBatchId(res.batch.id);
      await loadSnapshot();
      setBanner({
        type: 'ok',
        text: `Kapso bulk outreach "${res.batch.title}" is now ${res.batch.status}.`,
      });
    } catch (err: unknown) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : `Failed to ${action} Kapso outreach.`,
      });
    } finally {
      setBusyAction(false);
    }
  };

  const cfg = snapshot?.configStatus;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Bot className="w-4 h-4 text-indigo-600" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Kapso WhatsApp Business AI Inbox
            </h2>
            <span
              className={`px-2 py-0.5 text-[11px] font-semibold border rounded ${statusBadgeClass(
                snapshot?.connection.connectionStatus || 'NOT CONFIGURED'
              )}`}
            >
              {snapshot?.connection.connectionStatus || 'NOT CONFIGURED'}
            </span>
          </div>
          <p className="text-xs text-slate-600">
            Authorized Kapso WhatsApp webhook &amp; outbound messaging · Mode:{' '}
            <strong className="uppercase">{snapshot?.settings.defaultMode || 'automatic'}</strong> · Unread:{' '}
            <strong className="tabular-nums">{snapshot?.stats.unreadCount ?? 0}</strong> · Pending Approvals:{' '}
            <strong className="tabular-nums">{snapshot?.stats.pendingApprovalCount ?? 0}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {snapshot?.settings.emergencyStop && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200 rounded-lg">
              <OctagonAlert className="w-3.5 h-3.5" />
              EMERGENCY STOP ACTIVE
            </span>
          )}
          <button
            type="button"
            onClick={() => setShowBulkPanel((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
              showBulkPanel
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            1-Click Business Outreach
          </button>
          <button
            type="button"
            onClick={() => void loadSnapshot()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => onNavigate('kapso-settings')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
            Kapso Settings
          </button>
        </div>
      </div>

      {cfg && !cfg.configured && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-900 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <strong>Kapso credentials incomplete on server:</strong> Missing{' '}
            <code className="font-mono">{cfg.missingVars.join(', ')}</code>. Configure server environment
            variables to verify live Kapso webhooks and send outbound WhatsApp replies.
          </div>
        </div>
      )}

      {banner && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs border flex items-center justify-between ${
            banner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="underline ml-3 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {showBulkPanel && (
        <section className="bg-white border border-indigo-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                One-Click Business-Tailored Salesperson Outreach (Kapso + WhatsApp)
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Har business ke category, city, Google rating aur website gap ke hisab se real salesperson style me message ek baar me generate aur send karein.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowBulkPanel(false)}
              className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Hide Panel
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 bg-slate-50 p-3 rounded-lg border border-slate-200 text-xs">
            <input
              type="search"
              value={bulkSearch}
              onChange={(e) => setBulkSearch(e.target.value)}
              placeholder="Search name, city, phone..."
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
            />
            <select
              value={bulkCityFilter}
              onChange={(e) => setBulkCityFilter(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">All Cities</option>
              {distinctCities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={bulkCategoryFilter}
              onChange={(e) => setBulkCategoryFilter(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">All Business Categories</option>
              {BUSINESS_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={bulkWebsiteTab}
              onChange={(e) => setBulkWebsiteTab(e.target.value as WebsiteFilterTab)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">All Website Statuses</option>
              <option value="website_not_found">No Website Found</option>
              <option value="website_needs_improvement">Website Needs Improvement</option>
              <option value="website_available">Website Available</option>
              <option value="website_verification_pending">Verification Pending</option>
            </select>
            <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={bulkEligibleOnly}
                onChange={(e) => setBulkEligibleOnly(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300"
              />
              <span>Consented numbers only</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Campaign Title</span>
              <input
                type="text"
                value={bulkTitle}
                onChange={(e) => setBulkTitle(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Salesperson Language</span>
              <select
                value={bulkPitchLanguage}
                onChange={(e) => setBulkPitchLanguage(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
              >
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Salesperson Tone</span>
              <select
                value={bulkPitchTone}
                onChange={(e) => setBulkPitchTone(e.target.value as SalesPitchTone)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
              >
                <option value="Consultative Salesperson">Consultative Salesperson</option>
                <option value="Friendly Advisor">Friendly Advisor</option>
                <option value="Direct Value Pitch">Direct Value Pitch</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Kapso Dispatch Mode</span>
              <select
                value={bulkDispatchMode}
                onChange={(e) => setBulkDispatchMode(e.target.value as 'smart' | 'template' | 'freeform_24h')}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
              >
                <option value="smart">Smart (24h Free-form / Template outside)</option>
                <option value="template">Approved Template Only</option>
                <option value="freeform_24h">Free-form (Active 24h Window Only)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Approved Kapso Template</span>
              {snapshot?.templates?.length ? (
                <select
                  value={bulkTemplateName}
                  onChange={(e) => {
                    setBulkTemplateName(e.target.value);
                    const t = snapshot.templates.find((x) => x.name === e.target.value);
                    if (t) setBulkTemplateLang(t.language);
                  }}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">-- Select Synced Template --</option>
                  {snapshot.templates.map((t) => (
                    <option key={t.id} value={t.name}>
                      {t.name} ({t.language})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={bulkTemplateName}
                  onChange={(e) => setBulkTemplateName(e.target.value)}
                  placeholder="e.g. hackifypro_sales_intro"
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
                />
              )}
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSelectEligibleLeads}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer"
              >
                <SquareCheck className="w-3.5 h-3.5" />
                Select Eligible ({filteredBulkLeads.filter((l) => getLeadEligibility(l).allowed).length})
              </button>
              <button
                type="button"
                onClick={handleSelectFilteredLeads}
                className="px-3 py-1.5 font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
              >
                Select All Filtered ({Math.min(50, filteredBulkLeads.length)})
              </button>
              <button
                type="button"
                onClick={() => setSelectedLeadIds([])}
                className="px-3 py-1.5 font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Clear ({selectedLeadIds.length})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={personalizingBulk || selectedLeadIds.length === 0}
                onClick={() => void handleAiPersonalizeAll()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {personalizingBulk ? 'Crafting Sales Pitches...' : '1-Click AI Personalize All'}
              </button>
              <button
                type="button"
                disabled={preparingBulk || selectedLeadIds.length === 0}
                onClick={() => void handlePrepareKapsoBulk()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                <Filter className="w-3.5 h-3.5" />
                {preparingBulk ? 'Preparing Batch...' : `Prepare Kapso Batch (${selectedLeadIds.length})`}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-[240px] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 sticky top-0">
                <tr>
                  <th className="py-2 px-3 w-10">Pick</th>
                  <th className="py-2 px-3">Business &amp; Category</th>
                  <th className="py-2 px-3">Website Gap &amp; Sales Angle</th>
                  <th className="py-2 px-3">Phone</th>
                  <th className="py-2 px-3">Eligibility / Quick Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredBulkLeads.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-4 text-center text-slate-500">
                      No CRM leads match the current filters. Save leads from Business Discovery first.
                    </td>
                  </tr>
                ) : (
                  filteredBulkLeads.slice(0, 60).map((lead) => {
                    const { eligibility, hasValidPhone, allowed } = getLeadEligibility(lead);
                    const checked = selectedLeadIds.includes(lead.id);
                    const { built } = buildPitchForLead(lead);
                    const angleText = bulkAngles[lead.id]?.angle || built.businessAngle;
                    const activePitch = (bulkDraftOverrides[lead.id] || '').trim() || built.message;
                    const digits = (lead.phone || '').replace(/\D/g, '');
                    const waDigits = digits.length === 10 ? `91${digits}` : digits;

                    return (
                      <tr key={lead.id} className={checked ? 'bg-indigo-50/50' : 'hover:bg-slate-50'}>
                        <td className="py-2 px-3">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleToggleLeadSelect(lead.id)}
                            aria-label={`Select ${lead.businessName}`}
                            className="w-4 h-4 rounded border-slate-300"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <p className="font-semibold text-slate-900">{lead.businessName}</p>
                          <p className="text-[11px] text-slate-500">
                            {lead.category} · {lead.city}
                          </p>
                        </td>
                        <td className="py-2 px-3">
                          <p className="font-medium text-slate-700">
                            {getWebsiteDisplayLabel(lead.websiteStatus, Boolean(lead.conflictingSignals))}
                          </p>
                          <p className="text-[11px] text-indigo-700 truncate max-w-[260px]">{angleText}</p>
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-700">{lead.phone || 'Missing'}</td>
                        <td className="py-2 px-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-2 py-0.5 rounded font-semibold ${
                                allowed ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              {eligibility}
                            </span>
                            {hasValidPhone && eligibility === 'CONTACT PERMISSION UNKNOWN' && (
                              <button
                                type="button"
                                onClick={() => void handleMarkLeadOptedIn(lead)}
                                className="px-2 py-0.5 text-[11px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200 rounded hover:bg-indigo-100 cursor-pointer"
                              >
                                Mark Opted-In
                              </button>
                            )}
                            {hasValidPhone && eligibility !== 'OPTED OUT' && eligibility !== 'DO NOT CONTACT' && (
                              <a
                                href={`https://wa.me/${waDigits}?text=${encodeURIComponent(activePitch)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-emerald-600 text-white rounded hover:bg-emerald-700"
                              >
                                <ExternalLink className="w-3 h-3" />
                                wa.me
                              </a>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {selectedLeadIds.length > 0 && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5 text-xs">
              <p className="font-semibold text-slate-800">
                Business-Specific Salesperson Message Previews ({selectedLeadIds.length} selected — editable per business)
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-[260px] overflow-y-auto">
                {filteredBulkLeads
                  .filter((l) => selectedLeadIds.includes(l.id))
                  .slice(0, 12)
                  .map((lead) => {
                    const { built } = buildPitchForLead(lead);
                    const angleText = bulkAngles[lead.id]?.angle || built.businessAngle;
                    const value = bulkDraftOverrides[lead.id] ?? built.message;
                    return (
                      <div key={lead.id} className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 truncate">{lead.businessName}</span>
                          <span className="text-[10px] font-medium px-1.5 py-0.5 bg-indigo-50 text-indigo-700 rounded truncate max-w-[180px]">
                            {lead.category}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate">{angleText}</p>
                        <textarea
                          rows={3}
                          value={value}
                          onChange={(e) =>
                            setBulkDraftOverrides((prev) => ({ ...prev, [lead.id]: e.target.value }))
                          }
                          className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded"
                        />
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {activeBulkBatch && (
            <div className="border border-indigo-200 bg-indigo-50/40 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-slate-900">
                    Kapso Batch: {activeBulkBatch.title} ({activeBulkBatch.status})
                  </p>
                  <p className="text-slate-600 mt-0.5">
                    Eligible: <strong className="text-emerald-700">{activeBulkBatch.eligibleCount}</strong> · Blocked:{' '}
                    <strong className="text-amber-800">{activeBulkBatch.blockedCount}</strong> · Sent:{' '}
                    <strong className="text-indigo-700">{activeBulkBatch.sentCount}</strong> · Failed:{' '}
                    <strong className="text-rose-700">{activeBulkBatch.failedCount}</strong>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(activeBulkBatch.status === 'Prepared' || activeBulkBatch.status === 'Paused') && (
                    <button
                      type="button"
                      disabled={busyAction || activeBulkBatch.eligibleCount === 0}
                      onClick={() =>
                        void handleControlKapsoBulk(
                          activeBulkBatch.id,
                          activeBulkBatch.status === 'Paused' ? 'resume' : 'start'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {activeBulkBatch.status === 'Paused' ? 'Resume Send' : 'Send All via Kapso'}
                    </button>
                  )}
                  {activeBulkBatch.status === 'Running' && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleControlKapsoBulk(activeBulkBatch.id, 'pause')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold text-amber-900 bg-amber-100 border border-amber-300 rounded-lg cursor-pointer"
                    >
                      <PauseCircle className="w-3.5 h-3.5" />
                      Pause
                    </button>
                  )}
                  {activeBulkBatch.status !== 'Completed' && activeBulkBatch.status !== 'Cancelled' && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleControlKapsoBulk(activeBulkBatch.id, 'cancel')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold text-rose-700 bg-white border border-rose-300 rounded-lg cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Cancel
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[220px] overflow-y-auto">
                {activeBulkBatch.recipients.map((r, idx) => (
                  <div
                    key={`${r.phone}_${idx}`}
                    className={`p-2.5 rounded-lg border space-y-1 bg-white ${
                      r.eligible ? 'border-emerald-200' : 'border-amber-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 truncate">
                        {r.businessName} ({r.phone || 'No phone'})
                      </span>
                      <span className="font-mono text-[10px] font-semibold text-indigo-700 shrink-0">
                        {r.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-indigo-700 truncate">{r.businessAngle}</p>
                    <p className="text-[11px] text-slate-600 line-clamp-2">{r.personalizedMessage}</p>
                    {r.blockedReason && <p className="text-[11px] text-rose-700">{r.blockedReason}</p>}
                    {r.errorMessage && <p className="text-[11px] text-rose-700">{r.errorMessage}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Conversation List */}
        <section className="lg:col-span-3 bg-white border border-slate-200 rounded-xl flex flex-col min-h-[540px] max-h-[760px]">
          <div className="p-3 border-b border-slate-200 space-y-2.5">
            <label className="relative block">
              <span className="sr-only">Search WhatsApp contacts by name or phone</span>
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, phone, BSUID..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </label>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'unread', label: 'Unread' },
                  { id: 'pending_approval', label: 'Approvals' },
                  { id: 'escalated', label: 'Escalated' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-2 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                    statusFilter === tab.id
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {loading && !snapshot ? (
              <p className="p-4 text-xs text-slate-500">Loading Kapso conversations...</p>
            ) : filteredConversations.length === 0 ? (
              <div className="p-6 text-center space-y-1">
                <p className="text-xs font-medium text-slate-700">No Kapso WhatsApp conversations yet</p>
                <p className="text-[11px] text-slate-500">
                  Incoming customer WhatsApp messages delivered to <code className="font-mono">/api/webhooks/kapso</code> will appear here in real time.
                </p>
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const active = conv.id === selectedConvId;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => void handleSelectConversation(conv)}
                    className={`w-full text-left p-3 transition-colors cursor-pointer ${
                      active ? 'bg-indigo-50/80 border-l-2 border-indigo-600' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 truncate">{conv.contactName}</span>
                      {conv.unreadCount > 0 && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold bg-indigo-600 text-white rounded tabular-nums">
                          {conv.unreadCount}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 font-mono truncate">
                      {conv.phone || conv.bsuid || 'No identifier'}
                    </p>
                    <p className="text-xs text-slate-600 truncate mt-1">
                      {conv.lastMessagePreview || 'No messages yet'}
                    </p>
                    <div className="flex items-center justify-between gap-1 mt-1.5 text-[10px]">
                      <span className="uppercase font-semibold text-slate-500">{conv.mode}</span>
                      <span className={`px-1.5 py-0.2 border rounded ${statusBadgeClass(conv.status)}`}>
                        {conv.status}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Center: Message Thread & Composer */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl flex flex-col min-h-[540px] max-h-[760px]">
          {!selectedConv ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
              <Webhook className="w-8 h-8 text-slate-300" />
              <p className="text-sm font-semibold text-slate-700">Select a conversation</p>
              <p className="text-xs text-slate-500 max-w-sm">
                Monitor live WhatsApp messages, switch between Automatic / Manual / Hybrid modes, approve AI drafts, and reply via Kapso.
              </p>
            </div>
          ) : (
            <>
              <div className="p-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">{selectedConv.contactName}</h3>
                    {selectedConv.optedOut && (
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-rose-100 text-rose-700 rounded">
                        OPTED OUT
                      </span>
                    )}
                    {selectedConv.blocked && (
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-slate-800 text-white rounded">
                        BLOCKED
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {selectedConv.phone || selectedConv.bsuid} · Lang: {selectedConv.detectedLanguage || 'Auto'} ·{' '}
                    {in24hWindow ? (
                      <span className="text-emerald-700 font-medium">24h Service Window Open</span>
                    ) : (
                      <span className="text-amber-700 font-medium">Outside 24h Window (Template Required)</span>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <label className="sr-only" htmlFor="kapso-conv-mode">
                    Automation mode
                  </label>
                  <select
                    id="kapso-conv-mode"
                    value={selectedConv.mode}
                    disabled={busyAction}
                    onChange={(e) =>
                      void handleUpdateControls({ mode: e.target.value as KapsoAutomationMode })
                    }
                    className="px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="automatic">Automatic AI</option>
                    <option value="hybrid">Hybrid (Approve)</option>
                    <option value="manual">Manual (Owner)</option>
                  </select>

                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleUpdateControls({ paused: !selectedConv.paused })}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer ${
                      selectedConv.paused
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border-amber-200'
                    }`}
                  >
                    {selectedConv.paused ? (
                      <>
                        <PlayCircle className="w-3.5 h-3.5" /> Resume AI
                      </>
                    ) : (
                      <>
                        <PauseCircle className="w-3.5 h-3.5" /> Pause AI
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() =>
                      void handleUpdateControls({ humanTakeover: !selectedConv.humanTakeover })
                    }
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer ${
                      selectedConv.humanTakeover
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    {selectedConv.humanTakeover ? 'Release Takeover' : 'Take Over'}
                  </button>
                </div>
              </div>

              {/* Message Thread */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/70">
                {selectedMessages.map((msg) => {
                  const isOutbound = msg.direction === 'outbound';
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isOutbound ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-xs border space-y-1 ${
                          isOutbound
                            ? msg.senderType === 'ai'
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-800 border-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3 text-[10px] opacity-80">
                          <span className="font-semibold uppercase">
                            {msg.senderType === 'customer'
                              ? selectedConv.contactName
                              : msg.senderType === 'ai'
                                ? 'HackifyPro AI'
                                : 'Owner'}
                          </span>
                          <span>{formatTs(msg.sentAt || String(msg.createdAt || ''))}</span>
                        </div>
                        {msg.mediaUrl && (
                          <div className="text-[11px] underline break-all">
                            [{msg.messageType}] {msg.mediaUrl}
                          </div>
                        )}
                        <p className="whitespace-pre-wrap leading-relaxed">{msg.body}</p>
                        {msg.transcript && (
                          <p className="text-[11px] italic opacity-90">Transcript: {msg.transcript}</p>
                        )}
                        {msg.errorDetails && (
                          <p className="text-[11px] text-rose-200 font-medium">
                            Error: {msg.errorDetails}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-slate-500">
                        {isOutbound && (
                          <>
                            {msg.deliveryStatus === 'read' ? (
                              <CheckCheck className="w-3 h-3 text-indigo-600" />
                            ) : msg.deliveryStatus === 'delivered' ? (
                              <CheckCheck className="w-3 h-3 text-slate-500" />
                            ) : msg.deliveryStatus === 'failed' ? (
                              <ShieldAlert className="w-3 h-3 text-rose-600" />
                            ) : (
                              <Check className="w-3 h-3 text-slate-400" />
                            )}
                            <span>{msg.deliveryStatus}</span>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Hybrid Mode Suggested Replies Queue */}
              {pendingSuggestions.length > 0 && (
                <div className="p-3 bg-amber-50 border-t border-amber-200 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                    <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                    Hybrid Mode — AI Suggested Reply Pending Approval ({pendingSuggestions.length})
                  </div>
                  {pendingSuggestions.slice(0, 1).map((sug) => {
                    const draftText =
                      editingSuggestion?.id === sug.id ? editingSuggestion.text : sug.suggestedReply;
                    return (
                      <div key={sug.id} className="space-y-2">
                        <textarea
                          rows={2}
                          value={draftText}
                          onChange={(e) => setEditingSuggestion({ id: sug.id, text: e.target.value })}
                          aria-label="Edit AI suggested WhatsApp reply"
                          className="w-full p-2 text-xs bg-white border border-amber-300 rounded-lg"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] text-amber-800">
                            Intent: {sug.intent} · Confidence: {Math.round(sug.confidence * 100)}%
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handleRejectSuggestion(sug.id)}
                              className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                            >
                              Dismiss
                            </button>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handleApproveSuggestion(sug)}
                              className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Approve &amp; Send via Kapso
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Manual Composer */}
              <form onSubmit={(e) => void handleSendReply(e)} className="p-3 border-t border-slate-200 space-y-2">
                <div className="flex items-center gap-2 text-xs">
                  {(
                    [
                      { id: 'text', label: 'Text Reply', icon: Send },
                      { id: 'template', label: 'Template (24h+)', icon: FileText },
                      { id: 'media', label: 'Media URL', icon: ImageIcon },
                    ] as const
                  ).map((t) => {
                    const Icon = t.icon;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setComposerTab(t.id)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border cursor-pointer ${
                          composerTab === t.id
                            ? 'bg-indigo-50 text-indigo-700 border-indigo-200 font-semibold'
                            : 'bg-white text-slate-600 border-slate-200'
                        }`}
                      >
                        <Icon className="w-3 h-3" />
                        {t.label}
                      </button>
                    );
                  })}
                </div>

                {composerTab === 'text' && (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      disabled={selectedConv.optedOut || selectedConv.blocked}
                      placeholder={
                        selectedConv.optedOut
                          ? 'Customer opted out — sending blocked'
                          : !in24hWindow
                            ? 'Outside 24h window — switch to Template tab'
                            : 'Type a manual WhatsApp reply...'
                      }
                      className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <button
                      type="submit"
                      disabled={busyAction || !replyText.trim() || selectedConv.optedOut || selectedConv.blocked}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Send
                    </button>
                  </div>
                )}

                {composerTab === 'template' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={templateName}
                      onChange={(e) => setTemplateName(e.target.value)}
                      placeholder="Approved template name"
                      className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      value={templateLang}
                      onChange={(e) => setTemplateLang(e.target.value)}
                      placeholder="Language code (e.g. en)"
                      className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                    <button
                      type="submit"
                      disabled={busyAction || !templateName.trim()}
                      className="px-3 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                    >
                      Send Template
                    </button>
                  </div>
                )}

                {composerTab === 'media' && (
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <select
                      value={mediaType}
                      onChange={(e) => setMediaType(e.target.value as 'image' | 'document' | 'audio' | 'video')}
                      className="px-2 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="image">Image</option>
                      <option value="document">Document</option>
                      <option value="audio">Audio</option>
                      <option value="video">Video</option>
                    </select>
                    <input
                      type="url"
                      value={mediaUrl}
                      onChange={(e) => setMediaUrl(e.target.value)}
                      placeholder="Public HTTPS media URL"
                      className="sm:col-span-2 px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                    <button
                      type="submit"
                      disabled={busyAction || !mediaUrl.trim()}
                      className="px-3 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                    >
                      Send Media
                    </button>
                  </div>
                )}
              </form>
            </>
          )}
        </section>

        {/* Right: CRM Contact Sidebar, Follow-ups & Compliance */}
        <section className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-4 space-y-4 max-h-[760px] overflow-y-auto">
          {!selectedConv || !selectedContact ? (
            <p className="text-xs text-slate-500">
              Select a conversation to view CRM profile, lead score, compliance status, and follow-up scheduler.
            </p>
          ) : (
            <>
              <div className="space-y-2 pb-3 border-b border-slate-200">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    WhatsApp CRM Profile
                  </h3>
                  <span className="text-xs font-bold text-indigo-700 tabular-nums">
                    Score {selectedContact.leadScore}/100
                  </span>
                </div>
                <p className="text-sm font-semibold text-slate-900">{selectedContact.name}</p>
                {selectedContact.businessName && (
                  <p className="text-xs text-slate-600">{selectedContact.businessName}</p>
                )}
                <div className="text-[11px] text-slate-600 space-y-1">
                  <div>
                    <strong>Consent:</strong> {selectedContact.consentStatus}
                  </div>
                  <div>
                    <strong>Intent:</strong> {selectedConv.detectedIntent || 'General enquiry'}
                  </div>
                  <div>
                    <strong>Requirements:</strong> {selectedContact.requirements || 'Captured progressively by AI'}
                  </div>
                  <div>
                    <strong>Summary:</strong> {selectedConv.summary || selectedContact.conversationSummary || '—'}
                  </div>
                </div>

                <label className="block space-y-1 pt-1">
                  <span className="text-[11px] font-medium text-slate-600">Pipeline Stage</span>
                  <select
                    value={selectedConv.leadStatus || 'New'}
                    onChange={(e) => void handleUpdateControls({ leadStatus: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {LEAD_PIPELINE_STAGES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="space-y-2 pb-3 border-b border-slate-200">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Compliance &amp; Safety
                </h4>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleCompliance({ optedOut: !selectedContact.optedOut })}
                    className={`px-2.5 py-1.5 text-[11px] font-medium rounded-lg border cursor-pointer ${
                      selectedContact.optedOut
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border-rose-200'
                    }`}
                  >
                    {selectedContact.optedOut ? 'Re-enable Opt-In' : 'Mark Opted Out'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleCompliance({ blocked: !selectedContact.blocked })}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-slate-100 text-slate-800 border border-slate-200 rounded-lg hover:bg-slate-200 cursor-pointer"
                  >
                    <Ban className="w-3 h-3" />
                    {selectedContact.blocked ? 'Unblock' : 'Block Contact'}
                  </button>
                </div>
              </div>

              <form onSubmit={(e) => void handleScheduleFollowup(e)} className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <CalendarClock className="w-3.5 h-3.5 text-indigo-600" />
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Schedule Follow-Up
                  </h4>
                </div>
                {!in24hWindow && (
                  <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">
                    Outside 24h window: an approved template name is required before dispatching follow-ups.
                  </p>
                )}
                <input
                  type="datetime-local"
                  value={followupDueAt}
                  onChange={(e) => setFollowupDueAt(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  value={followupReason}
                  onChange={(e) => setFollowupReason(e.target.value)}
                  placeholder="Follow-up reason (e.g. Send proposal)"
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  value={followupTemplate}
                  onChange={(e) => setFollowupTemplate(e.target.value)}
                  placeholder="Optional approved template name"
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
                <button
                  type="submit"
                  disabled={busyAction || !followupReason.trim() || selectedContact.optedOut || selectedContact.blocked}
                  className="w-full py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                >
                  Save Follow-Up
                </button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
};

export const KapsoSettingsView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const isAdmin = profile.role === 'Master Admin' || profile.role === 'Admin';
  const [snapshot, setSnapshot] = useState<KapsoWorkspaceSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [webhookUrlInput, setWebhookUrlInput] = useState('');
  const [settingsForm, setSettingsForm] = useState<Partial<KapsoAutomationSettingsRecord>>({});

  const load = useCallback(async () => {
    try {
      const res = await authedFetch<KapsoWorkspaceSnapshot>('/api/kapso/snapshot');
      setSnapshot(res);
      setSettingsForm(res.settings);
      setWebhookUrlInput((prev) => {
        if (prev) return prev;
        if (res.connection.webhookUrl) return res.connection.webhookUrl;
        if (typeof window !== 'undefined') return `${window.location.origin}${res.configStatus.webhookPath}`;
        return res.configStatus.webhookPath;
      });
    } catch (err: unknown) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Failed to load Kapso settings.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useKapsoFirestoreMirror(snapshot, data, profile);

  const handleTestConnection = async () => {
    if (!isAdmin) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await authedFetch<{ providerStatus: string; displayPhoneNumber?: string; error?: string }>(
        '/api/kapso/test-connection',
        { method: 'POST', body: JSON.stringify({}) }
      );
      setMsg({
        type: 'ok',
        text: `Kapso connected (${res.providerStatus})${res.displayPhoneNumber ? ` · ${res.displayPhoneNumber}` : ''}`,
      });
    } catch (err: unknown) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Kapso connection test failed.' });
    } finally {
      setBusy(false);
      await load();
    }
  };

  const handleRegisterWebhook = async () => {
    if (!isAdmin) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await authedFetch<{ ok: boolean; webhookId?: string; webhookUrl: string }>(
        '/api/kapso/register-webhook',
        {
          method: 'POST',
          body: JSON.stringify({ webhookUrl: webhookUrlInput }),
        }
      );
      setMsg({
        type: 'ok',
        text: `Registered Kapso webhook (${res.webhookUrl})${res.webhookId ? ` · ID: ${res.webhookId}` : ''}`,
      });
    } catch (err: unknown) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Webhook registration failed.' });
    } finally {
      setBusy(false);
      await load();
    }
  };

  const handleSyncTemplates = async () => {
    if (!isAdmin) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await authedFetch<{ ok: boolean; templates: unknown[] }>('/api/kapso/templates/sync', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setMsg({ type: 'ok', text: `Synced ${res.templates.length} approved WhatsApp templates via Kapso.` });
    } catch (err: unknown) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Failed to sync templates.' });
    } finally {
      setBusy(false);
      await load();
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setBusy(true);
    setMsg(null);
    try {
      await authedFetch('/api/kapso/settings', {
        method: 'POST',
        body: JSON.stringify(settingsForm),
      });
      setMsg({ type: 'ok', text: 'Kapso automation & guardrail settings saved.' });
      await load();
    } catch (err: unknown) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save settings.' });
    } finally {
      setBusy(false);
    }
  };

  const handleEmergencyStop = async (enabled: boolean) => {
    if (!isAdmin) return;
    setBusy(true);
    setMsg(null);
    try {
      await authedFetch('/api/kapso/emergency-stop', {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      });
      setMsg({
        type: enabled ? 'err' : 'ok',
        text: enabled
          ? 'EMERGENCY STOP activated: All Kapso AI auto-replies halted immediately.'
          : 'Emergency Stop cleared and Global AI re-enabled.',
      });
      await load();
    } catch (err: unknown) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Emergency stop update failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRetryDeadLetter = async (jobId: string) => {
    if (!isAdmin) return;
    setBusy(true);
    try {
      await authedFetch(`/api/kapso/dead-letter/${encodeURIComponent(jobId)}/retry`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setMsg({ type: 'ok', text: `Requeued failed job ${jobId}.` });
      await load();
    } catch (err: unknown) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Retry failed.' });
    } finally {
      setBusy(false);
    }
  };

  if (loading && !snapshot) {
    return <div className="p-6 text-xs text-slate-500">Loading Kapso WhatsApp settings...</div>;
  }

  const cfg = snapshot?.configStatus;
  const conn = snapshot?.connection;

  return (
    <div className="space-y-6">
      {!isAdmin && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3.5 text-xs text-indigo-900 flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
          <div>
            <strong>Operator View ({profile.role}):</strong> Read-only access to Kapso status, webhook URL, synced
            templates, and automation guardrails. Contact a Master Admin / Admin to change Emergency STOP,
            webhook registration, or rate limits.
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Kapso WhatsApp Business Integration Settings
            </h2>
            <p className="text-xs text-slate-600">
              Official Kapso Meta WhatsApp Proxy (<code className="font-mono">{cfg?.baseUrl}</code>). Secrets live strictly in server environment variables — only masked hints are displayed.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Status
            </button>
            <button
              type="button"
              disabled={busy || !isAdmin}
              onClick={() => void handleTestConnection()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Test Connection
            </button>
            <button
              type="button"
              disabled={busy || !isAdmin}
              onClick={() => void handleEmergencyStop(!snapshot?.settings.emergencyStop)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border disabled:opacity-50 cursor-pointer ${
                snapshot?.settings.emergencyStop
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-rose-600 text-white border-rose-600'
              }`}
            >
              <OctagonAlert className="w-3.5 h-3.5" />
              {snapshot?.settings.emergencyStop ? 'Clear Emergency STOP' : 'Emergency STOP AI'}
            </button>
          </div>
        </div>

        {msg && (
          <div
            className={`px-4 py-2.5 text-xs rounded-lg border ${
              msg.type === 'ok'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}
          >
            {msg.text}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <span className="text-slate-500 block">Connection Health</span>
            <strong className="text-slate-900">{conn?.connectionStatus || 'NOT CONFIGURED'}</strong>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <span className="text-slate-500 block">KAPSO_API_KEY</span>
            <strong className="font-mono text-slate-900">{cfg?.maskedApiKeyHint || 'Not configured'}</strong>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <span className="text-slate-500 block">KAPSO_PHONE_NUMBER_ID</span>
            <strong className="font-mono text-slate-900">{cfg?.phoneNumberId || 'Not configured'}</strong>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <span className="text-slate-500 block">Last Webhook / Last Message</span>
            <strong className="text-slate-900 block truncate">
              {formatTs(conn?.lastWebhookAt)} · {formatTs(conn?.lastMessageAt)}
            </strong>
          </div>
        </div>

        {conn?.lastApiError && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800">
            <strong>Last Kapso API Error:</strong> {conn.lastApiError}
          </div>
        )}

        <div className="pt-2 border-t border-slate-200 space-y-2">
          <label className="block text-xs font-semibold text-slate-700">
            Kapso Webhook Endpoint URL
          </label>
          <div className="flex flex-wrap gap-2">
            <input
              type="url"
              value={webhookUrlInput}
              disabled={!isAdmin}
              onChange={(e) => setWebhookUrlInput(e.target.value)}
              className="flex-1 min-w-[260px] px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg disabled:bg-slate-50"
            />
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(webhookUrlInput);
                setMsg({ type: 'ok', text: 'Copied Kapso webhook URL to clipboard.' });
              }}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy URL
            </button>
            <button
              type="button"
              disabled={busy || !isAdmin}
              onClick={() => void handleRegisterWebhook()}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Webhook className="w-3.5 h-3.5" />
              Register Webhook on Kapso
            </button>
            <button
              type="button"
              disabled={busy || !isAdmin}
              onClick={() => void handleSyncTemplates()}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
            >
              Sync Templates
            </button>
          </div>
        </div>
      </div>

      {/* Automation Controls & Guardrails */}
      <form onSubmit={(e) => void handleSaveSettings(e)} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h3 className="font-display text-sm font-semibold text-slate-900">
          AI Automation Modes, Business Hours &amp; Rate Limits
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Default Automation Mode</span>
            <select
              value={settingsForm.defaultMode || 'automatic'}
              disabled={!isAdmin}
              onChange={(e) =>
                setSettingsForm((s) => ({ ...s, defaultMode: e.target.value as KapsoAutomationMode }))
              }
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-50"
            >
              <option value="automatic">Automatic (AI Auto-Reply)</option>
              <option value="hybrid">Hybrid (AI Drafts, Owner Approves)</option>
              <option value="manual">Manual (Owner Handles All Replies)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="font-medium text-slate-700">AI Personality</span>
            <select
              value={settingsForm.aiPersonality || 'Consultative'}
              disabled={!isAdmin}
              onChange={(e) =>
                setSettingsForm((s) => ({
                  ...s,
                  aiPersonality: e.target.value as KapsoAutomationSettingsRecord['aiPersonality'],
                }))
              }
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-50"
            >
              <option value="Consultative">Consultative</option>
              <option value="Professional">Professional</option>
              <option value="Friendly">Friendly</option>
              <option value="Concise">Concise</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="font-medium text-slate-700">Max AI Replies / Conversation</span>
            <input
              type="number"
              min={1}
              max={500}
              disabled={!isAdmin}
              value={settingsForm.maxRepliesPerConversation ?? 25}
              onChange={(e) =>
                setSettingsForm((s) => ({ ...s, maxRepliesPerConversation: Number(e.target.value) }))
              }
              className="w-full px-3 py-2 border border-slate-300 rounded-lg disabled:bg-slate-50"
            />
          </label>

          <label className="space-y-1">
            <span className="font-medium text-slate-700">Per-Customer Hourly Limit</span>
            <input
              type="number"
              min={1}
              max={500}
              disabled={!isAdmin}
              value={settingsForm.perCustomerRateLimitPerHour ?? 20}
              onChange={(e) =>
                setSettingsForm((s) => ({ ...s, perCustomerRateLimitPerHour: Number(e.target.value) }))
              }
              className="w-full px-3 py-2 border border-slate-300 rounded-lg disabled:bg-slate-50"
            />
          </label>

          <label className="space-y-1">
            <span className="font-medium text-slate-700">Min Reply Cooldown (seconds)</span>
            <input
              type="number"
              min={0}
              max={3600}
              disabled={!isAdmin}
              value={settingsForm.minReplyIntervalSeconds ?? 2}
              onChange={(e) =>
                setSettingsForm((s) => ({ ...s, minReplyIntervalSeconds: Number(e.target.value) }))
              }
              className="w-full px-3 py-2 border border-slate-300 rounded-lg disabled:bg-slate-50"
            />
          </label>

          <label className="space-y-1">
            <span className="font-medium text-slate-700">Business Hours Summary</span>
            <input
              type="text"
              disabled={!isAdmin}
              value={settingsForm.businessHoursSummary || ''}
              onChange={(e) => setSettingsForm((s) => ({ ...s, businessHoursSummary: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg disabled:bg-slate-50"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-6 text-xs pt-1">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={Boolean(settingsForm.globalAiEnabled)}
              onChange={(e) => setSettingsForm((s) => ({ ...s, globalAiEnabled: e.target.checked }))}
            />
            <span>Global AI Auto-Reply Enabled</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={Boolean(settingsForm.requireHumanApproval)}
              onChange={(e) =>
                setSettingsForm((s) => ({ ...s, requireHumanApproval: e.target.checked }))
              }
            />
            <span>Require Owner Approval (Force Hybrid)</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={Boolean(settingsForm.businessHoursEnabled)}
              onChange={(e) =>
                setSettingsForm((s) => ({ ...s, businessHoursEnabled: e.target.checked }))
              }
            />
            <span>Enforce Business Hours Window</span>
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busy || !isAdmin}
            className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
          >
            Save Kapso Automation Settings
          </button>
        </div>
      </form>

      {/* Dead-letter / Failed Retry Queue + Webhook Events & Audit Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              Retry Queue &amp; Dead-Letter Jobs ({snapshot?.deadLetterJobs.length || 0} failed)
            </h3>
            <Clock className="w-4 h-4 text-slate-400" />
          </div>
          {(snapshot?.deadLetterJobs.length || 0) === 0 ? (
            <p className="text-xs text-slate-500">No failed Kapso delivery jobs in dead-letter queue.</p>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {snapshot?.deadLetterJobs.map((job) => (
                <div key={job.id} className="p-2.5 border border-rose-200 bg-rose-50 rounded-lg text-xs flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono font-semibold text-rose-900 truncate">{job.id}</p>
                    <p className="text-rose-700 truncate">{job.lastError || 'Max attempts reached'}</p>
                  </div>
                  <button
                    type="button"
                    disabled={busy || !isAdmin}
                    onClick={() => void handleRetryDeadLetter(job.id)}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-white text-rose-700 border border-rose-300 rounded hover:bg-rose-100 disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    Retry
                  </button>
                </div>
              ))}
            </div>
          )}

          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 pt-2 border-t border-slate-200">
            Recent Kapso Webhook Events ({snapshot?.webhookEvents.length || 0})
          </h4>
          <div className="space-y-1.5 max-h-56 overflow-y-auto text-xs">
            {(snapshot?.webhookEvents || []).slice(0, 15).map((ev) => (
              <div key={ev.id} className="p-2 bg-slate-50 border border-slate-200 rounded-lg flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-mono font-semibold text-slate-800">{ev.eventType}</span>
                  <p className="text-[11px] text-slate-600 truncate">{ev.summary}</p>
                </div>
                <span className={`px-1.5 py-0.5 text-[10px] font-semibold border rounded shrink-0 ${statusBadgeClass(ev.processingStatus)}`}>
                  {ev.processingStatus}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Approved HackifyPro Services &amp; Kapso Audit Logs
          </h3>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
            <div className="flex items-center justify-between text-slate-600">
              <span>KB Grounding Sync:</span>
              <strong>{snapshot?.approvedKbSyncedAt ? formatTs(snapshot.approvedKbSyncedAt) : 'Waiting for Services & KB sync'}</strong>
            </div>
            <p className="text-[11px] text-slate-500 line-clamp-3">
              {snapshot?.approvedServicesSummary || 'Open Services & KB or keep approved services saved in Firestore to ground Kapso AI replies without price hallucinations.'}
            </p>
          </div>

          <div className="space-y-1.5 max-h-64 overflow-y-auto text-xs">
            {(snapshot?.auditLogs || []).slice(0, 20).map((lg) => (
              <div key={lg.id} className="p-2 border border-slate-200 rounded-lg flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-semibold text-slate-900">{lg.action}</span>
                  <p className="text-[11px] text-slate-600 truncate">{lg.details}</p>
                </div>
                <span className="text-[10px] text-slate-400 shrink-0">{formatTs(String(lg.createdAt || ''))}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
