import {
  AccountingEntry,
  AccountingEntryType,
  ProcurementCorrectionData,
  ProcurementCorrectionStatus,
  ProcurementRequestStatus,
  ProcurementUrgency,
  StaffFeeLedgerEntry,
  Transaction
} from '../types';
import { demoGetItem, demoSetItem, getScopedStorageKey, isDemoMode } from './demoSandbox';
import {
  confirmCloudDeletes,
  confirmCloudSync,
  getDeletedIdsSet,
  getPendingDeleteIds,
  getPendingSyncIdsSet,
  hasCompletedInitialCloudSync,
  markIdsDeleted,
  markIdsPendingSync,
  markInitialCloudSyncCompleted,
  recordRemoteDeletedId
} from './deletionRegistry';
import {
  buildMultiTenantRlsSqlBlock,
  getSupabaseClient,
  isOpeningReceivableTransaction
} from './supabaseClient';
import {
  commitFullTableSnapshot,
  deleteCachedTableIds,
  getDeltaSyncState,
  invalidatePersistedDeltaCursorOnly,
  invalidateTableDeltaCache,
  mergeDeltaTableRows,
  registerPersistentDeltaSource,
  upsertCachedTableItem
} from './supabaseSyncCache';
import { isJasaCartItem } from './transactionPrintHelper';
import { normalizeTransactionDateToYMD } from './serviceFeeHelper';

export const ACCOUNTING_ENTRIES_STORAGE_KEY = 'latisha_accounting_entries_v1';
export const ACCOUNTING_ENTRIES_UPDATED_EVENT = 'latisha:accounting-entries-updated';
export const PROCUREMENT_APPROVED_ACK_STORAGE_KEY = 'latisha_ack_approved_procurement_v1';
export const PROCUREMENT_ACK_UPDATED_EVENT = 'latisha:procurement-ack-updated';
export const ACCOUNTING_ENTRIES_TABLE = 'pencatatan_keuangan';

const ACCOUNTING_ENTRY_COLUMNS =
  'id,entry_type,date,category,description,amount,payment_method,reference_no,notes,petugas,branch_id,created_at,updated_at';
const ACCOUNTING_SYNC_COOLDOWN_MS = 60_000;
const PROCUREMENT_SYNC_COOLDOWN_MS = 5_000;

registerPersistentDeltaSource<AccountingEntry>(
  'accounting_entries',
  ACCOUNTING_ENTRIES_STORAGE_KEY,
  (e) => e.id
);

export const EXPENSE_CATEGORIES = [
  'Listrik & Air',
  'Makanan & Konsumsi',
  'ATK & Perlengkapan',
  'Internet & Telepon',
  'Kebersihan & Sanitasi',
  'Transportasi & Kurir',
  'Pemeliharaan & Servis',
  'Sewa & Retribusi',
  'Biaya Bank & Administrasi',
  'Lain-Lain'
] as const;

export const NON_MODAL_INCOME_CATEGORIES = [
  'Cashback / Rebate Supplier',
  'Sewa Ruang / Display Produk',
  'Biaya Fasilitas / Jasa Non-POS',
  'Komisi & Insentif Mitra',
  'Pendapatan Non Modal Lainnya'
] as const;

export const ACCOUNTING_PAYMENT_METHODS = [
  'Kas Apotek (Tunai)',
  'Kas Penjualan',
  'Transfer Bank',
  'QRIS / E-Wallet',
  'Lainnya'
] as const;

export const CUSTOM_ACCOUNTING_CATEGORIES_STORAGE_KEY = 'latisha_accounting_custom_categories_v1';

export interface CustomAccountingCategoriesMap {
  BIAYA_LAIN: string[];
  PENDAPATAN_NON_MODAL: string[];
  BIAYA_LAIN_HIDDEN?: string[];
  PENDAPATAN_NON_MODAL_HIDDEN?: string[];
  PAYMENT_METHODS?: string[];
  PAYMENT_METHODS_HIDDEN?: string[];
}

const normalizeStringArray = (val: unknown): string[] =>
  Array.isArray(val) ? val.map((s: unknown) => String(s || '').trim()).filter(Boolean) : [];

export const loadCustomAccountingCategories = (): CustomAccountingCategoriesMap => {
  try {
    const raw = demoGetItem(CUSTOM_ACCOUNTING_CATEGORIES_STORAGE_KEY);
    if (!raw) {
      return {
        BIAYA_LAIN: [],
        PENDAPATAN_NON_MODAL: [],
        BIAYA_LAIN_HIDDEN: [],
        PENDAPATAN_NON_MODAL_HIDDEN: [],
        PAYMENT_METHODS: [],
        PAYMENT_METHODS_HIDDEN: []
      };
    }
    const parsed = JSON.parse(raw);
    return {
      BIAYA_LAIN: normalizeStringArray(parsed?.BIAYA_LAIN),
      PENDAPATAN_NON_MODAL: normalizeStringArray(parsed?.PENDAPATAN_NON_MODAL),
      BIAYA_LAIN_HIDDEN: normalizeStringArray(parsed?.BIAYA_LAIN_HIDDEN),
      PENDAPATAN_NON_MODAL_HIDDEN: normalizeStringArray(parsed?.PENDAPATAN_NON_MODAL_HIDDEN),
      PAYMENT_METHODS: normalizeStringArray(parsed?.PAYMENT_METHODS),
      PAYMENT_METHODS_HIDDEN: normalizeStringArray(parsed?.PAYMENT_METHODS_HIDDEN)
    };
  } catch {
    return {
      BIAYA_LAIN: [],
      PENDAPATAN_NON_MODAL: [],
      BIAYA_LAIN_HIDDEN: [],
      PENDAPATAN_NON_MODAL_HIDDEN: [],
      PAYMENT_METHODS: [],
      PAYMENT_METHODS_HIDDEN: []
    };
  }
};

export const saveCustomAccountingCategories = (map: CustomAccountingCategoriesMap): void => {
  try {
    demoSetItem(CUSTOM_ACCOUNTING_CATEGORIES_STORAGE_KEY, JSON.stringify(map));
    if (!isDemoMode()) {
      const savedPharm = demoGetItem('latisha_pharmacy_profile');
      if (savedPharm) {
        const parsedPharm = JSON.parse(savedPharm);
        const nextPharm = { ...parsedPharm, customAccountingCategories: map };
        demoSetItem('latisha_pharmacy_profile', JSON.stringify(nextPharm));
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('latisha_custom_metadata_updated', {
              detail: { customAccountingCategories: map }
            })
          );
        }
      }
    }
  } catch {}
};

export const getMergedAccountingCategories = (
  type: 'BIAYA_LAIN' | 'PENDAPATAN_NON_MODAL',
  customMap?: CustomAccountingCategoriesMap,
  existingEntries?: AccountingEntry[]
): string[] => {
  const presets: readonly string[] =
    type === 'BIAYA_LAIN' ? EXPENSE_CATEGORIES : NON_MODAL_INCOME_CATEGORIES;
  const fallbackOther = presets[presets.length - 1];
  const basePresets = presets.slice(0, -1);
  const customList = customMap ? customMap[type] || [] : [];
  const hiddenList = customMap
    ? (type === 'BIAYA_LAIN'
        ? customMap.BIAYA_LAIN_HIDDEN
        : customMap.PENDAPATAN_NON_MODAL_HIDDEN) || []
    : [];
  const hiddenLower = new Set(
    hiddenList.map((s) => s.trim().toLowerCase()).filter(Boolean)
  );
  hiddenLower.delete(fallbackOther.toLowerCase());

  const entryCats = (existingEntries || [])
    .filter(
      (e) =>
        (e.entryType === type ||
          (type === 'BIAYA_LAIN' && e.entryType === 'PENGAJUAN_PENGADAAN')) &&
        e.category
    )
    .map((e) => e.category.trim())
    .filter(Boolean);

  const seenLower = new Set<string>();
  const result: string[] = [];

  const pushUnique = (label: string) => {
    const clean = label.trim();
    if (!clean) return;
    const low = clean.toLowerCase();
    if (low === fallbackOther.toLowerCase() || hiddenLower.has(low) || seenLower.has(low)) return;
    seenLower.add(low);
    result.push(clean);
  };

  basePresets.forEach(pushUnique);
  customList.forEach(pushUnique);
  entryCats.forEach(pushUnique);
  result.push(fallbackOther);
  return result;
};

export const getMergedAccountingPaymentMethods = (
  customMap?: CustomAccountingCategoriesMap,
  existingEntries?: AccountingEntry[]
): string[] => {
  const fallbackOther = ACCOUNTING_PAYMENT_METHODS[ACCOUNTING_PAYMENT_METHODS.length - 1];
  const basePresets = ACCOUNTING_PAYMENT_METHODS.slice(0, -1);
  const customList = customMap?.PAYMENT_METHODS || [];
  const hiddenLower = new Set(
    (customMap?.PAYMENT_METHODS_HIDDEN || [])
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
  hiddenLower.delete(fallbackOther.toLowerCase());

  const entryMethods = (existingEntries || [])
    .map((e) => String(e.paymentMethod || '').trim())
    .filter(Boolean);

  const seenLower = new Set<string>();
  const result: string[] = [];

  const pushUnique = (label: string) => {
    const clean = label.trim();
    if (!clean) return;
    const low = clean.toLowerCase();
    if (low === fallbackOther.toLowerCase() || hiddenLower.has(low) || seenLower.has(low)) return;
    seenLower.add(low);
    result.push(clean);
  };

  basePresets.forEach(pushUnique);
  customList.forEach(pushUnique);
  entryMethods.forEach(pushUnique);
  result.push(fallbackOther);
  return result;
};

let missingAccountingTableInSession = false;

export const isAccountingTableMissingInSession = (): boolean => missingAccountingTableInSession;

const isMissingTableError = (err: any): boolean => {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
};

export const emitAccountingEntriesUpdated = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ACCOUNTING_ENTRIES_UPDATED_EVENT));
  }
};

