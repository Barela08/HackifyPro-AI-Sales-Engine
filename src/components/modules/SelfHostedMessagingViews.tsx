import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Bot,
  Check,
  CheckCheck,
  CheckCircle2,
  Download,
  FileText,
  Flag,
  Inbox,
  OctagonAlert,
  Paperclip,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Trash2,
  UserCheck,
  Workflow,
} from 'lucide-react';
import { auth, createRecord } from '../../firebase';
import { authedFetch } from '../../lib/api';
import { clampOptString, clampString } from '../../lib/validation';
import {
  LEAD_PIPELINE_STAGES,
  type AdminMessagingControls,
  type AutomationRule,
  type AutomationTriggerType,
  type ChatAttachment,
  type LeadStatus,
  type ModuleId,
  type QrMessagingOverview,
  type SelfHostedChatSnapshot,
  type SelfHostedConversation,
  type SelfHostedMessage,
  type UserProfile,
} from '../../lib/types';
import type { WorkspaceData } from '../../hooks/useWorkspaceData';

function formatTimeShort(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function getWsUrl(): string {
  if (typeof window === 'undefined') return '';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/chat`;
}

async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result);
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

async function downloadAuthenticatedAttachment(att: ChatAttachment) {
  const user = auth.currentUser;
  const token = user ? await user.getIdToken() : '';
  const res = await fetch(att.url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    throw new Error('Failed to download attachment.');
  }
  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = att.fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
}

export const MessagingOverviewView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
  onNavigate: (m: ModuleId) => void;
}> = ({ onNavigate }) => {
  const [snapshot, setSnapshot] = useState<SelfHostedChatSnapshot | null>(null);
  const [qrOverview, setQrOverview] = useState<QrMessagingOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [chatRes, qrRes] = await Promise.all([
        authedFetch<SelfHostedChatSnapshot>('/api/chat/snapshot'),
        authedFetch<QrMessagingOverview>('/api/qr-messaging/overview'),
      ]);
      setSnapshot(chatRes);
      setQrOverview(qrRes);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load messaging overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleMarkNotificationRead = async (id: string) => {
    await authedFetch(`/api/chat/notifications/${encodeURIComponent(id)}/read`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    await loadData();
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-3xl">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-indigo-600 shrink-0" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                HackifyPro Self-Hosted Messaging &amp; AI Overview
              </h2>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Real-time 1-to-1 self-hosted messaging workspace powered by HackifyPro WebSockets, QR-paired mobile clients, and autonomous multi-language AI replies. Completely independent from WhatsApp Web or Meta Cloud API.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
            {error}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
          <div className="border border-slate-200 rounded-lg p-4">
            <p className="text-slate-500">Connected QR Devices</p>
            <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1">
              {qrOverview?.activeConnectedDevicesCount ?? 0}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-4">
            <p className="text-slate-500">Conversations / Online</p>
            <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1">
              {snapshot?.stats.totalConversations ?? 0} / {snapshot?.stats.onlineCustomers ?? 0}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-4">
            <p className="text-slate-500">AI Replies Sent</p>
            <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1">
              {snapshot?.stats.aiRepliesSent ?? 0}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-4">
            <p className="text-slate-500">Human Escalations</p>
            <p className={`font-mono tabular-nums text-2xl font-bold mt-1 ${(snapshot?.stats.escalatedCount ?? 0) > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
              {snapshot?.stats.escalatedCount ?? 0}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => onNavigate('messaging-connections')}
            className="px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer whitespace-nowrap"
          >
            Pair QR Device
          </button>
          <button
            type="button"
            onClick={() => onNavigate('self-hosted-inbox')}
            className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer whitespace-nowrap"
          >
            Open Self-hosted Inbox
          </button>
          <button
            type="button"
            onClick={() => onNavigate('ai-conversations')}
            className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer whitespace-nowrap"
          >
            Monitor AI Conversations
          </button>
          <button
            type="button"
            onClick={() => onNavigate('automation-builder')}
            className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer whitespace-nowrap"
          >
            Automation Builder
          </button>
          <button
            type="button"
            onClick={() => onNavigate('whatsapp-companion')}
            className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer whitespace-nowrap"
          >
            WhatsApp Companion (wa.me)
          </button>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3 text-xs">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Active AI &amp; Admin Guardrails
          </h3>
          {loading ? (
            <p className="text-slate-500">Loading settings...</p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              <div className="p-3 flex justify-between">
                <span className="text-slate-600">Global AI Status</span>
                <span className={`font-semibold ${snapshot?.controls.globalAiEnabled ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {snapshot?.controls.globalAiEnabled ? 'ENABLED' : 'PAUSED BY ADMIN'}
                </span>
              </div>
              <div className="p-3 flex justify-between">
                <span className="text-slate-600">Default Operation Mode</span>
                <span className="font-semibold text-slate-900 uppercase">{snapshot?.controls.mode || 'automatic'}</span>
              </div>
              <div className="p-3 flex justify-between">
                <span className="text-slate-600">Emergency STOP Switch</span>
                <span className={`font-semibold ${snapshot?.controls.emergencyStop ? 'text-rose-700' : 'text-emerald-700'}`}>
                  {snapshot?.controls.emergencyStop ? 'ACTIVE (HALTED)' : 'CLEAR'}
                </span>
              </div>
              <div className="p-3 flex justify-between">
                <span className="text-slate-600">Business Hours Gate</span>
                <span className="font-mono text-slate-800">
                  {snapshot?.controls.businessHours.enabled
                    ? `${snapshot.controls.businessHours.startHour}:00–${snapshot.controls.businessHours.endHour}:00 (${snapshot.controls.businessHours.timezone})`
                    : '24/7 Active'}
                </span>
              </div>
              <div className="p-3 flex justify-between">
                <span className="text-slate-600">Safety Caps</span>
                <span className="font-mono text-slate-800">
                  Max {snapshot?.controls.maxAiRepliesPerConversation ?? 8} AI turns · {snapshot?.controls.maxMessagesPerMinutePerDevice ?? 30}/min/device
                </span>
              </div>
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Live Messaging Alerts ({snapshot?.notifications.length ?? 0})
            </h3>
          </div>
          {!snapshot?.notifications.length ? (
            <p className="p-6 text-sm text-slate-500 text-center">No live messaging alerts yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
              {snapshot.notifications.slice(0, 12).map((n) => (
                <div key={n.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">{n.title}</p>
                    <p className="text-slate-600 truncate">{n.message}</p>
                  </div>
                  {!n.read && (
                    <button
                      type="button"
                      onClick={() => void handleMarkNotificationRead(n.id)}
                      className="px-2.5 py-1 text-xs font-medium text-indigo-700 bg-indigo-50 rounded hover:bg-indigo-100 shrink-0 cursor-pointer"
                    >
                      Ack
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export const SelfHostedInboxView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const [snapshot, setSnapshot] = useState<SelfHostedChatSnapshot | null>(null);
  const [selectedId, setSelectedId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'ai' | 'escalated' | 'opted_out'>('all');
  const [wsConnected, setWsConnected] = useState(false);

  const [newCustomerName, setNewCustomerName] = useState('');
  const [newBusinessName, setNewBusinessName] = useState('');
  const [showNewForm, setShowNewForm] = useState(false);

  const [composerText, setComposerText] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadSnapshot = useCallback(async () => {
    try {
      const snap = await authedFetch<SelfHostedChatSnapshot>('/api/chat/snapshot');
      setSnapshot(snap);
      setSelectedId((prev) => {
        if (prev && snap.conversations.some((c) => c.id === prev)) return prev;
        return snap.conversations[0]?.id || '';
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load Self-hosted Inbox.');
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  // Connect Real-Time WebSocket for Instant Message, Typing, Read & Presence Updates
  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;

    async function connectWs() {
      const user = auth.currentUser;
      if (!user) return;
      const token = await user.getIdToken();
      if (!active) return;

      ws = new WebSocket(getWsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        ws?.send(JSON.stringify({ type: 'auth', firebaseToken: token }));
      };

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(String(event.data)) as Record<string, unknown>;
          if (payload.type === 'auth:ok') {
            setWsConnected(true);
            return;
          }
          if (
            payload.type === 'message:new' ||
            payload.type === 'message:read' ||
            payload.type === 'message:deleted' ||
            payload.type === 'conversation:updated' ||
            payload.type === 'typing:update' ||
            payload.type === 'presence:update' ||
            payload.type === 'controls:updated' ||
            payload.type === 'notification:new'
          ) {
            void loadSnapshot();
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (active) setWsConnected(false);
      };
    }

    void connectWs();
    return () => {
      active = false;
      ws?.close();
    };
  }, [loadSnapshot]);

  const filteredConversations = useMemo(() => {
    const list = snapshot?.conversations ?? [];
    return list.filter((c) => {
      if (filterMode === 'ai' && (!c.aiEnabled || c.mode === 'manual' || c.humanEscalated)) return false;
      if (filterMode === 'escalated' && !c.humanEscalated) return false;
      if (filterMode === 'opted_out' && !c.optedOut && !c.blocked) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return (
          c.customerName.toLowerCase().includes(q) ||
          (c.businessName || '').toLowerCase().includes(q) ||
          (c.detectedIntent || '').toLowerCase().includes(q) ||
          c.lastMessagePreview.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [snapshot, filterMode, search]);

  const selectedConv: SelfHostedConversation | undefined = useMemo(
    () => snapshot?.conversations.find((c) => c.id === selectedId),
    [snapshot, selectedId]
  );

  const selectedMessages: SelfHostedMessage[] = useMemo(
    () => (selectedId && snapshot?.messagesByConversation[selectedId]) || [],
    [snapshot, selectedId]
  );

  // Mark conversation read when opened
  useEffect(() => {
    if (!selectedConv || selectedConv.unreadCount === 0) return;
    authedFetch(`/api/chat/conversations/${encodeURIComponent(selectedConv.id)}/read`, {
      method: 'POST',
      body: JSON.stringify({}),
    })
      .then(() => loadSnapshot())
      .catch(() => {});
  }, [selectedConv?.id, selectedConv?.unreadCount, loadSnapshot]);

  const handleCreateConversation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustomerName.trim()) return;
    setError(null);
    try {
      const res = await authedFetch<{ ok: boolean; conversation: SelfHostedConversation }>(
        '/api/chat/conversations',
        {
          method: 'POST',
          body: JSON.stringify({
            customerName: newCustomerName.trim(),
            businessName: newBusinessName.trim() || undefined,
          }),
        }
      );
      setNewCustomerName('');
      setNewBusinessName('');
      setShowNewForm(false);
      await loadSnapshot();
      setSelectedId(res.conversation.id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to start conversation.');
    }
  };

  const emitTyping = (isTyping: boolean) => {
    if (!selectedId || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ type: 'typing', conversationId: selectedId, isTyping }));
  };

  const handleComposerChange = (val: string) => {
    setComposerText(val);
    emitTyping(val.trim().length > 0);
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => emitTyping(false), 1800);
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedId) return;
    setUploading(true);
    setError(null);
    try {
      const base64Content = await fileToBase64(file);
      const res = await authedFetch<{ ok: boolean; attachment: ChatAttachment }>('/api/chat/upload', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: selectedId,
          fileName: file.name,
          base64Content,
        }),
      });
      setPendingAttachments((prev) => [...prev, res.attachment]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'File upload rejected.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || (!composerText.trim() && pendingAttachments.length === 0)) return;
    setSending(true);
    setError(null);
    try {
      emitTyping(false);
      const clientMessageId = `agent_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      await authedFetch(`/api/chat/conversations/${encodeURIComponent(selectedId)}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          clientMessageId,
          body: composerText,
          attachmentIds: pendingAttachments.map((a) => a.id),
        }),
      });
      setComposerText('');
      setPendingAttachments([]);
      await loadSnapshot();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  const handleControlPatch = async (
    conv: SelfHostedConversation,
    patch: Partial<{ aiEnabled: boolean; mode: 'automatic' | 'manual'; humanEscalated: boolean; optedOut: boolean }>
  ) => {
    setError(null);
    try {
      await authedFetch(`/api/chat/conversations/${encodeURIComponent(conv.id)}/control`, {
        method: 'POST',
        body: JSON.stringify(patch),
      });
      await loadSnapshot();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update conversation controls.');
    }
  };

  const handleDeleteMessage = async (msgId: string) => {
    await authedFetch(`/api/chat/messages/${encodeURIComponent(msgId)}`, {
      method: 'DELETE',
    });
    await loadSnapshot();
  };

  const handleReportMessage = async (msgId: string) => {
    await authedFetch(`/api/chat/messages/${encodeURIComponent(msgId)}/report`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Flagged by operator for abuse/policy review' }),
    });
    setStatusMsg('Message reported and logged in Security Events.');
    await loadSnapshot();
  };

  const handleBlockCustomer = async (conv: SelfHostedConversation) => {
    const identifier = conv.deviceId || conv.customerPhone || conv.customerName;
    await authedFetch('/api/chat/block', {
      method: 'POST',
      body: JSON.stringify({
        identifier,
        conversationId: conv.id,
        reason: 'Blocked from Self-hosted Inbox by operator',
      }),
    });
    setStatusMsg(`Blocked ${identifier} from sending further messages.`);
    await loadSnapshot();
  };

  const handleSaveToFirestoreCrm = async (conv: SelfHostedConversation) => {
    const existingLead = data.leads.find((l) => l.id === conv.leadId);
    let targetLeadId = existingLead?.id;
    if (!targetLeadId) {
      targetLeadId = await createRecord('leads', {
        ownerId: profile.uid,
        assignedTo: profile.email,
        businessName: clampString(conv.businessName || conv.customerName, 180),
        category: 'Other small and medium businesses',
        city: clampString(conv.city || 'India', 100),
        state: 'Other India',
        phone: clampOptString(conv.customerPhone, 40),
        source: 'HackifyPro Self-Hosted Chat',
        opportunityScore: conv.leadQualificationScore || 60,
        aiSummary: clampOptString(conv.crmSummary || conv.lastMessagePreview, 1200),
        interestedService: clampOptString(conv.recommendedService, 180),
        permissionStatus: conv.optedOut ? 'Opted out' : 'Opted in',
        contactEligibility: conv.optedOut ? 'OPTED OUT' : 'CUSTOMER INITIATED',
        status: conv.leadStatus || 'Engaged',
        dealValueInr: 0,
        preferredLanguage: conv.detectedLanguage || 'English',
        archived: false,
      });
    }
    await createRecord('conversations', {
      ownerId: profile.uid,
      leadId: targetLeadId,
      businessName: clampString(conv.businessName || conv.customerName, 180),
      channel: 'AI Chat Workspace',
      language: conv.detectedLanguage || 'English',
      stage: conv.leadStatus || 'Engaged',
      lastCustomerMessage: clampOptString(conv.lastMessagePreview, 1200),
      lastSuggestedReply: clampOptString(conv.crmSummary, 1500),
      detectedIntent: clampOptString(conv.detectedIntent, 120),
      markedAsSent: true,
    });
    setStatusMsg('Saved conversation & lead qualification record to Firestore CRM.');
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5">
          <Inbox className="w-4 h-4 text-indigo-600 shrink-0" />
          <span className="font-display font-semibold text-slate-900">Self-Hosted 1-to-1 Chat Inbox</span>
          <span className="text-slate-400">·</span>
          <span className={wsConnected ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
            {wsConnected ? 'WebSocket Live' : 'HTTP Sync'}
          </span>
          {snapshot?.controls.emergencyStop && (
            <span className="text-rose-700 font-semibold">· EMERGENCY STOP ACTIVE</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowNewForm((s) => !s)}
            className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Chat
          </button>
          <button
            type="button"
            onClick={() => void loadSnapshot()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {showNewForm && (
        <form onSubmit={handleCreateConversation} className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap gap-3 items-end text-xs">
          <div className="flex-1 min-w-44">
            <label className="block font-medium text-slate-700 mb-1">Customer / Contact Name *</label>
            <input
              type="text"
              required
              value={newCustomerName}
              onChange={(e) => setNewCustomerName(e.target.value)}
              placeholder="e.g., Priya Verma"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex-1 min-w-44">
            <label className="block font-medium text-slate-700 mb-1">Business Name (Optional)</label>
            <input
              type="text"
              value={newBusinessName}
              onChange={(e) => setNewBusinessName(e.target.value)}
              placeholder="e.g., Verma Dental Clinic"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            Create Chat
          </button>
        </form>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {statusMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[580px]">
        {/* Left Pane: Conversations */}
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
          <div className="p-3.5 border-b border-slate-200 space-y-2.5">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search conversations, intent..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-slate-50"
            />
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {(
                [
                  ['all', 'All'],
                  ['ai', 'AI Auto'],
                  ['escalated', 'Escalated'],
                  ['opted_out', 'Opt-Out / Blocked'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilterMode(id)}
                  className={`px-2.5 py-1 rounded border cursor-pointer ${
                    filterMode === id
                      ? 'bg-slate-900 text-white border-slate-900 font-semibold'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {filteredConversations.length === 0 ? (
              <p className="p-6 text-xs text-slate-500 text-center">
                No self-hosted conversations yet. Pair a QR device or click &ldquo;New Chat&rdquo;.
              </p>
            ) : (
              filteredConversations.map((c) => {
                const active = c.id === selectedId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedId(c.id)}
                    className={`w-full text-left p-3.5 space-y-1 transition-colors cursor-pointer ${
                      active ? 'bg-indigo-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 truncate">{c.customerName}</span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                        {formatTimeShort(c.lastMessageAt)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">
                      {c.presence === 'online' ? 'Online' : 'Offline'} · {c.detectedLanguage} ·{' '}
                      {c.humanEscalated ? 'Escalated' : c.aiEnabled ? 'AI ON' : 'Manual'}
                      {c.unreadCount > 0 ? ` · ${c.unreadCount} unread` : ''}
                    </p>
                    <p className="text-xs text-slate-700 truncate">
                      {c.customerTyping ? 'Typing...' : c.lastMessagePreview}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Pane: Active 1-to-1 Chat */}
        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
          {!selectedConv ? (
            <div className="flex-1 flex items-center justify-center p-8 text-sm text-slate-500">
              Select a conversation on the left or pair a mobile client via QR code.
            </div>
          ) : (
            <>
              <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-display text-sm font-semibold text-slate-900 truncate">
                      {selectedConv.customerName}
                    </h3>
                    <span
                      className={`text-[11px] font-semibold ${
                        selectedConv.presence === 'online' ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {selectedConv.presence === 'online' ? 'Online' : 'Offline'}
                    </span>
                    {selectedConv.customerTyping && (
                      <span className="text-[11px] text-indigo-700 font-medium">Typing...</span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 truncate">
                    {selectedConv.businessName || 'Direct Client'} · Intent: {selectedConv.detectedIntent} · Score{' '}
                    <span className="font-mono tabular-nums">{selectedConv.leadQualificationScore}/100</span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => void handleControlPatch(selectedConv, { aiEnabled: !selectedConv.aiEnabled })}
                    className={`px-2.5 py-1 rounded-md border font-medium cursor-pointer ${
                      selectedConv.aiEnabled
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    AI: {selectedConv.aiEnabled ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleControlPatch(selectedConv, {
                        mode: selectedConv.mode === 'automatic' ? 'manual' : 'automatic',
                      })
                    }
                    className="px-2.5 py-1 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
                  >
                    Mode: {selectedConv.mode === 'automatic' ? 'Auto' : 'Manual'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleControlPatch(selectedConv, {
                        humanEscalated: !selectedConv.humanEscalated,
                        aiEnabled: selectedConv.humanEscalated,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    {selectedConv.humanEscalated ? 'Resume AI' : 'Take Over'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveToFirestoreCrm(selectedConv)}
                    className="px-2.5 py-1 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 font-medium hover:bg-indigo-100 cursor-pointer"
                  >
                    Sync CRM
                  </button>
                  {!selectedConv.blocked && (
                    <button
                      type="button"
                      onClick={() => void handleBlockCustomer(selectedConv)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 cursor-pointer"
                    >
                      <Ban className="w-3 h-3" />
                      Block
                    </button>
                  )}
                </div>
              </div>

              {/* Message Feed */}
              <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-slate-50 max-h-[420px]">
                {selectedMessages.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-8">
                    No messages yet in this 1-to-1 self-hosted conversation.
                  </p>
                ) : (
                  selectedMessages.map((m) => {
                    const isCustomer = m.senderType === 'customer';
                    return (
                      <div
                        key={m.id}
                        className={`flex ${isCustomer ? 'justify-start' : 'justify-end'}`}
                      >
                        <div
                          className={`max-w-[78%] rounded-xl px-4 py-2.5 text-xs space-y-1.5 border ${
                            isCustomer
                              ? 'bg-white border-slate-200 text-slate-900'
                              : m.senderType === 'ai'
                              ? 'bg-indigo-50 border-indigo-200 text-slate-900'
                              : 'bg-slate-900 border-slate-900 text-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-4 text-[10px] opacity-75">
                            <span className="font-semibold">
                              {m.senderType === 'ai'
                                ? 'HackifyPro AI Assistant'
                                : m.senderName}
                              {m.language ? ` · ${m.language}` : ''}
                            </span>
                            <span className="font-mono tabular-nums inline-flex items-center gap-1">
                              {formatTimeShort(m.createdAt)}
                              {!isCustomer &&
                                (m.status === 'read' ? (
                                  <CheckCheck className="w-3 h-3 text-emerald-500" />
                                ) : (
                                  <Check className="w-3 h-3" />
                                ))}
                            </span>
                          </div>

                          <p className="whitespace-pre-wrap leading-relaxed">{m.body}</p>

                          {m.attachments.length > 0 && (
                            <div className="space-y-1 pt-1">
                              {m.attachments.map((att) => (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() => void downloadAuthenticatedAttachment(att)}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] cursor-pointer ${
                                    isCustomer || m.senderType === 'ai'
                                      ? 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
                                      : 'bg-slate-800 border-slate-700 text-white hover:bg-slate-700'
                                  }`}
                                >
                                  <Download className="w-3 h-3" />
                                  {att.fileName} ({Math.ceil(att.sizeBytes / 1024)} KB)
                                </button>
                              ))}
                            </div>
                          )}

                          {!m.deleted && (
                            <div className="flex items-center justify-end gap-2 pt-0.5 text-[10px] opacity-70">
                              <button
                                type="button"
                                onClick={() => void handleReportMessage(m.id)}
                                className="hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                              >
                                <Flag className="w-2.5 h-2.5" />
                                {m.reported ? 'Reported' : 'Report'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteMessage(m.id)}
                                className="hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                              >
                                <Trash2 className="w-2.5 h-2.5" />
                                Delete
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Composer */}
              <form onSubmit={handleSendMessage} className="p-3.5 border-t border-slate-200 bg-white space-y-2">
                {pendingAttachments.length > 0 && (
                  <div className="flex flex-wrap gap-2 text-xs">
                    {pendingAttachments.map((att) => (
                      <span
                        key={att.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 border border-slate-200 rounded text-slate-700"
                      >
                        <FileText className="w-3 h-3" />
                        {att.fileName}
                        <button
                          type="button"
                          onClick={() =>
                            setPendingAttachments((prev) => prev.filter((x) => x.id !== att.id))
                          }
                          className="text-rose-600 font-bold ml-1 cursor-pointer"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".png,.jpg,.jpeg,.webp,.pdf,.txt,.csv"
                    onChange={handleUploadFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    title="Attach image or PDF/TXT document (max 2 MB)"
                    className="p-2 text-slate-600 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    <Paperclip className="w-4 h-4" />
                  </button>
                  <input
                    type="text"
                    value={composerText}
                    onChange={(e) => handleComposerChange(e.target.value)}
                    placeholder={
                      selectedConv.blocked
                        ? 'Customer is blocked'
                        : 'Write a 1-to-1 reply (press Enter to send)...'
                    }
                    disabled={selectedConv.blocked}
                    className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                  <button
                    type="submit"
                    disabled={sending || selectedConv.blocked || (!composerText.trim() && pendingAttachments.length === 0)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sending ? 'Sending...' : 'Send'}
                  </button>
                </div>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
};

export const AiConversationsView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ profile }) => {
  const [snapshot, setSnapshot] = useState<SelfHostedChatSnapshot | null>(null);
  const [filter, setFilter] = useState<'all' | 'escalated' | 'qualified'>('all');
  const [msg, setMsg] = useState<string | null>(null);

  const loadSnapshot = useCallback(async () => {
    const snap = await authedFetch<SelfHostedChatSnapshot>('/api/chat/snapshot');
    setSnapshot(snap);
  }, []);

  useEffect(() => {
    void loadSnapshot().catch(() => {});
  }, [loadSnapshot]);

  const rows = (snapshot?.conversations ?? []).filter((c) => {
    if (filter === 'escalated') return c.humanEscalated;
    if (filter === 'qualified') return c.leadQualificationScore >= 60;
    return true;
  });

  const toggleEscalation = async (c: SelfHostedConversation) => {
    await authedFetch(`/api/chat/conversations/${encodeURIComponent(c.id)}/control`, {
      method: 'POST',
      body: JSON.stringify({
        humanEscalated: !c.humanEscalated,
        aiEnabled: c.humanEscalated,
      }),
    });
    setMsg(`Updated AI handling for ${c.customerName}.`);
    await loadSnapshot();
  };

  const syncToCrmLead = async (c: SelfHostedConversation) => {
    await createRecord('leads', {
      ownerId: profile.uid,
      assignedTo: profile.email,
      businessName: clampString(c.businessName || c.customerName, 180),
      category: 'Other small and medium businesses',
      city: clampString(c.city || 'India', 100),
      state: 'Other India',
      phone: clampOptString(c.customerPhone, 40),
      source: 'HackifyPro AI Conversations',
      opportunityScore: c.leadQualificationScore || 65,
      aiSummary: clampOptString(c.crmSummary, 1200),
      interestedService: clampOptString(c.recommendedService, 180),
      permissionStatus: c.optedOut ? 'Opted out' : 'Opted in',
      contactEligibility: c.optedOut ? 'OPTED OUT' : 'CUSTOMER INITIATED',
      status: c.leadStatus || 'Qualified',
      dealValueInr: 0,
      preferredLanguage: c.detectedLanguage || 'English',
      archived: false,
    });
    setMsg(`Created CRM Lead for ${c.customerName}.`);
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-indigo-600" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                Autonomous AI Conversations &amp; Qualification Monitor ({rows.length})
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Tracks intent detection, regional language matching (Hindi, English, Marathi, Hinglish), HackifyPro service recommendations, and human escalations.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            {(['all', 'qualified', 'escalated'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`px-3 py-1.5 rounded-lg border cursor-pointer capitalize ${
                  filter === f
                    ? 'bg-slate-900 text-white border-slate-900 font-semibold'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        {msg && <p className="text-xs font-medium text-emerald-700">{msg}</p>}

        {rows.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center">
            No AI conversation records match this filter yet.
          </p>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Customer &amp; Language</th>
                  <th className="py-2.5 px-4 font-semibold">Intent &amp; Service Offer</th>
                  <th className="py-2.5 px-4 font-semibold">CRM Summary</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Score</th>
                  <th className="py-2.5 px-4 font-semibold text-right">AI Turns</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">{c.customerName}</p>
                      <p className="text-slate-500">
                        {c.detectedLanguage} · {c.humanEscalated ? 'Escalated' : c.aiEnabled ? 'AI Active' : 'Manual'}
                      </p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">{c.detectedIntent}</p>
                      <p className="text-slate-600">
                        {c.recommendedService || 'Discovery in progress'}
                        {c.recommendedOffer ? ` · ${c.recommendedOffer}` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-4 max-w-xs text-slate-600">
                      {c.crmSummary || c.lastMessagePreview}
                      {c.escalationReason && (
                        <p className="text-amber-700 font-medium mt-0.5">Escalation: {c.escalationReason}</p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {c.leadQualificationScore}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {c.aiRepliesCount} / {snapshot?.controls.maxAiRepliesPerConversation ?? 8}
                    </td>
                    <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void toggleEscalation(c)}
                        className="px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        {c.humanEscalated ? 'Resume AI' : 'Escalate'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void syncToCrmLead(c)}
                        className="px-2.5 py-1 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 cursor-pointer"
                      >
                        Save Lead
                      </button>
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

export const AutomationBuilderView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ profile }) => {
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [controls, setControls] = useState<AdminMessagingControls | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [trigger, setTrigger] = useState<AutomationTriggerType>('incoming_message');
  const [conditionKeyword, setConditionKeyword] = useState('');
  const [conditionIntent, setConditionIntent] = useState('');
  const [autoAiReply, setAutoAiReply] = useState(true);
  const [updateLeadStatus, setUpdateLeadStatus] = useState<LeadStatus | ''>('Qualified');
  const [createFollowUpDays, setCreateFollowUpDays] = useState('1');
  const [notifyTeam, setNotifyTeam] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadRules = useCallback(async () => {
    try {
      const [autoRes, ctrlRes] = await Promise.all([
        authedFetch<{ ok: boolean; automations: AutomationRule[] }>('/api/chat/automations'),
        authedFetch<{ ok: boolean; controls: AdminMessagingControls }>('/api/chat/admin-controls'),
      ]);
      setRules(autoRes.automations);
      setControls(ctrlRes.controls);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load automation rules.');
    }
  }, []);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMsg(null);
    try {
      await authedFetch('/api/chat/automations', {
        method: 'POST',
        body: JSON.stringify({
          name,
          description,
          trigger,
          conditionKeyword: conditionKeyword.trim() || undefined,
          conditionIntent: conditionIntent.trim() || undefined,
          enabled: true,
          actions: {
            autoAiReply,
            updateLeadStatus: updateLeadStatus || undefined,
            createFollowUpDays: Number(createFollowUpDays) || undefined,
            notifyTeam,
            escalateOnLowConfidence: true,
          },
        }),
      });
      await createRecord('auditLogs', {
        ownerId: profile.uid,
        actorEmail: profile.email,
        action: 'Automation Rule Created',
        targetCollection: 'automations',
        details: `Created rule "${name}" on trigger ${trigger}`,
        severity: 'info',
      });
      setName('');
      setDescription('');
      setConditionKeyword('');
      setConditionIntent('');
      setMsg('Automation rule saved.');
      await loadRules();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save automation rule.');
    }
  };

  const handleToggleRule = async (rule: AutomationRule) => {
    await authedFetch('/api/chat/automations', {
      method: 'POST',
      body: JSON.stringify({
        ...rule,
        enabled: !rule.enabled,
      }),
    });
    await loadRules();
  };

  const handleDeleteRule = async (ruleId: string) => {
    await authedFetch(`/api/chat/automations/${encodeURIComponent(ruleId)}`, {
      method: 'DELETE',
    });
    await loadRules();
  };

  const handleQuickControlsSave = async (patch: Partial<AdminMessagingControls>) => {
    const res = await authedFetch<{ ok: boolean; controls: AdminMessagingControls }>(
      '/api/chat/admin-controls',
      {
        method: 'POST',
        body: JSON.stringify(patch),
      }
    );
    setControls(res.controls);
    setMsg('Admin automation controls updated.');
  };

  return (
    <div className="space-y-6">
      {/* Admin Master Switches */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Workflow className="w-4 h-4 text-indigo-600" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Automation Engine &amp; Guardrail Controls
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() =>
                void handleQuickControlsSave({ globalAiEnabled: !(controls?.globalAiEnabled ?? true) })
              }
              className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                controls?.globalAiEnabled
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-slate-200 text-slate-800 hover:bg-slate-300'
              }`}
            >
              Global AI: {controls?.globalAiEnabled ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={() =>
                void handleQuickControlsSave({
                  mode: controls?.mode === 'automatic' ? 'manual' : 'automatic',
                })
              }
              className="px-3 py-1.5 rounded-lg font-semibold bg-slate-100 text-slate-800 hover:bg-slate-200 cursor-pointer"
            >
              Mode: {controls?.mode === 'manual' ? 'Manual Approval' : 'Automatic AI'}
            </button>
            <button
              type="button"
              onClick={() =>
                void handleQuickControlsSave({ emergencyStop: !(controls?.emergencyStop ?? false) })
              }
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                controls?.emergencyStop
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-rose-600 text-white hover:bg-rose-700'
              }`}
            >
              <OctagonAlert className="w-3.5 h-3.5" />
              {controls?.emergencyStop ? 'Clear Emergency STOP' : 'Emergency STOP'}
            </button>
          </div>
        </div>
        <p className="text-xs text-slate-600">
          Every workflow below enforces duplicate-event idempotency, exponential-backoff retries, allowed business hours, max AI replies per conversation, and instant human escalation.
        </p>
      </section>

      {/* Create Automation Rule */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h3 className="font-display text-base font-semibold text-slate-900">
          Create Automation Rule
        </h3>
        <form onSubmit={handleSaveRule} className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Rule Name (e.g., E-commerce Pricing Auto-Qualify)"
            className="px-3 py-2 border border-slate-300 rounded-lg"
          />
          <select
            value={trigger}
            onChange={(e) => setTrigger(e.target.value as AutomationTriggerType)}
            className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
          >
            <option value="incoming_message">Trigger: Incoming Chat Message</option>
            <option value="intent_detected">Trigger: Intent Detected</option>
            <option value="escalation_triggered">Trigger: Human Escalation</option>
            <option value="opt_out_keyword">Trigger: Opt-Out Keyword</option>
            <option value="follow_up_due">Trigger: Follow-up Due</option>
          </select>
          <select
            value={updateLeadStatus}
            onChange={(e) => setUpdateLeadStatus(e.target.value as LeadStatus | '')}
            className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
          >
            <option value="">Keep Lead Status Unchanged</option>
            {LEAD_PIPELINE_STAGES.map((st) => (
              <option key={st} value={st}>
                Update Lead Status → {st}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={conditionKeyword}
            onChange={(e) => setConditionKeyword(e.target.value)}
            placeholder="Optional keywords (pipe-separated: website|app|price)"
            className="px-3 py-2 border border-slate-300 rounded-lg"
          />
          <input
            type="text"
            value={conditionIntent}
            onChange={(e) => setConditionIntent(e.target.value)}
            placeholder="Optional intent match (e.g., Need quotation)"
            className="px-3 py-2 border border-slate-300 rounded-lg"
          />
          <input
            type="number"
            min="0"
            max="30"
            value={createFollowUpDays}
            onChange={(e) => setCreateFollowUpDays(e.target.value)}
            placeholder="Follow-up days (0 = none)"
            className="px-3 py-2 border border-slate-300 rounded-lg font-mono"
          />
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Description of workflow actions..."
            className="sm:col-span-3 px-3 py-2 border border-slate-300 rounded-lg"
          />
          <div className="sm:col-span-3 flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoAiReply}
                onChange={(e) => setAutoAiReply(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300"
              />
              <span>Auto-send AI reply</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyTeam}
                onChange={(e) => setNotifyTeam(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300"
              />
              <span>Create team notification</span>
            </label>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer"
            >
              Save Automation Rule
            </button>
          </div>
        </form>
        {error && <p className="text-xs text-rose-700">{error}</p>}
        {msg && <p className="text-xs text-emerald-700">{msg}</p>}
      </section>

      {/* Active Rules Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Configured Workflows ({rules.length})
          </h3>
        </div>
        <div className="divide-y divide-slate-100">
          {rules.map((r) => (
            <div key={r.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-1 max-w-2xl">
                <p className="font-semibold text-slate-900">
                  {r.name} · <span className="font-mono text-indigo-700">{r.trigger}</span>
                </p>
                <p className="text-slate-600">{r.description}</p>
                <p className="font-mono text-[11px] text-slate-500">
                  Executions: {r.executionCount} · Retries: {r.retryCount}
                  {r.actions.updateLeadStatus ? ` · Stage → ${r.actions.updateLeadStatus}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleToggleRule(r)}
                  className={`px-3 py-1 rounded border font-semibold cursor-pointer ${
                    r.enabled
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}
                >
                  {r.enabled ? 'Enabled' : 'Disabled'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteRule(r.id)}
                  className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                  aria-label={`Delete rule ${r.name}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
