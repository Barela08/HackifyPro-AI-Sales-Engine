import React, { useState } from 'react';
import { Upload, Plus, Trash2, BookOpen, RefreshCw, Layers } from 'lucide-react';
import { createRecord, deleteRecord } from '../../firebase';
import { authedFetch } from '../../lib/api';
import { hasPermission } from '../../lib/rbac';
import { clampNumber, clampOptString, clampString } from '../../lib/validation';
import { BUSINESS_CATEGORIES, type KnowledgeDocumentRecord, type UserProfile } from '../../lib/types';
import type { WorkspaceData } from '../../hooks/useWorkspaceData';
import { buildKbContext, buildServicesContext } from './SalesBrainAndWhatsAppViews';

const HACKIFYPRO_OFFICIAL_SERVICES = [
  {
    name: 'Business Websites & Landing Pages',
    description: 'Responsive, SEO-ready business website tailored for SMEs with WhatsApp enquiry integration.',
    features: 'Mobile-first UI, SSL setup, contact/enquiry form, WhatsApp click-to-chat, local SEO.',
    startingPriceInr: 15000,
    pricingModel: 'One-time project',
    deliveryEstimate: '2-3 weeks',
    supportPeriod: '3 months free maintenance',
  },
  {
    name: 'E-Commerce Website & Ordering Store',
    description: 'Full online storefront with catalog, cart, payment gateway, and order tracking.',
    features: 'Product catalog, checkout, Razorpay/UPI integration, order notifications, admin dashboard.',
    startingPriceInr: 28000,
    pricingModel: 'One-time + optional AMC',
    deliveryEstimate: '3-4 weeks',
    supportPeriod: '3 months support',
  },
  {
    name: 'Android Application Development',
    description: 'Native or cross-platform Android app for customer ordering, booking, or field operations.',
    features: 'Play Store deployment support, push notifications, admin panel, secure authentication.',
    startingPriceInr: 45000,
    pricingModel: 'Milestone-based',
    deliveryEstimate: '4-6 weeks',
    supportPeriod: '3 months support',
  },
  {
    name: 'Appointment Booking & Clinic/Salon CRM',
    description: 'Online appointment scheduling and customer enquiry follow-up system for clinics, spas, and coaching centres.',
    features: 'Slot calendar, history notes, automated WhatsApp Cloud reminders, staff schedule.',
    startingPriceInr: 20000,
    pricingModel: 'One-time project',
    deliveryEstimate: '2 weeks',
    supportPeriod: '3 months support',
  },
  {
    name: 'Custom Software, ERP & CRM Systems',
    description: 'Tailored CRM, ERP, inventory, or rental management software engineered by HackifyPro.',
    features: 'Role-based access, inventory/booking workflows, custom reports, cloud database.',
    startingPriceInr: 35000,
    pricingModel: 'Custom scope',
    deliveryEstimate: '3-5 weeks',
    supportPeriod: '6 months support',
  },
  {
    name: 'Business Automation & AI Chatbots',
    description: 'WhatsApp Business Cloud API automation, AI customer support chatbots, and workflow integrations.',
    features: 'Multilingual AI agents, CRM sync, human handoff routing, automated quotation workflows.',
    startingPriceInr: 25000,
    pricingModel: 'Setup + monthly usage',
    deliveryEstimate: '2-3 weeks',
    supportPeriod: '3 months support',
  },
];

const CATEGORY_RECOMMENDED_SERVICE: Record<string, string> = {
  'Restaurants and cafes': 'Digital Menu, Table Reservation & Direct Ordering Website',
  Hotels: 'Direct Room Booking Engine & Hospitality Website',
  'Hospitals and clinics': 'Patient Appointment Portal & Clinic CRM',
  'Salons and spas': 'Online Slot Booking & Customer Retention System',
  'Gyms and fitness centres': 'Membership Portal & Trial Booking Website',
  'Coaching classes': 'Course Showcase, Lead Enquiry & Student CRM',
  'Schools and colleges': 'Admissions Portal & Institution Website',
  'Real estate agencies': 'Property Catalogue, Virtual Lead Capture & CRM',
  'Travel agencies': 'Tour Package Booking Website & Enquiry Automation',
  'Car and bike rental businesses': 'Fleet Availability Booking & Rental Management System',
  'Repair and service centres': 'Service Request Ticket Portal & WhatsApp Updates',
  Manufacturers: 'B2B Product Catalogue, Distributor Portal & ERP',
  Wholesalers: 'B2B Order Portal & Inventory Management',
  'Retail shops': 'E-Commerce Storefront & Local Delivery Website',
  'Local service providers': 'Service Booking Website & WhatsApp AI Lead Capture',
  'Other small and medium businesses': 'Business Website, Enquiry System & Custom Automation',
};

