import {
  PaymentMethodCategory,
  PaymentMethodConfig,
  PharmacyProfile
} from '../types';
import {
  getSavedAPJProfile,
  getSavedDPJProfile,
  getSavedPharmacyProfile,
  syncFacilityProfileToServer
} from './facilityProfileHelper';
import { demoSetItem, isDemoMode } from './demoSandbox';
import { syncFacilityProfilesToSupabase } from './supabaseClient';

export const PAYMENT_METHOD_CATEGORY_META: Record<
  PaymentMethodCategory,
  {
    label: string;
    shortLabel: string;
    badgeClass: string;
    description: string;
  }
> = {
  TUNAI: {
    label: 'Tunai / Cash',
    shortLabel: 'Tunai',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    description: 'Masuk ke perhitungan laci kas tunai (Shift Kasir).'
  },
  TRANSFER: {
    label: 'Transfer Bank',
    shortLabel: 'Transfer',
    badgeClass: 'bg-sky-100 text-sky-800 border-sky-200',
    description: 'Pembayaran via transfer ke rekening bank apotek.'
  },
  QRIS: {
    label: 'Digital QRIS',
    shortLabel: 'QRIS',
    badgeClass: 'bg-violet-100 text-violet-800 border-violet-200',
    description: 'Pembayaran non-tunai scan kode QRIS.'
  },
  KARTU: {
    label: 'Kartu Kredit / Debit (EDC)',
    shortLabel: 'Kartu / EDC',
    badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200',
    description: 'Gesek/tap kartu debit atau kredit melalui mesin EDC.'
  },
  EWALLET: {
    label: 'E-Wallet / Dompet Digital',
    shortLabel: 'E-Wallet',
    badgeClass: 'bg-teal-100 text-teal-800 border-teal-200',
    description: 'OVO, GoPay, DANA, ShopeePay, LinkAja, atau dompet digital lainnya.'
  },
  TEMPO: {
    label: 'Tempo / Piutang',
    shortLabel: 'Tempo / Piutang',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
    description: 'Pembayaran kredit / jatuh tempo tercatat ke daftar Piutang.'
  },
  LAINNYA: {
    label: 'Metode Lainnya',
    shortLabel: 'Lainnya',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    description: 'Metode pembayaran khusus lainnya.'
  }
};

export const PAYMENT_TERM_PRESETS: {
  label: string;
  days: number;
  description: string;
}[] = [
  { label: 'Cash / COD', days: 0, description: 'Cash / COD (0 Hari · Lunas Langsung)' },
  { label: 'Tempo 7 Hari', days: 7, description: 'Tempo 7 Hari' },
  { label: 'Tempo 14 Hari', days: 14, description: 'Tempo 14 Hari' },
  { label: 'Tempo 30 Hari', days: 30, description: 'Tempo 30 Hari' },
  { label: 'Tempo 45 Hari', days: 45, description: 'Tempo 45 Hari' },
  { label: 'Tempo 60 Hari', days: 60, description: 'Tempo 60 Hari' },
  { label: 'Tempo 90 Hari', days: 90, description: 'Tempo 90 Hari' }
];

export const parsePaymentTermDays = (
  termLabel?: string,
  explicitDays?: number
): number => {
  if (explicitDays !== undefined && explicitDays !== null && Number.isFinite(Number(explicitDays))) {
    return Math.max(0, Math.min(3650, Math.round(Number(explicitDays))));
  }
  const raw = String(termLabel || '').trim();
  if (!raw) return 0;
  if (/^(cash|cod|tunai|lunas)/i.test(raw) || raw.toLowerCase().includes('cash / cod')) {
    return 0;
  }
  const match = raw.match(/(\d+)/);
  if (match) {
    return Math.max(0, Math.min(3650, parseInt(match[1], 10) || 0));
  }
  return 0;
};

export const formatPaymentTermLabel = (days: number): string => {
  const safeDays = Math.max(0, Math.min(3650, Math.round(Number(days) || 0)));
  return safeDays <= 0 ? 'Cash / COD' : `Tempo ${safeDays} Hari`;
};

