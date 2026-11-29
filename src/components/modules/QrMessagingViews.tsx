import React, { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Flag,
  OctagonAlert,
  Paperclip,
  QrCode,
  RefreshCw,
  Send,
  Shield,
  ShieldOff,
  Smartphone,
  Sparkles,
  Trash2,
  Unplug,
} from 'lucide-react';
import { createRecord, updateRecord } from '../../firebase';
import { authedFetch } from '../../lib/api';
import {
  findSuppressedMatch,
  mapPermissionToEligibility,
} from '../../lib/consent';
import { normalizeIndianPhone } from '../../lib/dedup';
import {
  getWebsiteDisplayLabel,
  sortLeadsWebsiteFirst,
} from '../../lib/scoring';
import {
  RESPONSE_STYLES,
  SUPPORTED_LANGUAGES,
} from '../../lib/salesBrain';
import { clampOptString, clampString } from '../../lib/validation';
import {
  LEAD_PIPELINE_STAGES,
  type ContactEligibility,
  type LeadStatus,
  type ParsedWhatsAppTurn,
  type QrMessagingOverview,
  type QrPairedDevice,
  type SelfHostedConversation,
  type SelfHostedMessage,
  type UserProfile,
} from '../../lib/types';
import type { WorkspaceData } from '../../hooks/useWorkspaceData';
import { buildKbContext, buildServicesContext } from './SalesBrainAndWhatsAppViews';

function formatShortTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function buildClientWaMeUrl(phone: string, message: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 10 || !message.trim()) return null;
  const normalized = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message.trim().slice(0, 3500))}`;
}

export const MessagingConnectionsView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ profile }) => {
  const [overview, setOverview] = useState<QrMessagingOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deviceLabel, setDeviceLabel] = useState('Sales Mobile Companion');
  const [generating, setGenerating] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [pairUrl, setPairUrl] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [busyDeviceId, setBusyDeviceId] = useState<string | null>(null);
  const [eventsPage, setEventsPage] = useState(1);

  const loadOverview = useCallback(async () => {
    setError(null);
    try {
      const res = await authedFetch<QrMessagingOverview>('/api/qr-messaging/overview');
      setOverview(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load messaging connections.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!expiresAt) {
      setSecondsLeft(0);
      return;
    }
    const tick = () => {
      const diff = Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
      setSecondsLeft(diff);
      if (diff === 0) {
        setQrDataUrl(null);
        setPairUrl(null);
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  const handleGenerateQr = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setError(null);
    try {
      const res = await authedFetch<{
        ok: boolean;
        tokenId: string;
        pairUrl: string;
        expiresAt: string;
        ttlSeconds: number;
      }>('/api/qr-messaging/pair-token', {
        method: 'POST',
        body: JSON.stringify({ deviceLabel }),
      });

      const dataUrl = await QRCode.toDataURL(res.pairUrl, {
        width: 240,
        margin: 2,
        color: { dark: '#0f172a', light: '#ffffff' },
      });

      setQrDataUrl(dataUrl);
      setPairUrl(res.pairUrl);
      setExpiresAt(res.expiresAt);

      await createRecord('auditLogs', {
        ownerId: profile.uid,
        actorEmail: profile.email,
        action: 'QR Pairing Code Generated',
        targetCollection: 'qrMessaging',
        details: `Issued single-use pairing code (${res.tokenId}) for HackifyPro Messaging Client "${deviceLabel}"`,
        severity: 'info',
      });
      await loadOverview();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to generate QR pairing code.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDisconnect = async (device: QrPairedDevice) => {
    setBusyDeviceId(device.id);
    setError(null);
    try {
      await authedFetch(`/api/qr-messaging/devices/${encodeURIComponent(device.id)}/disconnect`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await createRecord('auditLogs', {
        ownerId: profile.uid,
        actorEmail: profile.email,
        action: 'QR Device Disconnected',
        targetCollection: 'qrMessaging',
        details: `Disconnected HackifyPro Messaging Client "${device.deviceName}" (${device.id})`,
        severity: 'warning',
      });
      await loadOverview();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Disconnect failed.');
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleRevoke = async (device: QrPairedDevice) => {
    setBusyDeviceId(device.id);
    setError(null);
    try {
      await authedFetch(`/api/qr-messaging/devices/${encodeURIComponent(device.id)}/revoke`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await createRecord('auditLogs', {
        ownerId: profile.uid,
        actorEmail: profile.email,
        action: 'QR Device Revoked',
        targetCollection: 'qrMessaging',
        details: `Revoked & wiped credentials for "${device.deviceName}" (${device.id})`,
        severity: 'critical',
      });
      await loadOverview();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Revocation failed.');
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleRemoveDevice = async (device: QrPairedDevice) => {
    setBusyDeviceId(device.id);
    setError(null);
    try {
      await authedFetch(`/api/qr-messaging/devices/${encodeURIComponent(device.id)}`, {
        method: 'DELETE',
      });
      await createRecord('auditLogs', {
        ownerId: profile.uid,
        actorEmail: profile.email,
        action: 'QR Device Removed',
        targetCollection: 'qrMessaging',
        details: `Removed device "${device.deviceName}" (${device.id})`,
        severity: 'warning',
      });
      await loadOverview();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Device removal failed.');
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleToggleEmergencyStop = async () => {
    if (!overview) return;
    setError(null);
    const nextEnabled = !overview.emergencyDisabled;
    try {
      await authedFetch('/api/qr-messaging/emergency-stop', {
        method: 'POST',
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      await createRecord('auditLogs', {
        ownerId: profile.uid,
        actorEmail: profile.email,
        action: nextEnabled ? 'Emergency Automation Disabled' : 'Emergency Automation Restored',
        targetCollection: 'qrMessaging',
        details: nextEnabled
          ? 'Admin activated Emergency Automation Disable Switch across QR clients and WhatsApp automation.'
          : 'Admin cleared Emergency Automation Disable Switch.',
        severity: nextEnabled ? 'critical' : 'info',
      });
      await loadOverview();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to toggle emergency stop.');
    }
  };

  const eventsPerPage = 8;
  const totalEvents = overview?.securityEvents.length ?? 0;
  const totalEventPages = Math.max(1, Math.ceil(totalEvents / eventsPerPage));
  const visibleEvents = (overview?.securityEvents ?? []).slice(
    (eventsPage - 1) * eventsPerPage,
    eventsPage * eventsPerPage
  );

  return (
    <div className="space-y-6">
      {/* Compliance Disclosure & Emergency Automation Control */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-3xl">
            <div className="flex items-center gap-2">
              <QrCode className="w-4 h-4 text-indigo-600 shrink-0" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                Self-Hosted HackifyPro Messaging Connections (QR Device Pairing)
              </h2>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              This workspace pairs your mobile device strictly to <strong>HackifyPro&apos;s own self-hosted messaging client</strong> using short-lived, single-use SHA-256 hashed tokens and AES-256-GCM encrypted session envelopes. Scanning this QR code does <strong>not</strong> impersonate WhatsApp Web or grant unauthorized access to automate any personal WhatsApp account.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => void handleToggleEmergencyStop()}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer ${
                overview?.emergencyDisabled
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-rose-600 text-white hover:bg-rose-700'
              }`}
            >
              <OctagonAlert className="w-3.5 h-3.5" />
              {overview?.emergencyDisabled ? 'Clear Emergency Disable' : 'Emergency Automation Disable'}
            </button>
          </div>
        </div>

        {overview?.emergencyDisabled && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
            <ShieldOff className="w-4 h-4 shrink-0" />
            <span>
              <strong>Emergency Automation Disable Switch is ACTIVE.</strong> New QR pairings, paired device sessions, and automated Meta Cloud sends are halted until an Admin clears this switch.
            </span>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs pt-1">
          <div className="border border-slate-200 rounded-lg p-4">
            <p className="text-slate-500">Connected Self-Hosted Clients</p>
            <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1">
              {overview?.activeConnectedDevicesCount ?? 0}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-4">
            <p className="text-slate-500">Active Single-Use QR Tokens</p>
            <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1">
              {overview?.activePairingTokensCount ?? 0}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-4">
            <p className="text-slate-500">Official Meta WhatsApp Adapter</p>
            <p
              className={`text-sm font-semibold mt-1.5 ${
                overview?.officialAdapter.sendEnabled ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {overview?.officialAdapter.configured
                ? overview.officialAdapter.sendEnabled
                  ? 'CONNECTED · Cloud API Ready'
                  : 'PAUSED (Emergency Stop)'
                : 'NOT CONFIGURED · Manual wa.me Companion Active'}
            </p>
          </div>
        </div>
      </section>

      {/* QR Pairing Code Generator + Official Adapter Separation */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Pair New HackifyPro Mobile Messaging Client
          </h3>
          <p className="text-xs text-slate-500">
            Generates a single-use pairing QR code valid for 5 minutes. Tokens are hashed with SHA-256 on the server and never stored in plaintext.
          </p>

          <form onSubmit={handleGenerateQr} className="flex flex-wrap gap-3">
            <input
              type="text"
              value={deviceLabel}
              onChange={(e) => setDeviceLabel(e.target.value)}
              placeholder="Device label (e.g., Founder Pixel 8)"
              maxLength={80}
              className="flex-1 min-w-48 px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            />
            <button
              type="submit"
              disabled={generating || Boolean(overview?.emergencyDisabled)}
              className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              {generating ? 'Generating QR...' : 'Generate Single-Use QR'}
            </button>
          </form>

          {qrDataUrl && pairUrl ? (
            <div className="border border-slate-200 rounded-xl p-5 bg-slate-50 flex flex-col sm:flex-row items-center gap-5">
              <img
                src={qrDataUrl}
                alt="HackifyPro Self-Hosted Messaging Client Pairing QR Code"
                className="w-44 h-44 rounded-lg border border-slate-200 bg-white p-2 shrink-0"
              />
              <div className="space-y-2.5 text-xs min-w-0 flex-1">
                <p className="font-semibold text-slate-900">
                  Scan with Mobile Camera or QR Scanner
                </p>
                <p className="text-slate-600">
                  Service: <strong className="text-slate-900">HackifyPro Self-Hosted Messaging Client</strong>
                </p>
                <p className="font-mono tabular-nums text-indigo-700 font-semibold">
                  Expires in {Math.floor(secondsLeft / 60)}m {String(secondsLeft % 60).padStart(2, '0')}s · Single-Use
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(pairUrl);
                      setCopiedUrl(true);
                      setTimeout(() => setCopiedUrl(false), 1800);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                  >
                    {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedUrl ? 'Copied Pairing Link' : 'Copy Pairing Link'}
                  </button>
                  <a
                    href={pairUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open Pairing Screen
                  </a>
                </div>
              </div>
            </div>
          ) : (
            <div className="border border-dashed border-slate-300 rounded-xl p-6 text-center text-xs text-slate-500">
              Click &ldquo;Generate Single-Use QR&rdquo; to display a pairing code for your mobile device.
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-indigo-600" />
            <h3 className="font-display text-base font-semibold text-slate-900">
              Official Integration Adapter Boundary
            </h3>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Automated outgoing WhatsApp delivery is strictly isolated inside <code className="font-mono text-slate-800">OfficialWhatsAppAdapter</code> and remains <strong>disabled</strong> unless official Meta Cloud API credentials are present in server environment variables.
          </p>
          <div className="border border-slate-200 rounded-lg p-4 space-y-2 text-xs bg-slate-50">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600">Webhook Endpoint</span>
              <code className="font-mono text-slate-900">{overview?.officialAdapter.webhookPath || '/api/webhooks/whatsapp'}</code>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600">Automated Meta Send Gate</span>
              <span className={`font-semibold ${overview?.officialAdapter.sendEnabled ? 'text-emerald-700' : 'text-amber-700'}`}>
                {overview?.officialAdapter.sendEnabled ? 'ENABLED (Authorized Credentials Present)' : 'DISABLED (Safe Default)'}
              </span>
            </div>
            {overview && overview.officialAdapter.missingVars.length > 0 && (
              <p className="text-slate-500 pt-1">
                Missing official Meta env vars: <span className="font-mono text-slate-700">{overview.officialAdapter.missingVars.join(', ')}</span>
              </p>
            )}
          </div>
        </section>
      </div>

      {/* Connected Devices Management Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Paired HackifyPro Messaging Devices ({overview?.devices.length ?? 0})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Admin-only controls to disconnect or permanently revoke individual device credentials.
            </p>
          </div>
        </div>

        {loading ? (
          <p className="p-6 text-sm text-slate-500 text-center">Loading device connections...</p>
        ) : !overview || overview.devices.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">
            No self-hosted messaging devices paired yet. Generate a single-use QR code above to connect a client.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4 font-semibold">Device</th>
                  <th className="py-3 px-4 font-semibold">Service Binding</th>
                  <th className="py-3 px-4 font-semibold">Paired By</th>
                  <th className="py-3 px-4 font-semibold">Status &amp; Token</th>
                  <th className="py-3 px-4 font-semibold">Last Seen</th>
                  <th className="py-3 px-4 font-semibold text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {overview.devices.map((dev) => (
                  <tr key={dev.id}>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">{dev.deviceName}</p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {dev.id} · {dev.clientPlatform}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-slate-700">{dev.serviceBinding}</td>
                    <td className="py-3 px-4 text-slate-600">{dev.pairedByEmail}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`font-semibold ${
                          dev.status === 'connected'
                            ? 'text-emerald-700'
                            : dev.status === 'disconnected'
                            ? 'text-amber-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {dev.status.toUpperCase()}
                      </span>
                      {dev.tokenVersion && (
                        <p className="font-mono text-[10px] text-slate-500">
                          Token v{dev.tokenVersion}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600">
                      {formatShortTime(dev.lastSeenAt)}
                    </td>
                    <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                      {dev.status === 'connected' && (
                        <button
                          type="button"
                          disabled={busyDeviceId === dev.id}
                          onClick={() => void handleDisconnect(dev)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
                        >
                          <Unplug className="w-3 h-3" />
                          Disconnect
                        </button>
                      )}
                      {dev.status !== 'revoked' && (
                        <button
                          type="button"
                          disabled={busyDeviceId === dev.id}
                          onClick={() => void handleRevoke(dev)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                        >
                          <ShieldOff className="w-3 h-3" />
                          Revoke
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyDeviceId === dev.id}
                        onClick={() => void handleRemoveDevice(dev)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* QR Connection Security Events with Pagination */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Connection &amp; Token Security Events ({totalEvents})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Tracks QR token issuance, replay rejections, device disconnects, revocations, and emergency stops.
            </p>
          </div>
          {totalEventPages > 1 && (
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                disabled={eventsPage <= 1}
                onClick={() => setEventsPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <span className="font-mono tabular-nums text-slate-600">
                {eventsPage} / {totalEventPages}
              </span>
              <button
                type="button"
                disabled={eventsPage >= totalEventPages}
                onClick={() => setEventsPage((p) => Math.min(totalEventPages, p + 1))}
                className="px-2.5 py-1 border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          )}
        </div>
        {visibleEvents.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">No connection security events recorded yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {visibleEvents.map((ev) => (
              <div key={ev.id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-semibold text-slate-900">
                    {ev.eventType} · <span className="font-normal text-slate-700">{ev.summary}</span>
                  </p>
                  <p className="text-slate-500">Actor: {ev.actorEmail}</p>
                </div>
                <span className="font-mono tabular-nums text-slate-500">
                  {formatShortTime(ev.timestamp)} · {ev.severity}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

export const WhatsAppCompanionView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const sortedLeads = useMemo(() => sortLeadsWebsiteFirst(data.leads), [data.leads]);
  const [selectedLeadId, setSelectedLeadId] = useState('');
  const selectedLead = sortedLeads.find((l) => l.id === selectedLeadId);

  const [customerName, setCustomerName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [phone, setPhone] = useState('');
  const [leadSource, setLeadSource] = useState('WhatsApp Companion (Manual)');
  const [consentChoice, setConsentChoice] = useState<'Opted in' | 'Pending' | 'Opted out'>('Pending');

  const [language, setLanguage] = useState(profile.preferredLanguage || 'Hinglish (Roman Hindi)');
  const [style, setStyle] = useState('Friendly');
  const [pastedConversation, setPastedConversation] = useState('');

  const [replyDraft, setReplyDraft] = useState('');
  const [humanApproved, setHumanApproved] = useState(false);
  const [detectedIntent, setDetectedIntent] = useState('');
  const [requirements, setRequirements] = useState('');
  const [aiSummary, setAiSummary] = useState('');
  const [recommendedStatus, setRecommendedStatus] = useState<LeadStatus>('Engaged');
  const [followUpDate, setFollowUpDate] = useState(() => {
    const d = new Date(Date.now() + 2 * 86400000);
    return d.toISOString().slice(0, 10);
  });
  const [followUpReason, setFollowUpReason] = useState('Follow up after manual WhatsApp conversation');
  const [parsedTurns, setParsedTurns] = useState<ParsedWhatsAppTurn[]>([]);
  const [optOutTriggered, setOptOutTriggered] = useState(false);

  const [analyzing, setAnalyzing] = useState(false);
  const [savingCrm, setSavingCrm] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedLead) return;
    setBusinessName(selectedLead.businessName);
    setPhone(selectedLead.phone || '');
    setLeadSource(selectedLead.source || selectedLead.sourceAttribution || 'CRM Lead');
    setConsentChoice(
      selectedLead.permissionStatus === 'Opted in'
        ? 'Opted in'
        : selectedLead.permissionStatus === 'Opted out' || selectedLead.permissionStatus === 'Do not contact'
        ? 'Opted out'
        : 'Pending'
    );
    setHumanApproved(false);
  }, [selectedLead]);

  const suppressionMatch = useMemo(
    () =>
      findSuppressedMatch(
        {
          businessName: businessName || selectedLead?.businessName || '',
          city: selectedLead?.city || 'India',
          phone,
          website: selectedLead?.website,
        },
        data.suppressionList
      ),
    [businessName, phone, selectedLead, data.suppressionList]
  );

  const effectiveEligibility: ContactEligibility = useMemo(() => {
    if (suppressionMatch || optOutTriggered || consentChoice === 'Opted out') return 'OPTED OUT';
    if (selectedLead) {
      return mapPermissionToEligibility(selectedLead.permissionStatus, selectedLead.contactEligibility);
    }
    return consentChoice === 'Opted in' ? 'CONSENT VERIFIED' : 'CONTACT PERMISSION UNKNOWN';
  }, [suppressionMatch, optOutTriggered, consentChoice, selectedLead]);

  const activeProviderCfg = data.aiConfigs[0];

  const handleAnalyzeAndDraft = async () => {
    setAnalyzing(true);
    setError(null);
    setStatusMsg(null);
    setHumanApproved(false);
    try {
      const bizContext = selectedLead
        ? [
            `Business Name: ${selectedLead.businessName}`,
            `Category: ${selectedLead.category}`,
            `Location: ${selectedLead.city}, ${selectedLead.state}`,
            `Website: ${selectedLead.website || 'None listed'} (${getWebsiteDisplayLabel(selectedLead.websiteStatus)})`,
            `Research Evidence: ${selectedLead.researchEvidence || 'Manual companion workflow'}`,
          ].join('\n')
        : `Business Name: ${businessName || 'Prospect Business'}\nContact Name: ${customerName || 'Owner'}\nLead Source: ${leadSource}`;

      const res = await authedFetch<{
        replyDraft: string;
        detectedIntent: string;
        detectedLanguage: string;
        customerRequirements: string;
        qualificationSummary: string;
        recommendedLeadStatus: string;
        suggestedFollowUpDays: number;
        followUpReason: string;
        optOutTriggered: boolean;
        parsedTurns: ParsedWhatsAppTurn[];
        providerUsed: string;
        modelUsed: string;
      }>('/api/ai/whatsapp-companion', {
        method: 'POST',
        body: JSON.stringify({
          pastedConversation,
          language,
          style,
          businessContext: bizContext,
          phone,
          eligibility: effectiveEligibility,
          approvedServicesContext: buildServicesContext(data),
          knowledgeBaseContext: buildKbContext(data),
          provider: activeProviderCfg?.provider || 'Gemini',
          model: activeProviderCfg?.model || 'gemini-4-hydrogen',
        }),
      });

      setReplyDraft(res.replyDraft);
      setDetectedIntent(res.detectedIntent);
      setRequirements(res.customerRequirements);
      setAiSummary(res.qualificationSummary);
      setParsedTurns(res.parsedTurns || []);
      setOptOutTriggered(res.optOutTriggered);
      if (LEAD_PIPELINE_STAGES.includes(res.recommendedLeadStatus as LeadStatus)) {
        setRecommendedStatus(res.recommendedLeadStatus as LeadStatus);
      }
      if (res.suggestedFollowUpDays > 0) {
        const nextDate = new Date(Date.now() + res.suggestedFollowUpDays * 86400000);
        setFollowUpDate(nextDate.toISOString().slice(0, 10));
      }
      if (res.followUpReason) setFollowUpReason(res.followUpReason);
      if (res.optOutTriggered) setConsentChoice('Opted out');

      await createRecord('aiUsage', {
        ownerId: profile.uid,
        provider: res.providerUsed,
        model: res.modelUsed,
        feature: 'WhatsApp Companion Copilot',
        estimatedCostUsd: 0.0006,
        status: 'success',
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'AI analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const waMeHref = useMemo(() => {
    if (effectiveEligibility === 'OPTED OUT' || effectiveEligibility === 'DO NOT CONTACT') return null;
    if (!humanApproved) return null;
    return buildClientWaMeUrl(phone, replyDraft);
  }, [effectiveEligibility, humanApproved, phone, replyDraft]);

  const handleCopyReply = async () => {
    if (!replyDraft.trim()) return;
    await navigator.clipboard.writeText(replyDraft);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleSaveToCrm = async () => {
    if (!businessName.trim()) {
      setError('Business Name is required before saving to CRM.');
      return;
    }
    setSavingCrm(true);
    setError(null);
    setStatusMsg(null);
    try {
      const nowIso = new Date().toISOString();
      const normPhone = normalizeIndianPhone(phone);
      const permissionStatus =
        consentChoice === 'Opted out' || optOutTriggered
          ? 'Opted out'
          : consentChoice === 'Opted in'
          ? 'Opted in'
          : 'Permission pending';

      let targetLeadId = selectedLead?.id;
      if (targetLeadId) {
        await updateRecord('leads', targetLeadId, {
          phone: clampOptString(phone, 40),
          aiSummary: clampOptString(aiSummary || requirements, 1200),
          notes: clampOptString(
            `${selectedLead?.notes ? `${selectedLead.notes}\n` : ''}Requirements: ${requirements || 'N/A'}`,
            2000
          ),
          status: optOutTriggered ? 'Do Not Contact' : recommendedStatus,
          permissionStatus,
          contactEligibility: optOutTriggered
            ? 'OPTED OUT'
            : consentChoice === 'Opted in'
            ? 'CONSENT VERIFIED'
            : 'CONTACT PERMISSION UNKNOWN',
          lastContactDate: nowIso.slice(0, 10),
          nextFollowUp: optOutTriggered ? undefined : followUpDate,
          preferredLanguage: language,
        });
      } else {
        targetLeadId = await createRecord('leads', {
          ownerId: profile.uid,
          assignedTo: profile.email,
          businessName: clampString(businessName, 180),
          category: 'Other small and medium businesses',
          city: 'India',
          state: 'Other India',
          phone: clampOptString(phone, 40),
          source: clampString(leadSource, 120),
          opportunityScore: 60,
          aiSummary: clampOptString(aiSummary || requirements, 1200),
          notes: clampOptString(`Contact: ${customerName || 'N/A'} | Requirements: ${requirements || 'N/A'}`, 2000),
          permissionStatus,
          contactEligibility: optOutTriggered
            ? 'OPTED OUT'
            : consentChoice === 'Opted in'
            ? 'CONSENT VERIFIED'
            : 'CONTACT PERMISSION UNKNOWN',
          status: optOutTriggered ? 'Do Not Contact' : recommendedStatus,
          dealValueInr: 0,
          lastContactDate: nowIso.slice(0, 10),
          nextFollowUp: optOutTriggered ? undefined : followUpDate,
          preferredLanguage: language,
          archived: false,
        });
      }

      // Create or update Customer record
      await createRecord('customers', {
        ownerId: profile.uid,
        leadId: targetLeadId,
        businessName: clampString(businessName, 180),
        contactName: clampOptString(customerName, 120),
        phone: clampOptString(phone, 40),
        consentStatus: consentChoice,
        preferredLanguage: language,
        totalContractValueInr: 0,
      });

      await createRecord('conversations', {
        ownerId: profile.uid,
        leadId: targetLeadId,
        businessName: clampString(businessName, 180),
        channel: 'WhatsApp Manual',
        language,
        stage: recommendedStatus,
        lastCustomerMessage: clampOptString(pastedConversation, 1200),
        lastSuggestedReply: clampOptString(replyDraft, 1500),
        detectedIntent: clampOptString(detectedIntent, 120),
        markedAsSent: Boolean(humanApproved && waMeHref),
      });

      if (replyDraft.trim()) {
        await createRecord('messageDrafts', {
          ownerId: profile.uid,
          leadId: targetLeadId,
          businessName: clampString(businessName, 180),
          tone: style,
          language,
          content: clampString(replyDraft, 3000),
          status: humanApproved ? 'Manually Marked Sent' : copied ? 'Copied' : 'Draft',
        });
      }

      if (!optOutTriggered && consentChoice !== 'Opted out' && followUpDate) {
        await createRecord('followUpTasks', {
          ownerId: profile.uid,
          leadId: targetLeadId,
          businessName: clampString(businessName, 180),
          dueDate: followUpDate,
          priority: 'Medium',
          reason: clampString(followUpReason, 240),
          draftMessage: clampOptString(replyDraft, 1500),
          status: 'Due',
        });
      }

      if (optOutTriggered || consentChoice === 'Opted out') {
        await createRecord('suppressionList', {
          ownerId: profile.uid,
          businessName: clampString(businessName, 180),
          normalizedPhone: normPhone || undefined,
          dedupKey: normPhone ? `ph:${normPhone}` : `wa:${businessName.toLowerCase()}`,
          reason: 'Customer opted out during WhatsApp Companion review',
          eligibility: 'OPTED OUT',
          recordedByEmail: profile.email,
        });
      }

      await createRecord('leadActivities', {
        ownerId: profile.uid,
        leadId: targetLeadId,
        businessName: clampString(businessName, 180),
        actorEmail: profile.email,
        activityType: 'WhatsApp Companion Interaction Saved',
        summary: clampString(
          `Intent: ${detectedIntent || 'Manual review'} | Requirements: ${requirements || 'N/A'} | Next follow-up: ${followUpDate}`,
          400
        ),
      });

      setStatusMsg('Customer profile, AI conversation summary, draft, and follow-up saved to CRM.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save interaction to CRM.');
    } finally {
      setSavingCrm(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Mandatory Manual Disclosure */}
      <section className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3 text-xs text-amber-900">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
        <div className="space-y-1">
          <p className="font-semibold">
            Manual WhatsApp Companion Mode — Incoming Messages Are Not Auto-Synced
          </p>
          <p className="text-amber-800">
            Without authorized Meta WhatsApp Cloud API credentials, incoming WhatsApp messages cannot be read automatically. Paste customer messages below for AI qualification, review and approve the suggested reply, then copy or open the official <code className="font-mono">wa.me</code> deep link to send manually in WhatsApp.
          </p>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Lead Context & Customer Details */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-base font-semibold text-slate-900">
            1. Customer &amp; CRM Lead Context
          </h2>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Link Existing CRM Lead (Website-First Order)
            </label>
            <select
              value={selectedLeadId}
              onChange={(e) => setSelectedLeadId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">-- Enter New Prospect Manually --</option>
              {sortedLeads.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.businessName} · {l.city} · {getWebsiteDisplayLabel(l.websiteStatus)}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Customer / Contact Name</label>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="e.g., Ramesh Sharma"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Business Name *</label>
              <input
                type="text"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="e.g., Sharma Dental Clinic"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">WhatsApp Phone</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g., 9876543210 or +919876543210"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Lead Source</label>
              <input
                type="text"
                value={leadSource}
                onChange={(e) => setLeadSource(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Preferred Language</label>
              <select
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
              <label className="block text-xs font-medium text-slate-700 mb-1">Consent / Opt-Out Status</label>
              <select
                value={consentChoice}
                onChange={(e) => setConsentChoice(e.target.value as 'Opted in' | 'Pending' | 'Opted out')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="Pending">Permission Pending</option>
                <option value="Opted in">Consent Verified (Opted In)</option>
                <option value="Opted out">Opted Out / Do Not Contact</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Paste Incoming Customer Message or Conversation Snippet
            </label>
            <textarea
              rows={5}
              value={pastedConversation}
              onChange={(e) => setPastedConversation(e.target.value)}
              placeholder="Paste WhatsApp message(s) here (e.g., 'Customer: Website aur online booking system ka budget kitna hoga?')"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              value={style}
              onChange={(e) => setStyle(e.target.value)}
              aria-label="Reply tone style"
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {RESPONSE_STYLES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={analyzing}
              onClick={() => void handleAnalyzeAndDraft()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              {analyzing ? 'Analyzing & Drafting...' : 'Analyze & Generate AI Draft'}
            </button>
          </div>
        </section>

        {/* Right: AI Review, Human Approval, wa.me Deep Link & CRM Save */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-slate-900">
              2. AI Qualification, Human Review &amp; Official wa.me Send
            </h2>
            <span
              className={`text-xs font-semibold ${
                effectiveEligibility === 'OPTED OUT' || effectiveEligibility === 'DO NOT CONTACT'
                  ? 'text-rose-700'
                  : effectiveEligibility === 'CONSENT VERIFIED'
                  ? 'text-emerald-700'
                  : 'text-amber-700'
              }`}
            >
              {effectiveEligibility}
            </span>
          </div>

          {parsedTurns.length > 0 && (
            <div className="border border-slate-200 rounded-lg p-3 bg-slate-50 space-y-1.5 max-h-36 overflow-y-auto text-xs">
              <p className="font-semibold text-slate-700">Parsed Imported Turns ({parsedTurns.length})</p>
              {parsedTurns.map((t, idx) => (
                <p key={idx} className="text-slate-700">
                  <span className="font-semibold text-slate-900">{t.speaker}:</span> {t.text}
                </p>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="border border-slate-200 rounded-lg p-3 space-y-1">
              <p className="text-slate-500">Detected Customer Intent</p>
              <p className="font-semibold text-slate-900">{detectedIntent || 'Run AI analysis or type below'}</p>
            </div>
            <div className="border border-slate-200 rounded-lg p-3 space-y-1">
              <p className="text-slate-500">Recommended Lead Stage</p>
              <select
                value={recommendedStatus}
                onChange={(e) => setRecommendedStatus(e.target.value as LeadStatus)}
                className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white"
              >
                {LEAD_PIPELINE_STAGES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Extracted Requirements</label>
              <input
                type="text"
                value={requirements}
                onChange={(e) => setRequirements(e.target.value)}
                placeholder="Website, Android app, booking, CRM..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Next Follow-Up Date</label>
              <input
                type="date"
                value={followUpDate}
                onChange={(e) => setFollowUpDate(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono bg-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">AI Conversation Summary</label>
            <input
              type="text"
              value={aiSummary}
              onChange={(e) => setAiSummary(e.target.value)}
              placeholder="Summary saved to CRM lead & activity log"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Editable WhatsApp Reply Draft (Review Before Sending)
            </label>
            <textarea
              rows={5}
              value={replyDraft}
              onChange={(e) => {
                setReplyDraft(e.target.value);
                setHumanApproved(false);
              }}
              placeholder="AI-generated draft or custom reply..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            />
          </div>

          <label className="flex items-start gap-2.5 text-xs text-slate-800 p-3 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={humanApproved}
              onChange={(e) => setHumanApproved(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-slate-300"
            />
            <span>
              <strong>Human Review Approval:</strong> I have reviewed and verified this reply draft for accuracy and consent compliance before manually opening WhatsApp.
            </span>
          </label>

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

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={!replyDraft.trim()}
              onClick={() => void handleCopyReply()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied Reply' : 'Copy AI Reply'}
            </button>

            {waMeHref ? (
              <a
                href={waMeHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Official wa.me Chat
              </a>
            ) : (
              <button
                type="button"
                disabled
                title="Requires valid phone, non-empty draft, non-opt-out status, and Human Review Approval"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-500 bg-slate-100 rounded-lg opacity-60 cursor-not-allowed"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Official wa.me Chat
              </button>
            )}

            <button
              type="button"
              disabled={savingCrm}
              onClick={() => void handleSaveToCrm()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              {savingCrm ? 'Saving CRM...' : 'Save Interaction & Follow-Up to CRM'}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};

export const QrMobilePairingView: React.FC<{ pairToken: string }> = ({ pairToken }) => {
  const [deviceName, setDeviceName] = useState('Mobile Companion Device');
  const [businessName, setBusinessName] = useState('');
  const [clientPlatform, setClientPlatform] = useState(() =>
    typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent)
      ? 'Android Browser'
      : typeof navigator !== 'undefined' && /iphone|ipad/i.test(navigator.userAgent)
      ? 'iOS Safari'
      : 'Mobile Web Client'
  );
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pairedDevice, setPairedDevice] = useState<QrPairedDevice | null>(null);
  const [deviceToken, setDeviceToken] = useState<string>('');
  const [conversation, setConversation] = useState<SelfHostedConversation | null>(null);
  const [messages, setMessages] = useState<SelfHostedMessage[]>([]);
  const [wsLive, setWsLive] = useState(false);
  const [revokedReason, setRevokedReason] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState('');
  const [sending, setSending] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const wsRef = React.useRef<WebSocket | null>(null);
  const fileRef = React.useRef<HTMLInputElement | null>(null);

  const fetchDeviceMessages = useCallback(
    async (devId: string, devTok: string, convId: string) => {
      const res = await fetch(`/api/chat/conversations/${encodeURIComponent(convId)}/messages`, {
        headers: {
          'X-Device-Id': devId,
          'X-Device-Token': devTok,
        },
      });
      if (res.status === 401) {
        const j = (await res.json()) as { error?: string };
        setRevokedReason(j.error || 'Session revoked or disconnected.');
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as {
        conversation: SelfHostedConversation;
        messages: SelfHostedMessage[];
      };
      setConversation(data.conversation);
      setMessages(data.messages);
    },
    []
  );

  // Connect live WebSocket whenever device is paired & holds an active deviceToken
  useEffect(() => {
    if (!pairedDevice || !deviceToken) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/chat`);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'auth',
          deviceId: pairedDevice.id,
          deviceToken,
          customerName: pairedDevice.deviceName,
          businessName: businessName.trim() || undefined,
        })
      );
    };

    ws.onmessage = (event) => {
      try {
        const frame = JSON.parse(String(event.data)) as Record<string, unknown>;
        if (frame.type === 'auth:ok' && frame.conversation) {
          const conv = frame.conversation as SelfHostedConversation;
          setWsLive(true);
          setConversation(conv);
          void fetchDeviceMessages(pairedDevice.id, deviceToken, conv.id);
          return;
        }
        if (frame.type === 'auth:error' || frame.type === 'device:revoked') {
          setRevokedReason(String(frame.reason || frame.error || 'Device session revoked.'));
          setWsLive(false);
          return;
        }
        if (
          (frame.type === 'message:new' ||
            frame.type === 'message:read' ||
            frame.type === 'message:deleted' ||
            frame.type === 'conversation:updated' ||
            frame.type === 'typing:update') &&
          conversation?.id
        ) {
          void fetchDeviceMessages(pairedDevice.id, deviceToken, conversation.id);
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onclose = () => setWsLive(false);
    return () => {
      ws.close();
    };
  }, [pairedDevice, deviceToken, businessName, conversation?.id, fetchDeviceMessages]);

  const handleCompletePairing = async (e: React.FormEvent) => {
    e.preventDefault();
    setPairing(true);
    setError(null);
    try {
      const res = await fetch('/api/qr-messaging/pair-complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'HackifyPro-Client',
        },
        body: JSON.stringify({
          token: pairToken,
          deviceName,
          clientPlatform,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        device?: QrPairedDevice;
        deviceSecret?: string;
      };
      if (!res.ok || !data.device || !data.deviceSecret) {
        throw new Error(data.error || 'Pairing failed.');
      }

      // Initialize self-hosted chat conversation immediately
      const convRes = await fetch('/api/chat/conversations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'HackifyPro-Client',
          'X-Device-Id': data.device.id,
          'X-Device-Token': data.deviceSecret,
        },
        body: JSON.stringify({
          customerName: data.device.deviceName,
          businessName: businessName.trim() || undefined,
        }),
      });
      const convJson = (await convRes.json()) as { conversation?: SelfHostedConversation };

      sessionStorage.setItem('hfp_qr_device_id', data.device.id);
      sessionStorage.setItem('hfp_qr_device_token', data.deviceSecret);
      setPairedDevice(data.device);
      setDeviceToken(data.deviceSecret);
      if (convJson.conversation) {
        setConversation(convJson.conversation);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to complete pairing.');
    } finally {
      setPairing(false);
    }
  };

  const handleRotateToken = async () => {
    if (!pairedDevice || !deviceToken) return;
    setRotating(true);
    setSessionNotice(null);
    try {
      const res = await fetch('/api/qr-messaging/rotate-token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'HackifyPro-Client',
          'X-Device-Id': pairedDevice.id,
          'X-Device-Token': deviceToken,
        },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        device?: QrPairedDevice;
        deviceSecret?: string;
      };
      if (!res.ok || !data.device || !data.deviceSecret) {
        throw new Error(data.error || 'Token rotation failed.');
      }
      sessionStorage.setItem('hfp_qr_device_token', data.deviceSecret);
      setPairedDevice(data.device);
      setDeviceToken(data.deviceSecret);
      setSessionNotice(`Auth token rotated safely (v${data.device.tokenVersion ?? 2}).`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Token rotation failed.');
    } finally {
      setRotating(false);
    }
  };

  const handleSendMobileMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pairedDevice || !deviceToken || !conversation || !chatInput.trim()) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/chat/conversations/${encodeURIComponent(conversation.id)}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'HackifyPro-Client',
          'X-Device-Id': pairedDevice.id,
          'X-Device-Token': deviceToken,
        },
        body: JSON.stringify({
          clientMessageId: `mob_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          body: chatInput.trim(),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Message failed.');
      }
      setChatInput('');
      await fetchDeviceMessages(pairedDevice.id, deviceToken, conversation.id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setSending(false);
    }
  };

  const handleMobileFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !pairedDevice || !deviceToken || !conversation) return;
    setError(null);
    try {
      const reader = new FileReader();
      const base64Content = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(new Error('File read error'));
        reader.readAsDataURL(file);
      });
      const upRes = await fetch('/api/chat/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'HackifyPro-Client',
          'X-Device-Id': pairedDevice.id,
          'X-Device-Token': deviceToken,
        },
        body: JSON.stringify({
          conversationId: conversation.id,
          fileName: file.name,
          base64Content,
        }),
      });
      const upJson = (await upRes.json()) as { ok?: boolean; error?: string; attachment?: { id: string } };
      if (!upRes.ok || !upJson.attachment) {
        throw new Error(upJson.error || 'Upload rejected');
      }
      await fetch(`/api/chat/conversations/${encodeURIComponent(conversation.id)}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'HackifyPro-Client',
          'X-Device-Id': pairedDevice.id,
          'X-Device-Token': deviceToken,
        },
        body: JSON.stringify({
          body: `Sent file: ${file.name}`,
          attachmentIds: [upJson.attachment.id],
        }),
      });
      await fetchDeviceMessages(pairedDevice.id, deviceToken, conversation.id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleReportMsg = async (msgId: string) => {
    if (!pairedDevice || !deviceToken) return;
    await fetch(`/api/chat/messages/${encodeURIComponent(msgId)}/report`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'HackifyPro-Client',
        'X-Device-Id': pairedDevice.id,
        'X-Device-Token': deviceToken,
      },
      body: JSON.stringify({ reason: 'Reported from mobile client' }),
    });
    setSessionNotice('Message reported to HackifyPro admin.');
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display text-base font-bold text-slate-900">
                HackifyPro Mobile Messaging Client
              </h1>
              <p className="text-xs text-slate-500">A product of HackifyPro · Self-Hosted Messaging Server</p>
            </div>
          </div>
          {pairedDevice && (
            <span className={`text-[11px] font-semibold ${wsLive ? 'text-emerald-700' : 'text-amber-700'}`}>
              {revokedReason ? 'LOCKED' : wsLive ? 'Live WS' : 'Syncing'}
            </span>
          )}
        </div>

        {!pairedDevice ? (
          <>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed">
              This pairs your browser strictly with <strong>HackifyPro&apos;s own messaging server</strong> using a single-use token. It does not connect to or automate any third-party WhatsApp account.
            </div>
            <form onSubmit={handleCompletePairing} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Your Name / Device Label</label>
                <input
                  type="text"
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                  required
                  maxLength={80}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Business Name (Optional)</label>
                <input
                  type="text"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="e.g., Sharma Clinic"
                  maxLength={120}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Platform</label>
                <input
                  type="text"
                  value={clientPlatform}
                  onChange={(e) => setClientPlatform(e.target.value)}
                  required
                  maxLength={60}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                />
              </div>

              {error && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={pairing}
                className="w-full py-2.5 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                {pairing ? 'Pairing Securely...' : 'Pair & Open Self-Hosted Chat'}
              </button>
            </form>
          </>
        ) : revokedReason ? (
          <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-2">
            <p className="font-semibold">Device Session Ended</p>
            <p>{revokedReason}</p>
          </div>
        ) : (
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div>
                <p className="font-semibold text-slate-900">{pairedDevice.deviceName}</p>
                <p className="font-mono text-[11px] text-slate-500">
                  {pairedDevice.id} · Token v{pairedDevice.tokenVersion ?? 1}
                </p>
              </div>
              <button
                type="button"
                disabled={rotating}
                onClick={() => void handleRotateToken()}
                className="px-2.5 py-1.5 font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 cursor-pointer"
              >
                {rotating ? 'Rotating...' : 'Rotate Auth Token'}
              </button>
            </div>

            {sessionNotice && (
              <p className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800">
                {sessionNotice}
              </p>
            )}
            {error && (
              <p className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">
                {error}
              </p>
            )}

            <div className="border border-slate-200 rounded-xl bg-slate-50 p-3 space-y-2.5 h-72 overflow-y-auto">
              {messages.length === 0 ? (
                <p className="text-slate-500 text-center py-12">
                  Connected to HackifyPro Self-Hosted Chat Server. Say hello in English, Hindi, or Marathi!
                </p>
              ) : (
                messages.map((m) => {
                  const mine = m.senderType === 'customer';
                  return (
                    <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[82%] rounded-xl px-3.5 py-2 border space-y-1 ${
                          mine
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-900 border-slate-200'
                        }`}
                      >
                        <p className="text-[10px] opacity-75 font-semibold">
                          {mine ? 'You' : m.senderType === 'ai' ? 'HackifyPro AI' : m.senderName} · {m.status}
                        </p>
                        <p className="whitespace-pre-wrap">{m.body}</p>
                        {m.attachments.length > 0 && (
                          <div className="space-y-1 pt-1">
                            {m.attachments.map((att) => (
                              <div
                                key={att.id}
                                className={`text-[11px] px-2 py-1 rounded border ${
                                  mine
                                    ? 'bg-indigo-700/60 border-indigo-400/50 text-indigo-50'
                                    : 'bg-slate-50 border-slate-200 text-slate-700'
                                }`}
                              >
                                {att.fileName} ({Math.max(1, Math.round(att.sizeBytes / 1024))} KB)
                              </div>
                            ))}
                          </div>
                        )}
                        {!mine && !m.deleted && (
                          <button
                            type="button"
                            onClick={() => void handleReportMsg(m.id)}
                            className="inline-flex items-center gap-0.5 text-[10px] text-slate-500 hover:underline cursor-pointer"
                          >
                            <Flag className="w-2.5 h-2.5" /> Report
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              {conversation?.agentTyping && (
                <p className="text-[11px] text-indigo-700 font-medium">HackifyPro Agent is typing...</p>
              )}
            </div>

            <form onSubmit={handleSendMobileMessage} className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".png,.jpg,.jpeg,.webp,.pdf,.txt,.csv"
                onChange={handleMobileFileUpload}
                className="hidden"
              />
              <button
                type="button"
                aria-label="Attach file"
                onClick={() => fileRef.current?.click()}
                title="Attach file (PNG, JPG, PDF, TXT <= 2MB)"
                className="p-2 text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer shrink-0"
              >
                <Paperclip className="w-4 h-4" />
              </button>
              <input
                type="text"
                value={chatInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setChatInput(val);
                  if (wsRef.current?.readyState === WebSocket.OPEN && conversation) {
                    wsRef.current.send(
                      JSON.stringify({
                        type: 'typing',
                        conversationId: conversation.id,
                        isTyping: val.trim().length > 0,
                      })
                    );
                  }
                }}
                placeholder="Type message to HackifyPro..."
                className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              />
              <button
                type="submit"
                disabled={sending || !chatInput.trim()}
                className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                Send
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
