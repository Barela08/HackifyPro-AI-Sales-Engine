import type {
  BusinessRecord,
  LeadRecord,
  LeadResearchReportRecord,
  WebsiteAuditRecord,
  WebsiteClassification,
} from './types.js';

export type SalesPitchTone =
  | 'Consultative Salesperson'
  | 'Friendly Advisor'
  | 'Direct Value Pitch';

export interface SalesPitchLeadInput {
  businessName: string;
  category?: string;
  city?: string;
  area?: string;
  state?: string;
  website?: string;
  websiteStatus?: WebsiteClassification;
  rating?: number;
  userRatingCount?: number;
  interestedService?: string;
  researchEvidence?: string;
  visibleDigitalProblems?: string;
  hackifyProOpportunity?: string;
  auditSummary?: string;
  preferredLanguage?: string;
}

export interface BuiltSalesPitch {
  message: string;
  businessAngle: string;
  recommendedService: string;
  templateParams: [string, string, string];
}

interface CategoryPlaybook {
  key: string;
  match: RegExp;
  labelHi: string;
  labelEn: string;
  noWebsitePainHi: string;
  noWebsitePainEn: string;
  outdatedSitePainHi: string;
  outdatedSitePainEn: string;
  bookingGapPainHi: string;
  bookingGapPainEn: string;
  recommendedService: string;
  outcomeHi: string;
  outcomeEn: string;
}