export const calculateDueDateFromTermDays = (
  baseDateStr: string | undefined,
  days: number
): string => {
  const safeDays = Math.max(0, Math.min(3650, Math.round(Number(days) || 0)));
  const base = baseDateStr ? new Date(`${baseDateStr}T00:00:00`) : new Date();
  const d = Number.isNaN(base.getTime()) ? new Date() : new Date(base);
  d.setDate(d.getDate() + safeDays);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

// Daftar bawaan dikosongkan — seluruh metode pembayaran wajib berasal dari menu Setup -> Metode Pembayaran
export const DEFAULT_PAYMENT_METHODS: PaymentMethodConfig[] = [];

const LEGACY_BUILTIN_SIGNATURES: Record<string, { name: string; notes: string }> = {
  'PM-TUNAI': {
    name: 'tunai',
    notes: 'pembayaran uang tunai langsung di laci kasir'
  },
  'PM-TRANSFER': {
    name: 'transfer bank',
    notes: 'pembayaran via transfer rekening bank resmi apotek'
  },
  'PM-KARTU': {
    name: 'kredit / debit',
    notes: 'pembayaran kartu debit atau kredit via mesin edc'
  },
  'PM-QRIS': {
    name: 'digital qris',
    notes: 'scan qris seluruh aplikasi mobile banking & e-wallet'
  },
  'PM-TEMPO': {
    name: 'tempo / piutang',
    notes: 'pembayaran kredit / jatuh tempo tercatat di daftar piutang'
  }
};

export const isLegacyBuiltinPaymentMethod = (
  method?: Partial<PaymentMethodConfig> | null
): boolean => {
  if (!method?.id) return false;
  const sig = LEGACY_BUILTIN_SIGNATURES[String(method.id).trim()];
  if (!sig) return false;
  const hasCustomBank = Boolean(
    String(method.bankName || '').trim() ||
      String(method.accountNumber || '').trim() ||
      String(method.accountHolder || '').trim()
  );
  if (hasCustomBank) return false;
  const normName = String(method.name || '').trim().toLowerCase();
  const normNotes = String(method.notes || '').trim().toLowerCase();
  return normName === sig.name && (!normNotes || normNotes === sig.notes);
};

const VALID_CATEGORIES = new Set<PaymentMethodCategory>([
  'TUNAI',
  'TRANSFER',
  'QRIS',
  'KARTU',
  'EWALLET',
  'TEMPO',
  'LAINNYA'
]);

export const sanitizePaymentMethodItem = (
  raw: Partial<PaymentMethodConfig>,
  idx = 0
): PaymentMethodConfig | null => {
  const name = String(raw?.name || '').trim();
  if (!name) return null;
  const rawCat = String(raw?.category || 'LAINNYA')
    .trim()
    .toUpperCase() as PaymentMethodCategory;
  const category: PaymentMethodCategory = VALID_CATEGORIES.has(rawCat)
    ? rawCat
    : 'LAINNYA';

  const hasExplicitDays =
    raw?.paymentTermDays !== undefined &&
    raw?.paymentTermDays !== null &&
    Number.isFinite(Number(raw.paymentTermDays));
  const hasExplicitTerm = Boolean(String(raw?.paymentTerm || '').trim());
  const defaultTempoFallbackDays =
    category === 'TEMPO' ||
    name.toLowerCase().includes('tempo') ||
    name.toLowerCase().includes('piutang')
      ? 30
      : 0;
  const paymentTermDays =
    hasExplicitDays || hasExplicitTerm
      ? parsePaymentTermDays(raw?.paymentTerm, hasExplicitDays ? Number(raw?.paymentTermDays) : undefined)
      : defaultTempoFallbackDays;
  const paymentTerm = formatPaymentTermLabel(paymentTermDays);

  return {
    id: String(raw?.id || `PM-${Date.now()}-${idx + 1}`).trim(),
    name,
    code: String(raw?.code || '').trim(),
    category,
    subLabel: String(raw?.subLabel || '').trim(),
    paymentTerm,
    paymentTermDays,
    bankName: String(raw?.bankName || '').trim(),
    accountNumber: String(raw?.accountNumber || '').trim(),
    accountHolder: String(raw?.accountHolder || '').trim(),
    adminFeePercent: Math.max(0, Math.min(100, Number(raw?.adminFeePercent) || 0)),
    availableInPos: raw?.availableInPos !== false,
    availableInInvoice: raw?.availableInInvoice !== false,
    isActive: raw?.isActive !== false,
    sortOrder: Number.isFinite(Number(raw?.sortOrder)) ? Number(raw?.sortOrder) : idx + 1,
    notes: String(raw?.notes || '').trim()
  };
};

export const getSavedPaymentMethods = (
  profile?: Partial<PharmacyProfile> | null
): PaymentMethodConfig[] => {
  const source = profile || getSavedPharmacyProfile();
  if (Array.isArray(source?.paymentMethods)) {
    return source.paymentMethods
      .map((item, idx) => sanitizePaymentMethodItem(item, idx))
      .filter((item): item is PaymentMethodConfig => Boolean(item))
      .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));
  }
  return [];
};

