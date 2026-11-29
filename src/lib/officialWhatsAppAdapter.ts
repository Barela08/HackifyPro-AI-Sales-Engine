import {
  getWhatsAppConfigStatus,
  getWhatsAppWorkspaceSnapshot,
  sendHumanWhatsAppReply,
  sendHumanWhatsAppTemplate,
  setConversationAiMode,
  type AIAutonomousGenerator,
} from './whatsappCloud.js';
import {
  handleWhatsAppWebhookPost,
  type WebhookHttpResponse,
} from './whatsappWebhookHandler.js';
import { isPromotionalContactAllowed } from './consent.js';
import type { ContactEligibility, WhatsAppDeliveryStatus } from './types.js';

export interface OfficialProviderConfigSnapshot {
  configured: boolean;
  sendEnabled: boolean;
  webhookPath: string;
  missingVars: string[];
  phoneNumberIdSet: boolean;
  wabaIdSet: boolean;
  verifyTokenSet: boolean;
  appSecretSet: boolean;
  metaAppIdSet: boolean;
}

/**
 * Isolated integration adapter for the Official Meta WhatsApp Business Cloud API.
 * Never simulates or scrapes unofficial WhatsApp Web sessions; outgoing sends
 * are strictly blocked unless official Meta Cloud API credentials are configured.
 */
export const OfficialWhatsAppAdapter = {
  getProviderConfig(): OfficialProviderConfigSnapshot {
    const status = getWhatsAppConfigStatus();
    const snapshot = getWhatsAppWorkspaceSnapshot();
    const sendEnabled = status.configured && !snapshot.emergencyStop;
    return {
      configured: status.configured,
      sendEnabled,
      webhookPath: status.webhookPath,
      missingVars: status.missingVars,
      phoneNumberIdSet: status.phoneNumberIdSet,
      wabaIdSet: status.wabaIdSet,
      verifyTokenSet: status.verifyTokenSet,
      appSecretSet: status.appSecretSet,
      metaAppIdSet: status.metaAppIdSet,
    };
  },

  isOfficialSendEnabled(): boolean {
    const cfg = this.getProviderConfig();
    return cfg.configured && cfg.sendEnabled;
  },

  checkConsentAndOptOut(params: {
    eligibility: ContactEligibility;
    optedOut?: boolean;
    requiresTemplate?: boolean;
  }): { allowed: boolean; reason?: string } {
    if (params.optedOut || params.eligibility === 'OPTED OUT' || params.eligibility === 'DO NOT CONTACT') {
      return {
        allowed: false,
        reason: 'Blocked: Customer has opted out or is marked Do Not Contact.',
      };
    }
    if (params.requiresTemplate && !isPromotionalContactAllowed(params.eligibility)) {
      return {
        allowed: false,
        reason: `Blocked: Contact eligibility "${params.eligibility}" does not permit promotional outbound template sending.`,
      };
    }
    return { allowed: true };
  },

  async processIncomingWebhook(params: {
    rawBody: Buffer | undefined;
    signatureHeader: string | undefined;
    aiGenerator: AIAutonomousGenerator;
    requestId?: string;
    onSecurityError?: (reason: string) => void;
  }): Promise<WebhookHttpResponse> {
    return handleWhatsAppWebhookPost(params);
  },

  async sendOfficialMessage(params: {
    phone: string;
    body: string;
    actorEmail: string;
    eligibility?: ContactEligibility;
    optedOut?: boolean;
  }): Promise<{ ok: boolean; wamid?: string; error?: string }> {
    const cfg = this.getProviderConfig();
    if (!cfg.configured) {
      return {
        ok: false,
        error: `Official WhatsApp Cloud API is not configured (missing: ${cfg.missingVars.join(', ')}). Use WhatsApp Companion (wa.me) for manual review & send.`,
      };
    }
    if (!cfg.sendEnabled) {
      return {
        ok: false,
        error: 'Emergency Automation Disable Switch is active. Sending disabled.',
      };
    }
    const consent = this.checkConsentAndOptOut({
      eligibility: params.eligibility || 'CUSTOMER INITIATED',
      optedOut: params.optedOut,
      requiresTemplate: false,
    });
    if (!consent.allowed) {
      return { ok: false, error: consent.reason };
    }
    return sendHumanWhatsAppReply({
      phone: params.phone,
      body: params.body,
      actorEmail: params.actorEmail,
    });
  },

  async sendOfficialTemplate(params: {
    phone: string;
    businessName: string;
    templateName: string;
    languageCode: string;
    bodyParams: string[];
    eligibility: ContactEligibility;
    optedOut?: boolean;
  }): Promise<{ ok: boolean; wamid?: string; error?: string }> {
    const cfg = this.getProviderConfig();
    if (!cfg.configured) {
      return {
        ok: false,
        error: `Official WhatsApp Cloud API is not configured (missing: ${cfg.missingVars.join(', ')}).`,
      };
    }
    if (!cfg.sendEnabled) {
      return {
        ok: false,
        error: 'Emergency Automation Disable Switch is active. Template sending disabled.',
      };
    }
    const consent = this.checkConsentAndOptOut({
      eligibility: params.eligibility,
      optedOut: params.optedOut,
      requiresTemplate: true,
    });
    if (!consent.allowed) {
      return { ok: false, error: consent.reason };
    }
    return sendHumanWhatsAppTemplate(params);
  },

  getDeliveryStatuses(): { phone: string; wamid?: string; status: WhatsAppDeliveryStatus; timestamp: string }[] {
    const snap = getWhatsAppWorkspaceSnapshot();
    const statuses: { phone: string; wamid?: string; status: WhatsAppDeliveryStatus; timestamp: string }[] = [];
    for (const conv of snap.conversations) {
      for (const m of conv.messages) {
        if (m.direction === 'outbound') {
          statuses.push({
            phone: conv.phone,
            wamid: m.wamid,
            status: m.status,
            timestamp: m.timestamp,
          });
        }
      }
    }
    return statuses.slice(0, 100);
  },

  setHumanHandoff(phone: string, enabled: boolean) {
    return setConversationAiMode(phone, { aiPaused: enabled, humanHandoff: enabled });
  },
};