const PROC_META_PREFIX = '<!--PROC_META:';
const PROC_META_SUFFIX = '-->';

interface EncodedProcurementMeta {
  st?: ProcurementRequestStatus;
  ur?: ProcurementUrgency;
  q?: number;
  u?: string;
  up?: number;
  v?: string;
  aa?: number;
  rb?: string;
  ra?: string;
  rn?: string;
  re?: string;
  rd?: string;
  ak?: string[];
  cs?: ProcurementCorrectionStatus;
  cd?: ProcurementCorrectionData;
  crb?: string;
  cra?: string;
  crn?: string;
}

const stripAndDecodeProcurementMeta = (
  rawNotes: string
): { cleanNotes: string; meta: EncodedProcurementMeta | null } => {
  const idx = rawNotes.indexOf(PROC_META_PREFIX);
  if (idx === -1) {
    return { cleanNotes: rawNotes.trim(), meta: null };
  }
  const endIdx = rawNotes.indexOf(PROC_META_SUFFIX, idx + PROC_META_PREFIX.length);
  if (endIdx === -1) {
    return { cleanNotes: rawNotes.trim(), meta: null };
  }
  const jsonStr = rawNotes.slice(idx + PROC_META_PREFIX.length, endIdx);
  const cleanNotes = `${rawNotes.slice(0, idx)}${rawNotes.slice(endIdx + PROC_META_SUFFIX.length)}`.trim();
  try {
    const parsed = JSON.parse(jsonStr);
    if (parsed && typeof parsed === 'object') {
      return { cleanNotes, meta: parsed as EncodedProcurementMeta };
    }
  } catch {}
  return { cleanNotes, meta: null };
};

const encodeProcurementNotes = (e: AccountingEntry): string => {
  const baseNotes = String(e.notes || '').trim();
  if (e.entryType === 'BIAYA_LAIN') {
    if (!e.procurementRequestDate) return baseNotes;
    const encoded = `${PROC_META_PREFIX}${JSON.stringify({ rd: e.procurementRequestDate })}${PROC_META_SUFFIX}`;
    return baseNotes ? `${baseNotes}\n${encoded}` : encoded;
  }
  if (e.entryType !== 'PENGAJUAN_PENGADAAN') return baseNotes;
  const meta: EncodedProcurementMeta = {
    st: e.procurementStatus || 'PENDING',
    ur: e.procurementUrgency || 'NORMAL',
    ...(e.procurementQty !== undefined ? { q: Math.max(1, Number(e.procurementQty) || 1) } : {}),
    ...(e.procurementUnit ? { u: e.procurementUnit } : {}),
    ...(e.procurementUnitPrice !== undefined ? { up: Math.max(0, Math.round(Number(e.procurementUnitPrice) || 0)) } : {}),
    ...(e.procurementVendor ? { v: e.procurementVendor } : {}),
    ...(e.procurementApprovedAmount !== undefined
      ? { aa: Math.max(0, Math.round(Number(e.procurementApprovedAmount) || 0)) }
      : {}),
    ...(e.procurementReviewedBy ? { rb: e.procurementReviewedBy } : {}),
    ...(e.procurementReviewedAt ? { ra: e.procurementReviewedAt } : {}),
    ...(e.procurementReviewNote ? { rn: e.procurementReviewNote } : {}),
    ...(e.procurementRealizedExpenseId ? { re: e.procurementRealizedExpenseId } : {}),
    ...(Array.isArray(e.procurementAckedBy) && e.procurementAckedBy.length > 0
      ? { ak: e.procurementAckedBy }
      : {}),
    ...(e.procurementCorrectionStatus ? { cs: e.procurementCorrectionStatus } : {}),
    ...(e.procurementCorrectionData ? { cd: e.procurementCorrectionData } : {}),
    ...(e.procurementCorrectionReviewedBy ? { crb: e.procurementCorrectionReviewedBy } : {}),
    ...(e.procurementCorrectionReviewedAt ? { cra: e.procurementCorrectionReviewedAt } : {}),
    ...(e.procurementCorrectionReviewNote ? { crn: e.procurementCorrectionReviewNote } : {})
  };
  const encoded = `${PROC_META_PREFIX}${JSON.stringify(meta)}${PROC_META_SUFFIX}`;
  return baseNotes ? `${baseNotes}\n${encoded}` : encoded;
};

const normalizeEntry = (raw: any): AccountingEntry | null => {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim();
  if (!id) return null;
  const rawType = String(raw.entryType || raw.entry_type || 'BIAYA_LAIN').trim().toUpperCase();
  const entryType: AccountingEntryType =
    rawType === 'PENDAPATAN_NON_MODAL'
      ? 'PENDAPATAN_NON_MODAL'
      : rawType === 'PENGAJUAN_PENGADAAN'
      ? 'PENGAJUAN_PENGADAAN'
      : 'BIAYA_LAIN';
  const date = normalizeTransactionDateToYMD(String(raw.date || '')) || new Date().toISOString().split('T')[0];
  const { cleanNotes, meta } = stripAndDecodeProcurementMeta(String(raw.notes || ''));

  const baseEntry: AccountingEntry = {
    id,
    entryType,
    date,
    category: String(
      raw.category ||
        (entryType === 'PENDAPATAN_NON_MODAL'
          ? 'Pendapatan Non Modal Lainnya'
          : 'Lain-Lain')
    ).trim(),
    description: String(raw.description || '').trim(),
    amount: Math.max(0, Math.round(Number(raw.amount) || 0)),
    paymentMethod: String(raw.paymentMethod || raw.payment_method || 'Kas Apotek (Tunai)').trim(),
    referenceNo: String(raw.referenceNo || raw.reference_no || '').trim() || undefined,
    notes: cleanNotes || undefined,
    petugas: String(raw.petugas || 'Apoteker').trim(),
    branchId: String(raw.branchId || raw.branch_id || 'BR-01').trim(),
    createdAt: String(raw.createdAt || raw.created_at || new Date().toISOString()),
    updatedAt: raw.updatedAt || raw.updated_at ? String(raw.updatedAt || raw.updated_at) : undefined
  };

  if (entryType === 'BIAYA_LAIN') {
    const reqDateRaw = String(raw.procurementRequestDate || meta?.rd || '').trim();
    if (reqDateRaw) {
      baseEntry.procurementRequestDate = normalizeTransactionDateToYMD(reqDateRaw) || reqDateRaw;
    }
  }

  if (entryType === 'PENGAJUAN_PENGADAAN') {
    const rawStatus = String(raw.procurementStatus || meta?.st || 'PENDING').toUpperCase();
    const procurementStatus: ProcurementRequestStatus =
      rawStatus === 'APPROVED' ? 'APPROVED' : rawStatus === 'REJECTED' ? 'REJECTED' : 'PENDING';
    const rawUrgency = String(raw.procurementUrgency || meta?.ur || 'NORMAL').toUpperCase();
    const procurementUrgency: ProcurementUrgency =
      rawUrgency === 'MENDESAK' ? 'MENDESAK' : rawUrgency === 'PENTING' ? 'PENTING' : 'NORMAL';
    baseEntry.procurementStatus = procurementStatus;
    baseEntry.procurementUrgency = procurementUrgency;
    baseEntry.procurementQty = Math.max(1, Number(raw.procurementQty ?? meta?.q ?? 1) || 1);
    baseEntry.procurementUnit = String(raw.procurementUnit || meta?.u || 'Unit').trim() || 'Unit';
    if (raw.procurementUnitPrice !== undefined || meta?.up !== undefined) {
      baseEntry.procurementUnitPrice = Math.max(
        0,
        Math.round(Number(raw.procurementUnitPrice ?? meta?.up) || 0)
      );
    }
    const vendor = String(raw.procurementVendor || meta?.v || '').trim();
    if (vendor) baseEntry.procurementVendor = vendor;
    if (raw.procurementApprovedAmount !== undefined || meta?.aa !== undefined) {
      baseEntry.procurementApprovedAmount = Math.max(
        0,
        Math.round(Number(raw.procurementApprovedAmount ?? meta?.aa) || 0)
      );
    }
    const reviewedBy = String(raw.procurementReviewedBy || meta?.rb || '').trim();
    if (reviewedBy) baseEntry.procurementReviewedBy = reviewedBy;
    const reviewedAt = String(raw.procurementReviewedAt || meta?.ra || '').trim();
    if (reviewedAt) baseEntry.procurementReviewedAt = reviewedAt;
    const reviewNote = String(raw.procurementReviewNote || meta?.rn || '').trim();
    if (reviewNote) baseEntry.procurementReviewNote = reviewNote;
    const realizedExpenseId = String(raw.procurementRealizedExpenseId || meta?.re || '').trim();
    if (realizedExpenseId) baseEntry.procurementRealizedExpenseId = realizedExpenseId;
    const rawAckedBy = Array.isArray(raw.procurementAckedBy)
      ? raw.procurementAckedBy
      : Array.isArray(meta?.ak)
      ? meta!.ak
      : [];
    const ackedBy = Array.from(
      new Set<string>(rawAckedBy.map((s: unknown) => String(s || '').trim()).filter(Boolean))
    );
    if (ackedBy.length > 0) baseEntry.procurementAckedBy = ackedBy;

    const rawCorrStatus = String(raw.procurementCorrectionStatus || meta?.cs || '')
      .trim()
      .toUpperCase();
    if (
      rawCorrStatus === 'PENDING_VALIDATION' ||
      rawCorrStatus === 'APPROVED' ||
      rawCorrStatus === 'REJECTED'
    ) {
      baseEntry.procurementCorrectionStatus = rawCorrStatus;
    }

    const rawCorrData =
      raw.procurementCorrectionData && typeof raw.procurementCorrectionData === 'object'
        ? raw.procurementCorrectionData
        : meta?.cd && typeof meta.cd === 'object'
        ? meta.cd
        : null;
    if (rawCorrData) {
      const cleanQty = Math.max(1, Number(rawCorrData.qty) || 1);
      const cleanAmt = Math.max(0, Math.round(Number(rawCorrData.amount) || 0));
      const cleanUnitPrice = Math.max(
        0,
        Math.round(Number(rawCorrData.unitPrice) || (cleanAmt > 0 ? cleanAmt / cleanQty : 0))
      );
      baseEntry.procurementCorrectionData = {
        ...(String(rawCorrData.description || '').trim()
          ? { description: String(rawCorrData.description).trim() }
          : {}),
        ...(String(rawCorrData.category || '').trim()
          ? { category: String(rawCorrData.category).trim() }
          : {}),
        qty: cleanQty,
        unit: String(rawCorrData.unit || 'Unit').trim() || 'Unit',
        unitPrice: cleanUnitPrice,
        amount: cleanAmt,
        paymentMethod:
          String(rawCorrData.paymentMethod || baseEntry.paymentMethod || 'Kas Apotek (Tunai)').trim(),
        ...(String(rawCorrData.vendor || '').trim()
          ? { vendor: String(rawCorrData.vendor).trim() }
          : {}),
        ...(String(rawCorrData.referenceNo || '').trim()
          ? { referenceNo: String(rawCorrData.referenceNo).trim() }
          : {}),
        reason: String(rawCorrData.reason || '').trim(),
        requestedBy: String(rawCorrData.requestedBy || baseEntry.petugas || 'Petugas').trim(),
        requestedAt: String(rawCorrData.requestedAt || '').trim()
      };
    }

    const corrRevBy = String(raw.procurementCorrectionReviewedBy || meta?.crb || '').trim();
    if (corrRevBy) baseEntry.procurementCorrectionReviewedBy = corrRevBy;
    const corrRevAt = String(raw.procurementCorrectionReviewedAt || meta?.cra || '').trim();
    if (corrRevAt) baseEntry.procurementCorrectionReviewedAt = corrRevAt;
    const corrRevNote = String(raw.procurementCorrectionReviewNote || meta?.crn || '').trim();
    if (corrRevNote) baseEntry.procurementCorrectionReviewNote = corrRevNote;
  }

  return baseEntry;
};