const CATEGORY_PLAYBOOKS: CategoryPlaybook[] = [
  {
    key: 'healthcare',
    match: /(hospital|clinic|dental|doctor|medical|pharmacy|diagnostic|physio|health)/i,
    labelHi: 'clinic/healthcare setup',
    labelEn: 'clinic/healthcare practice',
    noWebsitePainHi:
      'naye patients Google par search karte hain to verified website aur direct appointment booking link nahi milta',
    noWebsitePainEn:
      'patients searching on Google do not find an official website or instant appointment booking option',
    outdatedSitePainHi:
      'mobile par website slow khulne ya online appointment/WhatsApp booking missing hone se patient enquiries miss ho sakti hain',
    outdatedSitePainEn:
      'a slow or non-mobile site without instant appointment booking causes new patient enquiries to drop off',
    bookingGapPainHi:
      'website par 1-click appointment booking aur automated WhatsApp patient reminder setup add kiya ja sakta hai',
    bookingGapPainEn:
      'adding a 1-click appointment flow and automated WhatsApp patient reminders can convert more searches into booked visits',
    recommendedService: 'Clinic Website + Online Appointment & WhatsApp AI Desk',
    outcomeHi: 'patients seedha WhatsApp ya website se 30 seconds me slot book kar paayein',
    outcomeEn: 'patients can book slots directly on your site or WhatsApp in under 30 seconds',
  },
  {
    key: 'food',
    match: /(restaurant|cafe|bakery|sweet|catering|food|dhaba|kitchen|biryani|hotel dining)/i,
    labelHi: 'restaurant/cafe',
    labelEn: 'restaurant/cafe',
    noWebsitePainHi:
      'customers menu dekhne ya table/direct order ke liye Zomato/Swiggy par depend rehte hain jahan high commission lagta hai',
    noWebsitePainEn:
      'customers rely on high-commission aggregators instead of checking your menu or ordering directly with you',
    outdatedSitePainHi:
      'digital menu, table reservation aur direct WhatsApp ordering flow smooth na hone se repeat orders miss hote hain',
    outdatedSitePainEn:
      'without a fast mobile menu and direct WhatsApp ordering/table reservation, high-margin direct orders go elsewhere',
    bookingGapPainHi:
      'aapki website par commission-free direct order aur table booking button add karke repeat customers badhaye ja sakte hain',
    bookingGapPainEn:
      'adding commission-free direct ordering and table reservation helps turn local diners into repeat direct customers',
    recommendedService: 'Digital Menu Website + Commission-Free Direct Ordering & Table Booking',
    outcomeHi: 'bina aggregator commission ke seedha WhatsApp par direct orders aur table bookings aayein',
    outcomeEn: 'you capture direct orders and table bookings on WhatsApp without aggregator commissions',
  },
  {
    key: 'hospitality',
    match: /(hotel|resort|homestay|lodge|guest house|villa|banquet)/i,
    labelHi: 'hotel/stay business',
    labelEn: 'hotel/hospitality business',
    noWebsitePainHi:
      'travelers OTA portals par jaate hain jahan 15-25% commission jaata hai kyunki direct official booking website available nahi hai',
    noWebsitePainEn:
      'guests end up booking via OTAs with heavy commissions because a direct booking website is not available',
    outdatedSitePainHi:
      'purani website ya slow mobile experience ki wajah se direct room enquiry aur banquet bookings OTA par shift ho jaati hain',
    outdatedSitePainEn:
      'an outdated mobile site pushes direct room and event enquiries back onto commission-heavy OTAs',
    bookingGapPainHi:
      'website par instant room availability enquiry aur WhatsApp concierge bot lagane se direct bookings badhti hain',
    bookingGapPainEn:
      'adding instant room enquiry and a 24/7 WhatsApp booking assistant boosts zero-commission direct stays',
    recommendedService: 'Direct Booking Hotel Website + WhatsApp Availability Assistant',
    outcomeHi: 'guests bina OTA commission ke seedha aapse room rates aur booking confirm kar sakein',
    outcomeEn: 'guests can check rooms and confirm bookings directly with zero OTA commission',
  },
  {
    key: 'beauty',
    match: /(salon|spa|parlour|parlor|makeup|bridal|beauty|grooming|skin|hair)/i,
    labelHi: 'salon/spa studio',
    labelEn: 'salon/beauty studio',
    noWebsitePainHi:
      'clients service rates, bridal packages aur slot timing dekhne ke liye Google/Instagram par call karne ka wait karte hain',
    noWebsitePainEn:
      'clients looking for service packages, pricing, and open slots have no dedicated page to browse and book instantly',
    outdatedSitePainHi:
      'mobile par service menu aur instant appointment slot picker na hone se weekend bookings lose hoti hain',
    outdatedSitePainEn:
      'missing mobile service menus and quick slot booking causes impulse beauty & grooming bookings to slip away',
    bookingGapPainHi:
      'online package showcase aur 1-tap WhatsApp slot booking se bridal & regular bookings ka conversion kaafi badhta hai',
    bookingGapPainEn:
      'a clean package showcase with 1-tap WhatsApp slot booking lifts both regular and bridal enquiries',
    recommendedService: 'Salon Showcase Website + Automated Slot Booking & Offer Alerts',
    outcomeHi: 'clients service menu dekhkar turant WhatsApp par slot confirm kar sakein',
    outcomeEn: 'clients can browse services and lock in their appointment slot immediately via WhatsApp',
  },
  {
    key: 'fitness',
    match: /(gym|fitness|yoga|crossfit|pilates|martial|zumba|wellness)/i,
    labelHi: 'fitness centre',
    labelEn: 'gym & fitness studio',
    noWebsitePainHi:
      'local members membership plans, timings aur free trial pass online check nahi kar paate',
    noWebsitePainEn:
      'local prospects cannot quickly view membership plans, batch timings, or claim a trial pass online',
    outdatedSitePainHi:
      'mobile site par trial-pass form aur plan comparison clear na hone se walk-in conversions kam reh jaate hain',
    outdatedSitePainEn:
      'unclear membership plans and missing trial-booking forms reduce conversions from local Google searches',
    bookingGapPainHi:
      'website par Free Trial Pass + WhatsApp auto-followup lagane se har mahine steady new memberships milti hain',
    bookingGapPainEn:
      'adding an instant Trial Pass form with automated WhatsApp follow-up turns searchers into monthly members',
    recommendedService: 'Fitness Landing Page + Trial Pass & Membership CRM Funnel',
    outcomeHi: 'local prospects seedha trial session book karein aur membership enquiries miss na hon',
    outcomeEn: 'local prospects book trial passes automatically without manual back-and-forth',
  },
  {
    key: 'education',
    match: /(coaching|tuition|academy|institute|school|college|training|classes|edtech|preschool)/i,
    labelHi: 'coaching/education institute',
    labelEn: 'coaching/education institute',
    noWebsitePainHi:
      'students aur parents courses, batch timings aur results dekhne ke liye proper official website nahi dhoondh paate',
    noWebsitePainEn:
      'students and parents cannot easily verify your courses, batch schedules, and results on an official site',
    outdatedSitePainHi:
      'admission enquiry form aur prospectus download mobile-friendly na hone se admission season leads miss ho sakti hain',
    outdatedSitePainEn:
      'clunky mobile navigation or missing demo-class enquiry forms leaks admission leads during peak intake',
    bookingGapPainHi:
      'course catalogue + instant Demo Class / Counselling WhatsApp capture se admission enquiries double speed se convert hoti hain',
    bookingGapPainEn:
      'combining a clear course catalogue with instant Demo Class WhatsApp capture speeds up student admissions',
    recommendedService: 'Institute Website + Admission Enquiry & WhatsApp Counselling Automation',
    outcomeHi: 'parents aur students 1 click me brochure le sakein aur demo class book karein',
    outcomeEn: 'parents and students get brochures and book demo/counselling sessions in one tap',
  },
  {
    key: 'realestate',
    match: /(real estate|property|builder|realtor|developer|housing|broker|interior|architect)/i,
    labelHi: 'real estate / property business',
    labelEn: 'real estate / property business',
    noWebsitePainHi:
      'serious buyers aur NRI clients project photos, floor plans aur verified site-visit booking link Google par expect karte hain',
    noWebsitePainEn:
      'serious property buyers expect a credible project showcase with floor plans and instant site-visit scheduling',
    outdatedSitePainHi:
      'slow property pages ya WhatsApp brochure automation na hone se high-ticket buyer enquiries cold ho jaati hain',
    outdatedSitePainEn:
      'slow listing pages and manual brochure follow-ups cause high-intent buyer leads to cool down fast',
    bookingGapPainHi:
      'project landing page ke saath instant WhatsApp brochure + site-visit scheduler se har lead turant qualify hoti hai',
    bookingGapPainEn:
      'pairing project pages with instant WhatsApp brochure delivery and site-visit booking qualifies buyers automatically',
    recommendedService: 'High-Converting Property Portal + Site-Visit & Lead Capture CRM',
    outcomeHi: 'buyers turant brochure/floor-plan dekhein aur WhatsApp par site visit schedule karein',
    outcomeEn: 'buyers view listings/floor plans immediately and book site visits without delay',
  },
  {
    key: 'travel',
    match: /(travel|tour|holiday|cab|taxi|rental|car|bike|transport|logistics|packers)/i,
    labelHi: 'travel/rental business',
    labelEn: 'travel/rental business',
    noWebsitePainHi:
      'tourists aur local commuters packages, route fares aur instant booking details online check nahi kar paate',
    noWebsitePainEn:
      'travelers cannot check packages, fleet rates, or submit quick trip booking requests on an official site',
    outdatedSitePainHi:
      'mobile par package enquiry aur quick quote button smooth na hone se customers doosre portals par book kar lete hain',
    outdatedSitePainEn:
      'hard-to-use mobile pages without quick quote forms push travelers toward competing booking portals',
    bookingGapPainHi:
      '2-step package/vehicle quote form + WhatsApp instant reply bot lagane se bookings kaafi fast close hoti hain',
    bookingGapPainEn:
      'a quick package/fleet quote form paired with instant WhatsApp replies closes trip enquiries much faster',
    recommendedService: 'Travel & Fleet Booking Website + Instant Quote WhatsApp Bot',
    outcomeHi: 'customers date aur route select karke seedha aapke WhatsApp par booking request bhejein',
    outcomeEn: 'customers pick their route/dates and send ready-to-confirm booking requests to WhatsApp',
  },
  {
    key: 'repair_auto',
    match: /(repair|service centre|service center|garage|mechanic|auto|appliance|ac service|plumber|electrician|cleaning)/i,
    labelHi: 'service & repair centre',
    labelEn: 'repair & service business',
    noWebsitePainHi:
      'emergency ya urgent repair ke time customers turant trust karne ke liye service list aur booking page dhoondhte hain',
    noWebsitePainEn:
      'customers needing urgent service look for clear service lists, service areas, and fast booking links to trust a provider',
    outdatedSitePainHi:
      'service charges overview aur 1-tap callback/WhatsApp booking clear na hone se urgent jobs competitor le jaate hain',
    outdatedSitePainEn:
      'missing mobile booking or unclear service coverage lets urgent local service jobs slip to competitors',
    bookingGapPainHi:
      '1-click Service Request + WhatsApp job status update setup se local trust aur repeat service calls badhte hain',
    bookingGapPainEn:
      'adding a 1-tap Service Request button and automated WhatsApp updates drives more urgent bookings',
    recommendedService: 'Local Service Booking Website + Automated Job Enquiry CRM',
    outcomeHi: 'customers 20 seconds me issue select karke visit/pickup slot book kar sakein',
    outcomeEn: 'customers pick their issue and book a doorstep visit or pickup in seconds',
  },
  {
    key: 'b2b_mfg',
    match: /(manufactur|wholesal|supplier|factory|industrial|export|trader|distributor|hardware|textile|packaging)/i,
    labelHi: 'manufacturing/wholesale business',
    labelEn: 'manufacturing/wholesale business',
    noWebsitePainHi:
      'B2B buyers aur dealers product specs, MOQ aur bulk quotation request ke liye official company website check karte hain',
    noWebsitePainEn:
      'B2B buyers and distributors always verify product specifications, certifications, and RFQ forms on a company website',
    outdatedSitePainHi:
      'catalogue PDF/product specs purane hone ya bulk RFQ form na hone se bade B2B orders convert hone me time lagta hai',
    outdatedSitePainEn:
      'an outdated site without a structured B2B product catalogue and bulk RFQ form slows down large trade enquiries',
    bookingGapPainHi:
      'digital product catalogue + instant Bulk Quote (RFQ) WhatsApp pipeline se B2B dealer leads organize ho jaate hain',
    bookingGapPainEn:
      'a structured B2B catalogue with instant RFQ capture on WhatsApp helps convert distributor and bulk leads faster',
    recommendedService: 'B2B Product Catalogue Website + Bulk RFQ & Lead CRM',
    outcomeHi: 'dealers aur B2B buyers aapki range dekhkar seedha specification ke saath quotation maangein',
    outcomeEn: 'dealers and trade buyers review your product specs and send structured bulk RFQs straight to you',
  },
  {
    key: 'retail',
    match: /(retail|shop|store|boutique|jewel|furniture|electronics|garment|shoe|gift|supermarket|mart)/i,
    labelHi: 'retail/showroom business',
    labelEn: 'retail store/showroom',
    noWebsitePainHi:
      'aaspas ke customers showroom aane se pehle online catalogue aur latest collection dekhna pasand karte hain',
    noWebsitePainEn:
      'local shoppers love browsing product collections and prices online before visiting a store or ordering',
    outdatedSitePainHi:
      'mobile catalogue slow hone ya WhatsApp order option na hone se online shoppers checkout se pehle exit kar jaate hain',
    outdatedSitePainEn:
      'a slow mobile store or clunky checkout causes interested shoppers to drop off before buying',
    bookingGapPainHi:
      'E-commerce / WhatsApp catalogue storefront lagane se aap city aur bahar dono jagah 24/7 orders le sakte hain',
    bookingGapPainEn:
      'an e-commerce storefront synced with WhatsApp lets you capture orders 24/7 beyond walk-in hours',
    recommendedService: 'E-Commerce / Digital Catalogue Store + WhatsApp Order Sync',
    outcomeHi: 'customers 24/7 products dekhkar seedha online ya WhatsApp par order place kar sakein',
    outcomeEn: 'shoppers browse your catalogue 24/7 and place direct online or WhatsApp orders',
  },
];

