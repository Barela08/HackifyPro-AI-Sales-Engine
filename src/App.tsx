import { useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  setRecordWithId,
  testFirestoreConnection,
} from './firebase';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { Layout } from './components/Layout';
import { useWorkspaceData } from './hooks/useWorkspaceData';
import { authedFetch } from './lib/api';
import { canAccessModule } from './lib/rbac';
import { clampOptString, clampString } from './lib/validation';
import type { ModuleId, UserProfile } from './lib/types';

import { DashboardView } from './components/modules/DashboardView';
import {
  BusinessFinderView,
  BusinessResearchView,
  SearchHistoryView,
  SearchResultsView,
} from './components/modules/BusinessDiscoveryViews';
import {
  CompetitorResearchView,
  LeadIntelligenceView,
  WebsiteAuditorView,
} from './components/modules/IntelligenceAuditViews';
import {
  AISalesBrainView,
  buildKbContext,
  buildServicesContext,
  MessageQueueView,
  WhatsAppCopilotView,
  WhatsAppOutboundView,
} from './components/modules/SalesBrainAndWhatsAppViews';
import {
  ConversationManagerView,
  CustomerCrmView,
  FollowUpManagerView,
  QuotationManagerView,
  SalesPipelineView,
} from './components/modules/CrmPipelineViews';
import {
  BusinessCategoriesView,
  KnowledgeBaseView,
} from './components/modules/KnowledgeAndCatalogueViews';
import {
  AdminPanelView,
  AIProvidersView,
  AnalyticsView,
  AuditLogsView,
  NotificationsView,
  SecurityCenterView,
  SettingsView,
  SystemHealthView,
  UsageAndBillingView,
} from './components/modules/AdminSystemViews';
import {
  MessagingConnectionsView,
  QrMobilePairingView,
  WhatsAppCompanionView,
} from './components/modules/QrMessagingViews';
import {
  AiConversationsView,
  AutomationBuilderView,
  MessagingOverviewView,
  SelfHostedInboxView,
} from './components/modules/SelfHostedMessagingViews';
import {
  KapsoSettingsView,
  KapsoWhatsAppInboxView,
} from './components/modules/KapsoWhatsAppViews';