export const getActivePaymentMethods = (
  profile?: Partial<PharmacyProfile> | null
): PaymentMethodConfig[] => {
  return getSavedPaymentMethods(profile).filter((m) => m.isActive);
};

export const getPosPaymentMethods = (
  profile?: Partial<PharmacyProfile> | null
): PaymentMethodConfig[] => {
  return getSavedPaymentMethods(profile).filter((m) => m.isActive && m.availableInPos);
};

export const getInvoicePaymentMethods = (
  profile?: Partial<PharmacyProfile> | null
): PaymentMethodConfig[] => {
  return getSavedPaymentMethods(profile).filter((m) => m.isActive && m.availableInInvoice);
};

export const getSalesOrderPaymentMethods = (
  profile?: Partial<PharmacyProfile> | null
): PaymentMethodConfig[] => {
  const active = getActivePaymentMethods(profile);
  const forInvoice = active.filter((m) => m.availableInInvoice);
  return forInvoice.length > 0 ? forInvoice : active;
};

export const getReceivablePaymentMethods = (
  profile?: Partial<PharmacyProfile> | null
): PaymentMethodConfig[] => {
  const active = getActivePaymentMethods(profile);
  const nonTempo = active.filter((m) => m.category !== 'TEMPO');
  return nonTempo.length > 0 ? nonTempo : active;
};

export interface RegisteredPaymentMethodOption {
  method: PaymentMethodConfig;
  value: string;
  optionLabel: string;
}

export const buildRegisteredPaymentMethodOptions = (
  methods: PaymentMethodConfig[],
  options?: { includeTermSuffix?: boolean }
): RegisteredPaymentMethodOption[] => {
  const seen = new Set<string>();
  const result: RegisteredPaymentMethodOption[] = [];
  for (const m of methods) {
    const value = formatInvoicePaymentLabel(m);
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const subSuffix =
      m.subLabel && m.subLabel.toLowerCase() !== value.toLowerCase()
        ? ` (${m.subLabel})`
        : '';
    const accSuffix =
      m.accountNumber && !value.includes(m.accountNumber) && !subSuffix.includes(m.accountNumber)
        ? ` · ${m.accountNumber}`
        : '';
    const termInfo = options?.includeTermSuffix ? resolvePaymentMethodTerm(m, value) : null;
    const termSuffix = termInfo && termInfo.days > 0 ? ` · ${termInfo.termLabel}` : '';
    result.push({
      method: m,
      value,
      optionLabel: `${value}${subSuffix}${accSuffix}${termSuffix}`
    });
  }
  return result;
};