const DEFAULT_PLAYBOOK: CategoryPlaybook = {
  key: 'general',
  match: /.*/,
  labelHi: 'business',
  labelEn: 'business',
  noWebsitePainHi:
    'aaj customers kisi bhi service par trust karne se pehle Google par official website zaroor check karte hain',
  noWebsitePainEn:
    'customers researching local businesses on Google look for an official website before calling or visiting',
  outdatedSitePainHi:
    'mobile experience slow hone ya direct WhatsApp enquiry button missing hone se high-intent leads miss ho sakti hain',
  outdatedSitePainEn:
    'a dated mobile experience or missing instant enquiry capture can quietly cost high-intent local leads',
  bookingGapPainHi:
    'website ke saath instant WhatsApp enquiry & AI follow-up jodne se har visitor actionable lead ban sakta hai',
  bookingGapPainEn:
    'connecting an instant enquiry flow and WhatsApp AI assistant converts existing traffic into booked leads',
  recommendedService: 'Conversion-Focused Business Website + WhatsApp Enquiry Automation',
  outcomeHi: 'aapke paas bina extra manual effort ke verified customer enquiries seedha WhatsApp par aayein',
  outcomeEn: 'qualified customer enquiries land straight on your WhatsApp without manual chasing',
};

export function resolveCategoryPlaybook(category?: string): CategoryPlaybook {
  const cat = (category || '').trim();
  if (!cat) return DEFAULT_PLAYBOOK;
  return CATEGORY_PLAYBOOKS.find((p) => p.match.test(cat)) || DEFAULT_PLAYBOOK;
}