function MainApp() {
  const [authLoading, setAuthLoading] = useState(true);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [activeModule, setActiveModule] = useState<ModuleId>('dashboard');
  const pairToken =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('pairToken') : null;

  useEffect(() => {
    testFirestoreConnection();
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setAuthError(null);
      if (!user) {
        setFirebaseUser(null);
        setProfile(null);
        setAuthLoading(false);
        return;
      }
      setFirebaseUser(user);
      if (!user.emailVerified) {
        setProfile(null);
        setAuthLoading(false);
        return;
      }

      const userPath = `users/${user.uid}`;
      try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        if (snap.exists()) {
          setProfile({ id: snap.id, ...(snap.data() as Omit<UserProfile, 'id'>) });
        } else {
          const isMaster = user.email === 'nbmodapk@gmail.com';
          const newProfile = {
            uid: user.uid,
            email: clampString(user.email || '', 254),
            displayName: clampString(user.displayName || user.email?.split('@')[0] || 'HackifyPro User', 120),
            photoURL: clampOptString(user.photoURL || undefined, 500),
            role: isMaster ? ('Master Admin' as const) : ('Sales Agent' as const),
            status: 'active' as const,
            preferredLanguage: 'Hinglish (Roman Hindi)',
          };
          await setRecordWithId('users', user.uid, newProfile);
          setProfile({ id: user.uid, ...newProfile });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, userPath);
      } finally {
        setAuthLoading(false);
      }
    });
    return () => unsub();
  }, []);

  const ready = Boolean(firebaseUser && firebaseUser.emailVerified && profile && profile.status === 'active');
  const workspaceData = useWorkspaceData(
    firebaseUser?.uid ?? null,
    firebaseUser?.email ?? null,
    ready
  );

  // Sync live profile role/status updates from Firestore
  const liveProfile =
    workspaceData.users.find((u) => u.uid === firebaseUser?.uid) || profile;

  // Keep server-side Autonomous WhatsApp AI grounded in latest approved HackifyPro Services & KB
  useEffect(() => {
    if (!ready || workspaceData.loading) return;
    if (!workspaceData.services.length && !workspaceData.knowledgeDocs.length) return;
    authedFetch('/api/whatsapp/kb-sync', {
      method: 'POST',
      body: JSON.stringify({
        servicesText: buildServicesContext(workspaceData),
        kbText: buildKbContext(workspaceData),
      }),
    }).catch(() => {});
  }, [ready, workspaceData.loading, workspaceData.services, workspaceData.knowledgeDocs]);

  // Keep server-side Admin registry synced when Master Admin loads workspace users
  useEffect(() => {
    if (!ready || workspaceData.loading) return;
    if (liveProfile?.role !== 'Master Admin' && liveProfile?.role !== 'Admin') return;
    const adminEmails = workspaceData.users
      .filter((u) => u.role === 'Master Admin' || u.role === 'Admin')
      .map((u) => u.email);
    if (!adminEmails.length) return;
    authedFetch('/api/admin/roles-sync', {
      method: 'POST',
      body: JSON.stringify({ adminEmails }),
    }).catch(() => {});
  }, [ready, workspaceData.loading, liveProfile?.role, workspaceData.users]);

  if (pairToken) {
    return <QrMobilePairingView pairToken={pairToken} />;
  }

  const handleSignInGoogle = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setProfile(null);
    setActiveModule('dashboard');
  };

  if (!ready || !liveProfile || liveProfile.status !== 'active') {
    return (
      <AuthGate
        authLoading={authLoading}
        firebaseUser={firebaseUser}
        profile={liveProfile}
        authError={authError}
        onSignInGoogle={handleSignInGoogle}
        onSignOut={handleSignOut}
      />
    );
  }

  const unreadNotifications = workspaceData.notifications.filter((n) => !n.read).length;

  const renderModule = () => {
    if (!canAccessModule(liveProfile.role, activeModule)) {
      return (
        <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-rose-700">
          Access denied for role "{liveProfile.role}". Contact Master Admin to request module access.
        </div>
      );
    }

    switch (activeModule) {
      case 'dashboard':
        return <DashboardView data={workspaceData} onNavigate={setActiveModule} />;
      case 'business-finder':
        return <BusinessFinderView data={workspaceData} profile={liveProfile} onNavigate={setActiveModule} />;
      case 'search-results':
        return <SearchResultsView data={workspaceData} profile={liveProfile} onNavigate={setActiveModule} />;
      case 'search-history':
        return <SearchHistoryView data={workspaceData} />;
      case 'business-research':
        return <BusinessResearchView data={workspaceData} profile={liveProfile} />;
      case 'lead-intelligence':
        return <LeadIntelligenceView data={workspaceData} profile={liveProfile} />;
      case 'website-auditor':
        return <WebsiteAuditorView data={workspaceData} profile={liveProfile} />;
      case 'competitor-research':
        return <CompetitorResearchView data={workspaceData} profile={liveProfile} />;
      case 'ai-sales-brain':
        return <AISalesBrainView data={workspaceData} profile={liveProfile} />;
      case 'kapso-inbox':
        return <KapsoWhatsAppInboxView data={workspaceData} profile={liveProfile} onNavigate={setActiveModule} />;
      case 'kapso-settings':
        return <KapsoSettingsView data={workspaceData} profile={liveProfile} />;
      case 'whatsapp-copilot':
        return <WhatsAppCopilotView data={workspaceData} profile={liveProfile} />;
      case 'whatsapp-companion':
        return <WhatsAppCompanionView data={workspaceData} profile={liveProfile} />;
      case 'whatsapp-outbound':
        return <WhatsAppOutboundView data={workspaceData} profile={liveProfile} />;
      case 'message-queue':
        return <MessageQueueView data={workspaceData} profile={liveProfile} />;
      case 'messaging-overview':
        return <MessagingOverviewView data={workspaceData} profile={liveProfile} onNavigate={setActiveModule} />;
      case 'messaging-connections':
        return <MessagingConnectionsView data={workspaceData} profile={liveProfile} />;
      case 'self-hosted-inbox':
        return <SelfHostedInboxView data={workspaceData} profile={liveProfile} />;
      case 'ai-conversations':
        return <AiConversationsView data={workspaceData} profile={liveProfile} />;
      case 'automation-builder':
        return <AutomationBuilderView data={workspaceData} profile={liveProfile} />;
      case 'customer-crm':
        return <CustomerCrmView data={workspaceData} profile={liveProfile} />;
      case 'conversation-manager':
        return <ConversationManagerView data={workspaceData} />;
      case 'followup-manager':
        return <FollowUpManagerView data={workspaceData} profile={liveProfile} />;
      case 'sales-pipeline':
        return <SalesPipelineView data={workspaceData} />;
      case 'quotation-manager':
        return <QuotationManagerView data={workspaceData} profile={liveProfile} />;
      case 'business-categories':
        return <BusinessCategoriesView data={workspaceData} />;
      case 'knowledge-base':
        return <KnowledgeBaseView data={workspaceData} profile={liveProfile} />;
      case 'ai-providers':
        return <AIProvidersView data={workspaceData} profile={liveProfile} />;
      case 'usage-billing':
        return <UsageAndBillingView data={workspaceData} />;
      case 'notifications':
        return <NotificationsView data={workspaceData} />;
      case 'analytics':
        return <AnalyticsView data={workspaceData} />;
      case 'admin-panel':
        return <AdminPanelView data={workspaceData} profile={liveProfile} />;
      case 'security-center':
        return <SecurityCenterView data={workspaceData} profile={liveProfile} />;
      case 'system-health':
        return <SystemHealthView data={workspaceData} />;
      case 'audit-logs':
        return <AuditLogsView data={workspaceData} />;
      case 'settings':
        return <SettingsView data={workspaceData} profile={liveProfile} />;
      default:
        return <DashboardView data={workspaceData} onNavigate={setActiveModule} />;
    }
  };

  return (
    <Layout
      activeModule={activeModule}
      onSelectModule={setActiveModule}
      profile={liveProfile}
      unreadNotifications={unreadNotifications}
      onSignOut={handleSignOut}
    >
      {renderModule()}
    </Layout>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MainApp />
    </ErrorBoundary>
  );
}