const normalizeStaffNameForMatch = (rawName: string): string => {
  return String(rawName || '')
    .toLowerCase()
    .replace(/\b(apt|dr|drs|ns|skep|sfarm|s\.farm|s\.si|m\.farm|amd|a\.md|kep|farm|keb|str)\b\.?/gi, ' ')
    .replace(/[,.\s]+/g, ' ')
    .trim();
};

export const doesProcurementRequesterMatch = (
  requesterName: string,
  activeStaffName: string
): boolean => {
  const reqLow = String(requesterName || '').trim().toLowerCase();
  const actLow = String(activeStaffName || '').trim().toLowerCase();
  if (!reqLow || !actLow) return false;
  if (reqLow === actLow) return true;
  const reqCore = normalizeStaffNameForMatch(reqLow);
  const actCore = normalizeStaffNameForMatch(actLow);
  return Boolean(reqCore && actCore && reqCore === actCore);
};

export const buildProcurementApprovalAckKey = (entry: AccountingEntry): string => {
  return `${entry.id}::${entry.procurementReviewedAt || 'APPROVED'}`;
};

// In-memory & sessionStorage fallback so "Tandai Sudah Dibaca" always works immediately
// even if localStorage is full (QuotaExceededError) or restricted in browser/iframe.
const inMemoryAckMapByScope: Record<string, Record<string, string[]>> = {};

const getAckStorageScopeKey = (): string => {
  try {
    return isDemoMode()
      ? `latisha_demo_${PROCUREMENT_APPROVED_ACK_STORAGE_KEY.replace(/^latisha_/, '')}`
      : PROCUREMENT_APPROVED_ACK_STORAGE_KEY;
  } catch {
    return PROCUREMENT_APPROVED_ACK_STORAGE_KEY;
  }
};

const mergeAckMaps = (
  ...maps: Array<Record<string, string[]> | null | undefined>
): Record<string, string[]> => {
  const merged: Record<string, string[]> = {};
  maps.forEach((m) => {
    if (!m || typeof m !== 'object') return;
    Object.entries(m).forEach(([staffKey, list]) => {
      if (!Array.isArray(list)) return;
      const set = new Set<string>([...(merged[staffKey] || []), ...list.map(String)]);
      merged[staffKey] = Array.from(set).slice(-150);
    });
  });
  return merged;
};

const safeParseAckMap = (raw: string | null): Record<string, string[]> => {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string[]>) : {};
  } catch {
    return {};
  }
};

const loadAckApprovedProcurementMap = (): Record<string, string[]> => {
  const scopeKey = getAckStorageScopeKey();
  const fromLocal = safeParseAckMap(demoGetItem(PROCUREMENT_APPROVED_ACK_STORAGE_KEY));
  let fromSession: Record<string, string[]> = {};
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      fromSession = safeParseAckMap(window.sessionStorage.getItem(scopeKey));
    }
  } catch {}
  const fromMemory = inMemoryAckMapByScope[scopeKey] || {};
  return mergeAckMaps(fromLocal, fromSession, fromMemory);
};

const isStaffInAckedList = (ackedList: string[] | undefined, cleanStaff: string): boolean => {
  if (!Array.isArray(ackedList) || ackedList.length === 0) return false;
  const userKey = cleanStaff.toLowerCase();
  const normKey = normalizeStaffNameForMatch(cleanStaff);
  return ackedList.some((entryName) => {
    const clean = String(entryName || '').trim();
    if (!clean) return false;
    if (clean === '*') return true;
    const low = clean.toLowerCase();
    if (low === userKey || (normKey && low === normKey)) return true;
    return doesProcurementRequesterMatch(clean, cleanStaff);
  });
};

const mergeAckedByLists = (a?: string[], b?: string[]): string[] | undefined => {
  const combined = [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  if (combined.length === 0) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  combined.forEach((item) => {
    const low = item.toLowerCase();
    if (seen.has(low)) return;
    seen.add(low);
    out.push(item);
  });
  return out;
};

export const getUnacknowledgedApprovedProcurements = (
  entries: AccountingEntry[],
  staffName: string
): AccountingEntry[] => {
  const cleanStaff = String(staffName || '').trim();
  if (!cleanStaff) return [];
  const ackMap = loadAckApprovedProcurementMap();
  const userKey = cleanStaff.toLowerCase();
  const normKey = normalizeStaffNameForMatch(cleanStaff);
  const ackSet = new Set<string>([
    ...(Array.isArray(ackMap[userKey]) ? ackMap[userKey] : []),
    ...(normKey && Array.isArray(ackMap[normKey]) ? ackMap[normKey] : []),
    ...(Array.isArray(ackMap['*']) ? ackMap['*'] : [])
  ]);

  return entries
    .filter((e) => {
      if (e.entryType !== 'PENGAJUAN_PENGADAAN') return false;
      if (e.procurementStatus !== 'APPROVED') return false;
      if (!doesProcurementRequesterMatch(e.petugas, cleanStaff)) return false;
      // If the APJ/Owner approved their own submission, do not spam them with an approval notification
      if (
        e.procurementReviewedBy &&
        doesProcurementRequesterMatch(e.procurementReviewedBy, cleanStaff)
      ) {
        return false;
      }
      if (isStaffInAckedList(e.procurementAckedBy, cleanStaff)) return false;
      if (ackSet.has(buildProcurementApprovalAckKey(e)) || ackSet.has(e.id)) return false;
      return true;
    })
    .sort((a, b) => (b.updatedAt || b.date).localeCompare(a.updatedAt || a.date));
};

export const acknowledgeApprovedProcurementsForStaff = (
  entriesToAck: AccountingEntry[],
  staffName: string
): void => {
  if (entriesToAck.length === 0) return;
  const cleanStaff = String(staffName || '').trim();
  const scopeKey = getAckStorageScopeKey();
  try {
    const ackMap = loadAckApprovedProcurementMap();
    const userKey = cleanStaff ? cleanStaff.toLowerCase() : '*';
    const normKey = cleanStaff ? normalizeStaffNameForMatch(cleanStaff) || userKey : '*';
    const existing = new Set<string>([
      ...(Array.isArray(ackMap[userKey]) ? ackMap[userKey] : []),
      ...(Array.isArray(ackMap[normKey]) ? ackMap[normKey] : [])
    ]);
    entriesToAck.forEach((e) => {
      existing.add(buildProcurementApprovalAckKey(e));
      existing.add(e.id);
    });
    const nextList = Array.from(existing).slice(-150);
    ackMap[userKey] = nextList;
    if (normKey !== userKey) ackMap[normKey] = nextList;

    // 1. Always update in-memory cache immediately so UI hides notification synchronously
    inMemoryAckMapByScope[scopeKey] = mergeAckMaps(inMemoryAckMapByScope[scopeKey], ackMap);

    const serialized = JSON.stringify(ackMap);

    // 2. Write to sessionStorage backup (survives reload even if localStorage is full)
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.setItem(scopeKey, serialized);
      }
    } catch {}

    // 3. Write to localStorage (persistent across sessions/tabs)
    demoSetItem(PROCUREMENT_APPROVED_ACK_STORAGE_KEY, serialized);

    // 4. Stamp procurementAckedBy on the entries themselves & persist to Supabase
    // so acknowledgment survives across devices, browser restarts, and localStorage quota evictions
    const targetIds = new Set(entriesToAck.map((e) => e.id));
    const ackToken = cleanStaff || '*';
    const nowIso = new Date().toISOString();
    const localEntries = loadLocalAccountingEntries();
    const updatedToSync: AccountingEntry[] = [];
    let localChanged = false;

    const nextEntries = localEntries.map((item) => {
      if (!targetIds.has(item.id)) return item;
      if (isStaffInAckedList(item.procurementAckedBy, ackToken)) return item;
      const mergedAcked = mergeAckedByLists(item.procurementAckedBy, [ackToken]);
      const updatedItem: AccountingEntry = {
        ...item,
        procurementAckedBy: mergedAcked,
        updatedAt: nowIso
      };
      localChanged = true;
      updatedToSync.push(updatedItem);
      return updatedItem;
    });

    if (localChanged) {
      markIdsPendingSync('accounting_entries', updatedToSync.map((u) => u.id));
      saveLocalAccountingEntries(nextEntries);
      if (!isDemoMode()) {
        Promise.allSettled(updatedToSync.map((u) => upsertAccountingEntryToSupabase(u))).catch(
          () => {}
        );
      }
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(PROCUREMENT_ACK_UPDATED_EVENT));
    }
  } catch {}
};