export const KnowledgeBaseView: React.FC<{
  data: WorkspaceData;
  profile: UserProfile;
}> = ({ data, profile }) => {
  const canManage = hasPermission(profile.role, 'manage_knowledge_base');

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<KnowledgeDocumentRecord['category']>('FAQ');
  const [fileType, setFileType] = useState('TXT');
  const [content, setContent] = useState('');
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const [svcName, setSvcName] = useState('');
  const [svcDesc, setSvcDesc] = useState('');
  const [svcPrice, setSvcPrice] = useState('15000');
  const [svcModel, setSvcModel] = useState('One-time project');
  const [svcDelivery, setSvcDelivery] = useState('2-3 weeks');
  const [svcSupport, setSvcSupport] = useState('3 months support');

  const syncWithWhatsAppAgent = async () => {
    setSyncing(true);
    try {
      const res = await authedFetch<{ ok: boolean; updatedAt: string }>('/api/whatsapp/kb-sync', {
        method: 'POST',
        body: JSON.stringify({
          servicesText: buildServicesContext(data),
          kbText: buildKbContext(data),
        }),
      });
      setUploadMsg(`Synced approved Services & Knowledge Base to WhatsApp AI Agent (${res.updatedAt}).`);
    } catch (err: unknown) {
      setUploadErr(err instanceof Error ? err.message : 'KB sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadErr(null);
    setUploadMsg(null);
    try {
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64Data = btoa(binary);

      const res = await authedFetch<{
        fileName: string;
        fileType: string;
        extractedText: string;
      }>('/api/knowledge/extract', {
        method: 'POST',
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type,
          base64Data,
        }),
      });

      setTitle(res.fileName.replace(/\.[^.]+$/, ''));
      setFileType(res.fileType);
      setContent(res.extractedText);
      setUploadMsg(`Validated & extracted text from ${res.fileName}. Review and click Save Document.`);
    } catch (err: unknown) {
      setUploadErr(err instanceof Error ? err.message : 'File upload validation failed.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    const existingVersions = data.knowledgeDocs.filter((d) => d.title.toLowerCase() === title.trim().toLowerCase());
    await createRecord('knowledgeDocuments', {
      ownerId: profile.uid,
      sharedWithTeam: true,
      title: clampString(title, 180),
      category,
      fileType: clampString(fileType, 30),
      version: existingVersions.length + 1,
      content: clampString(content, 15000),
    });
    setTitle('');
    setContent('');
    setUploadMsg('Knowledge document saved and synced for AI Sales Brain & WhatsApp Agent.');
    await syncWithWhatsAppAgent();
  };

  const handleAddService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!svcName.trim() || !svcDesc.trim()) return;
    await createRecord('serviceCatalogue', {
      ownerId: profile.uid,
      sharedWithTeam: true,
      name: clampString(svcName, 160),
      description: clampString(svcDesc, 1200),
      startingPriceInr: clampNumber(svcPrice, 0, 100000000),
      pricingModel: clampString(svcModel, 80),
      deliveryEstimate: clampOptString(svcDelivery, 120),
      supportPeriod: clampOptString(svcSupport, 120),
      available: true,
    });
    setSvcName('');
    setSvcDesc('');
    await syncWithWhatsAppAgent();
  };

  const handlePopulateOfficialServices = async () => {
    for (const s of HACKIFYPRO_OFFICIAL_SERVICES) {
      const exists = data.services.some((item) => item.name.toLowerCase() === s.name.toLowerCase());
      if (!exists) {
        await createRecord('serviceCatalogue', {
          ownerId: profile.uid,
          sharedWithTeam: true,
          ...s,
          available: true,
        });
      }
    }
    await syncWithWhatsAppAgent();
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              HackifyPro Service Catalogue ({data.services.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Source of truth for approved pricing, delivery estimates, and support terms. Both AI Sales Brain and Autonomous WhatsApp Agent quote only from this catalogue.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={syncing}
              onClick={syncWithWhatsAppAgent}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Sync KB to WhatsApp AI Agent
            </button>
            {canManage && data.services.length === 0 && (
              <button
                type="button"
                onClick={handlePopulateOfficialServices}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer"
              >
                Load Official HackifyPro Services
              </button>
            )}
          </div>
        </div>

        {canManage && (
          <form onSubmit={handleAddService} className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
            <input
              type="text"
              required
              placeholder="Service Name *"
              value={svcName}
              onChange={(e) => setSvcName(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="number"
              required
              placeholder="Starting Price (INR) *"
              value={svcPrice}
              onChange={(e) => setSvcPrice(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
            <input
              type="text"
              required
              placeholder="Pricing Model (e.g. One-time)"
              value={svcModel}
              onChange={(e) => setSvcModel(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Delivery Estimate"
              value={svcDelivery}
              onChange={(e) => setSvcDelivery(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Support Period"
              value={svcSupport}
              onChange={(e) => setSvcSupport(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              required
              placeholder="Description *"
              value={svcDesc}
              onChange={(e) => setSvcDesc(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <div>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Approved Service
              </button>
            </div>
          </form>
        )}

        {data.services.length === 0 ? (
          <p className="text-sm text-slate-500 py-4 text-center">No services configured in catalogue yet.</p>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
            {data.services.map((s) => (
              <div key={s.id} className="p-4 flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1 max-w-2xl">
                  <p className="text-sm font-semibold text-slate-900">{s.name}</p>
                  <p className="text-xs text-slate-600">{s.description}</p>
                  <p className="text-xs text-slate-500">
                    {s.pricingModel} · Delivery: {s.deliveryEstimate || 'TBD'} · Support: {s.supportPeriod || 'Standard'}
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-mono tabular-nums text-sm font-semibold text-slate-900">
                    From INR {s.startingPriceInr.toLocaleString('en-IN')}
                  </span>
                  {canManage && (
                    <button
                      type="button"
                      aria-label={`Delete ${s.name}`}
                      onClick={() => deleteRecord('serviceCatalogue', s.id)}
                      className="p-1 text-rose-600 hover:text-rose-800 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-indigo-600" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              AI Knowledge Base ({data.knowledgeDocs.length})
            </h2>
          </div>
          {canManage && (
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>Upload TXT / CSV / PDF / DOCX</span>
              <input type="file" accept=".txt,.csv,.md,.json,.pdf,.docx" onChange={handleFileUpload} className="sr-only" />
            </label>
          )}
        </div>

        {uploadErr && <p className="text-xs text-rose-700">{uploadErr}</p>}
        {uploadMsg && <p className="text-xs text-emerald-700">{uploadMsg}</p>}

        {canManage && (
          <form onSubmit={handleSaveDoc} className="space-y-3 pt-2 border-t border-slate-100">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                placeholder="Document Title *"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as KnowledgeDocumentRecord['category'])}
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="FAQ">FAQ</option>
                <option value="Service Catalogue">Service Catalogue</option>
                <option value="Pricing">Pricing</option>
                <option value="Company Profile">Company Profile</option>
                <option value="Policy">Policy</option>
                <option value="Portfolio">Portfolio</option>
              </select>
            </div>
            <textarea
              required
              rows={4}
              placeholder="Approved FAQ, company profile, pricing terms, or portfolio details..."
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer"
            >
              Save Knowledge Document
            </button>
          </form>
        )}

        {data.knowledgeDocs.length === 0 ? (
          <p className="text-sm text-slate-500 text-center py-4">No knowledge documents added yet.</p>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
            {data.knowledgeDocs.map((d) => (
              <div key={d.id} className="p-4 flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-900">
                    {d.title} · <span className="text-xs font-normal text-slate-500">v{d.version} · {d.category} · {d.fileType}</span>
                  </p>
                  <p className="text-xs text-slate-600 line-clamp-3">{d.content}</p>
                </div>
                {canManage && (
                  <button
                    type="button"
                    aria-label={`Delete ${d.title}`}
                    onClick={() => deleteRecord('knowledgeDocuments', d.id)}
                    className="p-1 text-rose-600 hover:text-rose-800 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

export const BusinessCategoriesView: React.FC<{ data: WorkspaceData }> = ({ data }) => (
  <div className="space-y-6">
    <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
      <div className="flex items-center gap-2">
        <Layers className="w-4 h-4 text-indigo-600" />
        <h2 className="font-display text-base font-semibold text-slate-900">
          Supported Business Categories ({BUSINESS_CATEGORIES.length})
        </h2>
      </div>
      <p className="text-xs text-slate-500">
        Live distribution of discovered businesses, missing-website opportunities, and recommended HackifyPro digital transformation packages.
      </p>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {BUSINESS_CATEGORIES.map((cat) => {
          const catBusinesses = data.businesses.filter((b) => b.category === cat);
          const catLeads = data.leads.filter((l) => l.category === cat);
          const noWebsiteCount = catBusinesses.filter(
            (b) => !b.website || b.websiteStatus === 'NO WEBSITE FOUND'
          ).length;

          return (
            <div key={cat} className="border border-slate-200 rounded-xl p-4 space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">{cat}</h3>
              <p className="text-xs text-slate-600">
                Recommended: {CATEGORY_RECOMMENDED_SERVICE[cat] || 'Business Website & Custom Automation'}
              </p>
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-xs">
                <div>
                  <span className="text-slate-400 block">Businesses</span>
                  <span className="font-mono font-semibold text-slate-900">{catBusinesses.length}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">No Website</span>
                  <span className="font-mono font-semibold text-amber-700">{noWebsiteCount}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">CRM Leads</span>
                  <span className="font-mono font-semibold text-indigo-700">{catLeads.length}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  </div>
);
