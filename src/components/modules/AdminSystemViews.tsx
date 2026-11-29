import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, RefreshCw, Shield, Download, Plus, Server, Globe } from 'lucide-react';
import { createRecord, setRecordWithId, testFirestoreConnection, updateRecord } from '../../firebase';
import { authedFetch } from '../../lib/api';
import { SUPPORTED_LANGUAGES } from '../../lib/salesBrain';
import { exportLeadsToCsv } from '../../lib/csv';
import { buildDedupKey, normalizeDomain, normalizeIndianPhone } from '../../lib/dedup';
import { clampNumber, clampString } from '../../lib/validation';
import type {
  AdminMessagingControls,
  ProviderHealthEnum,
  QrMessagingOverview,
  SelfHostedChatSnapshot,
  UserProfile,
  UserRole,
  UserStatus,
  WhatsAppWorkspaceSnapshot,
} from '../../lib/types';
import type { WorkspaceData } from '../../hooks/useWorkspaceData';

interface HealthSnapshot {
  status: string;
  timestamp: string;
  startedAt: string;
  apiRequestsTotal: number;
  rateLimitHits: number;
  recentErrors: { id: string; timestamp: string; component: string; message: string }[];
  providers: {
    firebaseProjectConfigured: boolean;
    geminiConfigured: boolean;
    openaiCompatibleConfigured: boolean;
    tavilyConfigured: boolean;
    tavilyStatus: string;
    tavilyMessage: string;
    googlePlacesConfigured: boolean;
    googleMapsKeySource?: string;
    serperConfigured: boolean;
    openStreetMapAvailable: boolean;
    whatsappConfigured: boolean;
    whatsappMissingVars: string[];
  };
}

interface ProviderStatusResponse {
  gemini: {
    configured: boolean;
    status: ProviderHealthEnum;
    credentialEnv: string;
    supportedModels: string[];
  };
  openaiCompatible: {
    configured: boolean;
    status: ProviderHealthEnum;
    credentialEnv: string;
    baseUrlConfigured: boolean;
  };
  tavily: {
    status: string;
    providerHealth: ProviderHealthEnum;
    configured: boolean;
    message: string;
    dailyUsed: number;
    dailyLimit: number;
    monthlyUsed: number;
    monthlyLimit: number;
    cacheHits: number;
    credentialEnv: string;
  };
  whatsapp: {
    configured: boolean;
    sendConfigured: boolean;
    providerHealth: ProviderHealthEnum;
    missingVars: string[];
    phoneNumberIdSet: boolean;
    wabaIdSet: boolean;
    verifyTokenSet: boolean;
    appSecretSet: boolean;
    metaAppIdSet: boolean;
    webhookPath: string;
  };
  googleMaps: {
    configured: boolean;
    keySource: string;
    status: ProviderHealthEnum;
    credentialEnv: string;
  };
  searchProviders: {
    openStreetMap: { configured: boolean; label: string };
    tavilyResearch: { configured: boolean; status: string; message: string; credentialEnv: string };
    googlePlaces: { configured: boolean; keySource?: string; credentialEnv: string };
    serper: { configured: boolean; credentialEnv: string };
  };
}

function getHealthBadgeClasses(status: ProviderHealthEnum): string {
  switch (status) {
    case 'CONNECTED':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'NOT CONFIGURED':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'RATE LIMITED':
      return 'bg-amber-100 text-amber-900 border-amber-300';
    case 'PERMISSION REQUIRED':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    case 'ERROR':
    default:
      return 'bg-rose-50 text-rose-800 border-rose-200';
  }
}