type AccountingScopeKey = 'prod' | 'demo';
const getAccountingScopeKey = (): AccountingScopeKey => (isDemoMode() ? 'demo' : 'prod');

// 4-Layer Resilient Storage (In-Memory + sessionStorage + IndexedDB + localStorage)
// Mencegah data Biaya Lain-Lain kembali ke snapshot tanggal lama saat localStorage penuh (QuotaExceededError).
const inMemoryEntriesByScope: Record<AccountingScopeKey, AccountingEntry[] | null> = {
  prod: null,
  demo: null
};
const hasSyncedFromCloudInSession: Record<AccountingScopeKey, boolean> = {
  prod: false,
  demo: false
};

const ACCOUNTING_IDB_NAME = 'LatishaFarmaAccountingCache';
const ACCOUNTING_IDB_STORE = 'entries_by_scope';
let accountingIdbOpenPromise: Promise<IDBDatabase | null> | null = null;

const openAccountingIdb = (): Promise<IDBDatabase | null> => {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (accountingIdbOpenPromise) return accountingIdbOpenPromise;
  accountingIdbOpenPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(ACCOUNTING_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(ACCOUNTING_IDB_STORE)) {
          db.createObjectStore(ACCOUNTING_IDB_STORE, { keyPath: 'scope' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return accountingIdbOpenPromise;
};

const writeAccountingEntriesToIdb = async (
  scope: AccountingScopeKey,
  entries: AccountingEntry[]
): Promise<void> => {
  try {
    const db = await openAccountingIdb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(ACCOUNTING_IDB_STORE, 'readwrite');
        const store = tx.objectStore(ACCOUNTING_IDB_STORE);
        store.put({ scope, entries, updatedAt: Date.now() });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {}
};

const readAccountingEntriesFromIdb = async (
  scope: AccountingScopeKey
): Promise<AccountingEntry[] | null> => {
  try {
    const db = await openAccountingIdb();
    if (!db) return null;
    const rawEntries = await new Promise<any[] | null>((resolve) => {
      try {
        const tx = db.transaction(ACCOUNTING_IDB_STORE, 'readonly');
        const store = tx.objectStore(ACCOUNTING_IDB_STORE);
        const req = store.get(scope);
        req.onsuccess = () => {
          const rec = req.result;
          resolve(Array.isArray(rec?.entries) ? rec.entries : null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (!rawEntries) return null;
    return normalizeAndSortEntryArray(rawEntries);
  } catch {
    return null;
  }
};

const normalizeAndSortEntryArray = (parsed: any[]): AccountingEntry[] => {
  const deletedIds = getDeletedIdsSet('accounting_entries');
  const byId = new Map<string, AccountingEntry>();
  for (const raw of parsed) {
    const entry = normalizeEntry(raw);
    if (!entry || deletedIds.has(entry.id)) continue;
    const prev = byId.get(entry.id);
    if (!prev) {
      byId.set(entry.id, entry);
    } else {
      const prevTs = prev.updatedAt || prev.createdAt || prev.date || '';
      const nextTs = entry.updatedAt || entry.createdAt || entry.date || '';
      if (nextTs >= prevTs) {
        byId.set(entry.id, entry);
      }
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
  );
};

const parseAccountingEntriesJson = (raw: string | null): AccountingEntry[] | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return normalizeAndSortEntryArray(parsed);
  } catch {
    return null;
  }
};

const getAccountingEntriesMaxTsMs = (entries: AccountingEntry[]): number => {
  let maxMs = 0;
  for (const e of entries) {
    const candidates = [e.updatedAt, e.createdAt, e.date];
    for (const c of candidates) {
      if (!c) continue;
      const ms = Date.parse(c);
      if (!Number.isNaN(ms) && ms > maxMs) {
        maxMs = ms;
      }
    }
  }
  return maxMs;
};

const pickFresherAccountingList = (
  a: AccountingEntry[] | null,
  b: AccountingEntry[] | null
): AccountingEntry[] => {
  if (!a || a.length === 0) return b ? [...b] : [];
  if (!b || b.length === 0) return [...a];
  const aMaxTs = getAccountingEntriesMaxTsMs(a);
  const bMaxTs = getAccountingEntriesMaxTsMs(b);
  if (aMaxTs > bMaxTs) return [...a];
  if (bMaxTs > aMaxTs) return [...b];
  return a.length >= b.length ? [...a] : [...b];
};

export const loadLocalAccountingEntries = (): AccountingEntry[] => {
  const scope = getAccountingScopeKey();
  const cachedMem = inMemoryEntriesByScope[scope];
  if (cachedMem !== null) {
    const deletedIds = getDeletedIdsSet('accounting_entries');
    if (deletedIds.size === 0) return [...cachedMem];
    const filtered = cachedMem.filter((e) => !deletedIds.has(e.id));
    if (filtered.length !== cachedMem.length) {
      inMemoryEntriesByScope[scope] = filtered;
    }
    return [...filtered];
  }

  let fromSession: AccountingEntry[] | null = null;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      fromSession = parseAccountingEntriesJson(
        window.sessionStorage.getItem(getScopedStorageKey(ACCOUNTING_ENTRIES_STORAGE_KEY))
      );
    }
  } catch {}

  const fromLocal = parseAccountingEntriesJson(demoGetItem(ACCOUNTING_ENTRIES_STORAGE_KEY));
  const chosen = pickFresherAccountingList(fromSession, fromLocal);
  inMemoryEntriesByScope[scope] = chosen;
  return [...chosen];
};

export const refreshAccountingEntriesFromStorageEvent = (): AccountingEntry[] => {
  const scope = getAccountingScopeKey();
  const fromLocal = parseAccountingEntriesJson(demoGetItem(ACCOUNTING_ENTRIES_STORAGE_KEY));
  if (fromLocal !== null) {
    inMemoryEntriesByScope[scope] = fromLocal;
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.setItem(
          getScopedStorageKey(ACCOUNTING_ENTRIES_STORAGE_KEY),
          JSON.stringify(fromLocal)
        );
      }
    } catch {}
    void writeAccountingEntriesToIdb(scope, fromLocal);
    return [...fromLocal];
  }
  return loadLocalAccountingEntries();
};

export const hydrateAccountingEntriesFromIdb = async (): Promise<AccountingEntry[] | null> => {
  const scope = getAccountingScopeKey();
  const fromIdb = await readAccountingEntriesFromIdb(scope);
  if (!fromIdb || fromIdb.length === 0) return null;

  // Jika sesi saat ini sudah berhasil sinkron dengan Supabase, jangan timpa state segar dengan cache IDB
  if (hasSyncedFromCloudInSession[scope] && inMemoryEntriesByScope[scope] !== null) {
    return [...inMemoryEntriesByScope[scope]!];
  }

  const current = loadLocalAccountingEntries();
  const idbMaxTs = getAccountingEntriesMaxTsMs(fromIdb);
  const currentMaxTs = getAccountingEntriesMaxTsMs(current);
  const shouldAdopt =
    current.length === 0 ||
    idbMaxTs > currentMaxTs ||
    (idbMaxTs === currentMaxTs && fromIdb.length > current.length);

  if (shouldAdopt) {
    inMemoryEntriesByScope[scope] = fromIdb;
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.setItem(
          getScopedStorageKey(ACCOUNTING_ENTRIES_STORAGE_KEY),
          JSON.stringify(fromIdb)
        );
      }
    } catch {}
    emitAccountingEntriesUpdated();
    return [...fromIdb];
  }
  return [...current];
};

export const saveLocalAccountingEntries = (entries: AccountingEntry[]): void => {
  try {
    const scope = getAccountingScopeKey();
    const sorted = normalizeAndSortEntryArray(entries);
    inMemoryEntriesByScope[scope] = sorted;

    const serialized = JSON.stringify(sorted);
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.setItem(
          getScopedStorageKey(ACCOUNTING_ENTRIES_STORAGE_KEY),
          serialized
        );
      }
    } catch {}

    void writeAccountingEntriesToIdb(scope, sorted);

    const wroteLocal = demoSetItem(ACCOUNTING_ENTRIES_STORAGE_KEY, serialized);
    if (!wroteLocal) {
      // Jangan biarkan kursor delta lama tertinggal jika localStorage gagal menyimpan snapshot terbaru
      invalidatePersistedDeltaCursorOnly('accounting_entries');
    }
    emitAccountingEntriesUpdated();
  } catch (err) {
    console.warn('[AccountingEntryService] Gagal menyimpan pencatatan:', err);
  }
};

