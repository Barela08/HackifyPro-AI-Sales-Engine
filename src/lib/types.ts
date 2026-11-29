export type UserRole = 'Master Admin' | 'Admin' | 'Sales Manager' | 'Sales Agent' | 'Analyst';
export type UserStatus = 'active' | 'suspended' | 'pending';

export type VerificationState =
  | 'Verified present'
  | 'Verified absent'
  | 'Not detected'
  | 'Unable to verify';

export type WebsiteClassification =
  | 'NO WEBSITE FOUND'
  | 'WEBSITE VERIFIED'
  | 'WEBSITE UNAVAILABLE'
  | 'WEBSITE OUTDATED'
  | 'WEBSITE NEEDS IMPROVEMENT'
  | 'WEBSITE STATUS UNCERTAIN'
  | 'MANUAL VERIFICATION REQUIRED';

export type ContactEligibility =
  | 'CONSENT VERIFIED'
  | 'CUSTOMER INITIATED'
  | 'CONTACT PERMISSION UNKNOWN'
  | 'DO NOT CONTACT'
  | 'OPTED OUT';

export type LeadCategory =
  | 'Hot'
  | 'Warm'
  | 'Cold'
  | 'Needs Verification'
  | 'Not Suitable';

export type LeadStatus =
  | 'New'
  | 'New Lead'
  | 'Researching'
  | 'Engaged'
  | 'Qualified'
  | 'Message Prepared'
  | 'Contacted'
  | 'Responded'
  | 'Interested'
  | 'Demo Requested'
  | 'Proposal Required'
  | 'Proposal Sent'
  | 'Negotiation'
  | 'Won'
  | 'Lost'
  | 'Do Not Contact';

export type PermissionStatus =
  | 'Permission pending'
  | 'Opted in'
  | 'Public business contact'
  | 'Opted out'
  | 'Do not contact';

export const LEAD_PIPELINE_STAGES: LeadStatus[] = [
  'New',
  'Engaged',
  'Researching',
  'Qualified',
  'Message Prepared',
  'Contacted',
  'Responded',
  'Interested',
  'Demo Requested',
  'Proposal Required',
  'Proposal Sent',
  'Negotiation',
  'Won',
  'Lost',
  'Do Not Contact',
];

export const OPPORTUNITY_SEARCH_MODES = [
  { id: 'without_website', label: 'Businesses without websites' },
  { id: 'outdated_website', label: 'Businesses with outdated websites' },
  { id: 'needs_improvement', label: 'Websites needing improvement' },
  { id: 'no_booking', label: 'Missing online booking' },
  { id: 'no_enquiry', label: 'Missing enquiry forms' },
  { id: 'weak_digital_presence', label: 'Weak digital presence' },
  { id: 'all', label: 'All businesses in selected categories' },
] as const;

export type OpportunitySearchMode = (typeof OPPORTUNITY_SEARCH_MODES)[number]['id'];

export const SUPPORTED_COUNTRIES = [
  'India',
  'United Arab Emirates',
  'Singapore',
  'United Kingdom',
  'United States',
  'Australia',
  'Other',
] as const;

export const BUSINESS_CATEGORIES = [
  'Restaurants and cafes',
  'Hotels',
  'Hospitals and clinics',
  'Salons and spas',
  'Gyms and fitness centres',
  'Coaching classes',
  'Schools and colleges',
  'Real estate agencies',
  'Travel agencies',
  'Car and bike rental businesses',
  'Repair and service centres',
  'Manufacturers',
  'Wholesalers',
  'Retail shops',
  'Local service providers',
  'Other small and medium businesses',
] as const;

// Keep legacy alias for backwards compatibility across imports
export const INDIAN_BUSINESS_CATEGORIES = BUSINESS_CATEGORIES;

export const INDIAN_STATES = [
  'Maharashtra',
  'Karnataka',
  'Delhi',
  'Tamil Nadu',
  'Telangana',
  'Gujarat',
  'West Bengal',
  'Rajasthan',
  'Uttar Pradesh',
  'Kerala',
  'Punjab',
  'Haryana',
  'Madhya Pradesh',
  'Bihar',
  'Odisha',
  'Assam',
  'Goa',
  'Chandigarh',
  'Uttarakhand',
  'Jharkhand',
  'Chhattisgarh',
  'Himachal Pradesh',
  'Jammu and Kashmir',
  'Other India',
] as const;

