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

export const DEFAULT_PAYMENT_METHODS: PaymentMethodConfig[] = [
  {
    id: 'PM-TUNAI',
    code: 'TUNAI',
    name: 'Tunai',
    category: 'TUNAI',
    subLabel: 'Tunai (Cash)',
    availableInPos: true,
    availableInInvoice: true,
    isActive: true,
    sortOrder: 1,
    notes: 'Pembayaran uang tunai langsung di laci kasir'
  },
  {
    id: 'PM-TRANSFER',
    code: 'TRF',
    name: 'Transfer Bank',
    category: 'TRANSFER',
    subLabel: 'Transfer Bank Resmi',
    availableInPos: true,
    availableInInvoice: true,
    isActive: true,
    sortOrder: 2,
    notes: 'Pembayaran via transfer rekening bank resmi apotek'
  },
  {
    id: 'PM-KARTU',
    code: 'EDC',
    name: 'Kredit / Debit',
    category: 'KARTU',
    subLabel: 'Kartu Kredit / Debit (EDC)',
    availableInPos: true,
    availableInInvoice: false,
    isActive: true,
    sortOrder: 3,
    notes: 'Pembayaran kartu debit atau kredit via mesin EDC'
  },
  {
    id: 'PM-QRIS',
    code: 'QRIS',
    name: 'Digital QRIS',
    category: 'QRIS',
    subLabel: 'QRIS Statis / Dinamis',
    availableInPos: true,
    availableInInvoice: true,
    isActive: true,
    sortOrder: 4,
    notes: 'Scan QRIS seluruh aplikasi mobile banking & e-wallet'
  },
  {
    id: 'PM-TEMPO',
    code: 'TEMPO',
    name: 'Tempo / Piutang',
    category: 'TEMPO',
    subLabel: 'Tempo / Piutang Pasien',
    availableInPos: true,
    availableInInvoice: true,
    isActive: true,
    sortOrder: 5,
    notes: 'Pembayaran kredit / jatuh tempo tercatat di daftar piutang'
  }
];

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

  return {
    id: String(raw?.id || `PM-${Date.now()}-${idx + 1}`).trim(),
    name,
    code: String(raw?.code || '').trim(),
    category,
    subLabel: String(raw?.subLabel || '').trim(),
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
  return DEFAULT_PAYMENT_METHODS.map((item) => ({ ...item }));
};

export const getPosPaymentMethods = (
  profile?: Partial<PharmacyProfile> | null
): PaymentMethodConfig[] => {
  const all = getSavedPaymentMethods(profile);
  const filtered = all.filter((m) => m.isActive && m.availableInPos);
  if (filtered.length > 0) return filtered;
  // Fallback if user disabled everything temporarily
  const activeAny = all.filter((m) => m.isActive);
  return activeAny.length > 0 ? activeAny : [DEFAULT_PAYMENT_METHODS[0]];
};

export const getInvoicePaymentMethods = (
  profile?: Partial<PharmacyProfile> | null
): PaymentMethodConfig[] => {
  const all = getSavedPaymentMethods(profile);
  const filtered = all.filter((m) => m.isActive && m.availableInInvoice);
  if (filtered.length > 0) return filtered;
  const activeAny = all.filter((m) => m.isActive);
  return activeAny.length > 0 ? activeAny : [DEFAULT_PAYMENT_METHODS[1]];
};

export const isTempoPaymentMethodConfig = (
  method?: Partial<PaymentMethodConfig> | null,
  fallbackName?: string
): boolean => {
  if (method?.category === 'TEMPO') return true;
  const text = `${method?.name || ''} ${fallbackName || ''}`.toLowerCase();
  return text.includes('tempo') || text.includes('piutang');
};

export const formatTransactionPaymentLabel = (
  method?: Partial<PaymentMethodConfig> | null,
  fallbackName = 'Tunai'
): string => {
  const baseName = (method?.name || fallbackName || 'Tunai').trim();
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
  if (!method) return 'Transfer Bank';
  const base = (method.name || '').trim();
  if (method.category === 'TRANSFER' && method.bankName && !base.toLowerCase().includes(method.bankName.toLowerCase())) {
    return `${base} - ${method.bankName}`;
  }
  return base || 'Transfer Bank';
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
    paymentMethods: normalized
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
      const res = await syncFacilityProfilesToSupabase({
        pharmacy: updatedPharm,
        apj,
        dpj
      });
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
