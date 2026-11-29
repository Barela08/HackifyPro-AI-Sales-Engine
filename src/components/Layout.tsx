import React, { useState } from 'react';
import {
  LayoutDashboard,
  Search,
  ListFilter,
  Building2,
  Sparkles,
  Globe,
  GitCompare,
  MessageSquare,
  Smartphone,
  Send,
  ListChecks,
  Users,
  MessagesSquare,
  CalendarClock,
  Kanban,
  FileText,
  Layers,
  BookOpen,
  History,
  Cpu,
  Gauge,
  Bell,
  BarChart3,
  Shield,
  Lock,
  Activity,
  ScrollText,
  Settings,
  Menu,
  X,
  LogOut,
  QrCode,
  ExternalLink,
  Inbox,
  Bot,
  Workflow,
  Radio,
} from 'lucide-react';
import type { ModuleId, UserProfile } from '../lib/types';
import { canAccessModule } from '../lib/rbac';

export interface NavItem {
  id: ModuleId;
  label: string;
  group: 'Core' | 'Discovery & Research' | 'Self-Hosted Messaging & AI' | 'WhatsApp AI & Sales' | 'CRM & Revenue' | 'Integrations & Security';
  icon: React.ComponentType<{ className?: string }>;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', group: 'Core', icon: LayoutDashboard },
  { id: 'analytics', label: 'Analytics', group: 'Core', icon: BarChart3 },
  { id: 'notifications', label: 'Notifications', group: 'Core', icon: Bell },

  { id: 'messaging-overview', label: 'Messaging Overview', group: 'Self-Hosted Messaging & AI', icon: Radio },
  { id: 'messaging-connections', label: 'QR Device Connections', group: 'Self-Hosted Messaging & AI', icon: QrCode },
  { id: 'self-hosted-inbox', label: 'Self-hosted Inbox', group: 'Self-Hosted Messaging & AI', icon: Inbox },
  { id: 'ai-conversations', label: 'AI Conversations', group: 'Self-Hosted Messaging & AI', icon: Bot },
  { id: 'automation-builder', label: 'Automation Builder', group: 'Self-Hosted Messaging & AI', icon: Workflow },

  { id: 'business-finder', label: 'Opportunity Finder', group: 'Discovery & Research', icon: Search },
  { id: 'search-results', label: 'Search Results & Prep', group: 'Discovery & Research', icon: ListFilter },
  { id: 'search-history', label: 'Search History', group: 'Discovery & Research', icon: History },
  { id: 'business-research', label: 'Lead Research (10Q)', group: 'Discovery & Research', icon: Building2 },
  { id: 'lead-intelligence', label: 'Lead Scoring', group: 'Discovery & Research', icon: Sparkles },
  { id: 'website-auditor', label: 'Website Auditor', group: 'Discovery & Research', icon: Globe },
  { id: 'competitor-research', label: 'Competitor Research', group: 'Discovery & Research', icon: GitCompare },

  { id: 'kapso-inbox', label: 'Kapso WhatsApp Inbox', group: 'WhatsApp AI & Sales', icon: Smartphone },
  { id: 'kapso-settings', label: 'Kapso Settings', group: 'WhatsApp AI & Sales', icon: Settings },
  { id: 'whatsapp-companion', label: 'WhatsApp Companion', group: 'WhatsApp AI & Sales', icon: ExternalLink },
  { id: 'whatsapp-copilot', label: 'WhatsApp AI Inbox', group: 'WhatsApp AI & Sales', icon: Smartphone },
  { id: 'whatsapp-outbound', label: 'WhatsApp Outbound', group: 'WhatsApp AI & Sales', icon: Send },
  { id: 'message-queue', label: 'Message Review Queue', group: 'WhatsApp AI & Sales', icon: ListChecks },
  { id: 'ai-sales-brain', label: 'AI Sales Brain', group: 'WhatsApp AI & Sales', icon: MessageSquare },
  { id: 'conversation-manager', label: 'Conversation Logs', group: 'WhatsApp AI & Sales', icon: MessagesSquare },
  { id: 'knowledge-base', label: 'Services & KB', group: 'WhatsApp AI & Sales', icon: BookOpen },

  { id: 'customer-crm', label: 'CRM Contacts', group: 'CRM & Revenue', icon: Users },
  { id: 'sales-pipeline', label: 'Sales Pipeline', group: 'CRM & Revenue', icon: Kanban },
  { id: 'followup-manager', label: 'Follow-up Manager', group: 'CRM & Revenue', icon: CalendarClock },
  { id: 'quotation-manager', label: 'Quotations', group: 'CRM & Revenue', icon: FileText },
  { id: 'business-categories', label: 'Business Categories', group: 'CRM & Revenue', icon: Layers },

