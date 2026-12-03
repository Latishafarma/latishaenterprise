import { AccountingEntry, AccountingEntryType, StaffFeeLedgerEntry, Transaction } from '../types';
import { demoGetItem, demoSetItem, isDemoMode } from './demoSandbox';
import { getDeletedIdsSet, markIdsDeleted, confirmCloudDeletes } from './deletionRegistry';
import {
  buildMultiTenantRlsSqlBlock,
  getSupabaseClient,
  isOpeningReceivableTransaction
} from './supabaseClient';
import { isJasaCartItem } from './transactionPrintHelper';
import { normalizeTransactionDateToYMD } from './serviceFeeHelper';

export const ACCOUNTING_ENTRIES_STORAGE_KEY = 'latisha_accounting_entries_v1';
export const ACCOUNTING_ENTRIES_UPDATED_EVENT = 'latisha:accounting-entries-updated';
export const ACCOUNTING_ENTRIES_TABLE = 'pencatatan_keuangan';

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
  'Transfer Bank',
  'QRIS / E-Wallet',
  'Lainnya'
] as const;

export const CUSTOM_ACCOUNTING_CATEGORIES_STORAGE_KEY = 'latisha_accounting_custom_categories_v1';

export interface CustomAccountingCategoriesMap {
  BIAYA_LAIN: string[];
  PENDAPATAN_NON_MODAL: string[];
}