export const resolvePaymentMethodTerm = (
  method?: Partial<PaymentMethodConfig> | null,
  fallbackName?: string
): { termLabel: string; days: number; isTempo: boolean } => {
  const hasExplicitDays =
    method?.paymentTermDays !== undefined &&
    method?.paymentTermDays !== null &&
    Number.isFinite(Number(method.paymentTermDays));
  const hasExplicitTerm = Boolean(String(method?.paymentTerm || '').trim());
  const text = `${method?.name || ''} ${fallbackName || ''}`.toLowerCase();
  const isCategoryOrNameTempo =
    method?.category === 'TEMPO' || text.includes('tempo') || text.includes('piutang');

  const days =
    hasExplicitDays || hasExplicitTerm
      ? parsePaymentTermDays(method?.paymentTerm, hasExplicitDays ? Number(method?.paymentTermDays) : undefined)
      : isCategoryOrNameTempo
      ? 30
      : 0;

  return {
    termLabel: formatPaymentTermLabel(days),
    days,
    isTempo: days > 0 || method?.category === 'TEMPO' || text.includes('tempo') || text.includes('piutang')
  };
};

export const isTempoPaymentMethodConfig = (
  method?: Partial<PaymentMethodConfig> | null,
  fallbackName?: string
): boolean => {
  return resolvePaymentMethodTerm(method, fallbackName).isTempo;
};

export const formatTransactionPaymentLabel = (
  method?: Partial<PaymentMethodConfig> | null,
  fallbackName = ''
): string => {
  const baseName = (method?.name || fallbackName || '').trim();
  if (!baseName) return '';
  const sub = (method?.subLabel || '').trim();
  if (method?.category === 'TEMPO' || isTempoPaymentMethodConfig(method, baseName)) {
    return sub && sub.toLowerCase() !== baseName.toLowerCase()
      ? `${baseName} (${sub})`
      : baseName.toLowerCase().includes('pasien')
      ? baseName
      : `${baseName} Pasien`;
  }
  if (method?.category === 'TUNAI') {
    // Pastikan tetap mengandung kata 'tunai' agar shift kasir mengenali omset tunai secara akurat
    if (sub && sub.toLowerCase() !== baseName.toLowerCase()) {
      const combined = `${baseName} (${sub})`;
      return combined.toLowerCase().includes('tunai') ? combined : `${combined} [Tunai]`;
    }
    return baseName.toLowerCase().includes('tunai') ? baseName : `${baseName} (Tunai)`;
  }
  if (sub && sub.toLowerCase() !== baseName.toLowerCase()) {
    return `${baseName} (${sub})`;
  }
  return baseName;
};

export const formatInvoicePaymentLabel = (
  method?: Partial<PaymentMethodConfig> | null
): string => {
  if (!method) return '';
  const base = (method.name || '').trim();
  if (method.category === 'TRANSFER' && method.bankName && !base.toLowerCase().includes(method.bankName.toLowerCase())) {
    return `${base} - ${method.bankName}`;
  }
  return base;
};

export const persistPaymentMethodsToSystem = async (
  nextMethods: PaymentMethodConfig[],
  options?: { isDemoSandbox?: boolean }
): Promise<{ syncedCloud: boolean; error?: string; methods: PaymentMethodConfig[] }> => {
  const normalized = nextMethods
    .map((m, idx) => sanitizePaymentMethodItem({ ...m, sortOrder: idx + 1 }, idx))
    .filter((m): m is PaymentMethodConfig => Boolean(m));

  const currentPharm = getSavedPharmacyProfile();
  const updatedPharm: PharmacyProfile = {
    ...currentPharm,
    paymentMethods: normalized,
    paymentMethodsUpdatedAt: new Date().toISOString()
  };
  const apj = getSavedAPJProfile();
  const dpj = getSavedDPJProfile();

  try {
    demoSetItem('latisha_pharmacy_profile', JSON.stringify(updatedPharm));
    syncFacilityProfileToServer({ pharmacy: updatedPharm, apj, dpj });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('latisha_profile_updated'));
    }
    if (!options?.isDemoSandbox && !isDemoMode()) {
      const res = await syncFacilityProfilesToSupabase(
        {
          pharmacy: updatedPharm,
          apj,
          dpj
        },
        8000,
        { explicitPaymentMethodsUpdate: true }
      );
      return {
        syncedCloud: Boolean(res.success),
        error: res.error,
        methods: normalized
      };
    }
    return { syncedCloud: false, methods: normalized };
  } catch (err: any) {
    return {
      syncedCloud: false,
      error: err?.message || String(err),
      methods: normalized
    };
  }
};