export type ModuleId =
  | 'dashboard'
  | 'messaging-overview'
  | 'self-hosted-inbox'
  | 'ai-conversations'
  | 'automation-builder'
  | 'business-finder'
  | 'search-results'
  | 'business-research'
  | 'lead-intelligence'
  | 'website-auditor'
  | 'competitor-research'
  | 'ai-sales-brain'
  | 'whatsapp-copilot'
  | 'whatsapp-companion'
  | 'whatsapp-outbound'
  | 'kapso-inbox'
  | 'kapso-settings'
  | 'message-queue'
  | 'messaging-connections'
  | 'customer-crm'
  | 'conversation-manager'
  | 'followup-manager'
  | 'sales-pipeline'
  | 'quotation-manager'
  | 'business-categories'
  | 'knowledge-base'
  | 'search-history'
  | 'ai-providers'
  | 'usage-billing'
  | 'notifications'
  | 'analytics'
  | 'admin-panel'
  | 'security-center'
  | 'system-health'
  | 'audit-logs'
  | 'settings';

export interface UserProfile {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  status: UserStatus;
  preferredLanguage?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RoleRecord {
  id: string;
  ownerId: string;
  roleName: UserRole;
  description: string;
  permissions: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type WebsitePriorityGroup = 1 | 2 | 3;

export type WebsiteFilterTab =
  | 'all'
  | 'website_available'
  | 'website_not_found'
  | 'website_needs_improvement'
  | 'website_verification_pending';

export type ProviderHealthEnum =
  | 'CONNECTED'
  | 'NOT CONFIGURED'
  | 'ERROR'
  | 'RATE LIMITED'
  | 'PERMISSION REQUIRED';

export type SourceAttributionTag =
  | 'Google Places'
  | 'Tavily Research'
  | 'Official Website'
  | 'Manually Verified'
  | 'AI Analysis'
  | 'OpenStreetMap'
  | 'Serper Search'
  | 'CSV Import';

export interface BusinessRecord {
  id: string;
  ownerId: string;
  businessName: string;
  category: string;
  country?: string;
  city: string;
  district?: string;
  state: string;
  area?: string;
  pinCode?: string;
  address?: string;
  website?: string;
  websiteStatus?: WebsiteClassification;
  phone?: string;
  email?: string;
  socialLinks?: string;
  openingHours?: string;
  description?: string;
  placeId?: string;
  rating?: number;
  userRatingCount?: number;
  sourceType: 'OpenStreetMap' | 'Tavily Research' | 'Google Places' | 'Serper Search' | 'CSV Import' | 'Manual Entry';
  sourceAttribution?: string;
  conflictingSignals?: string;
  sourceUrl?: string;
  verificationStatus: 'Verified present' | 'Unverified public listing' | 'Manual entry';
  researchStatus: 'Pending' | 'Researched' | 'Audit Complete' | 'Failed';
  dedupKey: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BusinessResearchProfile {
  id: string;
  ownerId: string;
  businessId: string;
  businessName: string;
  servicesOffered?: string;
  websiteStatus: VerificationState;
  websiteClassification?: WebsiteClassification;
  mobileResponsive?: VerificationState;
  httpsStatus?: VerificationState;
  bookingOption?: VerificationState;
  enquiryOption?: VerificationState;
  seoSignals?: string;
  evidenceSummary?: string;
  sourcesChecked?: string;
  confidence: 'High' | 'Medium' | 'Low';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LeadResearchReportRecord {
  id: string;
  ownerId: string;
  leadId?: string;
  businessId: string;
  businessName: string;
  websiteClassification: WebsiteClassification;
  confidenceScore: number;
  whatBusinessDoes: string;
  customersServed: string;
  servicesOffered: string;
  hasOfficialWebsite: string;
  websiteEvidence: string;
  visibleDigitalProblems: string;
  hackifyProOpportunity: string;
  recommendedService: string;
  relevantFirstConversation: string;
  needsHumanVerification: string;
  verifiedFacts: string;
  aiAnalysis: string;
  assumptions: string;
  sourceUrls?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LeadRecord {
  id: string;
  ownerId: string;
  assignedTo: string;
  businessId?: string;
  placeId?: string;
  businessName: string;
  category: string;
  country?: string;
  city: string;
  state: string;
  area?: string;
  phone?: string;
  email?: string;
  website?: string;
  socialLinks?: string;
  source?: string;
  sourceAttribution?: string;
  conflictingSignals?: string;
  sourceUrls?: string;
  researchDate?: string;
  websiteStatus?: WebsiteClassification;
  researchEvidence?: string;
  opportunityScore: number;
  confidenceScore?: number;
  leadCategory?: LeadCategory;
  manualScoreReason?: string;
  aiSummary?: string;
  interestedService?: string;
  permissionStatus: PermissionStatus;
  contactEligibility?: ContactEligibility;
  status: LeadStatus | string;
  dealValueInr: number;
  nextFollowUp?: string;
  notes?: string;
  handoffNotes?: string;
  preferredLanguage?: string;
  lastContactDate?: string;
  lostReason?: string;
  nextAction?: string;
  archived: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WebsiteAuditRecord {
  id: string;
  ownerId: string;
  url: string;
  businessName?: string;
  websiteClassification?: WebsiteClassification;
  httpStatus: number;
  httpsEnabled: boolean;
  loadTimeMs: number;
  pageTitle?: string;
  metaDescription?: string;
  mobileViewport: VerificationState;
  contactSignals?: VerificationState;
  bookingSignals?: VerificationState;
  enquirySignals?: VerificationState;
  seoSignals?: VerificationState;
  accessibilitySignals?: VerificationState;
  productPresentationSignals?: VerificationState;
  brokenLinksCount?: number;
  sourcesChecked?: string;
  reportSummary: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CompetitorResearchRecord {
  id: string;
  ownerId: string;
  targetBusiness: string;
  city: string;
  category: string;
  competitorNames?: string;
  findings: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomerRecord {
  id: string;
  ownerId: string;
  leadId?: string;
  businessName: string;
  contactName?: string;
  phone?: string;
  email?: string;
  city?: string;
  state?: string;
  consentStatus: 'Opted in' | 'Pending' | 'Opted out';
  preferredLanguage?: string;
  totalContractValueInr: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ConversationRecord {
  id: string;
  ownerId: string;
  leadId?: string;
  businessName: string;
  channel: 'WhatsApp Manual' | 'AI Chat Workspace' | 'Phone Call' | 'Email';
  language: string;
  stage: string;
  lastCustomerMessage?: string;
  lastSuggestedReply?: string;
  detectedIntent?: string;
  markedAsSent: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MessageDraftRecord {
  id: string;
  ownerId: string;
  leadId?: string;
  businessName: string;
  tone: string;
  language: string;
  content: string;
  status: 'Draft' | 'Copied' | 'Manually Marked Sent';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GeneratedMessageRecord {
  id: string;
  ownerId: string;
  jobId?: string;
  leadId: string;
  businessName: string;
  city?: string;
  category?: string;
  phone?: string;
  websiteStatus?: WebsiteClassification;
  contactEligibility: ContactEligibility;
  language: string;
  stage: string;
  message: string;
  reviewStatus: 'Pending Review' | 'Approved' | 'Rejected' | 'Copied' | 'Manually Marked Contacted';
  errorMessage?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MessagePreparationJobRecord {
  id: string;
  ownerId: string;
  title: string;
  totalSelected: number;
  completedCount: number;
  failedCount: number;
  language: string;
  status: 'Queued' | 'Running' | 'Completed' | 'Cancelled' | 'Failed';
  errorMessage?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FollowUpTaskRecord {
  id: string;
  ownerId: string;
  leadId?: string;
  businessName: string;
  dueDate: string;
  priority: 'High' | 'Medium' | 'Low';
  reason: string;
  draftMessage?: string;
  status: 'Due' | 'Completed' | 'Cancelled (Opt-Out)';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SuppressionRecord {
  id: string;
  ownerId: string;
  businessName: string;
  normalizedPhone?: string;
  normalizedDomain?: string;
  dedupKey: string;
  reason: string;
  eligibility: 'DO NOT CONTACT' | 'OPTED OUT';
  recordedByEmail: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SearchHistoryRecord {
  id: string;
  ownerId: string;
  queryLabel: string;
  country: string;
  locations: string;
  categories: string;
  opportunityMode: string;
  providersUsed: string;
  resultCount: number;
  savedAsPreset: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SearchJobRecord {
  id: string;
  ownerId: string;
  queryLabel: string;
  status: 'Queued' | 'Running' | 'Completed' | 'Cancelled' | 'Failed';
  page: number;
  resultCount: number;
  errorMessage?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface QuotationRecord {
  id: string;
  ownerId: string;
  leadId?: string;
  businessName: string;
  serviceName: string;
  amountInr: number;
  deliveryEstimate?: string;
  scopeSummary?: string;
  status: 'Draft' | 'Sent' | 'Approved' | 'Rejected';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ServiceCatalogueItem {
  id: string;
  ownerId: string;
  sharedWithTeam: boolean;
  name: string;
  description: string;
  features?: string;
  startingPriceInr: number;
  pricingModel: string;
  deliveryEstimate?: string;
  supportPeriod?: string;
  available: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KnowledgeDocumentRecord {
  id: string;
  ownerId: string;
  sharedWithTeam: boolean;
  title: string;
  category: 'Service Catalogue' | 'Pricing' | 'FAQ' | 'Company Profile' | 'Policy' | 'Portfolio';
  fileType: string;
  version: number;
  content: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AIConfigurationRecord {
  id: string;
  ownerId: string;
  provider: 'Gemini' | 'OpenAI-Compatible';
  model: string;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
  dailyLimitCalls: number;
  fallbackProvider?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface IntegrationSettingsRecord {
  id: string;
  ownerId: string;
  tavilyDailyLimit: number;
  tavilyMonthlyLimit: number;
  searchConcurrencyLimit: number;
  researchDailyLimit: number;
  aiDailyLimit: number;
  requireExplicitConsentForOutreach: boolean;
  scoringWeightNoWebsite: number;
  scoringWeightOutdatedWebsite: number;
  scoringWeightMissingEnquiry: number;
  scoringWeightMissingBooking: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AIUsageRecord {
  id: string;
  ownerId: string;
  provider: string;
  model: string;
  feature: string;
  estimatedCostUsd: number;
  status: 'success' | 'error';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UsageMetricRecord {
  id: string;
  ownerId: string;
  service: 'Tavily Search' | 'Tavily Extract' | 'Tavily Crawl' | 'Website Verification' | 'AI Research' | 'AI Sales Brain' | 'Business Discovery';
  creditsUsed: number;
  status: 'success' | 'error' | 'rate_limited';
  details?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface NotificationRecord {
  id: string;
  ownerId: string;
  eventType: string;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'critical';
  read: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SystemSettingsRecord {
  id: string;
  ownerId: string;
  companyName: string;
  dataRetentionDays: number;
  requireExplicitConsentForFollowUps: boolean;
  defaultLanguage: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLogRecord {
  id: string;
  ownerId: string;
  actorEmail: string;
  action: string;
  targetCollection: string;
  details: string;
  severity: 'info' | 'warning' | 'critical';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BackgroundJobRecord {
  id: string;
  ownerId: string;
  jobType: 'Business Discovery' | 'Website Audit' | 'CSV Import' | 'Tavily Research' | 'Message Preparation';
  targetLabel: string;
  status: 'Queued' | 'Running' | 'Completed' | 'Cancelled' | 'Failed';
  errorMessage?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type WhatsAppMessageDirection = 'inbound' | 'outbound';
export type WhatsAppDeliveryStatus = 'received' | 'queued' | 'sent' | 'delivered' | 'read' | 'failed';

export interface WhatsAppMessageEntry {
  id: string;
  wamid?: string;
  direction: WhatsAppMessageDirection;
  type: 'text' | 'template' | 'image' | 'document' | 'audio' | 'video' | 'interactive' | 'unknown';
  body: string;
  mediaUrl?: string;
  templateName?: string;
  senderType: 'customer' | 'ai' | 'human';
  language?: string;
  intent?: string;
  sentiment?: string;
  confidence?: number;
  status: WhatsAppDeliveryStatus;
  errorDetails?: string;
  timestamp: string;
}

export interface CustomerConversationMemory {
  customerName?: string;
  businessName?: string;
  city?: string;
  preferredLanguage: string;
  projectType?: string;
  requirements?: string;
  budgetRange?: string;
  timeline?: string;
  contactPreference?: string;
  previousDiscussions: string[];
  questionsAnswered: string[];
  pendingInformation: string[];
  salesStage: LeadStatus;
  leadScore: number;
  scoreExplanation: string;
  humanHandoff: boolean;
  handoffReason?: string;
  aiPaused: boolean;
  aiSummary?: string;
  optedOut: boolean;
}

export interface WhatsAppCloudConversation {
  phone: string;
  waId: string;
  profileName?: string;
  leadId?: string;
  lastInboundAt?: string;
  lastMessageAt: string;
  unreadCount: number;
  memory: CustomerConversationMemory;
  messages: WhatsAppMessageEntry[];
}

export interface WhatsAppWebhookLog {
  id: string;
  receivedAt: string;
  method: 'GET' | 'POST';
  signatureValid: boolean;
  eventSummary: string;
  statusCode: number;
  error?: string;
}

export interface WhatsAppQueueJob {
  id: string;
  wamid: string;
  phone: string;
  attempts: number;
  maxAttempts: number;
  status: 'queued' | 'processing' | 'completed' | 'dead_letter';
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WhatsAppOutboundCampaign {
  id: string;
  title: string;
  phone: string;
  businessName: string;
  leadId?: string;
  templateName?: string;
  languageCode: string;
  messageBody: string;
  eligibility: ContactEligibility;
  scheduledAt: string;
  status: 'Scheduled' | 'Sent' | 'Failed' | 'Blocked (Eligibility/Opt-Out)';
  wamid?: string;
  errorMessage?: string;
  createdByEmail: string;
  createdAt: string;
}

export type InboxFilterId =
  | 'all'
  | 'unread'
  | 'new_enquiries'
  | 'ai_handled'
  | 'human_handled'
  | 'interested'
  | 'pending_handoff'
  | 'followup_required'
  | 'closed';

export interface BulkCampaignRecipientPreview {
  leadId?: string;
  businessName: string;
  phone: string;
  city?: string;
  category?: string;
  websiteStatus?: WebsiteClassification;
  eligibility: ContactEligibility;
  eligible: boolean;
  blockedReason?: string;
  requiresTemplate: boolean;
  messageBody: string;
  templateName?: string;
  languageCode: string;
  status: 'Prepared' | 'Queued' | 'Sent' | 'Failed' | 'Blocked' | 'Cancelled';
  wamid?: string;
  errorMessage?: string;
  sentAt?: string;
}

export interface BulkCampaignBatch {
  id: string;
  title: string;
  mode: 'template' | 'freeform_24h';
  templateName?: string;
  languageCode: string;
  status: 'Prepared' | 'Running' | 'Paused' | 'Cancelled' | 'Completed' | 'Emergency Stopped';
  totalSelected: number;
  eligibleCount: number;
  blockedCount: number;
  sentCount: number;
  failedCount: number;
  recipients: BulkCampaignRecipientPreview[];
  createdByEmail: string;
  createdAt: string;
  updatedAt: string;
}

export interface CoverageAreaTask {
  id: string;
  areaLabel: string;
  category: string;
  method: 'text' | 'nearby' | 'both';
  status: 'pending' | 'running' | 'completed' | 'failed';
  pagesFetched: number;
  resultsReturned: number;
  uniqueAdded: number;
  duplicatesRemoved: number;
  nextPageToken?: string;
  error?: string;
  updatedAt: string;
}

export interface CoverageDiscoveredBusiness {
  placeId?: string;
  businessName: string;
  category: string;
  country: string;
  state: string;
  city: string;
  district?: string;
  area?: string;
  pinCode?: string;
  address?: string;
  phone?: string;
  website?: string;
  googleMapsUri?: string;
  businessStatus?: string;
  rating?: number;
  userRatingCount?: number;
  sourceType: 'Google Places' | 'OpenStreetMap' | 'Tavily Research';
  sourceAttribution: string[];
  websiteStatus: WebsiteClassification;
  conflictingSignals?: string;
  dedupKey: string;
  discoveredAt: string;
}

export interface CoverageJobRecord {
  id: string;
  ownerEmail: string;
  country: string;
  state: string;
  city: string;
  district?: string;
  pinCode?: string;
  keyword?: string;
  radiusMeters: number;
  searchMethod: 'text' | 'nearby' | 'both';
  categories: string[];
  areas: string[];
  status: 'Running' | 'Paused' | 'Completed' | 'Partial (Errors)';
  tasks: CoverageAreaTask[];
  stats: {
    totalAreas: number;
    completedAreas: number;
    pendingAreas: number;
    failedAreas: number;
    categoriesSearched: number;
    resultsReturned: number;
    uniqueDiscovered: number;
    duplicatesRemoved: number;
    apiErrors: number;
    apiRequestsCount: number;
    estimatedCostUsd: number;
  };
  apiNotice: string;
  results: CoverageDiscoveredBusiness[];
  createdAt: string;
  updatedAt: string;
}

export interface WhatsAppWorkspaceSnapshot {
  configStatus: {
    configured: boolean;
    missingVars: string[];
    phoneNumberIdSet: boolean;
    wabaIdSet: boolean;
    verifyTokenSet: boolean;
    appSecretSet: boolean;
    metaAppIdSet: boolean;
    webhookPath: string;
  };
  globalAiEnabled: boolean;
  emergencyStop: boolean;
  campaignPaused: boolean;
  approvedKbSyncedAt: string | null;
  usageStats: {
    incomingCount: number;
    outgoingCount: number;
    failedCount: number;
    webhookErrorCount: number;
    aiHandledCount: number;
    humanHandledCount: number;
  };
  conversations: WhatsAppCloudConversation[];
  webhookLogs: WhatsAppWebhookLog[];
  queueJobs: WhatsAppQueueJob[];
  deadLetterJobs: WhatsAppQueueJob[];
  outboundCampaigns: WhatsAppOutboundCampaign[];
  bulkCampaigns: BulkCampaignBatch[];
}

export type QrDeviceStatus = 'connected' | 'disconnected' | 'revoked';

export interface QrPairedDevice {
  id: string;
  deviceName: string;
  clientPlatform: string;
  serviceBinding: 'HackifyPro Self-Hosted Messaging Client';
  pairedByEmail: string;
  status: QrDeviceStatus;
  pairedAt: string;
  lastSeenAt: string;
  tokenExpiresAt?: string;
  tokenRotatedAt?: string;
  tokenVersion?: number;
  revokedAt?: string;
  revokedByEmail?: string;
}

export interface QrSecurityEvent {
  id: string;
  timestamp: string;
  eventType:
    | 'pair_token_issued'
    | 'device_paired'
    | 'pair_rejected'
    | 'device_disconnected'
    | 'device_revoked'
    | 'device_removed'
    | 'device_token_rotated'
    | 'emergency_disable_toggled'
    | 'unauthorized_access_blocked'
    | 'rate_limit_triggered'
    | 'abuse_reported';
  actorEmail: string;
  deviceId?: string;
  summary: string;
  severity: 'info' | 'warning' | 'critical';
}

export interface QrMessagingOverview {
  serviceName: 'HackifyPro Self-Hosted Messaging Client';
  emergencyDisabled: boolean;
  activeConnectedDevicesCount: number;
  activePairingTokensCount: number;
  devices: QrPairedDevice[];
  securityEvents: QrSecurityEvent[];
  officialAdapter: {
    configured: boolean;
    sendEnabled: boolean;
    webhookPath: string;
    missingVars: string[];
  };
}

export interface ParsedWhatsAppTurn {
  speaker: 'Customer' | 'Agent' | 'Unknown';
  timestamp?: string;
  text: string;
}

export type ChatDeliveryStatus = 'sent' | 'delivered' | 'read';

export interface ChatAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  uploadedAt: string;
  uploadedBy: string;
}

export interface SelfHostedMessage {
  id: string;
  conversationId: string;
  clientMessageId?: string;
  senderType: 'customer' | 'agent' | 'ai';
  senderName: string;
  deviceId?: string;
  body: string;
  attachments: ChatAttachment[];
  status: ChatDeliveryStatus;
  deliveredAt?: string;
  readAt?: string;
  deleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  reported?: boolean;
  reportReason?: string;
  language?: string;
  intent?: string;
  confidence?: number;
  createdAt: string;
}

export interface SelfHostedConversation {
  id: string;
  customerName: string;
  customerPhone?: string;
  businessName?: string;
  city?: string;
  leadId?: string;
  deviceId?: string;
  assignedTo?: string;
  presence: 'online' | 'offline';
  lastActiveAt: string;
  customerTyping: boolean;
  agentTyping: boolean;
  aiEnabled: boolean;
  mode: 'automatic' | 'manual';
  humanEscalated: boolean;
  escalationReason?: string;
  aiRepliesCount: number;
  lastAiReplyAt?: string;
  detectedLanguage: string;
  detectedIntent: string;
  leadQualificationScore: number;
  recommendedService?: string;
  recommendedOffer?: string;
  crmSummary?: string;
  leadStatus: LeadStatus;
  optedOut: boolean;
  blocked: boolean;
  unreadCount: number;
  lastMessagePreview: string;
  lastMessageAt: string;
  createdAt: string;
}

export type AutomationTriggerType =
  | 'incoming_message'
  | 'intent_detected'
  | 'escalation_triggered'
  | 'opt_out_keyword'
  | 'follow_up_due';

export interface AutomationRule {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  trigger: AutomationTriggerType;
  conditionKeyword?: string;
  conditionIntent?: string;
  actions: {
    autoAiReply: boolean;
    updateLeadStatus?: LeadStatus;
    createFollowUpDays?: number;
    assignToEmail?: string;
    notifyTeam: boolean;
    escalateOnLowConfidence: boolean;
  };
  executionCount: number;
  retryCount: number;
  lastExecutedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessHoursConfig {
  enabled: boolean;
  timezone: string;
  startHour: number;
  endHour: number;
  allowWeekends: boolean;
}

export interface AdminMessagingControls {
  globalAiEnabled: boolean;
  mode: 'automatic' | 'manual';
  emergencyStop: boolean;
  maxAiRepliesPerConversation: number;
  minAiReplyIntervalSeconds: number;
  maxMessagesPerMinutePerDevice: number;
  businessHours: BusinessHoursConfig;
  allowedLanguages: string[];
  updatedAt: string;
  updatedByEmail?: string;
}

export interface BlockedUserRecord {
  id: string;
  identifier: string;
  reason: string;
  blockedByEmail: string;
  createdAt: string;
}

export interface MessageReportRecord {
  id: string;
  conversationId: string;
  messageId: string;
  reportedBy: string;
  reason: string;
  excerpt: string;
  createdAt: string;
  status: 'open' | 'reviewed';
}

export interface SelfHostedChatNotification {
  id: string;
  eventType: string;
  title: string;
  message: string;
  conversationId?: string;
  severity: 'info' | 'warning' | 'critical';
  read: boolean;
  createdAt: string;
}

export interface SelfHostedChatSnapshot {
  conversations: SelfHostedConversation[];
  messagesByConversation: Record<string, SelfHostedMessage[]>;
  automations: AutomationRule[];
  controls: AdminMessagingControls;
  blockedUsers: BlockedUserRecord[];
  reports: MessageReportRecord[];
  notifications: SelfHostedChatNotification[];
  stats: {
    totalConversations: number;
    onlineCustomers: number;
    totalMessages: number;
    aiRepliesSent: number;
    escalatedCount: number;
    optedOutCount: number;
    blockedCount: number;
    reportsOpenCount: number;
  };
}

// --- Kapso WhatsApp AI Automation Types ---

export type KapsoAutomationMode = 'automatic' | 'manual' | 'hybrid';

export type KapsoDeliveryStatus = 'received' | 'queued' | 'sent' | 'delivered' | 'read' | 'failed';

export type KapsoMessageType =
  | 'text'
  | 'image'
  | 'document'
  | 'audio'
  | 'video'
  | 'template'
  | 'interactive'
  | 'unknown';

export type KapsoConsentStatus = 'CUSTOMER_INITIATED' | 'OPTED_IN' | 'PENDING' | 'OPTED_OUT';

export interface KapsoConnectionRecord {
  id: string;
  ownerId?: string;
  provider: 'Kapso';
  phoneNumberId?: string;
  displayPhoneNumber?: string;
  verifiedName?: string;
  webhookUrl?: string;
  webhookStatus: 'configured' | 'unconfigured' | 'error';
  connectionStatus: ProviderHealthEnum;
  maskedApiKeyHint?: string;
  lastWebhookAt?: string;
  lastMessageAt?: string;
  lastApiError?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KapsoContactRecord {
  id: string;
  ownerId?: string;
  phone?: string;
  bsuid?: string;
  name: string;
  businessName?: string;
  leadSource: string;
  requirements?: string;
  conversationSummary?: string;
  leadScore: number;
  leadStatus: string;
  lastInteractionAt?: string;
  nextFollowUpAt?: string;
  optedOut: boolean;
  blocked: boolean;
  consentStatus: KapsoConsentStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KapsoConversationRecord {
  id: string;
  ownerId?: string;
  contactId: string;
  phone?: string;
  bsuid?: string;
  contactName: string;
  businessName?: string;
  mode: KapsoAutomationMode;
  aiEnabled: boolean;
  paused: boolean;
  humanTakeover: boolean;
  takeoverReason?: string;
  status: 'open' | 'pending_approval' | 'escalated' | 'closed';
  unreadCount: number;
  detectedLanguage?: string;
  detectedIntent?: string;
  leadScore: number;
  leadStatus?: string;
  summary?: string;
  lastMessagePreview?: string;
  lastMessageAt?: string;
  lastInboundAt?: string;
  aiRepliesCount: number;
  lastAiReplyAt?: string;
  sendingLockUntil?: string;
  optedOut: boolean;
  blocked: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KapsoMessageRecord {
  id: string;
  ownerId?: string;
  conversationId: string;
  externalMessageId?: string;
  direction: 'inbound' | 'outbound';
  senderType: 'customer' | 'ai' | 'owner';
  messageType: KapsoMessageType;
  body: string;
  mediaUrl?: string;
  transcript?: string;
  deliveryStatus: KapsoDeliveryStatus;
  errorDetails?: string;
  language?: string;
  intent?: string;
  confidence?: number;
  sentAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KapsoHybridSuggestion {
  id: string;
  conversationId: string;
  inboundMessageId: string;
  suggestedReply: string;
  detectedLanguage: string;
  intent: string;
  confidence: number;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
}

export interface KapsoWebhookEventRecord {
  id: string;
  ownerId?: string;
  idempotencyKey?: string;
  eventType: string;
  externalMessageId?: string;
  signatureValid: boolean;
  processingStatus: 'processed' | 'duplicate' | 'ignored' | 'rejected' | 'failed';
  summary: string;
  error?: string;
  receivedAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KapsoAutomationSettingsRecord {
  id: string;
  ownerId?: string;
  globalAiEnabled: boolean;
  defaultMode: KapsoAutomationMode;
  emergencyStop: boolean;
  requireHumanApproval: boolean;
  aiPersonality: 'Professional' | 'Consultative' | 'Friendly' | 'Concise';
  maxRepliesPerConversation: number;
  minReplyIntervalSeconds: number;
  perCustomerRateLimitPerHour: number;
  businessHoursEnabled: boolean;
  businessHoursTimezone: string;
  businessHoursStartHour: number;
  businessHoursEndHour: number;
  businessHoursAllowWeekends: boolean;
  businessHoursSummary: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KapsoTemplateRecord {
  id: string;
  ownerId?: string;
  name: string;
  category: string;
  language: string;
  status: string;
  bodyPreview?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KapsoFollowupRecord {
  id: string;
  ownerId?: string;
  contactId: string;
  conversationId?: string;
  contactName: string;
  phone?: string;
  dueAt: string;
  reason: string;
  templateName?: string;
  status: 'scheduled' | 'sent' | 'blocked_24h' | 'cancelled_opt_out' | 'completed';
  requiresTemplate: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KapsoAuditLogRecord {
  id: string;
  ownerId?: string;
  actor: string;
  action: string;
  targetId?: string;
  details: string;
  severity: 'info' | 'warning' | 'critical';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KapsoRetryJob {
  id: string;
  conversationId: string;
  inboundMessageId: string;
  attempts: number;
  maxAttempts: number;
  status: 'queued' | 'processing' | 'completed' | 'dead_letter';
  lastError?: string;
  nextAttemptAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface KapsoPublicConfigStatus {
  configured: boolean;
  sendConfigured: boolean;
  webhookConfigured: boolean;
  missingVars: string[];
  apiKeyConfigured: boolean;
  maskedApiKeyHint: string;
  phoneNumberId: string;
  phoneNumberIdConfigured: boolean;
  webhookSecretConfigured: boolean;
  baseUrl: string;
  platformBaseUrl: string;
  webhookPath: string;
}

export interface KapsoBulkOutreachRecipient {
  leadId?: string;
  businessName: string;
  phone: string;
  category?: string;
  city?: string;
  websiteStatus?: WebsiteClassification;
  eligibility: ContactEligibility;
  eligible: boolean;
  blockedReason?: string;
  requiresTemplate: boolean;
  businessAngle: string;
  recommendedService: string;
  personalizedMessage: string;
  templateParams: string[];
  status: 'Prepared' | 'Queued' | 'Sent' | 'Failed' | 'Blocked' | 'Cancelled';
  externalMessageId?: string;
  errorMessage?: string;
  sentAt?: string;
}

export interface KapsoBulkOutreachBatch {
  id: string;
  title: string;
  dispatchMode: 'smart' | 'template' | 'freeform_24h';
  templateName?: string;
  languageCode: string;
  status: 'Prepared' | 'Running' | 'Paused' | 'Cancelled' | 'Completed' | 'Emergency Stopped';
  totalSelected: number;
  eligibleCount: number;
  blockedCount: number;
  sentCount: number;
  failedCount: number;
  recipients: KapsoBulkOutreachRecipient[];
  createdByEmail: string;
  createdAt: string;
  updatedAt: string;
}

export interface KapsoWorkspaceSnapshot {
  configStatus: KapsoPublicConfigStatus;
  connection: KapsoConnectionRecord;
  settings: KapsoAutomationSettingsRecord;
  contacts: KapsoContactRecord[];
  conversations: KapsoConversationRecord[];
  messagesByConversation: Record<string, KapsoMessageRecord[]>;
  suggestions: KapsoHybridSuggestion[];
  webhookEvents: KapsoWebhookEventRecord[];
  templates: KapsoTemplateRecord[];
  followups: KapsoFollowupRecord[];
  auditLogs: KapsoAuditLogRecord[];
  retryJobs: KapsoRetryJob[];
  deadLetterJobs: KapsoRetryJob[];
  bulkOutreachBatches: KapsoBulkOutreachBatch[];
  approvedKbSyncedAt: string | null;
  approvedServicesSummary: string;
  stats: {
    totalConversations: number;
    unreadCount: number;
    pendingApprovalCount: number;
    escalatedCount: number;
    optedOutCount: number;
    blockedCount: number;
    aiRepliesSent: number;
    ownerRepliesSent: number;
    failedSends: number;
  };
}