const entryToSupabaseRow = (e: AccountingEntry) => ({
  id: e.id,
  entry_type: e.entryType,
  date: e.date,
  category: e.category,
  description: e.description,
  amount: Math.max(0, Math.round(Number(e.amount) || 0)),
  payment_method: e.paymentMethod || 'Kas Apotek (Tunai)',
  reference_no: e.referenceNo || '',
  notes: encodeProcurementNotes(e),
  petugas: e.petugas || 'Apoteker',
  branch_id: e.branchId || 'BR-01',
  created_at: e.createdAt || new Date().toISOString(),
  updated_at: e.updatedAt || new Date().toISOString()
});

let lastAccountingSyncAt = 0;
let lastProcurementSyncAt = 0;
let inFlightAccountingSync: Promise<{
  success: boolean;
  entries: AccountingEntry[];
  needsTableSetup?: boolean;
  message: string;
}> | null = null;
let inFlightProcurementSync: Promise<{
  success: boolean;
  entries: AccountingEntry[];
  needsTableSetup?: boolean;
  message: string;
}> | null = null;

const buildAccountingEntriesFingerprint = (list: AccountingEntry[]): string =>
  list
    .map(
      (e) =>
        `${e.id}|${e.entryType}|${e.date}|${e.category}|${e.description}|${e.amount}|${e.paymentMethod || ''}|${e.referenceNo || ''}|${e.notes || ''}|${e.updatedAt || e.createdAt}|${e.procurementStatus || ''}|${e.procurementApprovedAmount ?? ''}|${e.procurementReviewNote || ''}|${e.procurementRealizedExpenseId || ''}|${(e.procurementAckedBy || []).join(',')}|${e.procurementCorrectionStatus || ''}|${e.procurementCorrectionData ? JSON.stringify(e.procurementCorrectionData) : ''}|${e.procurementCorrectionReviewedAt || ''}|${e.procurementCorrectionReviewNote || ''}`
    )
    .join(';');

export const fetchAccountingEntriesFromSupabase = async (options?: {
  forceFull?: boolean;
}): Promise<{
  success: boolean;
  data?: AccountingEntry[];
  needsTableSetup?: boolean;
  error?: string;
}> => {
  if (isDemoMode()) {
    return { success: true, data: loadLocalAccountingEntries() };
  }
  const client = getSupabaseClient();
  if (!client) {
    return { success: false, error: 'Supabase belum terhubung.' };
  }
  if (missingAccountingTableInSession) {
    return { success: false, needsTableSetup: true, error: 'Tabel pencatatan_keuangan belum dibuat di Supabase.' };
  }
  try {
    const forceFull = Boolean(options?.forceFull);
    const deltaState = getDeltaSyncState<AccountingEntry>('accounting_entries', { forceFull });

    if (deltaState.canUseDelta && deltaState.sinceIso) {
      // Keep historical BIAYA_LAIN & PENDAPATAN_NON_MODAL strictly delta-synced for low egress,
      // while always including PENGAJUAN_PENGADAAN rows so cross-device approvals are never missed by clock skew or stale cache.
      const { data: deltaRows, error: deltaErr } = await client
        .from(ACCOUNTING_ENTRIES_TABLE)
        .select(ACCOUNTING_ENTRY_COLUMNS)
        .or(`${deltaState.cursorColumn}.gte.${deltaState.sinceIso},entry_type.eq.PENGAJUAN_PENGADAAN`)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false });

      if (!deltaErr) {
        const deletedIds = getDeletedIdsSet('accounting_entries');
        const deltaMapped = (deltaRows || [])
          .map(normalizeEntry)
          .filter((e): e is AccountingEntry => Boolean(e) && !deletedIds.has(e!.id));
        const merged = mergeDeltaTableRows(
          'accounting_entries',
          deltaMapped,
          (e) => e.id,
          (deltaRows || []) as Record<string, any>[],
          deltaState.cursorColumn
        ).filter((e) => !deletedIds.has(e.id));
        return { success: true, data: merged };
      }

      if (isMissingTableError(deltaErr)) {
        missingAccountingTableInSession = true;
        return { success: false, needsTableSetup: true, error: deltaErr.message };
      }
      // Fall through to full fetch if cursor column failed unexpectedly
    }

    const { data, error } = await client
      .from(ACCOUNTING_ENTRIES_TABLE)
      .select(ACCOUNTING_ENTRY_COLUMNS)
      .order('date', { ascending: false })
      .order('created_at', { ascending: false });
    if (error) {
      if (isMissingTableError(error)) {
        missingAccountingTableInSession = true;
        return { success: false, needsTableSetup: true, error: error.message };
      }
      return { success: false, error: error.message };
    }
    const deletedIds = getDeletedIdsSet('accounting_entries');
    const mapped = (data || [])
      .map(normalizeEntry)
      .filter((e): e is AccountingEntry => Boolean(e) && !deletedIds.has(e!.id));
    commitFullTableSnapshot(
      'accounting_entries',
      mapped,
      (e) => e.id,
      (data || []) as Record<string, any>[],
      'updated_at'
    );
    return { success: true, data: mapped };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Gagal mengambil data pencatatan dari Supabase.' };
  }
};

export const upsertAccountingEntryToSupabase = async (
  entry: AccountingEntry
): Promise<{ success: boolean; needsTableSetup?: boolean; error?: string }> => {
  const stampedEntry: AccountingEntry = {
    ...entry,
    updatedAt: entry.updatedAt || new Date().toISOString()
  };
  markIdsPendingSync('accounting_entries', [stampedEntry.id]);
  if (isDemoMode()) return { success: true };
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Supabase belum terhubung.' };
  if (missingAccountingTableInSession) {
    return { success: false, needsTableSetup: true, error: 'Tabel pencatatan_keuangan belum dibuat.' };
  }
  try {
    const { error } = await client
      .from(ACCOUNTING_ENTRIES_TABLE)
      .upsert(entryToSupabaseRow(stampedEntry), { onConflict: 'id' });
    if (error) {
      if (isMissingTableError(error)) {
        missingAccountingTableInSession = true;
        return { success: false, needsTableSetup: true, error: error.message };
      }
      return { success: false, error: error.message };
    }
    confirmCloudSync('accounting_entries', [stampedEntry.id]);
    upsertCachedTableItem('accounting_entries', stampedEntry.id, stampedEntry);
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Gagal menyimpan ke Supabase.' };
  }
};

export const deleteAccountingEntryFromSupabase = async (
  id: string
): Promise<{ success: boolean; needsTableSetup?: boolean; error?: string }> => {
  markIdsDeleted('accounting_entries', [id]);
  deleteCachedTableIds('accounting_entries', [id]);
  if (isDemoMode()) return { success: true };
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Supabase belum terhubung.' };
  if (missingAccountingTableInSession) {
    return { success: false, needsTableSetup: true, error: 'Tabel pencatatan_keuangan belum dibuat.' };
  }
  try {
    const { error } = await client.from(ACCOUNTING_ENTRIES_TABLE).delete().eq('id', id);
    if (error) {
      if (isMissingTableError(error)) {
        missingAccountingTableInSession = true;
        return { success: false, needsTableSetup: true, error: error.message };
      }
      return { success: false, error: error.message };
    }
    confirmCloudDeletes('accounting_entries', [id]);
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Gagal menghapus dari Supabase.' };
  }
};