export const AIProvidersView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const [providerStatus, setProviderStatus] = useState<ProviderStatusResponse | null>(null);

  const existingCfg = data.aiConfigs[0];
  const [provider, setProvider] = useState<'Gemini' | 'OpenAI-Compatible'>(existingCfg?.provider || 'Gemini');
  const [model, setModel] = useState(existingCfg?.model || 'gemini-4-hydrogen');
  const [temperature, setTemperature] = useState(String(existingCfg?.temperature ?? 0.4));
  const [maxTokens, setMaxTokens] = useState(String(existingCfg?.maxTokens ?? 1024));
  const [timeoutMs, setTimeoutMs] = useState(String(existingCfg?.timeoutMs ?? 20000));
  const [dailyLimitCalls, setDailyLimitCalls] = useState(String(existingCfg?.dailyLimitCalls ?? 500));
  const [fallbackProvider, setFallbackProvider] = useState(existingCfg?.fallbackProvider || 'None');

  const existingInt = data.integrationSettings[0];
  const [tavilyDailyLimit, setTavilyDailyLimit] = useState(String(existingInt?.tavilyDailyLimit ?? 200));
  const [tavilyMonthlyLimit, setTavilyMonthlyLimit] = useState(String(existingInt?.tavilyMonthlyLimit ?? 4000));
  const [searchConcurrencyLimit, setSearchConcurrencyLimit] = useState(String(existingInt?.searchConcurrencyLimit ?? 3));
  const [researchDailyLimit, setResearchDailyLimit] = useState(String(existingInt?.researchDailyLimit ?? 150));
  const [aiDailyLimit, setAiDailyLimit] = useState(String(existingInt?.aiDailyLimit ?? 500));
  const [requireConsentOutreach, setRequireConsentOutreach] = useState(
    existingInt?.requireExplicitConsentForOutreach ?? true
  );
  const [wNoWebsite, setWNoWebsite] = useState(String(existingInt?.scoringWeightNoWebsite ?? 45));
  const [wOutdated, setWOutdated] = useState(String(existingInt?.scoringWeightOutdatedWebsite ?? 30));
  const [wNoEnquiry, setWNoEnquiry] = useState(String(existingInt?.scoringWeightMissingEnquiry ?? 12));
  const [wNoBooking, setWNoBooking] = useState(String(existingInt?.scoringWeightMissingBooking ?? 10));

  const [testingTarget, setTestingTarget] = useState<string | null>(null);
  const [liveHealthMap, setLiveHealthMap] = useState<Record<string, ProviderHealthEnum>>({});
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const [chatControls, setChatControls] = useState<AdminMessagingControls | null>(null);
  const [savingControls, setSavingControls] = useState(false);

  const loadStatuses = () => {
    authedFetch<ProviderStatusResponse>('/api/providers/status')
      .then(setProviderStatus)
      .catch(() => {});
    authedFetch<{ controls: AdminMessagingControls }>('/api/chat/admin-controls')
      .then((res) => setChatControls(res.controls))
      .catch(() => {});
  };

  useEffect(() => {
    loadStatuses();
  }, []);

  const handleSaveChatControls = async (patch: Partial<AdminMessagingControls>) => {
    setSavingControls(true);
    setSavedMsg(null);
    try {
      const res = await authedFetch<{ controls: AdminMessagingControls }>('/api/chat/admin-controls', {
        method: 'POST',
        body: JSON.stringify(patch),
      });
      setChatControls(res.controls);
      await createRecord('auditLogs', {
        ownerId: profile.uid,
        actorEmail: profile.email,
        action: 'Updated Self-Hosted AI Admin Controls',
        targetCollection: 'adminMessagingControls',
        details: `Global AI=${res.controls.globalAiEnabled}, Mode=${res.controls.mode}, EmergencyStop=${res.controls.emergencyStop}`,
        severity: res.controls.emergencyStop ? 'critical' : 'info',
      });
      setSavedMsg('Autonomous self-hosted AI & safety controls updated.');
    } catch (err: unknown) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : 'Unable to update controls.' });
    } finally {
      setSavingControls(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedMsg(null);
    const payload = {
      provider,
      model: clampString(model, 120),
      temperature: clampNumber(temperature, 0, 2, 0.4),
      maxTokens: clampNumber(maxTokens, 64, 32768, 1024),
      timeoutMs: clampNumber(timeoutMs, 1000, 120000, 20000),
      dailyLimitCalls: clampNumber(dailyLimitCalls, 1, 1000000, 500),
      fallbackProvider: clampString(fallbackProvider, 80),
    };
    if (existingCfg) {
      await updateRecord('aiConfigurations', existingCfg.id, payload);
    } else {
      await setRecordWithId('aiConfigurations', 'primary_config', {
        ownerId: profile.uid,
        ...payload,
      });
    }
    await createRecord('auditLogs', {
      ownerId: profile.uid,
      actorEmail: profile.email,
      action: 'Updated AI Provider Configuration',
      targetCollection: 'aiConfigurations',
      details: `Active provider: ${provider}, model: ${model}`,
      severity: 'info',
    });
    setSavedMsg('Non-secret AI configuration saved to Firestore.');
  };

  const handleSaveIntegrationSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedMsg(null);
    const payload = {
      tavilyDailyLimit: clampNumber(tavilyDailyLimit, 1, 100000, 200),
      tavilyMonthlyLimit: clampNumber(tavilyMonthlyLimit, 10, 1000000, 4000),
      searchConcurrencyLimit: clampNumber(searchConcurrencyLimit, 1, 20, 3),
      researchDailyLimit: clampNumber(researchDailyLimit, 1, 100000, 150),
      aiDailyLimit: clampNumber(aiDailyLimit, 1, 100000, 500),
      requireExplicitConsentForOutreach: requireConsentOutreach,
      scoringWeightNoWebsite: clampNumber(wNoWebsite, 0, 100, 45),
      scoringWeightOutdatedWebsite: clampNumber(wOutdated, 0, 100, 30),
      scoringWeightMissingEnquiry: clampNumber(wNoEnquiry, 0, 100, 12),
      scoringWeightMissingBooking: clampNumber(wNoBooking, 0, 100, 10),
    };
    if (existingInt) {
      await updateRecord('integrationSettings', existingInt.id, payload);
    } else {
      await setRecordWithId('integrationSettings', 'primary_integration_settings', {
        ownerId: profile.uid,
        ...payload,
      });
    }
    await createRecord('auditLogs', {
      ownerId: profile.uid,
      actorEmail: profile.email,
      action: 'Updated Integration & Scoring Settings',
      targetCollection: 'integrationSettings',
      details: `Tavily daily limit: ${tavilyDailyLimit}, explicit consent required: ${requireConsentOutreach}`,
      severity: 'info',
    });
    setSavedMsg('Integration rate limits and scoring weights saved.');
  };

  const handleRealTest = async (target: string) => {
    setTestingTarget(target);
    setTestResult(null);
    try {
      const res = await authedFetch<{
        ok: boolean;
        provider: string;
        providerStatus?: ProviderHealthEnum;
        model: string;
        latencyMs: number;
        replyPreview: string;
      }>('/api/providers/test', {
        method: 'POST',
        body: JSON.stringify({ provider: target, model: target === provider ? model : undefined }),
      });
      setLiveHealthMap((prev) => ({
        ...prev,
        [target]: res.providerStatus || 'CONNECTED',
      }));
      setTestResult({
        ok: true,
        text: `Live connection verified (${res.provider} / ${res.model}) in ${res.latencyMs}ms: "${res.replyPreview}"`,
      });
      loadStatuses();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : `${target} connection test failed.`;
      let derived: ProviderHealthEnum = 'ERROR';
      if (msg.toLowerCase().includes('not configured') || msg.toLowerCase().includes('missing')) {
        derived = 'NOT CONFIGURED';
      } else if (msg.toLowerCase().includes('rate') || msg.toLowerCase().includes('429') || msg.toLowerCase().includes('quota')) {
        derived = 'RATE LIMITED';
      } else if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('403') || msg.toLowerCase().includes('billing')) {
        derived = 'PERMISSION REQUIRED';
      }
      setLiveHealthMap((prev) => ({ ...prev, [target]: derived }));
      setTestResult({ ok: false, text: msg });
    } finally {
      setTestingTarget(null);
    }
  };

  const googleMapsBadge: ProviderHealthEnum =
    liveHealthMap['Google Maps'] || providerStatus?.googleMaps?.status || 'NOT CONFIGURED';
  const tavilyBadge: ProviderHealthEnum =
    liveHealthMap['Tavily'] || providerStatus?.tavily?.providerHealth || 'NOT CONFIGURED';
  const whatsappBadge: ProviderHealthEnum =
    liveHealthMap['WhatsApp'] || providerStatus?.whatsapp?.providerHealth || 'NOT CONFIGURED';
  const aiBadge: ProviderHealthEnum =
    liveHealthMap[provider] ||
    (provider === 'Gemini' ? providerStatus?.gemini?.status : providerStatus?.openaiCompatible?.status) ||
    'NOT CONFIGURED';

  const runtimeOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="space-y-6">
      {/* Server-Side API Configuration Status Cards */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              API Configuration &amp; Live Provider Readiness
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              All API tokens and secrets reside strictly in server environment variables. Status badges report real states: CONNECTED, NOT CONFIGURED, ERROR, RATE LIMITED, or PERMISSION REQUIRED.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={testingTarget !== null}
              onClick={() => void handleRealTest('Google Maps')}
              className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
            >
              {testingTarget === 'Google Maps' ? 'Testing Google Places...' : 'Test Google Maps Places API'}
            </button>
            <button
              type="button"
              disabled={testingTarget !== null}
              onClick={() => void handleRealTest('WhatsApp')}
              className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
            >
              {testingTarget === 'WhatsApp' ? 'Testing Meta API...' : 'Test WhatsApp Cloud API'}
            </button>
            <button
              type="button"
              disabled={testingTarget !== null}
              onClick={() => void handleRealTest('Tavily')}
              className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
            >
              {testingTarget === 'Tavily' ? 'Testing Tavily...' : 'Test Tavily Search'}
            </button>
          </div>
        </div>

        {/* 4 Dedicated Primary Status Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {/* 1. Google Maps */}
          <div className="border border-slate-200 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-slate-900">Google Maps (Places API New)</p>
              <span className={`px-2 py-0.5 font-semibold rounded border ${getHealthBadgeClasses(googleMapsBadge)}`}>
                {googleMapsBadge}
              </span>
            </div>
            <p className="text-slate-600">
              Env Var: <code className="font-mono text-slate-800">GOOGLE_MAPS_API_KEY</code>{' '}
              {providerStatus?.googleMaps?.configured
                ? `(active via ${providerStatus.googleMaps.keySource})`
                : '(missing — Multi-Area Google Places Discovery disabled until configured)'}
            </p>
            <p className="text-[11px] text-slate-500">
              Uses Text Search (New) with nextPageToken, Nearby Search (New), and on-demand Place Details (New).
            </p>
          </div>

          {/* 2. Tavily */}
          <div className="border border-slate-200 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-slate-900">Tavily Research Engine</p>
              <span className={`px-2 py-0.5 font-semibold rounded border ${getHealthBadgeClasses(tavilyBadge)}`}>
                {tavilyBadge}
              </span>
            </div>
            <p className="text-slate-600">
              Env Var: <code className="font-mono text-slate-800">TAVILY_API_KEY</code> · Daily:{' '}
              <span className="font-mono">{providerStatus?.tavily.dailyUsed ?? 0}/{providerStatus?.tavily.dailyLimit ?? 200}</span>
            </p>
            <p className="text-[11px] text-slate-500">{providerStatus?.tavily.message}</p>
          </div>

          {/* 3. Meta WhatsApp Cloud API */}
          <div className="border border-slate-200 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-slate-900">Meta WhatsApp Cloud API</p>
              <span className={`px-2 py-0.5 font-semibold rounded border ${getHealthBadgeClasses(whatsappBadge)}`}>
                {whatsappBadge}
              </span>
            </div>
            <p className="text-slate-600">
              {providerStatus?.whatsapp.missingVars.length
                ? `Missing env vars: ${providerStatus.whatsapp.missingVars.join(', ')}`
                : 'All required Meta Cloud API & Webhook signature secrets are configured.'}
            </p>
            <p className="font-mono text-[11px] text-slate-500">
              Webhook Callback: {providerStatus?.whatsapp.webhookPath || '/api/webhooks/whatsapp'}
            </p>
          </div>

          {/* 4. AI Provider */}
          <div className="border border-slate-200 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-slate-900">AI Provider ({provider})</p>
              <span className={`px-2 py-0.5 font-semibold rounded border ${getHealthBadgeClasses(aiBadge)}`}>
                {aiBadge}
              </span>
            </div>
            <p className="text-slate-600">
              Gemini (<code className="font-mono">GEMINI_API_KEY</code>):{' '}
              <strong>{providerStatus?.gemini.status || 'Checking...'}</strong> · OpenAI-Compatible (
              <code className="font-mono">OPENAI_API_KEY</code>):{' '}
              <strong>{providerStatus?.openaiCompatible.status || 'Checking...'}</strong>
            </p>
            <p className="text-[11px] text-slate-500">
              OpenStreetMap Overpass: <strong className="text-emerald-700">AVAILABLE (Public Open Data)</strong> · Serper:{' '}
              {providerStatus?.searchProviders.serper.configured ? 'CONFIGURED' : 'Optional'}
            </p>
          </div>
        </div>

        {testResult && (
          <div
            className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
              testResult.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
          >
            {testResult.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
            <span>{testResult.text}</span>
          </div>
        )}
      </section>

      {/* Truthful Vercel Deployment & Environment Variable Guide */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-indigo-600" />
            <h3 className="font-display text-base font-semibold text-slate-900">
              Vercel &amp; Production Deployment Checklist (Honest Runtime Status)
            </h3>
          </div>
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-medium bg-slate-100 text-slate-700 rounded-md">
            <Globe className="w-3.5 h-3.5" />
            Active Runtime: Node/Express (server.ts)
          </span>
        </div>

        <p className="text-xs text-slate-600 leading-relaxed">
          This workspace is currently running on its Express/Node backend (<code className="font-mono">{runtimeOrigin || 'http://localhost:3000'}</code>) — it is <strong>not</strong> automatically deployed to Vercel. When you deploy to Vercel or a Node host, configure these server-only environment variables in Project Settings before verifying live webhooks:
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
            <p className="font-semibold text-slate-900">Required Discovery, Research &amp; AI Secrets</p>
            <ul className="font-mono text-[11px] text-slate-700 space-y-1">
              <li>GOOGLE_MAPS_API_KEY=... (Places API New enabled + billing active)</li>
              <li>TAVILY_API_KEY=... (Tavily search/extract/crawl)</li>
              <li>GEMINI_API_KEY=... (or OPENAI_API_KEY + OPENAI_BASE_URL)</li>
              <li>APP_URL=https://your-domain.vercel.app</li>
            </ul>
          </div>
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
            <p className="font-semibold text-slate-900">Official Meta WhatsApp Cloud API Secrets</p>
            <ul className="font-mono text-[11px] text-slate-700 space-y-1">
              <li>WHATSAPP_ACCESS_TOKEN=... (System User permanent token)</li>
              <li>WHATSAPP_PHONE_NUMBER_ID=...</li>
              <li>WHATSAPP_BUSINESS_ACCOUNT_ID=...</li>
              <li>WHATSAPP_VERIFY_TOKEN=... (legacy fallback: WHATSAPP_WEBHOOK_VERIFY_TOKEN)</li>
              <li>META_APP_SECRET=... (legacy fallback: WHATSAPP_APP_SECRET for X-Hub-Signature-256)</li>
              <li>META_APP_ID=...</li>
            </ul>
            <p className="text-[11px] text-slate-500 pt-1">
              Meta Webhook Callback URL: <code className="font-mono text-slate-800">{runtimeOrigin}/api/webhooks/whatsapp</code>
            </p>
          </div>
        </div>
      </section>

      {/* Non-Secret AI Runtime Config */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h3 className="font-display text-base font-semibold text-slate-900">
          AI Provider Runtime Parameters
        </h3>

        <form onSubmit={handleSaveConfig} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Active Provider</label>
            <select
              value={provider}
              onChange={(e) => {
                const p = e.target.value as 'Gemini' | 'OpenAI-Compatible';
                setProvider(p);
                if (p === 'Gemini') setModel('gemini-4-hydrogen');
                else setModel('gpt-4o-mini');
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="Gemini">Gemini (@google/genai)</option>
              <option value="OpenAI-Compatible">OpenAI-Compatible</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Model</label>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {provider === 'Gemini' ? (
                <>
                  <option value="gemini-4-hydrogen">gemini-4-hydrogen (Default)</option>
                  <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite</option>
                </>
              ) : (
                <>
                  <option value="gpt-4o-mini">gpt-4o-mini</option>
                  <option value="gpt-4o">gpt-4o</option>
                </>
              )}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Fallback Provider</label>
            <select
              value={fallbackProvider}
              onChange={(e) => setFallbackProvider(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="None">None</option>
              <option value="Gemini">Gemini</option>
              <option value="OpenAI-Compatible">OpenAI-Compatible</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Temperature</label>
            <input
              type="number"
              step="0.1"
              min="0"
              max="2"
              value={temperature}
              onChange={(e) => setTemperature(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Max Tokens</label>
            <input
              type="number"
              min="64"
              max="32768"
              value={maxTokens}
              onChange={(e) => setMaxTokens(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Daily Call Limit</label>
            <input
              type="number"
              min="1"
              max="1000000"
              value={dailyLimitCalls}
              onChange={(e) => setDailyLimitCalls(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>

          <div className="sm:col-span-3 flex flex-wrap items-center gap-3 pt-2">
            <button
              type="submit"
              className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer"
            >
              Save Provider Settings
            </button>
            <button
              type="button"
              disabled={testingTarget !== null}
              onClick={() => handleRealTest(provider)}
              className="px-4 py-2 text-sm font-semibold text-slate-900 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
            >
              {testingTarget === provider ? 'Testing Real Connection...' : `Test Live ${provider} Connection`}
            </button>
          </div>
        </form>
      </section>

      {/* Integration Limits & Scoring Weights */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h3 className="font-display text-base font-semibold text-slate-900">
          Tavily Limits, Outreach Rules &amp; Lead Scoring Weights
        </h3>

        <form onSubmit={handleSaveIntegrationSettings} className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Tavily Daily Limit</label>
            <input
              type="number"
              value={tavilyDailyLimit}
              onChange={(e) => setTavilyDailyLimit(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Tavily Monthly Limit</label>
            <input
              type="number"
              value={tavilyMonthlyLimit}
              onChange={(e) => setTavilyMonthlyLimit(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Search Concurrency</label>
            <input
              type="number"
              value={searchConcurrencyLimit}
              onChange={(e) => setSearchConcurrencyLimit(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Research Daily Limit</label>
            <input
              type="number"
              value={researchDailyLimit}
              onChange={(e) => setResearchDailyLimit(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">AI Daily Limit</label>
            <input
              type="number"
              value={aiDailyLimit}
              onChange={(e) => setAiDailyLimit(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Weight: No Website</label>
            <input
              type="number"
              value={wNoWebsite}
              onChange={(e) => setWNoWebsite(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Weight: Outdated Site</label>
            <input
              type="number"
              value={wOutdated}
              onChange={(e) => setWOutdated(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Weight: No Enquiry</label>
            <input
              type="number"
              value={wNoEnquiry}
              onChange={(e) => setWNoEnquiry(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Weight: No Booking</label>
            <input
              type="number"
              value={wNoBooking}
              onChange={(e) => setWNoBooking(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700 sm:mt-6 cursor-pointer">
            <input
              type="checkbox"
              checked={requireConsentOutreach}
              onChange={(e) => setRequireConsentOutreach(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300"
            />
            <span>Require explicit consent</span>
          </label>

          <div className="sm:col-span-3 lg:col-span-5">
            <button
              type="submit"
              className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              Save Integration &amp; Scoring Settings
            </button>
          </div>
        </form>

        {savedMsg && <p className="text-xs font-medium text-emerald-700">{savedMsg}</p>}
      </section>

      {/* Self-Hosted Messaging & Autonomous AI Admin Control Center */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Self-Hosted Chat &amp; Autonomous AI Admin Control Center
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Server-enforced Global AI toggle, Automatic vs Manual mode, Emergency STOP switch, message throttling, and allowed business hours.
            </p>
          </div>
          {chatControls && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={savingControls}
                onClick={() => void handleSaveChatControls({ globalAiEnabled: !chatControls.globalAiEnabled })}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                  chatControls.globalAiEnabled
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                Global AI: {chatControls.globalAiEnabled ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                disabled={savingControls}
                onClick={() =>
                  void handleSaveChatControls({
                    mode: chatControls.mode === 'automatic' ? 'manual' : 'automatic',
                  })
                }
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border bg-indigo-50 text-indigo-800 border-indigo-200 cursor-pointer"
              >
                Mode: {chatControls.mode === 'automatic' ? 'Automatic' : 'Manual Only'}
              </button>
              <button
                type="button"
                disabled={savingControls}
                onClick={() => void handleSaveChatControls({ emergencyStop: !chatControls.emergencyStop })}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                  chatControls.emergencyStop
                    ? 'bg-rose-600 text-white border-rose-700'
                    : 'bg-rose-50 text-rose-700 border-rose-200'
                }`}
              >
                {chatControls.emergencyStop ? 'EMERGENCY STOP ACTIVE (Click to Resume)' : 'Activate Emergency STOP'}
              </button>
            </div>
          )}
        </div>

        {chatControls && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveChatControls({
                maxAiRepliesPerConversation: chatControls.maxAiRepliesPerConversation,
                minAiReplyIntervalSeconds: chatControls.minAiReplyIntervalSeconds,
                maxMessagesPerMinutePerDevice: chatControls.maxMessagesPerMinutePerDevice,
                businessHours: chatControls.businessHours,
              });
            }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs"
          >
            <div>
              <label className="block font-medium text-slate-700 mb-1">Max AI Replies / Conversation</label>
              <input
                type="number"
                min={1}
                max={100}
                value={chatControls.maxAiRepliesPerConversation}
                onChange={(e) =>
                  setChatControls({
                    ...chatControls,
                    maxAiRepliesPerConversation: clampNumber(e.target.value, 1, 100, 8),
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Min Reply Interval (Seconds)</label>
              <input
                type="number"
                min={0}
                max={3600}
                value={chatControls.minAiReplyIntervalSeconds}
                onChange={(e) =>
                  setChatControls({
                    ...chatControls,
                    minAiReplyIntervalSeconds: clampNumber(e.target.value, 0, 3600, 2),
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Max Messages / Min / Device</label>
              <input
                type="number"
                min={1}
                max={300}
                value={chatControls.maxMessagesPerMinutePerDevice}
                onChange={(e) =>
                  setChatControls({
                    ...chatControls,
                    maxMessagesPerMinutePerDevice: clampNumber(e.target.value, 1, 300, 30),
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Business Hours Timezone</label>
              <input
                type="text"
                value={chatControls.businessHours.timezone}
                onChange={(e) =>
                  setChatControls({
                    ...chatControls,
                    businessHours: { ...chatControls.businessHours, timezone: e.target.value },
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Start Hour (0-23)</label>
              <input
                type="number"
                min={0}
                max={23}
                value={chatControls.businessHours.startHour}
                onChange={(e) =>
                  setChatControls({
                    ...chatControls,
                    businessHours: {
                      ...chatControls.businessHours,
                      startHour: clampNumber(e.target.value, 0, 23, 9),
                    },
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">End Hour (1-24)</label>
              <input
                type="number"
                min={1}
                max={24}
                value={chatControls.businessHours.endHour}
                onChange={(e) =>
                  setChatControls({
                    ...chatControls,
                    businessHours: {
                      ...chatControls.businessHours,
                      endHour: clampNumber(e.target.value, 1, 24, 21),
                    },
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <label className="flex items-center gap-2 text-slate-700 sm:mt-6 cursor-pointer">
              <input
                type="checkbox"
                checked={chatControls.businessHours.enabled}
                onChange={(e) =>
                  setChatControls({
                    ...chatControls,
                    businessHours: { ...chatControls.businessHours, enabled: e.target.checked },
                  })
                }
                className="w-4 h-4 rounded border-slate-300"
              />
              <span>Enforce Business Hours</span>
            </label>
            <label className="flex items-center gap-2 text-slate-700 sm:mt-6 cursor-pointer">
              <input
                type="checkbox"
                checked={chatControls.businessHours.allowWeekends}
                onChange={(e) =>
                  setChatControls({
                    ...chatControls,
                    businessHours: { ...chatControls.businessHours, allowWeekends: e.target.checked },
                  })
                }
                className="w-4 h-4 rounded border-slate-300"
              />
              <span>Allow Weekends</span>
            </label>

            <div className="sm:col-span-2 lg:col-span-4">
              <button
                type="submit"
                disabled={savingControls}
                className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                {savingControls ? 'Saving Controls...' : 'Save Self-Hosted AI & Safety Controls'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
};

export const UsageAndBillingView: React.FC<{ data: WorkspaceData }> = ({ data }) => {
  const [providerStatus, setProviderStatus] = useState<ProviderStatusResponse | null>(null);
  const [waSnapshot, setWaSnapshot] = useState<WhatsAppWorkspaceSnapshot | null>(null);

  useEffect(() => {
    authedFetch<ProviderStatusResponse>('/api/providers/status').then(setProviderStatus).catch(() => {});
    authedFetch<WhatsAppWorkspaceSnapshot>('/api/whatsapp/workspace').then(setWaSnapshot).catch(() => {});
  }, []);

  const totalAiCostUsd = data.aiUsage.reduce((a, b) => a + (b.estimatedCostUsd || 0), 0);
  const totalMetricCredits = data.usageMetrics.reduce((a, b) => a + (b.creditsUsed || 0), 0);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Tavily Daily / Monthly Credits</p>
          <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1">
            {providerStatus?.tavily.dailyUsed ?? 0} / {providerStatus?.tavily.dailyLimit ?? 200}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Monthly: {providerStatus?.tavily.monthlyUsed ?? 0} / {providerStatus?.tavily.monthlyLimit ?? 4000} · Cache Hits: {providerStatus?.tavily.cacheHits ?? 0}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">AI Calls &amp; Est. Spend</p>
          <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1">
            {data.aiUsage.length} calls
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono">
            Est. ${totalAiCostUsd.toFixed(4)} USD
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">WhatsApp Cloud API Messages</p>
          <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1">
            {waSnapshot?.usageStats.incomingCount ?? 0} in / {waSnapshot?.usageStats.outgoingCount ?? 0} out
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            AI: {waSnapshot?.usageStats.aiHandledCount ?? 0} · Human: {waSnapshot?.usageStats.humanHandledCount ?? 0} · Failed: {waSnapshot?.usageStats.failedCount ?? 0}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Tracked Workspace Usage Credits</p>
          <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1">
            {totalMetricCredits}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Across {data.usageMetrics.length} logged operations
          </p>
        </div>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Recent API &amp; Research Usage Events ({data.usageMetrics.length})
          </h3>
        </div>
        {data.usageMetrics.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">No metered API usage recorded yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.usageMetrics.slice(0, 40).map((m) => (
              <div key={m.id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-semibold text-slate-900">{m.service}</span>
                  {m.details && <p className="text-slate-600">{m.details}</p>}
                </div>
                <div className="text-right font-mono">
                  <span className="font-semibold text-slate-900">{m.creditsUsed} credit(s)</span> ·{' '}
                  <span className={m.status === 'success' ? 'text-emerald-700' : 'text-rose-700'}>{m.status}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

export const NotificationsView: React.FC<{ data: WorkspaceData }> = ({ data }) => (
  <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
    <div className="px-6 py-4 border-b border-slate-200">
      <h2 className="font-display text-base font-semibold text-slate-900">
        Notifications ({data.notifications.length})
      </h2>
      <p className="text-xs text-slate-500 mt-0.5">Real event triggers only—zero simulated alerts.</p>
    </div>
    {data.notifications.length === 0 ? (
      <p className="p-6 text-sm text-slate-500 text-center">No notifications generated yet.</p>
    ) : (
      <div className="divide-y divide-slate-100">
        {data.notifications.map((n) => (
          <div key={n.id} className="p-4 flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-slate-900">{n.title}</p>
              <p className="text-xs text-slate-600">{n.message}</p>
            </div>
            {!n.read && (
              <button
                type="button"
                onClick={() => updateRecord('notifications', n.id, { read: true })}
                className="px-3 py-1 text-xs font-medium text-indigo-700 bg-indigo-50 rounded-lg hover:bg-indigo-100 cursor-pointer shrink-0"
              >
                Mark Read
              </button>
            )}
          </div>
        ))}
      </div>
    )}
  </section>
);

export const AnalyticsView: React.FC<{ data: WorkspaceData }> = ({ data }) => {
  const totalLeads = data.leads.length;
  const won = data.leads.filter((l) => l.status === 'Won');
  const conversionRate = totalLeads ? ((won.length / totalLeads) * 100).toFixed(1) : '0.0';
  const avgScore = totalLeads
    ? (data.leads.reduce((a, b) => a + b.opportunityScore, 0) / totalLeads).toFixed(1)
    : '0.0';
  const totalAudits = data.websiteAudits.length;
  const httpsCount = data.websiteAudits.filter((a) => a.httpsEnabled).length;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Lead-to-Win Conversion Rate</p>
          <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1">{conversionRate}%</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Average Opportunity Score</p>
          <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1">{avgScore} / 100</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Websites Audited (HTTPS Active)</p>
          <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1">
            {httpsCount} / {totalAudits}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">10-Q Research Reports</p>
          <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1">{data.leadResearchReports.length}</p>
        </div>
      </div>
    </div>
  );
};

export const AdminPanelView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const [msg, setMsg] = useState<string | null>(null);
  const [qrOverview, setQrOverview] = useState<QrMessagingOverview | null>(null);
  const [waSnapshot, setWaSnapshot] = useState<WhatsAppWorkspaceSnapshot | null>(null);
  const [userPage, setUserPage] = useState(1);

  const loadAdminMetrics = () => {
    authedFetch<QrMessagingOverview>('/api/qr-messaging/overview').then(setQrOverview).catch(() => {});
    authedFetch<WhatsAppWorkspaceSnapshot>('/api/whatsapp/workspace').then(setWaSnapshot).catch(() => {});
  };

  useEffect(() => {
    loadAdminMetrics();
  }, []);

  const handleRoleChange = async (target: UserProfile, role: UserRole) => {
    await updateRecord('users', target.id, { role });
    const updatedAdmins = data.users
      .map((u) => (u.id === target.id ? { ...u, role } : u))
      .filter((u) => u.role === 'Master Admin' || u.role === 'Admin')
      .map((u) => u.email);
    await authedFetch('/api/admin/roles-sync', {
      method: 'POST',
      body: JSON.stringify({ adminEmails: updatedAdmins }),
    }).catch(() => {});
    await createRecord('auditLogs', {
      ownerId: profile.uid,
      actorEmail: profile.email,
      action: 'Role Updated',
      targetCollection: 'users',
      details: `Updated ${target.email} role to ${role}`,
      severity: 'warning',
    });
    setMsg(`Updated ${target.email} to ${role}.`);
  };

  const handleStatusChange = async (target: UserProfile, status: UserStatus) => {
    await updateRecord('users', target.id, { status });
    await createRecord('auditLogs', {
      ownerId: profile.uid,
      actorEmail: profile.email,
      action: 'Account Status Updated',
      targetCollection: 'users',
      details: `Updated ${target.email} status to ${status}`,
      severity: 'warning',
    });
    setMsg(`Updated ${target.email} status to ${status}.`);
  };

  const pendingDraftsCount =
    data.messageDrafts.filter((d) => d.status === 'Draft').length +
    data.generatedMessages.filter((m) => m.reviewStatus === 'Pending Review').length;
  const dueFollowUpsCount = data.followUpTasks.filter((t) => t.status === 'Due').length;
  const failedOpsCount =
    (waSnapshot?.usageStats.failedCount ?? 0) +
    (waSnapshot?.deadLetterJobs.length ?? 0) +
    data.backgroundJobs.filter((j) => j.status === 'Failed').length;
  const connectedDevicesCount = qrOverview?.activeConnectedDevicesCount ?? 0;
  const activeIntegrationsCount =
    (qrOverview?.officialAdapter.configured ? 1 : 0) + (connectedDevicesCount > 0 ? 1 : 0);
  const securityEventsCount = (qrOverview?.securityEvents.length ?? 0) + data.suppressionList.length;

  const usersPerPage = 10;
  const totalUserPages = Math.max(1, Math.ceil(data.users.length / usersPerPage));
  const pagedUsers = data.users.slice((userPage - 1) * usersPerPage, userPage * usersPerPage);

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Admin Operations, Messaging &amp; Integration Overview
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Live visibility into paired HackifyPro QR clients, Meta integration status, AI review drafts, CRM leads, and security telemetry.
            </p>
          </div>
          <button
            type="button"
            onClick={loadAdminMetrics}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh Overview
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="border border-slate-200 rounded-lg p-3.5">
            <p className="text-slate-500">Connected QR Devices</p>
            <p className="font-mono tabular-nums text-xl font-bold text-slate-900 mt-1">{connectedDevicesCount}</p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5">
            <p className="text-slate-500">Active Integrations</p>
            <p className="font-mono tabular-nums text-xl font-bold text-slate-900 mt-1">{activeIntegrationsCount}</p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5">
            <p className="text-slate-500">Pending AI Drafts</p>
            <p className="font-mono tabular-nums text-xl font-bold text-slate-900 mt-1">{pendingDraftsCount}</p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5">
            <p className="text-slate-500">Customer Leads</p>
            <p className="font-mono tabular-nums text-xl font-bold text-slate-900 mt-1">{data.leads.length}</p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5">
            <p className="text-slate-500">Follow-up Reminders Due</p>
            <p className="font-mono tabular-nums text-xl font-bold text-slate-900 mt-1">{dueFollowUpsCount}</p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5">
            <p className="text-slate-500">Failed Operations</p>
            <p className={`font-mono tabular-nums text-xl font-bold mt-1 ${failedOpsCount > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
              {failedOpsCount}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5">
            <p className="text-slate-500">Security &amp; DNC Events</p>
            <p className="font-mono tabular-nums text-xl font-bold text-slate-900 mt-1">{securityEventsCount}</p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5">
            <p className="text-slate-500">Integration Health</p>
            <p
              className={`font-semibold text-sm mt-1.5 ${
                qrOverview?.emergencyDisabled
                  ? 'text-rose-700'
                  : qrOverview?.officialAdapter.configured
                  ? 'text-emerald-700'
                  : 'text-amber-700'
              }`}
            >
              {qrOverview?.emergencyDisabled
                ? 'EMERGENCY STOPPED'
                : qrOverview?.officialAdapter.configured
                ? 'HEALTHY · Cloud API'
                : 'READY · Manual Companion'}
            </p>
          </div>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Admin Panel &amp; RBAC User Management ({data.users.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Roles are enforced in Firestore security rules, server-side authorization, and UI permissions.
            </p>
          </div>
          <div className="flex items-center gap-3">
            {msg && <span className="text-xs font-medium text-emerald-700">{msg}</span>}
            {totalUserPages > 1 && (
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  disabled={userPage <= 1}
                  onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  Prev
                </button>
                <span className="font-mono tabular-nums text-slate-600">
                  {userPage} / {totalUserPages}
                </span>
                <button
                  type="button"
                  disabled={userPage >= totalUserPages}
                  onClick={() => setUserPage((p) => Math.min(totalUserPages, p + 1))}
                  className="px-2.5 py-1 border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4 font-semibold">User</th>
                <th className="py-2.5 px-4 font-semibold">Role</th>
                <th className="py-2.5 px-4 font-semibold">Account Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pagedUsers.map((u) => {
                const isSelfMaster = u.email === 'nbmodapk@gmail.com';
                return (
                  <tr key={u.id}>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">{u.displayName}</p>
                      <p className="text-xs text-slate-500">{u.email}</p>
                    </td>
                    <td className="py-3 px-4">
                      <select
                        aria-label={`Role for ${u.email}`}
                        disabled={isSelfMaster}
                        value={u.role}
                        onChange={(e) => handleRoleChange(u, e.target.value as UserRole)}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white disabled:opacity-60"
                      >
                        <option value="Master Admin">Master Admin</option>
                        <option value="Admin">Admin</option>
                        <option value="Sales Manager">Sales Manager</option>
                        <option value="Sales Agent">Sales Agent</option>
                        <option value="Analyst">Analyst</option>
                      </select>
                    </td>
                    <td className="py-3 px-4">
                      <select
                        aria-label={`Status for ${u.email}`}
                        disabled={isSelfMaster}
                        value={u.status}
                        onChange={(e) => handleStatusChange(u, e.target.value as UserStatus)}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white disabled:opacity-60"
                      >
                        <option value="active">active</option>
                        <option value="pending">pending</option>
                        <option value="suspended">suspended</option>
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

export const SecurityCenterView: React.FC<{ data: WorkspaceData; profile?: UserProfile }> = ({ data, profile }) => {
  const [bizName, setBizName] = useState('');
  const [phone, setPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [reason, setReason] = useState('Customer requested Do Not Contact');
  const [eligibility, setEligibility] = useState<'DO NOT CONTACT' | 'OPTED OUT'>('DO NOT CONTACT');
  const [msg, setMsg] = useState<string | null>(null);
  const [chatSnapshot, setChatSnapshot] = useState<SelfHostedChatSnapshot | null>(null);
  const [blockIdentifier, setBlockIdentifier] = useState('');
  const [blockReason, setBlockReason] = useState('Spam or abuse violation');

  const loadChatSecurity = () => {
    authedFetch<SelfHostedChatSnapshot>('/api/chat/snapshot')
      .then(setChatSnapshot)
      .catch(() => {});
  };

  useEffect(() => {
    loadChatSecurity();
  }, []);

  const handleExportAllData = () => {
    const csv = exportLeadsToCsv(data.leads);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hackifypro-customer-data-export-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAddSuppression = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizName.trim() || !profile) return;
    await createRecord('suppressionList', {
      ownerId: profile.uid,
      businessName: clampString(bizName, 180),
      normalizedPhone: normalizeIndianPhone(phone) || undefined,
      normalizedDomain: normalizeDomain(website) || undefined,
      dedupKey: buildDedupKey({ businessName: bizName, city: 'Global', phone, website }),
      reason: clampString(reason, 300),
      eligibility,
      recordedByEmail: profile.email,
    });
    setBizName('');
    setPhone('');
    setWebsite('');
    setMsg('Added entry to global Do-Not-Contact & Suppression Ledger.');
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-indigo-600" />
          <h2 className="font-display text-base font-semibold text-slate-900">
            Security, Webhook Hardening &amp; Suppression Controls
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="border border-slate-200 rounded-lg p-4 space-y-1">
            <p className="font-semibold text-slate-900">Meta Webhook &amp; Prompt-Injection Guardrails</p>
            <p className="text-slate-600">
              All Meta webhooks verify HMAC-SHA256 <code className="font-mono">X-Hub-Signature-256</code> with constant-time comparison. Customer messages are sandboxed in untrusted delimiters and outgoing replies block secret patterns.
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-4 space-y-1">
            <p className="font-semibold text-slate-900">SSRF &amp; DNS Rebinding Protection</p>
            <p className="text-slate-600">
              Website Auditor and Media URL validation block localhost, private RFC1918/link-local/ULA IPs, and inspect redirect hops safely.
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-4 space-y-1">
            <p className="font-semibold text-slate-900">Opt-Out &amp; Suppression Enforcement</p>
            <p className="text-slate-600">
              {data.suppressionList.length} suppression entry(ies) and {data.leads.filter((l) => l.permissionStatus === 'Opted out').length} opted-out CRM lead(s) are blocked across Follow-ups, Queue, and Outbound Campaigns.
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-4 space-y-2">
            <p className="font-semibold text-slate-900">Customer Data Export</p>
            <button
              type="button"
              onClick={handleExportAllData}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CRM Records (CSV)
            </button>
          </div>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h3 className="font-display text-base font-semibold text-slate-900">
          Do-Not-Contact &amp; Suppression Ledger ({data.suppressionList.length})
        </h3>
        {profile && (
          <form onSubmit={handleAddSuppression} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <input
              type="text"
              required
              placeholder="Business Name *"
              value={bizName}
              onChange={(e) => setBizName(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Phone (10 digits)"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
            />
            <input
              type="text"
              placeholder="Domain (optional)"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <select
              value={eligibility}
              onChange={(e) => setEligibility(e.target.value as 'DO NOT CONTACT' | 'OPTED OUT')}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="DO NOT CONTACT">DO NOT CONTACT</option>
              <option value="OPTED OUT">OPTED OUT</option>
            </select>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Suppression
            </button>
            <input
              type="text"
              placeholder="Suppression reason..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="sm:col-span-2 lg:col-span-5 px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </form>
        )}
        {msg && <p className="text-xs text-emerald-700 font-medium">{msg}</p>}

        {data.suppressionList.length === 0 ? (
          <p className="text-xs text-slate-500">No businesses suppressed yet.</p>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
            {data.suppressionList.map((s) => (
              <div key={s.id} className="p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-semibold text-slate-900">{s.businessName}</span> ·{' '}
                  <span className="font-mono text-slate-600">{s.normalizedPhone || s.normalizedDomain || 'Name match'}</span>
                  <p className="text-slate-500">{s.reason} (by {s.recordedByEmail})</p>
                </div>
                <span className="px-2 py-0.5 font-semibold rounded bg-rose-50 text-rose-700">{s.eligibility}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Self-Hosted Chat Blocked Users & Abuse Reports */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Blocked Self-Hosted Chat Users ({chatSnapshot?.blockedUsers.length ?? 0})
            </h3>
            <button
              type="button"
              onClick={loadChatSecurity}
              className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
            >
              Refresh
            </button>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!blockIdentifier.trim()) return;
              await authedFetch('/api/chat/block', {
                method: 'POST',
                body: JSON.stringify({ identifier: blockIdentifier.trim(), reason: blockReason.trim() }),
              });
              setBlockIdentifier('');
              setMsg('Blocked identifier on self-hosted chat server.');
              loadChatSecurity();
            }}
            className="grid grid-cols-1 sm:grid-cols-3 gap-2"
          >
            <input
              type="text"
              required
              placeholder="Device ID, phone, or name..."
              value={blockIdentifier}
              onChange={(e) => setBlockIdentifier(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Reason..."
              value={blockReason}
              onChange={(e) => setBlockReason(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              className="px-3 py-2 text-xs font-semibold text-white bg-rose-600 rounded-lg hover:bg-rose-700 cursor-pointer"
            >
              Block Identifier
            </button>
          </form>
          {!chatSnapshot?.blockedUsers.length ? (
            <p className="text-xs text-slate-500">No blocked self-hosted chat users.</p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {chatSnapshot.blockedUsers.map((b) => (
                <div key={b.id} className="p-3 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-mono font-semibold text-slate-900">{b.identifier}</p>
                    <p className="text-slate-500">{b.reason} · by {b.blockedByEmail}</p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await authedFetch(`/api/chat/block/${encodeURIComponent(b.id)}`, { method: 'DELETE' });
                      loadChatSecurity();
                    }}
                    className="px-2.5 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer"
                  >
                    Unblock
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Self-Hosted Chat Abuse Reports ({chatSnapshot?.reports.length ?? 0})
          </h3>
          {!chatSnapshot?.reports.length ? (
            <p className="text-xs text-slate-500">No abuse or message reports submitted yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-72 overflow-y-auto">
              {chatSnapshot.reports.map((r) => (
                <div key={r.id} className="p-3 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{r.reason}</span>
                    <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-semibold">{r.status}</span>
                  </div>
                  <p className="text-slate-600 italic">&ldquo;{r.excerpt}&rdquo;</p>
                  <p className="text-[11px] text-slate-500">Reported by {r.reportedBy}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export const SystemHealthView: React.FC<{ data: WorkspaceData }> = ({ data }) => {
  const [health, setHealth] = useState<HealthSnapshot | null>(null);
  const [firestoreOk, setFirestoreOk] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(false);

  const runHealthCheck = async () => {
    setChecking(true);
    try {
      const [hRes, fsRes] = await Promise.all([
        fetch('/api/health').then((r) => r.json()) as Promise<HealthSnapshot>,
        testFirestoreConnection(),
      ]);
      setHealth(hRes);
      setFirestoreOk(fsRes.ok);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    runHealthCheck();
  }, []);

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Live System Health Center
          </h2>
          <button
            type="button"
            disabled={checking}
            onClick={runHealthCheck}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            Refresh Health
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3 text-xs">
          <div className="border border-slate-200 rounded-lg p-3.5">
            <p className="text-slate-500">Firestore Reachability</p>
            <p className={`font-semibold mt-1 ${firestoreOk ? 'text-emerald-700' : 'text-amber-700'}`}>
              {firestoreOk === null ? 'Checking...' : firestoreOk ? 'CONNECTED' : 'ERROR'}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5">
            <p className="text-slate-500">Google Maps Places</p>
            <p className={`font-semibold mt-1 ${health?.providers.googlePlacesConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>
              {health?.providers.googlePlacesConfigured ? 'CONNECTED' : 'NOT CONFIGURED'}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5">
            <p className="text-slate-500">Meta WhatsApp API</p>
            <p className={`font-semibold mt-1 ${health?.providers.whatsappConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>
              {health?.providers.whatsappConfigured ? 'CONNECTED' : 'NOT CONFIGURED'}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5">
            <p className="text-slate-500">Tavily Research</p>
            <p className={`font-semibold mt-1 ${health?.providers.tavilyConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>
              {health?.providers.tavilyConfigured ? 'CONNECTED' : 'NOT CONFIGURED'}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5">
            <p className="text-slate-500">Gemini API Key</p>
            <p className={`font-semibold mt-1 ${health?.providers.geminiConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>
              {health?.providers.geminiConfigured ? 'CONNECTED' : 'NOT CONFIGURED'}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5">
            <p className="text-slate-500">API Requests (Session)</p>
            <p className="font-mono tabular-nums font-semibold text-slate-900 mt-1">
              {health?.apiRequestsTotal ?? 0}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5">
            <p className="text-slate-500">Rate Limit Hits</p>
            <p className="font-mono tabular-nums font-semibold text-slate-900 mt-1">
              {health?.rateLimitHits ?? 0}
            </p>
          </div>
        </div>

        <div className="space-y-2 pt-2 border-t border-slate-100">
          <h3 className="text-xs font-semibold text-slate-800">
            Recent Server Diagnostic Events ({health?.recentErrors.length ?? 0})
          </h3>
          {!health?.recentErrors.length ? (
            <p className="text-xs text-slate-500">No server errors recorded in this runtime session.</p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {health.recentErrors.map((err) => (
                <div key={err.id} className="p-3 text-xs flex flex-wrap justify-between gap-2">
                  <span className="font-semibold text-rose-700">{err.component}: {err.message}</span>
                  <span className="font-mono text-slate-500">{err.timestamp}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Background Research &amp; Import Jobs ({data.backgroundJobs.length})
          </h3>
        </div>
        {data.backgroundJobs.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">No background jobs logged yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.backgroundJobs.map((j) => (
              <div key={j.id} className="p-4 flex items-center justify-between text-xs">
                <div>
                  <p className="font-semibold text-slate-900">{j.jobType} · {j.targetLabel}</p>
                  {j.errorMessage && <p className="text-rose-700">{j.errorMessage}</p>}
                </div>
                <span className="font-medium text-slate-700">{j.status}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

export const AuditLogsView: React.FC<{ data: WorkspaceData }> = ({ data }) => {
  const [page, setPage] = useState(1);
  const perPage = 15;
  const totalPages = Math.max(1, Math.ceil(data.auditLogs.length / perPage));
  const pagedLogs = data.auditLogs.slice((page - 1) * perPage, page * perPage);

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Immutable Audit Logs ({data.auditLogs.length})
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Append-only security and administration log enforced by Firestore rules.
          </p>
        </div>
        {totalPages > 1 && (
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <span className="font-mono tabular-nums text-slate-600">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        )}
      </div>
      {data.auditLogs.length === 0 ? (
        <p className="p-6 text-sm text-slate-500 text-center">No audit events recorded yet.</p>
      ) : (
        <div className="divide-y divide-slate-100">
          {pagedLogs.map((l) => (
            <div key={l.id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <p className="font-semibold text-slate-900">{l.action} · {l.targetCollection}</p>
                <p className="text-slate-600">{l.details}</p>
              </div>
              <span className="text-slate-500">{l.actorEmail} · {l.severity}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};

export const SettingsView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const currentSettings = data.systemSettings[0];
  const [preferredLanguage, setPreferredLanguage] = useState(
    profile.preferredLanguage || currentSettings?.defaultLanguage || 'Hinglish (Roman Hindi)'
  );
  const [retentionDays, setRetentionDays] = useState(String(currentSettings?.dataRetentionDays ?? 365));
  const [requireConsent, setRequireConsent] = useState(
    currentSettings?.requireExplicitConsentForFollowUps ?? true
  );
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedMsg(null);
    await updateRecord('users', profile.id, {
      preferredLanguage: clampString(preferredLanguage, 40),
    });
    if (profile.role === 'Master Admin' || profile.role === 'Admin') {
      await setRecordWithId('systemSettings', 'workspace_settings', {
        ownerId: profile.uid,
        companyName: 'HackifyPro',
        dataRetentionDays: clampNumber(retentionDays, 7, 3650, 365),
        requireExplicitConsentForFollowUps: requireConsent,
        defaultLanguage: clampString(preferredLanguage, 40),
      });
    }
    setSavedMsg('Workspace & language preferences saved.');
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 max-w-2xl">
      <div>
        <h2 className="font-display text-base font-semibold text-slate-900">
          Workspace &amp; Privacy Settings
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          HackifyPro AI Sales Engine · A product of HackifyPro · Manage your language preference and data retention policies.
        </p>
      </div>

      <form onSubmit={handleSaveSettings} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Preferred Sales Language</label>
          <select
            value={preferredLanguage}
            onChange={(e) => setPreferredLanguage(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            {SUPPORTED_LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </div>

        {(profile.role === 'Master Admin' || profile.role === 'Admin') && (
          <>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Data Retention Period (Days)
              </label>
              <input
                type="number"
                min="7"
                max="3650"
                value={retentionDays}
                onChange={(e) => setRetentionDays(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={requireConsent}
                onChange={(e) => setRequireConsent(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300"
              />
              <span>Require consent / non-opt-out verification before scheduling follow-ups</span>
            </label>
          </>
        )}

        <button
          type="submit"
          className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer"
        >
          Save Settings
        </button>
        {savedMsg && <p className="text-xs font-medium text-emerald-700">{savedMsg}</p>}
      </form>
    </section>
  );
};
