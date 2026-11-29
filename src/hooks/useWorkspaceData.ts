import { useEffect, useState } from 'react';
import {
  collection,
  onSnapshot,
  query,
  where,
  limit,
  orderBy,
  type QueryConstraint,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  AIConfigurationRecord,
  AIUsageRecord,
  AuditLogRecord,
  BackgroundJobRecord,
  BusinessRecord,
  BusinessResearchProfile,
  CompetitorResearchRecord,
  ConversationRecord,
  CustomerRecord,
  FollowUpTaskRecord,
  GeneratedMessageRecord,
  IntegrationSettingsRecord,
  KnowledgeDocumentRecord,
  LeadRecord,
  LeadResearchReportRecord,
  MessageDraftRecord,
  MessagePreparationJobRecord,
  NotificationRecord,
  QuotationRecord,
  SearchHistoryRecord,
  SearchJobRecord,
  ServiceCatalogueItem,
  SuppressionRecord,
  SystemSettingsRecord,
  UsageMetricRecord,
  UserProfile,
  WebsiteAuditRecord,
  KapsoConnectionRecord,
  KapsoContactRecord,
  KapsoConversationRecord,
  KapsoMessageRecord,
  KapsoWebhookEventRecord,
  KapsoAutomationSettingsRecord,
  KapsoTemplateRecord,
  KapsoFollowupRecord,
  KapsoAuditLogRecord,
} from '../lib/types';

function toMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  return 0;
}

function subscribeCollection<T extends { id: string; createdAt?: unknown }>(
  colName: string,
  uid: string,
  isMaster: boolean,
  teamShared: boolean,
  onData: (rows: T[]) => void,
  onErr?: (err: Error) => void
) {
  const constraints: QueryConstraint[] = [];
  if (!isMaster) {
    if (teamShared) {
      constraints.push(where('sharedWithTeam', '==', true));
    } else if (colName === 'users') {
      constraints.push(where('uid', '==', uid));
    } else {
      constraints.push(where('ownerId', '==', uid));
    }
    constraints.push(limit(250));
  } else {
    constraints.push(orderBy('createdAt', 'desc'), limit(250));
  }

  const q = query(collection(db, colName), ...constraints);
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as T);
      items.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
      onData(items);
    },
    (error) => {
      if (onErr) onErr(error);
      handleFirestoreError(error, OperationType.LIST, colName);
    }
  );
}

export interface WorkspaceData {
  loading: boolean;
  users: UserProfile[];
  businesses: BusinessRecord[];
  researchProfiles: BusinessResearchProfile[];
  leadResearchReports: LeadResearchReportRecord[];
  leads: LeadRecord[];
  websiteAudits: WebsiteAuditRecord[];
  competitors: CompetitorResearchRecord[];
  customers: CustomerRecord[];
  conversations: ConversationRecord[];
  messageDrafts: MessageDraftRecord[];
  generatedMessages: GeneratedMessageRecord[];
  messagePrepJobs: MessagePreparationJobRecord[];
  followUpTasks: FollowUpTaskRecord[];
  suppressionList: SuppressionRecord[];
  searchHistory: SearchHistoryRecord[];
  searchJobs: SearchJobRecord[];
  quotations: QuotationRecord[];
  services: ServiceCatalogueItem[];
  knowledgeDocs: KnowledgeDocumentRecord[];
  aiConfigs: AIConfigurationRecord[];
  integrationSettings: IntegrationSettingsRecord[];
  aiUsage: AIUsageRecord[];
  usageMetrics: UsageMetricRecord[];
  notifications: NotificationRecord[];
  systemSettings: SystemSettingsRecord[];
  auditLogs: AuditLogRecord[];
  backgroundJobs: BackgroundJobRecord[];
  whatsappConnections: KapsoConnectionRecord[];
  whatsappContacts: KapsoContactRecord[];
  whatsappConversations: KapsoConversationRecord[];
  whatsappMessages: KapsoMessageRecord[];
  whatsappWebhookEvents: KapsoWebhookEventRecord[];
  whatsappAutomationSettings: KapsoAutomationSettingsRecord[];
  whatsappTemplates: KapsoTemplateRecord[];
  whatsappFollowups: KapsoFollowupRecord[];
  whatsappAuditLogs: KapsoAuditLogRecord[];
}

