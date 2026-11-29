import type { ModuleId, UserRole } from './types';

export type Permission =
  | 'view_analytics'
  | 'write_crm'
  | 'delete_records'
  | 'manage_catalogue'
  | 'manage_knowledge_base'
  | 'manage_users'
  | 'manage_ai_providers'
  | 'view_audit_logs'
  | 'manage_security';

const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  'Master Admin': [
    'view_analytics',
    'write_crm',
    'delete_records',
    'manage_catalogue',
    'manage_knowledge_base',
    'manage_users',
    'manage_ai_providers',
    'view_audit_logs',
    'manage_security',
  ],
  Admin: [
    'view_analytics',
    'write_crm',
    'delete_records',
    'manage_catalogue',
    'manage_knowledge_base',
    'manage_users',
    'view_audit_logs',
  ],
  'Sales Manager': [
    'view_analytics',
    'write_crm',
  ],
  'Sales Agent': [
    'view_analytics',
    'write_crm',
  ],
  Analyst: [
    'view_analytics',
  ],
};

const MODULE_ACCESS: Record<ModuleId, UserRole[]> = {
  dashboard: ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent', 'Analyst'],
  'messaging-overview': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent', 'Analyst'],
  'self-hosted-inbox': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent'],
  'ai-conversations': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent', 'Analyst'],
  'automation-builder': ['Master Admin', 'Admin'],
  'business-finder': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent'],
  'search-results': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent'],
  'business-research': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent', 'Analyst'],
  'lead-intelligence': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent', 'Analyst'],
  'website-auditor': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent'],
  'competitor-research': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent', 'Analyst'],
  'ai-sales-brain': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent'],
  'whatsapp-copilot': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent'],
  'whatsapp-companion': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent'],
  'whatsapp-outbound': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent'],
  'kapso-inbox': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent'],
  'kapso-settings': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent'],
  'message-queue': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent'],
  'messaging-connections': ['Master Admin', 'Admin'],
  'customer-crm': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent', 'Analyst'],
  'conversation-manager': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent'],
  'followup-manager': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent'],
  'sales-pipeline': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent', 'Analyst'],
  'quotation-manager': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent'],
  'business-categories': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent', 'Analyst'],
  'knowledge-base': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent', 'Analyst'],
  'search-history': ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent', 'Analyst'],
  'ai-providers': ['Master Admin', 'Admin'],
  'usage-billing': ['Master Admin', 'Admin', 'Analyst'],
  notifications: ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent', 'Analyst'],
  analytics: ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent', 'Analyst'],
  'admin-panel': ['Master Admin', 'Admin'],
  'security-center': ['Master Admin', 'Admin'],
  'system-health': ['Master Admin', 'Admin', 'Analyst'],
  'audit-logs': ['Master Admin', 'Admin'],
  settings: ['Master Admin', 'Admin', 'Sales Manager', 'Sales Agent', 'Analyst'],
};

export function hasPermission(role: UserRole | undefined, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function canAccessModule(role: UserRole | undefined, moduleId: ModuleId): boolean {
  if (!role) return false;
  return MODULE_ACCESS[moduleId]?.includes(role) ?? false;
}

export function canModifyTerminalLead(role: UserRole | undefined, currentStatus: string): boolean {
  if (currentStatus !== 'Won' && currentStatus !== 'Opted out' && currentStatus !== 'Do Not Contact') return true;
  return role === 'Master Admin' || role === 'Admin';
}