function formatLocationLabel(city?: string, area?: string): string {
  const cleanArea = (area || '').trim();
  const cleanCity = (city || '').trim();
  if (cleanArea && cleanCity && !cleanArea.toLowerCase().includes(cleanCity.toLowerCase())) {
    return `${cleanArea}, ${cleanCity}`;
  }
  return cleanCity || cleanArea || 'your area';
}

function buildTrustObservation(
  input: SalesPitchLeadInput,
  isHindiOrHinglish: boolean
): string {
  const rating = typeof input.rating === 'number' && input.rating > 0 ? input.rating : undefined;
  const reviews = typeof input.userRatingCount === 'number' && input.userRatingCount > 0 ? input.userRatingCount : undefined;
  if (rating && reviews && reviews >= 10) {
    return isHindiOrHinglish
      ? `Google par aapka ${rating.toFixed(1)}★ rating (${reviews}+ reviews) kaafi strong trust dikhata hai`
      : `your ${rating.toFixed(1)}★ Google rating (${reviews}+ reviews) already shows strong customer trust`;
  }
  if (rating && rating >= 4.0) {
    return isHindiOrHinglish
      ? `Google par aapki ${rating.toFixed(1)}★ reputation kaafi acchi hai`
      : `your ${rating.toFixed(1)}★ Google presence already stands out locally`;
  }
  return '';
}