  { id: 'ai-providers', label: 'AI Settings & APIs', group: 'Integrations & Security', icon: Cpu },
  { id: 'usage-billing', label: 'Usage & Rate Limits', group: 'Integrations & Security', icon: Gauge },
  { id: 'admin-panel', label: 'Admin Panel', group: 'Integrations & Security', icon: Shield },
  { id: 'security-center', label: 'Security & Suppression', group: 'Integrations & Security', icon: Lock },
  { id: 'system-health', label: 'System Health', group: 'Integrations & Security', icon: Activity },
  { id: 'audit-logs', label: 'Audit Logs', group: 'Integrations & Security', icon: ScrollText },
  { id: 'settings', label: 'Settings', group: 'Integrations & Security', icon: Settings },
];

const GROUPS: NavItem['group'][] = [
  'Core',
  'Self-Hosted Messaging & AI',
  'Discovery & Research',
  'WhatsApp AI & Sales',
  'CRM & Revenue',
  'Integrations & Security',
];

interface LayoutProps {
  activeModule: ModuleId;
  onSelectModule: (id: ModuleId) => void;
  profile: UserProfile;
  unreadNotifications: number;
  onSignOut: () => void;
  children: React.ReactNode;
}

export const Layout: React.FC<LayoutProps> = ({
  activeModule,
  onSelectModule,
  profile,
  unreadNotifications,
  onSignOut,
  children,
}) => {
  const [mobileOpen, setMobileOpen] = useState(false);

  const visibleItems = NAV_ITEMS.filter((item) => canAccessModule(profile.role, item.id));
  const currentItem = NAV_ITEMS.find((item) => item.id === activeModule);

  const handleSelect = (id: ModuleId) => {
    onSelectModule(id);
    setMobileOpen(false);
  };

  const SidebarContent = () => (
    <div className="flex flex-col h-full bg-white border-r border-slate-200">
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <svg width="24" height="24" viewBox="0 0 28 28" fill="none" className="shrink-0" aria-hidden="true">
            <rect width="28" height="28" rx="6" fill="#4F46E5" />
            <path d="M8 9h4v4H8V9zm8 0h4v10h-4V9zM8 15h4v4H8v-4z" fill="#FFFFFF" />
          </svg>
          <div className="min-w-0">
            <span className="font-display font-bold text-sm text-slate-900 block truncate">
              HackifyPro
            </span>
            <span className="text-[11px] text-slate-500 block truncate">AI Sales & WhatsApp Agent</span>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="Primary Workspace Navigation">
        {GROUPS.map((group) => {
          const items = visibleItems.filter((i) => i.group === group);
          if (!items.length) return null;
          return (
            <div key={group} className="space-y-1">
              <p className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {group}
              </p>
              {items.map((item) => {
                const Icon = item.icon;
                const active = item.id === activeModule;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelect(item.id)}
                    className={`w-full flex items-center justify-between px-2.5 py-2 text-sm rounded-lg transition-colors cursor-pointer ${
                      active
                        ? 'bg-indigo-50 text-indigo-700 font-semibold'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 font-medium'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.id === 'notifications' && unreadNotifications > 0 && (
                      <span className="text-xs font-mono tabular-nums font-semibold text-indigo-700">
                        {unreadNotifications}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-200 space-y-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900 truncate">{profile.displayName}</p>
          <p className="text-xs text-slate-500 truncate">
            {profile.role} · {profile.email}
          </p>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        <SidebarContent />
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full">
            <SidebarContent />
          </div>
          <button
            type="button"
            aria-label="Close overlay"
            onClick={() => setMobileOpen(false)}
            className="flex-1 bg-slate-900/40"
          />
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline whitespace-nowrap">HackifyPro AI Sales Engine</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <h1 className="font-display font-semibold text-slate-900 truncate">
                {currentItem?.label || 'Dashboard'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => handleSelect('self-hosted-inbox')}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Self-hosted Inbox
            </button>
            <button
              type="button"
              onClick={() => handleSelect('notifications')}
              aria-label="Open notifications"
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" />
              <span className="tabular-nums">{unreadNotifications} Unread</span>
            </button>
            <button
              type="button"
              onClick={() => handleSelect('business-finder')}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Find Leads
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {children}
        </main>

        <footer className="px-6 py-4 border-t border-slate-200 bg-white text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
          <span>HackifyPro AI Sales Engine · A product of HackifyPro</span>
          <span>Official Meta WhatsApp Cloud API &amp; Tavily Research · Consent-first B2B CRM</span>
        </footer>
      </div>
    </div>
  );
};