export function useWorkspaceData(uid: string | null, email: string | null, ready: boolean): WorkspaceData {
  const [loading, setLoading] = useState(true);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [businesses, setBusinesses] = useState<BusinessRecord[]>([]);
  const [researchProfiles, setResearchProfiles] = useState<BusinessResearchProfile[]>([]);
  const [leadResearchReports, setLeadResearchReports] = useState<LeadResearchReportRecord[]>([]);
  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [websiteAudits, setWebsiteAudits] = useState<WebsiteAuditRecord[]>([]);
  const [competitors, setCompetitors] = useState<CompetitorResearchRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [messageDrafts, setMessageDrafts] = useState<MessageDraftRecord[]>([]);
  const [generatedMessages, setGeneratedMessages] = useState<GeneratedMessageRecord[]>([]);
  const [messagePrepJobs, setMessagePrepJobs] = useState<MessagePreparationJobRecord[]>([]);
  const [followUpTasks, setFollowUpTasks] = useState<FollowUpTaskRecord[]>([]);
  const [suppressionList, setSuppressionList] = useState<SuppressionRecord[]>([]);
  const [searchHistory, setSearchHistory] = useState<SearchHistoryRecord[]>([]);
  const [searchJobs, setSearchJobs] = useState<SearchJobRecord[]>([]);
  const [quotations, setQuotations] = useState<QuotationRecord[]>([]);
  const [services, setServices] = useState<ServiceCatalogueItem[]>([]);
  const [knowledgeDocs, setKnowledgeDocs] = useState<KnowledgeDocumentRecord[]>([]);
  const [aiConfigs, setAiConfigs] = useState<AIConfigurationRecord[]>([]);
  const [integrationSettings, setIntegrationSettings] = useState<IntegrationSettingsRecord[]>([]);
  const [aiUsage, setAiUsage] = useState<AIUsageRecord[]>([]);
  const [usageMetrics, setUsageMetrics] = useState<UsageMetricRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [systemSettings, setSystemSettings] = useState<SystemSettingsRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [backgroundJobs, setBackgroundJobs] = useState<BackgroundJobRecord[]>([]);
  const [whatsappConnections, setWhatsappConnections] = useState<KapsoConnectionRecord[]>([]);
  const [whatsappContacts, setWhatsappContacts] = useState<KapsoContactRecord[]>([]);
  const [whatsappConversations, setWhatsappConversations] = useState<KapsoConversationRecord[]>([]);
  const [whatsappMessages, setWhatsappMessages] = useState<KapsoMessageRecord[]>([]);
  const [whatsappWebhookEvents, setWhatsappWebhookEvents] = useState<KapsoWebhookEventRecord[]>([]);
  const [whatsappAutomationSettings, setWhatsappAutomationSettings] = useState<KapsoAutomationSettingsRecord[]>([]);
  const [whatsappTemplates, setWhatsappTemplates] = useState<KapsoTemplateRecord[]>([]);
  const [whatsappFollowups, setWhatsappFollowups] = useState<KapsoFollowupRecord[]>([]);
  const [whatsappAuditLogs, setWhatsappAuditLogs] = useState<KapsoAuditLogRecord[]>([]);

  useEffect(() => {
    if (!ready || !uid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const isMaster = email === 'nbmodapk@gmail.com';

    const unsubs = [
      subscribeCollection<UserProfile>('users', uid, isMaster, false, (rows) => {
        setUsers(rows);
        setLoading(false);
      }),
      subscribeCollection<BusinessRecord>('businesses', uid, isMaster, false, setBusinesses),
      subscribeCollection<BusinessResearchProfile>('businessResearch', uid, isMaster, false, setResearchProfiles),
      subscribeCollection<LeadResearchReportRecord>('leadResearch', uid, isMaster, false, setLeadResearchReports),
      subscribeCollection<LeadRecord>('leads', uid, isMaster, false, setLeads),
      subscribeCollection<WebsiteAuditRecord>('websiteAudits', uid, isMaster, false, setWebsiteAudits),
      subscribeCollection<CompetitorResearchRecord>('competitorResearch', uid, isMaster, false, setCompetitors),
      subscribeCollection<CustomerRecord>('customers', uid, isMaster, false, setCustomers),
      subscribeCollection<ConversationRecord>('conversations', uid, isMaster, false, setConversations),
      subscribeCollection<MessageDraftRecord>('messageDrafts', uid, isMaster, false, setMessageDrafts),
      subscribeCollection<GeneratedMessageRecord>('generatedMessages', uid, isMaster, false, setGeneratedMessages),
      subscribeCollection<MessagePreparationJobRecord>('messagePreparationJobs', uid, isMaster, false, setMessagePrepJobs),
      subscribeCollection<FollowUpTaskRecord>('followUpTasks', uid, isMaster, false, setFollowUpTasks),
      subscribeCollection<SuppressionRecord>('suppressionList', uid, isMaster, false, setSuppressionList),
      subscribeCollection<SearchHistoryRecord>('searchHistory', uid, isMaster, false, setSearchHistory),
      subscribeCollection<SearchJobRecord>('searchJobs', uid, isMaster, false, setSearchJobs),
      subscribeCollection<QuotationRecord>('quotations', uid, isMaster, false, setQuotations),
      subscribeCollection<ServiceCatalogueItem>('serviceCatalogue', uid, isMaster, true, setServices),
      subscribeCollection<KnowledgeDocumentRecord>('knowledgeDocuments', uid, isMaster, true, setKnowledgeDocs),
      subscribeCollection<AIConfigurationRecord>('aiConfigurations', uid, isMaster, false, setAiConfigs),
      subscribeCollection<IntegrationSettingsRecord>('integrationSettings', uid, isMaster, false, setIntegrationSettings),
      subscribeCollection<AIUsageRecord>('aiUsage', uid, isMaster, false, setAiUsage),
      subscribeCollection<UsageMetricRecord>('usageMetrics', uid, isMaster, false, setUsageMetrics),
      subscribeCollection<NotificationRecord>('notifications', uid, isMaster, false, setNotifications),
      subscribeCollection<SystemSettingsRecord>('systemSettings', uid, isMaster, false, setSystemSettings),
      subscribeCollection<AuditLogRecord>('auditLogs', uid, isMaster, false, setAuditLogs),
      subscribeCollection<BackgroundJobRecord>('backgroundJobs', uid, isMaster, false, setBackgroundJobs),
      subscribeCollection<KapsoConnectionRecord>('whatsapp_connections', uid, isMaster, false, setWhatsappConnections),
      subscribeCollection<KapsoContactRecord>('whatsapp_contacts', uid, isMaster, false, setWhatsappContacts),
      subscribeCollection<KapsoConversationRecord>('whatsapp_conversations', uid, isMaster, false, setWhatsappConversations),
      subscribeCollection<KapsoMessageRecord>('whatsapp_messages', uid, isMaster, false, setWhatsappMessages),
      subscribeCollection<KapsoWebhookEventRecord>('whatsapp_webhook_events', uid, isMaster, false, setWhatsappWebhookEvents),
      subscribeCollection<KapsoAutomationSettingsRecord>('whatsapp_automation_settings', uid, isMaster, false, setWhatsappAutomationSettings),
      subscribeCollection<KapsoTemplateRecord>('whatsapp_templates', uid, isMaster, false, setWhatsappTemplates),
      subscribeCollection<KapsoFollowupRecord>('whatsapp_followups', uid, isMaster, false, setWhatsappFollowups),
      subscribeCollection<KapsoAuditLogRecord>('whatsapp_audit_logs', uid, isMaster, false, setWhatsappAuditLogs),
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [uid, email, ready]);

  return {
    loading,
    users,
    businesses,
    researchProfiles,
    leadResearchReports,
    leads,
    websiteAudits,
    competitors,
    customers,
    conversations,
    messageDrafts,
    generatedMessages,
    messagePrepJobs,
    followUpTasks,
    suppressionList,
    searchHistory,
    searchJobs,
    quotations,
    services,
    knowledgeDocs,
    aiConfigs,
    integrationSettings,
    aiUsage,
    usageMetrics,
    notifications,
    systemSettings,
    auditLogs,
    backgroundJobs,
    whatsappConnections,
    whatsappContacts,
    whatsappConversations,
    whatsappMessages,
    whatsappWebhookEvents,
    whatsappAutomationSettings,
    whatsappTemplates,
    whatsappFollowups,
    whatsappAuditLogs,
  };
}