function classifyGapType(status?: WebsiteClassification, website?: string): 'no_website' | 'outdated' | 'verified_gap' {
  if (status === 'NO WEBSITE FOUND' || (!website?.trim() && status !== 'WEBSITE VERIFIED')) {
    return 'no_website';
  }
  if (
    status === 'WEBSITE OUTDATED' ||
    status === 'WEBSITE NEEDS IMPROVEMENT' ||
    status === 'WEBSITE UNAVAILABLE' ||
    status === 'WEBSITE STATUS UNCERTAIN' ||
    status === 'MANUAL VERIFICATION REQUIRED'
  ) {
    return 'outdated';
  }
  return 'verified_gap';
}

function normalizeLanguageChoice(lang?: string): 'hindi' | 'hinglish' | 'english' {
  const l = (lang || '').toLowerCase();
  if (l === 'hindi' || l.includes('devanagari')) return 'hindi';
  if (l.includes('hinglish') || l.includes('roman')) return 'hinglish';
  if (l.includes('english') && !l.includes('hinglish')) return 'english';
  return 'hinglish';
}

export function buildSalespersonPitch(
  input: SalesPitchLeadInput,
  options?: {
    language?: string;
    tone?: SalesPitchTone;
  }
): BuiltSalesPitch {
  const businessName = (input.businessName || 'your business').trim();
  const playbook = resolveCategoryPlaybook(input.category);
  const lang = normalizeLanguageChoice(options?.language || input.preferredLanguage);
  const tone: SalesPitchTone = options?.tone || 'Consultative Salesperson';
  const loc = formatLocationLabel(input.city, input.area);
  const gapType = classifyGapType(input.websiteStatus, input.website);
  const service = (input.interestedService || playbook.recommendedService).trim();

  const isHi = lang === 'hinglish' || lang === 'hindi';
  const ratingHook = buildTrustObservation(input, isHi);

  // Extract verified audit/research snippet if succinct and non-empty
  const customGap = (input.visibleDigitalProblems || '').trim();
  const painClause = isHi
    ? gapType === 'no_website'
      ? playbook.noWebsitePainHi
      : gapType === 'outdated'
        ? playbook.outdatedSitePainHi
        : playbook.bookingGapPainHi
    : gapType === 'no_website'
      ? playbook.noWebsitePainEn
      : gapType === 'outdated'
        ? playbook.outdatedSitePainEn
        : playbook.bookingGapPainEn;

  const outcomeClause = isHi ? playbook.outcomeHi : playbook.outcomeEn;
  const businessAngle = `${playbook.recommendedService} (${
    gapType === 'no_website'
      ? 'No official website'
      : gapType === 'outdated'
        ? 'Website revamp / mobile & speed'
        : 'Enquiry & WhatsApp booking automation'
  })`;

  if (lang === 'hindi') {
    const opener = ratingHook
      ? `नमस्ते ${businessName} टीम, मैं HackifyPro से बात कर रहा हूँ। ${loc} में आपका ${playbook.labelHi} देखा — ${ratingHook}।`
      : `नमस्ते ${businessName} टीम, मैं HackifyPro से बात कर रहा हूँ। ${loc} में आपके ${playbook.labelHi} को देखकर आपसे संपर्क किया।`;

    const body = customGap
      ? `अभी एक छोटा गैप दिखा: ${customGap.slice(0, 160)}। हम ${service} के ज़रिए ऐसी व्यवस्था बनाते हैं जिससे ${outcomeClause}।`
      : `अक्सर इस इंडस्ट्री में ${painClause}। हम ${service} तैयार करते हैं ताकि ${outcomeClause}।`;

    const cta =
      tone === 'Direct Value Pitch'
        ? `क्या मैं आपको 2 मिनट का लाइव डेमो और आपकी इंडस्ट्री का सैंपल यहाँ WhatsApp पर भेज दूँ?`
        : `अगर आप चाहें तो मैं ${businessName} के लिए एक छोटा-सा सैंपल लेआउट यहीं WhatsApp पर शेयर कर सकता हूँ — क्या देखोगे?`;

    return {
      message: `${opener}\n\n${body}\n\n${cta}`,
      businessAngle,
      recommendedService: service,
      templateParams: [businessName, loc, service],
    };
  }

  if (lang === 'english') {
    const opener = ratingHook
      ? `Hi ${businessName} team, this is the HackifyPro growth team. We came across your ${playbook.labelEn} in ${loc} — ${ratingHook}.`
      : `Hi ${businessName} team, this is the HackifyPro growth team reaching out after reviewing your ${playbook.labelEn} in ${loc}.`;

    const body =
      tone === 'Friendly Advisor'
        ? `One quick observation: ${
            customGap ? customGap.slice(0, 160) : painClause
          }. We help businesses like yours with ${service} so ${outcomeClause}.`
        : gapType === 'no_website'
          ? `We noticed ${businessName} doesn't have an official website live yet, which means ${painClause}. With our ${service}, ${outcomeClause}.`
          : gapType === 'outdated'
            ? `While checking your current web presence, we noticed ${
                customGap ? customGap.slice(0, 160) : painClause
              }. Upgrading to our ${service} ensures ${outcomeClause}.`
            : `Even with an existing site, ${
                customGap ? customGap.slice(0, 160) : painClause
              }. Our ${service} helps make sure ${outcomeClause}.`;

    const cta =
      tone === 'Direct Value Pitch'
        ? `Would you like me to send over a tailored 2-minute sample setup for ${businessName} right here on WhatsApp?`
        : `Happy to share a quick sample tailored specifically for ${businessName} — would you like to take a look?`;

    return {
      message: `${opener}\n\n${body}\n\n${cta}`,
      businessAngle,
      recommendedService: service,
      templateParams: [businessName, loc, service],
    };
  }

  // Default: Hinglish (Roman Hindi) — natural Indian B2B salesperson voice
  const opener = ratingHook
    ? `Namaste ${businessName} team, main HackifyPro se baat kar raha hoon. ${loc} me aapka ${playbook.labelHi} dekha — ${ratingHook}!`
    : `Namaste ${businessName} team, main HackifyPro se baat kar raha hoon. ${loc} me aapke ${playbook.labelHi} ka profile dekh kar message kiya.`;

  let body = '';
  if (customGap) {
    body = `Ek chhota sa observation share karna tha: ${customGap.slice(0, 160)}. Hum ${service} banate hain taaki ${outcomeClause}.`;
  } else if (gapType === 'no_website') {
    body = `Dekha ki ${businessName} ki abhi official website live nahi hai — is wajah se ${painClause}. Hum ${service} setup karte hain jisse ${outcomeClause}.`;
  } else if (gapType === 'outdated') {
    body = `Aapka online presence check karte waqt laga ki ${painClause}. HackifyPro ke ${service} ke saath ${outcomeClause}.`;
  } else {
    body = `Aapki site already live hai, bas ${painClause}. Hum ${service} add karke help karte hain taaki ${outcomeClause}.`;
  }

  const cta =
    tone === 'Direct Value Pitch'
      ? `Kya main ${businessName} ke hisab se ek 2-minute ka sample demo yahan WhatsApp par bhej doon?`
      : tone === 'Friendly Advisor'
        ? `Bina kisi obligation ke, agar aap chahein to main ${businessName} ke liye ek quick sample design idea yahan bhej sakta hoon — bheju?`
        : `Agar aap open hain, to kya main ${businessName} ke business ke hisab se ek 2-minute ka sample flow WhatsApp par share karun?`;

  return {
    message: `${opener}\n\n${body}\n\n${cta}`,
    businessAngle,
    recommendedService: service,
    templateParams: [businessName, loc, service],
  };
}