export const loadCustomAccountingCategories = (): CustomAccountingCategoriesMap => {
  try {
    const raw = demoGetItem(CUSTOM_ACCOUNTING_CATEGORIES_STORAGE_KEY);
    if (!raw) return { BIAYA_LAIN: [], PENDAPATAN_NON_MODAL: [] };
    const parsed = JSON.parse(raw);
    return {
      BIAYA_LAIN: Array.isArray(parsed?.BIAYA_LAIN)
        ? parsed.BIAYA_LAIN.map((s: unknown) => String(s || '').trim()).filter(Boolean)
        : [],
      PENDAPATAN_NON_MODAL: Array.isArray(parsed?.PENDAPATAN_NON_MODAL)
        ? parsed.PENDAPATAN_NON_MODAL.map((s: unknown) => String(s || '').trim()).filter(Boolean)
        : []
    };
  } catch {
    return { BIAYA_LAIN: [], PENDAPATAN_NON_MODAL: [] };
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
  type: AccountingEntryType,
  customMap?: CustomAccountingCategoriesMap,
  existingEntries?: AccountingEntry[]
): string[] => {
  const presets: readonly string[] =
    type === 'BIAYA_LAIN' ? EXPENSE_CATEGORIES : NON_MODAL_INCOME_CATEGORIES;
  const fallbackOther = presets[presets.length - 1];
  const basePresets = presets.slice(0, -1);
  const customList = customMap ? customMap[type] || [] : [];
  const entryCats = (existingEntries || [])
    .filter((e) => e.entryType === type && e.category)
    .map((e) => e.category.trim())
    .filter(Boolean);

  const seenLower = new Set<string>();
  const result: string[] = [];

  const pushUnique = (label: string) => {
    const clean = label.trim();
    if (!clean) return;
    const low = clean.toLowerCase();
    if (low === fallbackOther.toLowerCase() || seenLower.has(low)) return;
    seenLower.add(low);
    result.push(clean);
  };

  basePresets.forEach(pushUnique);
  customList.forEach(pushUnique);
  entryCats.forEach(pushUnique);
  result.push(fallbackOther);
  return result;
};

let missingAccountingTableInSession = false;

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

const normalizeEntry = (raw: any): AccountingEntry | null => {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim();
  if (!id) return null;
  const rawType = String(raw.entryType || raw.entry_type || 'BIAYA_LAIN').trim().toUpperCase();
  const entryType: AccountingEntryType =
    rawType === 'PENDAPATAN_NON_MODAL' ? 'PENDAPATAN_NON_MODAL' : 'BIAYA_LAIN';
  const date = normalizeTransactionDateToYMD(String(raw.date || '')) || new Date().toISOString().split('T')[0];
  return {
    id,
    entryType,
    date,
    category: String(raw.category || (entryType === 'BIAYA_LAIN' ? 'Lain-Lain' : 'Pendapatan Non Modal Lainnya')).trim(),
    description: String(raw.description || '').trim(),
    amount: Math.max(0, Math.round(Number(raw.amount) || 0)),
    paymentMethod: String(raw.paymentMethod || raw.payment_method || 'Kas Apotek (Tunai)').trim(),
    referenceNo: String(raw.referenceNo || raw.reference_no || '').trim() || undefined,
    notes: String(raw.notes || '').trim() || undefined,
    petugas: String(raw.petugas || 'Apoteker').trim(),
    branchId: String(raw.branchId || raw.branch_id || 'BR-01').trim(),
    createdAt: String(raw.createdAt || raw.created_at || new Date().toISOString()),
    updatedAt: raw.updatedAt || raw.updated_at ? String(raw.updatedAt || raw.updated_at) : undefined
  };
};

export const loadLocalAccountingEntries = (): AccountingEntry[] => {
  try {
    const raw = demoGetItem(ACCOUNTING_ENTRIES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const deletedIds = getDeletedIdsSet('accounting_entries');
    return parsed
      .map(normalizeEntry)
      .filter((e): e is AccountingEntry => Boolean(e) && !deletedIds.has(e!.id))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
};

export const saveLocalAccountingEntries = (entries: AccountingEntry[]): void => {
  try {
    const sorted = [...entries].sort(
      (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
    );
    demoSetItem(ACCOUNTING_ENTRIES_STORAGE_KEY, JSON.stringify(sorted));
    emitAccountingEntriesUpdated();
  } catch (err) {
    console.warn('[AccountingEntryService] Gagal menyimpan ke localStorage:', err);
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
  notes: e.notes || '',
  petugas: e.petugas || 'Apoteker',
  branch_id: e.branchId || 'BR-01',
  created_at: e.createdAt || new Date().toISOString(),
  updated_at: new Date().toISOString()
});

export const fetchAccountingEntriesFromSupabase = async (): Promise<{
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
    const { data, error } = await client
      .from(ACCOUNTING_ENTRIES_TABLE)
      .select('*')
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
    return { success: true, data: mapped };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Gagal mengambil data pencatatan dari Supabase.' };
  }
};

export const upsertAccountingEntryToSupabase = async (
  entry: AccountingEntry
): Promise<{ success: boolean; needsTableSetup?: boolean; error?: string }> => {
  if (isDemoMode()) return { success: true };
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Supabase belum terhubung.' };
  if (missingAccountingTableInSession) {
    return { success: false, needsTableSetup: true, error: 'Tabel pencatatan_keuangan belum dibuat.' };
  }
  try {
    const { error } = await client
      .from(ACCOUNTING_ENTRIES_TABLE)
      .upsert(entryToSupabaseRow(entry), { onConflict: 'id' });
    if (error) {
      if (isMissingTableError(error)) {
        missingAccountingTableInSession = true;
        return { success: false, needsTableSetup: true, error: error.message };
      }
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Gagal menyimpan ke Supabase.' };
  }
};

export const deleteAccountingEntryFromSupabase = async (
  id: string
): Promise<{ success: boolean; needsTableSetup?: boolean; error?: string }> => {
  markIdsDeleted('accounting_entries', [id]);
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
  forceRecheckTable = false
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
  if (forceRecheckTable) {
    missingAccountingTableInSession = false;
  }

  const fetched = await fetchAccountingEntriesFromSupabase();
  if (!fetched.success) {
    return {
      success: false,
      entries: local,
      needsTableSetup: fetched.needsTableSetup,
      message: fetched.needsTableSetup
        ? 'Tabel pencatatan_keuangan belum tersedia di Supabase. Jalankan SQL Setup terlebih dahulu.'
        : fetched.error || 'Gagal menyinkronkan data dengan Supabase.'
    };
  }

  const remote = fetched.data || [];
  const deletedIds = getDeletedIdsSet('accounting_entries');
  const remoteMap = new Map<string, AccountingEntry>();
  remote.forEach((r) => {
    if (!deletedIds.has(r.id)) remoteMap.set(r.id, r);
  });

  // Merge: local entries missing remotely get pushed; newest updatedAt wins
  const toUpload: AccountingEntry[] = [];
  const mergedMap = new Map<string, AccountingEntry>(remoteMap);

  local.forEach((loc) => {
    if (deletedIds.has(loc.id)) return;
    const rem = remoteMap.get(loc.id);
    if (!rem) {
      mergedMap.set(loc.id, loc);
      toUpload.push(loc);
    } else {
      const locTs = loc.updatedAt || loc.createdAt || '';
      const remTs = rem.updatedAt || rem.createdAt || '';
      if (locTs > remTs) {
        mergedMap.set(loc.id, loc);
        toUpload.push(loc);
      }
    }
  });

  if (toUpload.length > 0) {
    try {
      for (let i = 0; i < toUpload.length; i += 50) {
        const chunk = toUpload.slice(i, i + 50).map(entryToSupabaseRow);
        await client.from(ACCOUNTING_ENTRIES_TABLE).upsert(chunk, { onConflict: 'id' });
      }
    } catch (err) {
      console.warn('[AccountingEntryService] Partial upload warning:', err);
    }
  }

  const merged = Array.from(mergedMap.values()).sort(
    (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
  );
  saveLocalAccountingEntries(merged);
  return {
    success: true,
    entries: merged,
    message: `Sinkronisasi Supabase berhasil (${merged.length} catatan tersinkron).`
  };
};

// ============================================================================
// AUTOMATIC NON-MODAL REVENUE EXTRACTOR (FROM POS TRANSACTIONS & SERVICE LEDGER)
// ============================================================================
export type AutoNonModalSourceType =
  | 'BAGI_HASIL_FASILITAS'
  | 'BIAYA_FASILITAS'
  | 'SERVICE_CHARGE';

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
 *
 * Tanpa duplikasi: setiap baris jasa hanya masuk ke salah satu kategori (Bagi Hasil ATAU Biaya Fasilitas).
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
    totalAutoNonModal: totalBagiHasilFasilitas + totalBiayaFasilitas + totalServiceCharge
  };
};

export const SUPABASE_ACCOUNTING_ENTRIES_SQL_SCHEMA = `-- SKEMA TABEL PENCATATAN KEUANGAN (BIAYA LAIN-LAIN & PENDAPATAN NON MODAL)
-- Jalankan skrip ini sekali saja pada SQL Editor di Dashboard Supabase Anda:

CREATE TABLE IF NOT EXISTS pencatatan_keuangan (
  id VARCHAR(100) PRIMARY KEY,
  entry_type VARCHAR(40) NOT NULL DEFAULT 'BIAYA_LAIN', -- BIAYA_LAIN | PENDAPATAN_NON_MODAL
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