export const syncAllAccountingEntriesWithSupabase = async (
  forceOrOptions:
    | boolean
    | { forceRecheckTable?: boolean; bypassCooldown?: boolean; forceFull?: boolean } = false
): Promise<{
  success: boolean;
  entries: AccountingEntry[];
  needsTableSetup?: boolean;
  message: string;
}> => {
  const opts =
    typeof forceOrOptions === 'boolean'
      ? {
          forceRecheckTable: forceOrOptions,
          bypassCooldown: forceOrOptions,
          forceFull: forceOrOptions
        }
      : {
          forceRecheckTable: Boolean(forceOrOptions?.forceRecheckTable),
          bypassCooldown: Boolean(
            forceOrOptions?.bypassCooldown ?? forceOrOptions?.forceRecheckTable
          ),
          forceFull: Boolean(forceOrOptions?.forceFull ?? forceOrOptions?.forceRecheckTable)
        };

  const local = loadLocalAccountingEntries();
  if (isDemoMode()) {
    return {
      success: true,
      entries: local,
      message: 'Mode Demo aktif — data pencatatan tersimpan aman secara lokal.'
    };
  }
  const client = getSupabaseClient();
  if (!client) {
    return {
      success: false,
      entries: local,
      message: 'Supabase belum terkonfigurasi. Data tersimpan di perangkat lokal.'
    };
  }

  // Deduplicate simultaneous sync triggers (e.g. App tab sync + view mount effect)
  if (!opts.forceRecheckTable && inFlightAccountingSync) {
    return inFlightAccountingSync;
  }

  const effectiveCooldownMs = opts.forceRecheckTable
    ? 0
    : opts.bypassCooldown
    ? 2_000
    : ACCOUNTING_SYNC_COOLDOWN_MS;

  if (
    effectiveCooldownMs > 0 &&
    lastAccountingSyncAt > 0 &&
    Date.now() - lastAccountingSyncAt < effectiveCooldownMs
  ) {
    return {
      success: true,
      entries: local,
      message: `Data pencatatan masih segar (${local.length} catatan).`
    };
  }

  if (opts.forceRecheckTable) {
    missingAccountingTableInSession = false;
    invalidateTableDeltaCache('accounting_entries');
  }

  const runSync = async () => {
    // 1. Push any pending offline deletes first so they are not re-fetched from cloud
    const pendingDeleteIds = getPendingDeleteIds('accounting_entries');
    if (pendingDeleteIds.length > 0) {
      try {
        const { error: delErr } = await client
          .from(ACCOUNTING_ENTRIES_TABLE)
          .delete()
          .in('id', pendingDeleteIds);
        if (!delErr) {
          confirmCloudDeletes('accounting_entries', pendingDeleteIds);
        }
      } catch {}
    }

    // 2. Fetch authoritative rows from Supabase (use full fetch when opening/refreshing tab so cross-device edits & deletes never lag)
    const fetched = await fetchAccountingEntriesFromSupabase({
      forceFull: opts.forceFull || opts.forceRecheckTable
    });
    const latestLocal = loadLocalAccountingEntries();
    if (!fetched.success) {
      return {
        success: false,
        entries: latestLocal,
        needsTableSetup: fetched.needsTableSetup,
        message: fetched.needsTableSetup
          ? 'Tabel pencatatan_keuangan belum tersedia di Supabase. Jalankan SQL Setup terlebih dahulu.'
          : fetched.error || 'Gagal menyinkronkan data dengan Supabase.'
      };
    }

    const remote = fetched.data || [];
    const deletedIds = getDeletedIdsSet('accounting_entries');
    const pendingSyncIds = getPendingSyncIdsSet('accounting_entries');
    const syncedOnceBefore = hasCompletedInitialCloudSync('accounting_entries');
    const remoteMap = new Map<string, AccountingEntry>();
    remote.forEach((r) => {
      if (!deletedIds.has(r.id)) remoteMap.set(r.id, r);
    });

    // Merge: preserve union of procurementAckedBy; respect remote deletes on already-synced items; push unsynced/newer local edits
    const toUpload: AccountingEntry[] = [];
    const mergedMap = new Map<string, AccountingEntry>(remoteMap);

    latestLocal.forEach((loc) => {
      if (deletedIds.has(loc.id)) return;
      const rem = remoteMap.get(loc.id);
      if (!rem) {
        if (!syncedOnceBefore || pendingSyncIds.has(loc.id)) {
          mergedMap.set(loc.id, loc);
          toUpload.push(loc);
        } else {
          // Item was previously synced and is now absent from authoritative remote snapshot -> deleted remotely
          deleteCachedTableIds('accounting_entries', [loc.id]);
        }
      } else {
        const locTs = loc.updatedAt || loc.createdAt || '';
        const remTs = rem.updatedAt || rem.createdAt || '';
        const mergedAcked = mergeAckedByLists(loc.procurementAckedBy, rem.procurementAckedBy);
        const ackAddedLocally =
          (mergedAcked?.length || 0) > (rem.procurementAckedBy?.length || 0);
        if (locTs > remTs || pendingSyncIds.has(loc.id)) {
          const winner = mergedAcked ? { ...loc, procurementAckedBy: mergedAcked } : loc;
          mergedMap.set(loc.id, winner);
          toUpload.push(winner);
        } else {
          const winner = mergedAcked ? { ...rem, procurementAckedBy: mergedAcked } : rem;
          mergedMap.set(rem.id, winner);
          if (ackAddedLocally) {
            toUpload.push(winner);
          }
        }
      }
    });

    if (toUpload.length > 0) {
      try {
        for (let i = 0; i < toUpload.length; i += 50) {
          const chunk = toUpload.slice(i, i + 50).map(entryToSupabaseRow);
          const { error: upErr } = await client
            .from(ACCOUNTING_ENTRIES_TABLE)
            .upsert(chunk, { onConflict: 'id' });
          if (!upErr) {
            confirmCloudSync(
              'accounting_entries',
              toUpload.slice(i, i + 50).map((item) => item.id)
            );
          }
        }
        toUpload.forEach((item) => upsertCachedTableItem('accounting_entries', item.id, item));
      } catch (err) {
        console.warn('[AccountingEntryService] Partial upload warning:', err);
      }
    }

    markInitialCloudSyncCompleted('accounting_entries');
    const scope = getAccountingScopeKey();
    hasSyncedFromCloudInSession[scope] = true;

    const merged = Array.from(mergedMap.values()).sort(
      (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
    );
    const nowTs = Date.now();
    lastAccountingSyncAt = nowTs;
    lastProcurementSyncAt = nowTs;
    inMemoryEntriesByScope[scope] = merged;

    // Only write & emit re-render event if entries actually changed
    if (buildAccountingEntriesFingerprint(merged) !== buildAccountingEntriesFingerprint(latestLocal)) {
      saveLocalAccountingEntries(merged);
    }

    return {
      success: true,
      entries: merged,
      message: `Sinkronisasi Supabase berhasil (${merged.length} catatan tersinkron).`
    };
  };

  const promise = runSync().finally(() => {
    if (inFlightAccountingSync === promise) {
      inFlightAccountingSync = null;
    }
  });
  inFlightAccountingSync = promise;
  return promise;
};

/**
 * Sinkronisasi ringan khusus baris PENGAJUAN_PENGADAAN (hanya menarik baris pengajuan saja,
 * tidak mengunduh ulang seluruh riwayat Biaya Lain-Lain / Pendapatan Non Modal) agar subtab
 * Pengajuan Pengadaan / Pembelian selalu menampilkan data terbaru secara otomatis tanpa
 * perlu menekan tombol Sinkron Supabase dan tetap sangat hemat kuota.
 */
export const syncProcurementRequestsFromSupabase = async (
  force = false
): Promise<{
  success: boolean;
  entries: AccountingEntry[];
  needsTableSetup?: boolean;
  message: string;
}> => {
  const local = loadLocalAccountingEntries();
  if (isDemoMode()) {
    return {
      success: true,
      entries: local,
      message: 'Mode Demo aktif.'
    };
  }
  const client = getSupabaseClient();
  if (!client) {
    return {
      success: false,
      entries: local,
      message: 'Supabase belum terkonfigurasi.'
    };
  }
  if (missingAccountingTableInSession) {
    return {
      success: false,
      entries: local,
      needsTableSetup: true,
      message: 'Tabel pencatatan_keuangan belum dibuat di Supabase.'
    };
  }

  if (!force && inFlightAccountingSync) {
    return inFlightAccountingSync;
  }
  if (!force && inFlightProcurementSync) {
    return inFlightProcurementSync;
  }
  if (
    !force &&
    lastProcurementSyncAt > 0 &&
    Date.now() - lastProcurementSyncAt < PROCUREMENT_SYNC_COOLDOWN_MS
  ) {
    return {
      success: true,
      entries: local,
      message: 'Data pengajuan masih segar.'
    };
  }

  const runProcurementSync = async () => {
    try {
      const { data, error } = await client
        .from(ACCOUNTING_ENTRIES_TABLE)
        .select(ACCOUNTING_ENTRY_COLUMNS)
        .eq('entry_type', 'PENGAJUAN_PENGADAAN')
        .order('date', { ascending: false })
        .order('created_at', { ascending: false });

      const latestLocal = loadLocalAccountingEntries();

      if (error) {
        if (isMissingTableError(error)) {
          missingAccountingTableInSession = true;
          return {
            success: false,
            entries: latestLocal,
            needsTableSetup: true,
            message: 'Tabel pencatatan_keuangan belum tersedia di Supabase.'
          };
        }
        return {
          success: false,
          entries: latestLocal,
          message: error.message
        };
      }

      const deletedIds = getDeletedIdsSet('accounting_entries');
      const pendingSyncIds = getPendingSyncIdsSet('accounting_entries');
      const syncedOnceBefore = hasCompletedInitialCloudSync('accounting_entries');
      const remoteProcList = (data || [])
        .map(normalizeEntry)
        .filter((e): e is AccountingEntry => Boolean(e) && !deletedIds.has(e!.id));

      const remoteProcMap = new Map<string, AccountingEntry>();
      remoteProcList.forEach((r) => remoteProcMap.set(r.id, r));

      const mergedMap = new Map<string, AccountingEntry>();
      const toUpload: AccountingEntry[] = [];

      // Keep all non-procurement entries intact and merge procurement entries safely
      latestLocal.forEach((loc) => {
        if (deletedIds.has(loc.id)) return;
        if (loc.entryType !== 'PENGAJUAN_PENGADAAN') {
          mergedMap.set(loc.id, loc);
          return;
        }
        const rem = remoteProcMap.get(loc.id);
        if (!rem) {
          if (!syncedOnceBefore || pendingSyncIds.has(loc.id)) {
            mergedMap.set(loc.id, loc);
            toUpload.push(loc);
          } else {
            deleteCachedTableIds('accounting_entries', [loc.id]);
          }
        } else {
          const locTs = loc.updatedAt || loc.createdAt || '';
          const remTs = rem.updatedAt || rem.createdAt || '';
          const mergedAcked = mergeAckedByLists(loc.procurementAckedBy, rem.procurementAckedBy);
          const ackAddedLocally =
            (mergedAcked?.length || 0) > (rem.procurementAckedBy?.length || 0);
          if (locTs > remTs || pendingSyncIds.has(loc.id)) {
            const winner = mergedAcked ? { ...loc, procurementAckedBy: mergedAcked } : loc;
            mergedMap.set(loc.id, winner);
            toUpload.push(winner);
          } else {
            const winner = mergedAcked ? { ...rem, procurementAckedBy: mergedAcked } : rem;
            mergedMap.set(rem.id, winner);
            if (ackAddedLocally) {
              toUpload.push(winner);
            }
          }
        }
      });

      // Add all remote procurement entries that were not yet in localStorage
      remoteProcMap.forEach((rem) => {
        if (!mergedMap.has(rem.id)) {
          mergedMap.set(rem.id, rem);
        }
        upsertCachedTableItem('accounting_entries', rem.id, mergedMap.get(rem.id) || rem);
      });

      if (toUpload.length > 0) {
        try {
          for (let i = 0; i < toUpload.length; i += 50) {
            const chunk = toUpload.slice(i, i + 50).map(entryToSupabaseRow);
            const { error: upErr } = await client
              .from(ACCOUNTING_ENTRIES_TABLE)
              .upsert(chunk, { onConflict: 'id' });
            if (!upErr) {
              confirmCloudSync(
                'accounting_entries',
                toUpload.slice(i, i + 50).map((item) => item.id)
              );
            }
          }
          toUpload.forEach((item) => upsertCachedTableItem('accounting_entries', item.id, item));
        } catch (err) {
          console.warn('[AccountingEntryService] Partial procurement upload warning:', err);
        }
      }

      const merged = Array.from(mergedMap.values()).sort(
        (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
      );
      lastProcurementSyncAt = Date.now();

      if (buildAccountingEntriesFingerprint(merged) !== buildAccountingEntriesFingerprint(latestLocal)) {
        saveLocalAccountingEntries(merged);
      }

      return {
        success: true,
        entries: merged,
        message: `Pengajuan tersinkron (${remoteProcList.length} pengajuan).`
      };
    } catch (err: any) {
      return {
        success: false,
        entries: loadLocalAccountingEntries(),
        message: err?.message || 'Gagal memuat data pengajuan dari Supabase.'
      };
    }
  };

  const promise = runProcurementSync().finally(() => {
    if (inFlightProcurementSync === promise) {
      inFlightProcurementSync = null;
    }
  });
  inFlightProcurementSync = promise;
  return promise;
};

/**
 * Subscribe to Supabase Realtime changes on `pencatatan_keuangan` so Biaya Lain-Lain,
 * Pengajuan Pengadaan, and Pendapatan Non Modal update automatically across devices.
 */
export const subscribeAccountingEntriesRealtime = (
  onChange?: (entries: AccountingEntry[]) => void
): (() => void) => {
  if (typeof window === 'undefined' || isDemoMode()) return () => {};
  const client = getSupabaseClient();
  if (!client || missingAccountingTableInSession) return () => {};

  const channelName = `realtime_pencatatan_keuangan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const channel = client
    .channel(channelName)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: ACCOUNTING_ENTRIES_TABLE },
      (payload: any) => {
        if (isDemoMode()) return;
        const evType = String(payload?.eventType || '').toUpperCase();
        const currentLocal = loadLocalAccountingEntries();

        if (evType === 'DELETE') {
          const delId = String(payload?.old?.id || '').trim();
          if (!delId) return;
          recordRemoteDeletedId('accounting_entries', delId);
          deleteCachedTableIds('accounting_entries', [delId]);
          const next = currentLocal.filter((e) => e.id !== delId);
          if (next.length !== currentLocal.length) {
            saveLocalAccountingEntries(next);
            onChange?.(next);
          }
          return;
        }

        const parsed = normalizeEntry(payload?.new);
        if (!parsed) return;
        if (getDeletedIdsSet('accounting_entries').has(parsed.id)) return;

        const existing = currentLocal.find((e) => e.id === parsed.id);
        const mergedAcked = mergeAckedByLists(existing?.procurementAckedBy, parsed.procurementAckedBy);
        const resolvedEntry: AccountingEntry = mergedAcked
          ? { ...parsed, procurementAckedBy: mergedAcked }
          : parsed;

        upsertCachedTableItem('accounting_entries', resolvedEntry.id, resolvedEntry);
        const next = existing
          ? currentLocal.map((e) => (e.id === resolvedEntry.id ? resolvedEntry : e))
          : [resolvedEntry, ...currentLocal];

        if (buildAccountingEntriesFingerprint(next) !== buildAccountingEntriesFingerprint(currentLocal)) {
          saveLocalAccountingEntries(next);
          onChange?.(next);
        }
      }
    )
    .subscribe();

  return () => {
    try {
      client.removeChannel(channel);
    } catch {}
  };
};

// ============================================================================
// AUTOMATIC NON-MODAL REVENUE EXTRACTOR (FROM POS TRANSACTIONS & SERVICE LEDGER)
// ============================================================================
export type AutoNonModalSourceType =
  | 'BAGI_HASIL_FASILITAS'
  | 'BIAYA_FASILITAS'
  | 'SERVICE_CHARGE'
  | 'TUSLAH_EMBALASE';

export interface AutoNonModalRevenueRow {
  id: string;
  date: string;
  trxId: string;
  customerName: string;
  channel: string;
  sourceType: AutoNonModalSourceType;
  categoryLabel: string;
  description: string;
  grossServiceAmount?: number;
  staffFeeAmount?: number;
  tuslahAmount?: number;
  embalaseAmount?: number;
  amount: number;
}

export interface AutoNonModalRevenueSummary {
  rows: AutoNonModalRevenueRow[];
  totalBagiHasilFasilitas: number;
  countBagiHasilFasilitas: number;
  totalBiayaFasilitas: number;
  countBiayaFasilitas: number;
  totalServiceCharge: number;
  countServiceCharge: number;
  totalTuslah: number;
  totalEmbalase: number;
  totalTuslahEmbalase: number;
  countTuslahEmbalase: number;
  totalAutoNonModal: number;
}

const getChannelDisplayLabel = (type?: string): string => {
  const up = String(type || 'REGULER').trim().toUpperCase();
  if (up === 'KLINIK' || up === 'DPM INTERNAL' || up === 'DPM_INTERNAL') return 'DPM Internal';
  if (up === 'MITRA' || up === 'FAKTUR_PENJUALAN') return 'Mitra';
  return 'Reguler';
};

/**
 * Merekap otomatis pendapatan non-modal dari transaksi POS aktif pada rentang tanggal:
 * 1. Bagi Hasil Fasilitas pada Jasa (item jasa yang berbagi antara Fee Petugas & Fasilitas)
 * 2. Biaya Fasilitas pada Jasa (item jasa yang 100% masuk fasilitas tanpa potongan fee petugas)
 * 3. Service Charge pada transaksi POS
 * 4. Tuslah & Embalase Resep / Racikan pada item non-jasa transaksi POS
 *
 * Tanpa duplikasi: setiap komponen dihitung terpisah dan tidak saling menumpuk.
 */
export const computeAutoNonModalRevenues = ({
  transactions,
  feeLedger = [],
  startDate,
  endDate
}: {
  transactions: Transaction[];
  feeLedger?: StaffFeeLedgerEntry[];
  startDate?: string;
  endDate?: string;
}): AutoNonModalRevenueSummary => {
  const deletedTrxIds = getDeletedIdsSet('transactions');
  const deletedLedgerIds = getDeletedIdsSet('fee_ledger');

  const activeTrx = (transactions || []).filter((t) => {
    if (!t?.id || deletedTrxIds.has(String(t.id).trim())) return false;
    if (isOpeningReceivableTransaction(t)) return false;
    if (t.status === 'Dibatalkan' || t.status === 'Diretur') return false;
    const d = normalizeTransactionDateToYMD(t.date);
    return (!startDate || d >= startDate) && (!endDate || d <= endDate);
  });

  // Index active ledger staff fee totals by (trxId, serviceId) so multi-recipient allocations sum accurately
  const ledgerByTrxService = new Map<string, { totalFeePetugas: number; subtotalLayanan: number }>();
  (feeLedger || []).forEach((e) => {
    if (!e?.id || deletedLedgerIds.has(String(e.id).trim())) return;
    if (e.status_pembayaran === 'dibatalkan') return;
    const trxId = String(e.transaction_id || '').trim();
    if (!trxId || deletedTrxIds.has(trxId)) return;
    const key = `${trxId}__${String(e.service_id || '').trim()}`;
    const prev = ledgerByTrxService.get(key) || { totalFeePetugas: 0, subtotalLayanan: 0 };
    prev.totalFeePetugas += Math.max(0, Number(e.total_fee_item) || 0);
    const sub = Math.max(
      0,
      Number(e.subtotal_layanan) || (Number(e.tarif_biaya) || 0) * (Number(e.qty) || 1)
    );
    if (sub > prev.subtotalLayanan) prev.subtotalLayanan = sub;
    ledgerByTrxService.set(key, prev);
  });

  const rows: AutoNonModalRevenueRow[] = [];
  let totalBagiHasilFasilitas = 0;
  let countBagiHasilFasilitas = 0;
  let totalBiayaFasilitas = 0;
  let countBiayaFasilitas = 0;
  let totalServiceCharge = 0;
  let countServiceCharge = 0;
  let totalTuslah = 0;
  let totalEmbalase = 0;
  let totalTuslahEmbalase = 0;
  let countTuslahEmbalase = 0;

  activeTrx.forEach((trx) => {
    const trxDate = normalizeTransactionDateToYMD(trx.date);
    const channel = getChannelDisplayLabel(trx.type);
    const customerName = trx.customerName || 'Pelanggan Umum';

    // A. Inspect service items inside transaction
    const serviceItems = (trx.items || []).filter((it) => isJasaCartItem(it));
    serviceItems.forEach((it, idx) => {
      const subtotal = Math.max(
        0,
        Number(it.subtotal) || (Number(it.price) || 0) * (Number(it.qty) || 1)
      );
      if (subtotal <= 0) return;

      const ledgerMatch = ledgerByTrxService.get(`${trx.id}__${it.id}`);
      const itemFeePetugas = Math.max(
        0,
        Number(it.total_fee_item) ||
          (Array.isArray(it.fee_allocations)
            ? it.fee_allocations.reduce((s, a) => s + Math.max(0, Number(a.total_fee_item) || 0), 0)
            : 0)
      );
      const effectiveStaffFee = Math.min(
        subtotal,
        ledgerMatch ? Math.max(itemFeePetugas, ledgerMatch.totalFeePetugas) : itemFeePetugas
      );

      const facilityShare =
        it.total_fee_fasilitas !== undefined && it.total_fee_fasilitas !== null && !ledgerMatch
          ? Math.max(0, Math.min(subtotal, Number(it.total_fee_fasilitas) || 0))
          : Math.max(0, subtotal - effectiveStaffFee);

      if (facilityShare <= 0) return;

      if (effectiveStaffFee > 0) {
        // Bagi Hasil Fasilitas pada Jasa (ada pembagian antara petugas & fasilitas)
        totalBagiHasilFasilitas += facilityShare;
        countBagiHasilFasilitas += 1;
        rows.push({
          id: `AUTO-BHF-${trx.id}-${idx}`,
          date: trxDate,
          trxId: trx.id,
          customerName,
          channel,
          sourceType: 'BAGI_HASIL_FASILITAS',
          categoryLabel: 'Bagi Hasil Fasilitas (Jasa)',
          description: `${it.name}${it.qty > 1 ? ` ×${it.qty}` : ''} — Pasien: ${customerName}`,
          grossServiceAmount: subtotal,
          staffFeeAmount: effectiveStaffFee,
          amount: facilityShare
        });
      } else {
        // Biaya Fasilitas pada Jasa (100% milik fasilitas / non-petugas)
        totalBiayaFasilitas += facilityShare;
        countBiayaFasilitas += 1;
        rows.push({
          id: `AUTO-BF-${trx.id}-${idx}`,
          date: trxDate,
          trxId: trx.id,
          customerName,
          channel,
          sourceType: 'BIAYA_FASILITAS',
          categoryLabel: 'Biaya Fasilitas (Jasa)',
          description: `${it.name}${it.qty > 1 ? ` ×${it.qty}` : ''} — Pasien: ${customerName}`,
          grossServiceAmount: subtotal,
          staffFeeAmount: 0,
          amount: facilityShare
        });
      }
    });

    // B. Service Charge on POS Transaction
    const svcCharge = Math.max(0, Math.round(Number(trx.serviceCharge) || 0));
    if (svcCharge > 0) {
      totalServiceCharge += svcCharge;
      countServiceCharge += 1;
      rows.push({
        id: `AUTO-SVC-${trx.id}`,
        date: trxDate,
        trxId: trx.id,
        customerName,
        channel,
        sourceType: 'SERVICE_CHARGE',
        categoryLabel: 'Service Charge POS',
        description: `Service Charge Transaksi ${trx.id} — ${customerName}`,
        amount: svcCharge
      });
    }

    // C. Tuslah & Embalase Resep / Racikan pada item non-jasa POS
    let trxTuslahSum = 0;
    let trxEmbalaseSum = 0;
    const feeItemLabels: string[] = [];
    (trx.items || []).forEach((it) => {
      if (isJasaCartItem(it)) return;
      const rawT = Math.max(0, Math.round(Number(it.tuslah) || 0));
      const rawE = Math.max(0, Math.round(Number(it.embalase) || 0));
      const rawSum = rawT + rawE;
      if (rawSum <= 0) return;

      const lineSubtotal =
        Number.isFinite(Number(it.subtotal)) && Number(it.subtotal) >= 0
          ? Math.round(Number(it.subtotal))
          : Math.max(
              0,
              Math.round(
                (Number(it.price) || 0) * (Number(it.qty) || 0) +
                  rawSum -
                  (Number(it.discount) || 0)
              )
            );
      const effectiveLineFee = Math.min(lineSubtotal, rawSum);
      if (effectiveLineFee <= 0) return;

      const effectiveT = Math.min(effectiveLineFee, rawT);
      const effectiveE = Math.max(0, effectiveLineFee - effectiveT);
      trxTuslahSum += effectiveT;
      trxEmbalaseSum += effectiveE;
      if (it.name) feeItemLabels.push(it.name);
    });

    const trxTuslahEmbalase = trxTuslahSum + trxEmbalaseSum;
    if (trxTuslahEmbalase > 0) {
      totalTuslah += trxTuslahSum;
      totalEmbalase += trxEmbalaseSum;
      totalTuslahEmbalase += trxTuslahEmbalase;
      countTuslahEmbalase += 1;

      const partLabels: string[] = [];
      if (trxTuslahSum > 0) partLabels.push(`Tuslah Rp ${trxTuslahSum.toLocaleString('id-ID')}`);
      if (trxEmbalaseSum > 0) {
        partLabels.push(`Embalase Rp ${trxEmbalaseSum.toLocaleString('id-ID')}`);
      }
      const previewItemName =
        feeItemLabels.length > 0
          ? feeItemLabels.slice(0, 2).join(', ') +
            (feeItemLabels.length > 2 ? ` (+${feeItemLabels.length - 2} item)` : '')
          : 'Item Resep / Obat';

      rows.push({
        id: `AUTO-TE-${trx.id}`,
        date: trxDate,
        trxId: trx.id,
        customerName,
        channel,
        sourceType: 'TUSLAH_EMBALASE',
        categoryLabel: 'Tuslah & Embalase Resep',
        description: `${previewItemName} (${partLabels.join(' + ')}) — ${customerName}`,
        tuslahAmount: trxTuslahSum,
        embalaseAmount: trxEmbalaseSum,
        amount: trxTuslahEmbalase
      });
    }
  });

  rows.sort((a, b) => b.date.localeCompare(a.date) || b.trxId.localeCompare(a.trxId));

  return {
    rows,
    totalBagiHasilFasilitas,
    countBagiHasilFasilitas,
    totalBiayaFasilitas,
    countBiayaFasilitas,
    totalServiceCharge,
    countServiceCharge,
    totalTuslah,
    totalEmbalase,
    totalTuslahEmbalase,
    countTuslahEmbalase,
    totalAutoNonModal:
      totalBagiHasilFasilitas + totalBiayaFasilitas + totalServiceCharge + totalTuslahEmbalase
  };
};

export const SUPABASE_ACCOUNTING_ENTRIES_SQL_SCHEMA = `-- SKEMA TABEL PENCATATAN KEUANGAN (BIAYA LAIN-LAIN & PENDAPATAN NON MODAL)
-- Jalankan skrip ini sekali saja pada SQL Editor di Dashboard Supabase Anda:

CREATE TABLE IF NOT EXISTS pencatatan_keuangan (
  id VARCHAR(100) PRIMARY KEY,
  entry_type VARCHAR(40) NOT NULL DEFAULT 'BIAYA_LAIN', -- BIAYA_LAIN | PENDAPATAN_NON_MODAL | PENGAJUAN_PENGADAAN
  date VARCHAR(20) NOT NULL,
  category VARCHAR(120) NOT NULL DEFAULT 'Lain-Lain',
  description TEXT NOT NULL DEFAULT '',
  amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  payment_method VARCHAR(100) DEFAULT 'Kas Apotek (Tunai)',
  reference_no VARCHAR(120) DEFAULT '',
  notes TEXT DEFAULT '',
  petugas VARCHAR(200) DEFAULT 'Apoteker',
  branch_id VARCHAR(50) DEFAULT 'BR-01',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pencatatan_keuangan_type_date ON pencatatan_keuangan (entry_type, date DESC);
CREATE INDEX IF NOT EXISTS idx_pencatatan_keuangan_branch ON pencatatan_keuangan (branch_id);

ALTER TABLE pencatatan_keuangan REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'pencatatan_keuangan'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE pencatatan_keuangan;
  END IF;
END $$;

${buildMultiTenantRlsSqlBlock('pencatatan_keuangan', { hasBranchId: true })}`;