export function buildLeadPitchInput(params: {
  lead?: LeadRecord;
  business?: BusinessRecord;
  researchReport?: LeadResearchReportRecord;
  websiteAudit?: WebsiteAuditRecord;
}): SalesPitchLeadInput {
  const { lead, business, researchReport, websiteAudit } = params;
  return {
    businessName: lead?.businessName || business?.businessName || researchReport?.businessName || 'Business',
    category: lead?.category || business?.category || '',
    city: lead?.city || business?.city || '',
    area: lead?.area || business?.area || '',
    state: lead?.state || business?.state || '',
    website: lead?.website || business?.website || websiteAudit?.url || '',
    websiteStatus:
      lead?.websiteStatus ||
      business?.websiteStatus ||
      researchReport?.websiteClassification ||
      websiteAudit?.websiteClassification,
    rating: business?.rating,
    userRatingCount: business?.userRatingCount,
    interestedService: lead?.interestedService || researchReport?.recommendedService,
    researchEvidence: lead?.researchEvidence || researchReport?.verifiedFacts,
    visibleDigitalProblems: researchReport?.visibleDigitalProblems,
    hackifyProOpportunity: researchReport?.hackifyProOpportunity,
    auditSummary: websiteAudit?.reportSummary,
    preferredLanguage: lead?.preferredLanguage,
  };
}
