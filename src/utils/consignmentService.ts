import {
  ConsignmentReceipt,
  ConsignmentReceiptItem,
  ConsignmentReturnItem,
  ConsignmentReturnRecord,
  ConsignmentSaleLedgerEntry,
  ConsignmentSettlementRecord,
  ConsignorPartyType,
  Medicine,
  StockMutation,
  isConsignmentMedicine
} from '../types';
import { demoGetItem, demoSetItem, isDemoMode } from './demoSandbox';
import { getSupabaseClient } from './supabaseClient';

export const CONSIGNMENT_STORAGE_KEYS = {
  RECEIPTS: 'latisha_consignment_receipts_v1',
  SALES_LEDGER: 'latisha_consignment_sales_ledger_v1',
  SETTLEMENTS: 'latisha_consignment_settlements_v1',
  RETURNS: 'latisha_consignment_returns_v1',
  MEDICINE_META_OVERRIDES: 'latisha_medicine_consignment_meta_v1'
} as const;

export const CONSIGNMENT_TABLES = {
  RECEIPTS: 'konsinyasi_penerimaan',
  SALES_LEDGER: 'konsinyasi_penjualan_ledger',
  SETTLEMENTS: 'konsinyasi_pelunasan',
  RETURNS: 'konsinyasi_retur'
} as const;

export const CONSIGNMENT_SUPABASE_SQL = `-- ============================================================================
-- MIGRASI MODUL PENGELOLAAN PRODUK KONSINYASI (LATISHA ENTERPRISE)
-- Sifat: 100% NON-DESTRUCTIVE, ADITIF & IDEMPOTENT (Aman dijalankan berulang)
-- ============================================================================

-- 1. Kolom opsional kepemilikan & penitip pada tabel master_obat (default: MILIK_SENDIRI)
ALTER TABLE public.master_obat
  ADD COLUMN IF NOT EXISTS tipe_kepemilikan TEXT NOT NULL DEFAULT 'MILIK_SENDIRI',
  ADD COLUMN IF NOT EXISTS penitip_id TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS penitip_nama TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS penitip_tipe TEXT DEFAULT 'SUPPLIER',
  ADD COLUMN IF NOT EXISTS harga_setor_konsinyasi NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS komisi_persen_konsinyasi NUMERIC DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_master_obat_tipe_kepemilikan'
  ) THEN
    ALTER TABLE public.master_obat
      ADD CONSTRAINT chk_master_obat_tipe_kepemilikan
      CHECK (tipe_kepemilikan IN ('MILIK_SENDIRI', 'KONSINYASI'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_master_obat_tipe_kepemilikan ON public.master_obat (tipe_kepemilikan);
CREATE INDEX IF NOT EXISTS idx_master_obat_penitip_id ON public.master_obat (penitip_id) WHERE penitip_id IS NOT NULL AND penitip_id <> '';

-- 2. Tabel Nota Penerimaan Barang Titipan
CREATE TABLE IF NOT EXISTS public.konsinyasi_penerimaan (
  id TEXT PRIMARY KEY,
  nota_no TEXT NOT NULL,
  tanggal TEXT NOT NULL,
  penitip_id TEXT DEFAULT '',
  penitip_nama TEXT NOT NULL,
  penitip_tipe TEXT NOT NULL DEFAULT 'SUPPLIER',
  ketentuan_retur TEXT DEFAULT '',
  batas_retur TEXT DEFAULT '',
  catatan TEXT DEFAULT '',
  petugas TEXT DEFAULT '',
  branch_id TEXT DEFAULT 'cabang-pusat',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_qty_kecil NUMERIC NOT NULL DEFAULT 0,
  total_nilai_setor NUMERIC NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'AKTIF',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_konsinyasi_penerimaan_tanggal ON public.konsinyasi_penerimaan (tanggal DESC);
CREATE INDEX IF NOT EXISTS idx_konsinyasi_penerimaan_penitip ON public.konsinyasi_penerimaan (penitip_id, penitip_nama);
ALTER TABLE public.konsinyasi_penerimaan ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "latisha_farma_access_konsinyasi_penerimaan" ON public.konsinyasi_penerimaan;
CREATE POLICY "latisha_farma_access_konsinyasi_penerimaan" ON public.konsinyasi_penerimaan FOR ALL USING (true) WITH CHECK (true);

-- 3. Tabel Ledger Kewajiban / Penjualan Konsinyasi
CREATE TABLE IF NOT EXISTS public.konsinyasi_penjualan_ledger (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL,
  transaction_date TEXT NOT NULL,
  customer_name TEXT DEFAULT '',
  medicine_id TEXT NOT NULL,
  medicine_name TEXT NOT NULL,
  penitip_id TEXT DEFAULT '',
  penitip_nama TEXT NOT NULL,
  qty NUMERIC NOT NULL DEFAULT 0,
  unit TEXT DEFAULT '',
  batch_no TEXT DEFAULT '',
  exp_date TEXT DEFAULT '',
  sell_price_unit NUMERIC NOT NULL DEFAULT 0,
  gross_sale_total NUMERIC NOT NULL DEFAULT 0,
  setor_unit NUMERIC NOT NULL DEFAULT 0,
  setor_total NUMERIC NOT NULL DEFAULT 0,
  commission_total NUMERIC NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'Belum Lunas',
  paid_amount NUMERIC NOT NULL DEFAULT 0,
  remaining_amount NUMERIC NOT NULL DEFAULT 0,
  settlement_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  status_transaksi TEXT NOT NULL DEFAULT 'AKTIF',
  branch_id TEXT DEFAULT 'cabang-pusat',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_konsinyasi_ledger_trx ON public.konsinyasi_penjualan_ledger (transaction_id);
CREATE INDEX IF NOT EXISTS idx_konsinyasi_ledger_penitip ON public.konsinyasi_penjualan_ledger (penitip_id, penitip_nama);
CREATE INDEX IF NOT EXISTS idx_konsinyasi_ledger_status ON public.konsinyasi_penjualan_ledger (payment_status);
ALTER TABLE public.konsinyasi_penjualan_ledger ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "latisha_farma_access_konsinyasi_penjualan_ledger" ON public.konsinyasi_penjualan_ledger;
CREATE POLICY "latisha_farma_access_konsinyasi_penjualan_ledger" ON public.konsinyasi_penjualan_ledger FOR ALL USING (true) WITH CHECK (true);

-- 4. Tabel Riwayat Pelunasan Penitip
CREATE TABLE IF NOT EXISTS public.konsinyasi_pelunasan (
  id TEXT PRIMARY KEY,
  settlement_no TEXT NOT NULL,
  payment_date TEXT NOT NULL,
  penitip_id TEXT DEFAULT '',
  penitip_nama TEXT NOT NULL,
  amount NUMERIC NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'Transfer Bank',
  reference_no TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  ledger_entry_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  petugas TEXT DEFAULT '',
  branch_id TEXT DEFAULT 'cabang-pusat',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_konsinyasi_pelunasan_date ON public.konsinyasi_pelunasan (payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_konsinyasi_pelunasan_penitip ON public.konsinyasi_pelunasan (penitip_id, penitip_nama);
ALTER TABLE public.konsinyasi_pelunasan ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "latisha_farma_access_konsinyasi_pelunasan" ON public.konsinyasi_pelunasan;
CREATE POLICY "latisha_farma_access_konsinyasi_pelunasan" ON public.konsinyasi_pelunasan FOR ALL USING (true) WITH CHECK (true);

-- 5. Tabel Retur Konsinyasi
CREATE TABLE IF NOT EXISTS public.konsinyasi_retur (
  id TEXT PRIMARY KEY,
  return_no TEXT NOT NULL,
  tanggal TEXT NOT NULL,
  waktu TEXT DEFAULT '',
  penitip_id TEXT DEFAULT '',
  penitip_nama TEXT NOT NULL,
  receipt_id TEXT DEFAULT '',
  receipt_no TEXT DEFAULT '',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_qty_kecil NUMERIC NOT NULL DEFAULT 0,
  total_nilai_setor NUMERIC NOT NULL DEFAULT 0,
  reason TEXT DEFAULT '',
  petugas TEXT DEFAULT '',
  branch_id TEXT DEFAULT 'cabang-pusat',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_konsinyasi_retur_tanggal ON public.konsinyasi_retur (tanggal DESC);
CREATE INDEX IF NOT EXISTS idx_konsinyasi_retur_penitip ON public.konsinyasi_retur (penitip_id, penitip_nama);
ALTER TABLE public.konsinyasi_retur ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "latisha_farma_access_konsinyasi_retur" ON public.konsinyasi_retur;
CREATE POLICY "latisha_farma_access_konsinyasi_retur" ON public.konsinyasi_retur FOR ALL USING (true) WITH CHECK (true);`;

// ============================================================================
// LOCAL OWNERSHIP METADATA CACHE (protects consignment tags before SQL alters run)
// ============================================================================

export interface LocalMedicineConsignmentMeta {
  ownershipType: 'MILIK_SENDIRI' | 'KONSINYASI';
  consignorId?: string;
  consignorName?: string;
  consignorType?: ConsignorPartyType;
  consignmentCostPerUnit?: number;
  consignmentCommissionPercent?: number;
}

export function getLocalMedicineConsignmentMetaMap(): Record<string, LocalMedicineConsignmentMeta> {
  try {
    const raw = demoGetItem(CONSIGNMENT_STORAGE_KEYS.MEDICINE_META_OVERRIDES);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveLocalMedicineConsignmentMeta(
  medicineId: string,
  meta: LocalMedicineConsignmentMeta
): void {
  if (!medicineId) return;
  try {
    const current = getLocalMedicineConsignmentMetaMap();
    if (meta.ownershipType === 'KONSINYASI') {
      current[medicineId] = meta;
    } else {
      delete current[medicineId];
    }
    demoSetItem(CONSIGNMENT_STORAGE_KEYS.MEDICINE_META_OVERRIDES, JSON.stringify(current));
  } catch {}
}

export function getLocalMedicineConsignmentMeta(
  medicineId: string
): LocalMedicineConsignmentMeta | undefined {
  if (!medicineId) return undefined;
  return getLocalMedicineConsignmentMetaMap()[medicineId];
}

// ============================================================================
// LOCAL STORAGE HELPERS (DEMO-SANDBOX SAFE)
// ============================================================================

export function loadLocalConsignmentList<T>(key: string): T[] {
  try {
    const raw = demoGetItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalConsignmentList<T>(key: string, items: T[]): void {
  try {
    demoSetItem(key, JSON.stringify(items));
  } catch (err) {
    console.warn(`[Consignment] Gagal menyimpan ${key}:`, err);
  }
}

// ============================================================================
// FINANCIAL & RECONCILIATION CALCULATIONS
// ============================================================================

export function resolveConsignmentSetorPerUnit(
  med: Pick<
    Medicine,
    'consignmentCostPerUnit' | 'consignmentCommissionPercent' | 'hpp' | 'sellPrice'
  >,
  effectiveSellPrice?: number
): number {
  const explicitCost = Number(med.consignmentCostPerUnit) || 0;
  if (explicitCost > 0) return Math.round(explicitCost);

  const commPct = Number(med.consignmentCommissionPercent) || 0;
  const sellRef = Number(effectiveSellPrice ?? med.sellPrice) || 0;
  if (commPct > 0 && commPct < 100 && sellRef > 0) {
    return Math.max(0, Math.round(sellRef * (1 - commPct / 100)));
  }

  return Math.max(0, Math.round(Number(med.hpp) || 0));
}

export function computeConsignmentSaleSplit(
  med: Medicine,
  qty: number,
  lineNetTotal: number
): {
  setorUnit: number;
  setorTotal: number;
  commissionTotal: number;
} {
  const safeQty = Math.max(0, Number(qty) || 0);
  const safeNet = Math.max(0, Math.round(Number(lineNetTotal) || 0));
  const unitSellEffective = safeQty > 0 ? safeNet / safeQty : Number(med.sellPrice) || 0;
  const setorUnit = resolveConsignmentSetorPerUnit(med, unitSellEffective);
  const setorTotal = Math.round(setorUnit * safeQty);
  const commissionTotal = safeNet - setorTotal;
  return {
    setorUnit,
    setorTotal,
    commissionTotal
  };
}

export interface ConsignmentReconciliationItemRow {
  medicineId: string;
  medicineName: string;
  unit: string;
  consignorId: string;
  consignorName: string;
  setorUnit: number;
  sellPrice: number;
  stokAwal: number;
  qtyMasuk: number;
  qtyTerjual: number;
  qtyRetur: number;
  sisaStokFormula: number;
  sisaStokAktual: number;
  nilaiSisaSetor: number;
  omzetTerjual: number;
  kewajibanSetor: number;
  komisiApotek: number;
  sudahDibayar: number;
  sisaKewajiban: number;
  nearestExpDate: string;
}

export interface ConsignmentReconciliationPartySummary {
  consignorKey: string;
  consignorId: string;
  consignorName: string;
  totalProducts: number;
  stokAwal: number;
  qtyMasuk: number;
  qtyTerjual: number;
  qtyRetur: number;
  sisaStok: number;
  nilaiSisaSetor: number;
  omzetTerjual: number;
  kewajibanSetor: number;
  komisiApotek: number;
  sudahDibayar: number;
  sisaKewajiban: number;
  items: ConsignmentReconciliationItemRow[];
}

export function computeConsignmentReconciliation(params: {
  medicines: Medicine[];
  receipts: ConsignmentReceipt[];
  salesLedger: ConsignmentSaleLedgerEntry[];
  returns: ConsignmentReturnRecord[];
  stockMutations?: StockMutation[];
}): {
  byParty: ConsignmentReconciliationPartySummary[];
  allItems: ConsignmentReconciliationItemRow[];
  totals: {
    totalProducts: number;
    totalSisaStok: number;
    totalNilaiSisaSetor: number;
    totalOmzetTerjual: number;
    totalKewajibanSetor: number;
    totalKomisiApotek: number;
    totalSudahDibayar: number;
    totalSisaKewajiban: number;
  };
} {
  const { medicines, receipts, salesLedger, returns } = params;

  const consignmentMeds = medicines.filter((m) => isConsignmentMedicine(m));
  const medById = new Map<string, Medicine>(medicines.map((m) => [m.id, m]));

  // Gather all medicine IDs involved in consignment (active master + receipts + sales + returns)
  const itemKeySet = new Set<string>();
  consignmentMeds.forEach((m) => itemKeySet.add(m.id));
  receipts.forEach((r) => {
    if (r.status === 'DIBATALKAN') return;
    (r.items || []).forEach((it) => {
      if (it.medicineId) itemKeySet.add(it.medicineId);
    });
  });
  salesLedger.forEach((l) => {
    if (l.transactionStatus === 'DIBATALKAN') return;
    if (l.medicineId) itemKeySet.add(l.medicineId);
  });
  returns.forEach((ret) => {
    (ret.items || []).forEach((it) => {
      if (it.medicineId) itemKeySet.add(it.medicineId);
    });
  });

  const allItems: ConsignmentReconciliationItemRow[] = [];

  itemKeySet.forEach((medId) => {
    const med = medById.get(medId);

    // Aggregate receipts for this medicine
    let qtyMasuk = 0;
    let lastReceiptConsignorId = '';
    let lastReceiptConsignorName = '';
    let lastReceiptSetorUnit = 0;

    receipts.forEach((r) => {
      if (r.status === 'DIBATALKAN') return;
      (r.items || []).forEach((it) => {
        if (it.medicineId !== medId) return;
        qtyMasuk += Math.max(0, Number(it.qtyKecil) || 0);
        if (!lastReceiptConsignorName && r.consignorName) {
          lastReceiptConsignorId = r.consignorId || '';
          lastReceiptConsignorName = r.consignorName;
        }
        if (!lastReceiptSetorUnit && Number(it.setorPricePerKecil) > 0) {
          lastReceiptSetorUnit = Number(it.setorPricePerKecil);
        }
      });
    });

    // Aggregate sales ledger for this medicine
    let qtyTerjual = 0;
    let omzetTerjual = 0;
    let kewajibanSetor = 0;
    let komisiApotek = 0;
    let sudahDibayar = 0;
    let sisaKewajiban = 0;
    let lastSaleConsignorId = '';
    let lastSaleConsignorName = '';
    let lastSaleName = '';
    let lastSaleUnit = '';

    salesLedger.forEach((l) => {
      if (l.transactionStatus === 'DIBATALKAN' || l.medicineId !== medId) return;
      qtyTerjual += Math.max(0, Number(l.qty) || 0);
      omzetTerjual += Number(l.grossSaleTotal) || 0;
      kewajibanSetor += Number(l.setorTotal) || 0;
      komisiApotek += Number(l.commissionTotal) || 0;
      sudahDibayar += Number(l.paidAmount) || 0;
      sisaKewajiban += Math.max(0, Number(l.remainingAmount) || 0);
      if (!lastSaleConsignorName && l.consignorName) {
        lastSaleConsignorId = l.consignorId || '';
        lastSaleConsignorName = l.consignorName;
      }
      if (!lastSaleName && l.medicineName) lastSaleName = l.medicineName;
      if (!lastSaleUnit && l.unit) lastSaleUnit = l.unit;
    });

    // Aggregate returns for this medicine
    let qtyRetur = 0;
    returns.forEach((ret) => {
      (ret.items || []).forEach((it) => {
        if (it.medicineId !== medId) return;
        qtyRetur += Math.max(0, Number(it.qtyKecil) || 0);
      });
    });

    const sisaStokAktual = Math.max(0, Number(med?.stock) || 0);
    // Stok Awal = Sisa Aktual - Masuk + Terjual + Retur (reconciles opening consignment stock if set directly in Master)
    const derivedStokAwal = Math.max(0, sisaStokAktual - qtyMasuk + qtyTerjual + qtyRetur);
    const sisaStokFormula = Math.max(0, derivedStokAwal + qtyMasuk - qtyTerjual - qtyRetur);

    const setorUnit = med
      ? resolveConsignmentSetorPerUnit(med)
      : lastReceiptSetorUnit;

    const consignorId =
      med?.consignorId || lastReceiptConsignorId || lastSaleConsignorId || 'UMUM';
    const consignorName =
      (med?.consignorName || '').trim() ||
      (med?.supplier || '').trim() ||
      lastReceiptConsignorName ||
      lastSaleConsignorName ||
      'Penitip Belum Ditentukan';

    allItems.push({
      medicineId: medId,
      medicineName: med?.name || lastSaleName || medId,
      unit: med?.satuanKecil || med?.unit || lastSaleUnit || 'Unit',
      consignorId,
      consignorName,
      setorUnit,
      sellPrice: Number(med?.sellPrice) || 0,
      stokAwal: derivedStokAwal,
      qtyMasuk,
      qtyTerjual,
      qtyRetur,
      sisaStokFormula,
      sisaStokAktual,
      nilaiSisaSetor: Math.round(sisaStokAktual * setorUnit),
      omzetTerjual: Math.round(omzetTerjual),
      kewajibanSetor: Math.round(kewajibanSetor),
      komisiApotek: Math.round(komisiApotek),
      sudahDibayar: Math.round(sudahDibayar),
      sisaKewajiban: Math.round(sisaKewajiban),
      nearestExpDate: med?.expDate || ''
    });
  });

  // Group by consignor (normalized name)
  const partyMap = new Map<string, ConsignmentReconciliationPartySummary>();
  allItems.forEach((row) => {
    const key = (row.consignorName || 'Penitip').trim().toLowerCase();
    const existing = partyMap.get(key);
    if (!existing) {
      partyMap.set(key, {
        consignorKey: key,
        consignorId: row.consignorId,
        consignorName: row.consignorName,
        totalProducts: 1,
        stokAwal: row.stokAwal,
        qtyMasuk: row.qtyMasuk,
        qtyTerjual: row.qtyTerjual,
        qtyRetur: row.qtyRetur,
        sisaStok: row.sisaStokAktual,
        nilaiSisaSetor: row.nilaiSisaSetor,
        omzetTerjual: row.omzetTerjual,
        kewajibanSetor: row.kewajibanSetor,
        komisiApotek: row.komisiApotek,
        sudahDibayar: row.sudahDibayar,
        sisaKewajiban: row.sisaKewajiban,
        items: [row]
      });
    } else {
      existing.totalProducts += 1;
      existing.stokAwal += row.stokAwal;
      existing.qtyMasuk += row.qtyMasuk;
      existing.qtyTerjual += row.qtyTerjual;
      existing.qtyRetur += row.qtyRetur;
      existing.sisaStok += row.sisaStokAktual;
      existing.nilaiSisaSetor += row.nilaiSisaSetor;
      existing.omzetTerjual += row.omzetTerjual;
      existing.kewajibanSetor += row.kewajibanSetor;
      existing.komisiApotek += row.komisiApotek;
      existing.sudahDibayar += row.sudahDibayar;
      existing.sisaKewajiban += row.sisaKewajiban;
      existing.items.push(row);
    }
  });

  const byParty = Array.from(partyMap.values()).sort(
    (a, b) => b.sisaKewajiban - a.sisaKewajiban || a.consignorName.localeCompare(b.consignorName)
  );

  const totals = byParty.reduce(
    (acc, p) => ({
      totalProducts: acc.totalProducts + p.totalProducts,
      totalSisaStok: acc.totalSisaStok + p.sisaStok,
      totalNilaiSisaSetor: acc.totalNilaiSisaSetor + p.nilaiSisaSetor,
      totalOmzetTerjual: acc.totalOmzetTerjual + p.omzetTerjual,
      totalKewajibanSetor: acc.totalKewajibanSetor + p.kewajibanSetor,
      totalKomisiApotek: acc.totalKomisiApotek + p.komisiApotek,
      totalSudahDibayar: acc.totalSudahDibayar + p.sudahDibayar,
      totalSisaKewajiban: acc.totalSisaKewajiban + p.sisaKewajiban
    }),
    {
      totalProducts: 0,
      totalSisaStok: 0,
      totalNilaiSisaSetor: 0,
      totalOmzetTerjual: 0,
      totalKewajibanSetor: 0,
      totalKomisiApotek: 0,
      totalSudahDibayar: 0,
      totalSisaKewajiban: 0
    }
  );

  return {
    byParty,
    allItems: allItems.sort((a, b) => a.medicineName.localeCompare(b.medicineName)),
    totals
  };
}

// ============================================================================
// SUPABASE 2-WAY SYNC ADAPTERS (100% NON-DESTRUCTIVE & MISSING-TABLE SAFE)
// ============================================================================

const MISSING_CONSIGNMENT_TABLES_KEY = 'latisha_missing_consignment_tables_v1';
const missingConsignmentTablesCache = new Set<string>();
try {
  if (typeof sessionStorage !== 'undefined') {
    const savedMissing = JSON.parse(sessionStorage.getItem(MISSING_CONSIGNMENT_TABLES_KEY) || '[]');
    if (Array.isArray(savedMissing)) {
      savedMissing.forEach((t) => {
        if (typeof t === 'string' && t) missingConsignmentTablesCache.add(t);
      });
    }
  }
} catch {}

function markConsignmentTableMissing(table: string): void {
  if (!table) return;
  missingConsignmentTablesCache.add(table);
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(
        MISSING_CONSIGNMENT_TABLES_KEY,
        JSON.stringify(Array.from(missingConsignmentTablesCache))
      );
    }
  } catch {}
}

function clearMissingConsignmentTablesCache(): void {
  missingConsignmentTablesCache.clear();
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(MISSING_CONSIGNMENT_TABLES_KEY);
    }
  } catch {}
}

function isMissingTableError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('404')
  );
}

function receiptToRow(r: ConsignmentReceipt): Record<string, any> {
  return {
    id: r.id,
    nota_no: r.notaNo,
    tanggal: r.date,
    penitip_id: r.consignorId || '',
    penitip_nama: r.consignorName,
    penitip_tipe: r.consignorType || 'SUPPLIER',
    ketentuan_retur: r.returnTerms || '',
    batas_retur: r.returnDeadline || '',
    catatan: r.notes || '',
    petugas: r.petugas || '',
    branch_id: r.branchId || 'cabang-pusat',
    items: Array.isArray(r.items) ? r.items : [],
    total_qty_kecil: Number(r.totalQtyKecil) || 0,
    total_nilai_setor: Number(r.totalSetorValue) || 0,
    status: r.status || 'AKTIF',
    created_at: r.createdAt || new Date().toISOString(),
    updated_at: new Date().toISOString()
  };
}

function rowToReceipt(row: Record<string, any>): ConsignmentReceipt {
  const items: ConsignmentReceiptItem[] = Array.isArray(row.items)
    ? row.items
    : typeof row.items === 'string'
    ? (() => {
        try {
          const parsed = JSON.parse(row.items);
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })()
    : [];
  return {
    id: String(row.id),
    notaNo: String(row.nota_no || row.notaNo || row.id),
    date: String(row.tanggal || row.date || '').slice(0, 10),
    consignorId: String(row.penitip_id || row.consignorId || ''),
    consignorName: String(row.penitip_nama || row.consignorName || 'Penitip'),
    consignorType: (row.penitip_tipe || row.consignorType || 'SUPPLIER') as ConsignorPartyType,
    returnTerms: String(row.ketentuan_retur || row.returnTerms || ''),
    returnDeadline: String(row.batas_retur || row.returnDeadline || ''),
    notes: String(row.catatan || row.notes || ''),
    petugas: String(row.petugas || ''),
    branchId: String(row.branch_id || row.branchId || 'cabang-pusat'),
    items,
    totalQtyKecil: Number(row.total_qty_kecil ?? row.totalQtyKecil ?? 0),
    totalSetorValue: Number(row.total_nilai_setor ?? row.totalSetorValue ?? 0),
    status: (row.status || 'AKTIF') as ConsignmentReceipt['status'],
    createdAt: String(row.created_at || row.createdAt || new Date().toISOString()),
    updatedAt: row.updated_at ? String(row.updated_at) : undefined
  };
}

function ledgerToRow(l: ConsignmentSaleLedgerEntry): Record<string, any> {
  return {
    id: l.id,
    transaction_id: l.transactionId,
    transaction_date: l.transactionDate,
    customer_name: l.customerName || '',
    medicine_id: l.medicineId,
    medicine_name: l.medicineName,
    penitip_id: l.consignorId || '',
    penitip_nama: l.consignorName,
    qty: Number(l.qty) || 0,
    unit: l.unit || '',
    batch_no: l.batchNo || '',
    exp_date: l.expDate || '',
    sell_price_unit: Number(l.sellPriceUnit) || 0,
    gross_sale_total: Number(l.grossSaleTotal) || 0,
    setor_unit: Number(l.setorUnit) || 0,
    setor_total: Number(l.setorTotal) || 0,
    commission_total: Number(l.commissionTotal) || 0,
    payment_status: l.paymentStatus || 'Belum Lunas',
    paid_amount: Number(l.paidAmount) || 0,
    remaining_amount: Number(l.remainingAmount) || 0,
    settlement_ids: Array.isArray(l.settlementIds) ? l.settlementIds : [],
    status_transaksi: l.transactionStatus || 'AKTIF',
    branch_id: l.branchId || 'cabang-pusat',
    created_at: l.createdAt || new Date().toISOString(),
    updated_at: new Date().toISOString()
  };
}

function rowToLedger(row: Record<string, any>): ConsignmentSaleLedgerEntry {
  const settlementIds: string[] = Array.isArray(row.settlement_ids)
    ? row.settlement_ids
    : typeof row.settlement_ids === 'string'
    ? (() => {
        try {
          const parsed = JSON.parse(row.settlement_ids);
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })()
    : [];
  return {
    id: String(row.id),
    transactionId: String(row.transaction_id || row.transactionId || ''),
    transactionDate: String(row.transaction_date || row.transactionDate || ''),
    customerName: String(row.customer_name || row.customerName || ''),
    medicineId: String(row.medicine_id || row.medicineId || ''),
    medicineName: String(row.medicine_name || row.medicineName || ''),
    consignorId: String(row.penitip_id || row.consignorId || ''),
    consignorName: String(row.penitip_nama || row.consignorName || 'Penitip'),
    qty: Number(row.qty || 0),
    unit: String(row.unit || ''),
    batchNo: row.batch_no ? String(row.batch_no) : undefined,
    expDate: row.exp_date ? String(row.exp_date) : undefined,
    sellPriceUnit: Number(row.sell_price_unit ?? row.sellPriceUnit ?? 0),
    grossSaleTotal: Number(row.gross_sale_total ?? row.grossSaleTotal ?? 0),
    setorUnit: Number(row.setor_unit ?? row.setorUnit ?? 0),
    setorTotal: Number(row.setor_total ?? row.setorTotal ?? 0),
    commissionTotal: Number(row.commission_total ?? row.commissionTotal ?? 0),
    paymentStatus: (row.payment_status || row.paymentStatus || 'Belum Lunas') as ConsignmentSaleLedgerEntry['paymentStatus'],
    paidAmount: Number(row.paid_amount ?? row.paidAmount ?? 0),
    remainingAmount: Number(row.remaining_amount ?? row.remainingAmount ?? 0),
    settlementIds,
    transactionStatus: (row.status_transaksi || row.transactionStatus || 'AKTIF') as ConsignmentSaleLedgerEntry['transactionStatus'],
    branchId: String(row.branch_id || row.branchId || 'cabang-pusat'),
    createdAt: String(row.created_at || row.createdAt || new Date().toISOString()),
    updatedAt: row.updated_at ? String(row.updated_at) : undefined
  };
}

function settlementToRow(s: ConsignmentSettlementRecord): Record<string, any> {
  return {
    id: s.id,
    settlement_no: s.settlementNo,
    payment_date: s.paymentDate,
    penitip_id: s.consignorId || '',
    penitip_nama: s.consignorName,
    amount: Number(s.amount) || 0,
    payment_method: s.paymentMethod || 'Transfer Bank',
    reference_no: s.referenceNo || '',
    notes: s.notes || '',
    ledger_entry_ids: Array.isArray(s.ledgerEntryIds) ? s.ledgerEntryIds : [],
    petugas: s.petugas || '',
    branch_id: s.branchId || 'cabang-pusat',
    created_at: s.createdAt || new Date().toISOString(),
    updated_at: new Date().toISOString()
  };
}

function rowToSettlement(row: Record<string, any>): ConsignmentSettlementRecord {
  const ledgerEntryIds: string[] = Array.isArray(row.ledger_entry_ids)
    ? row.ledger_entry_ids
    : typeof row.ledger_entry_ids === 'string'
    ? (() => {
        try {
          const parsed = JSON.parse(row.ledger_entry_ids);
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })()
    : [];
  return {
    id: String(row.id),
    settlementNo: String(row.settlement_no || row.settlementNo || row.id),
    paymentDate: String(row.payment_date || row.paymentDate || '').slice(0, 10),
    consignorId: String(row.penitip_id || row.consignorId || ''),
    consignorName: String(row.penitip_nama || row.consignorName || 'Penitip'),
    amount: Number(row.amount || 0),
    paymentMethod: String(row.payment_method || row.paymentMethod || 'Transfer Bank'),
    referenceNo: row.reference_no ? String(row.reference_no) : undefined,
    notes: row.notes ? String(row.notes) : undefined,
    ledgerEntryIds,
    petugas: String(row.petugas || ''),
    branchId: String(row.branch_id || row.branchId || 'cabang-pusat'),
    createdAt: String(row.created_at || row.createdAt || new Date().toISOString()),
    updatedAt: row.updated_at ? String(row.updated_at) : undefined
  };
}

function returnToRow(r: ConsignmentReturnRecord): Record<string, any> {
  return {
    id: r.id,
    return_no: r.returnNo,
    tanggal: r.date,
    waktu: r.time || '',
    penitip_id: r.consignorId || '',
    penitip_nama: r.consignorName,
    receipt_id: r.receiptId || '',
    receipt_no: r.receiptNo || '',
    items: Array.isArray(r.items) ? r.items : [],
    total_qty_kecil: Number(r.totalQtyKecil) || 0,
    total_nilai_setor: Number(r.totalSetorValue) || 0,
    reason: r.reason || '',
    petugas: r.petugas || '',
    branch_id: r.branchId || 'cabang-pusat',
    created_at: r.createdAt || new Date().toISOString(),
    updated_at: new Date().toISOString()
  };
}

function rowToReturn(row: Record<string, any>): ConsignmentReturnRecord {
  const items: ConsignmentReturnItem[] = Array.isArray(row.items)
    ? row.items
    : typeof row.items === 'string'
    ? (() => {
        try {
          const parsed = JSON.parse(row.items);
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })()
    : [];
  return {
    id: String(row.id),
    returnNo: String(row.return_no || row.returnNo || row.id),
    date: String(row.tanggal || row.date || '').slice(0, 10),
    time: String(row.waktu || row.time || ''),
    consignorId: String(row.penitip_id || row.consignorId || ''),
    consignorName: String(row.penitip_nama || row.consignorName || 'Penitip'),
    receiptId: row.receipt_id ? String(row.receipt_id) : undefined,
    receiptNo: row.receipt_no ? String(row.receipt_no) : undefined,
    items,
    totalQtyKecil: Number(row.total_qty_kecil ?? row.totalQtyKecil ?? 0),
    totalSetorValue: Number(row.total_nilai_setor ?? row.totalSetorValue ?? 0),
    reason: String(row.reason || ''),
    petugas: String(row.petugas || ''),
    branchId: String(row.branch_id || row.branchId || 'cabang-pusat'),
    createdAt: String(row.created_at || row.createdAt || new Date().toISOString()),
    updatedAt: row.updated_at ? String(row.updated_at) : undefined
  };
}

async function upsertGenericRows(
  table: string,
  rows: Record<string, any>[]
): Promise<{ success: boolean; needsTableSetup?: boolean; error?: string }> {
  if (isDemoMode() || rows.length === 0) return { success: true };
  if (missingConsignmentTablesCache.has(table)) {
    return { success: false, needsTableSetup: true, error: `Tabel ${table} belum tersedia di Supabase.` };
  }
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Klien Supabase belum dikonfigurasi' };
  try {
    const { error } = await client.from(table).upsert(rows, { onConflict: 'id' });
    if (error) {
      if (isMissingTableError(error)) {
        markConsignmentTableMissing(table);
        return { success: false, needsTableSetup: true, error: `Tabel ${table} belum tersedia di Supabase.` };
      }
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
}

async function fetchGenericRows<T extends { id?: string }>(
  table: string,
  mapper: (r: Record<string, any>) => T,
  orderByCol = 'created_at'
): Promise<{ data: T[] | null; needsTableSetup?: boolean; error?: string }> {
  if (isDemoMode()) return { data: null };
  if (missingConsignmentTablesCache.has(table)) {
    return { data: null, needsTableSetup: true, error: `Tabel ${table} belum tersedia di Supabase.` };
  }
  const client = getSupabaseClient();
  if (!client) return { data: null, error: 'Klien Supabase belum dikonfigurasi' };
  const chunkSize = 1000;
  let offset = 0;
  const collected: T[] = [];
  const seenIds = new Set<string>();
  try {
    while (offset < 15000) {
      const { data, error } = await client
        .from(table)
        .select('*')
        .order(orderByCol, { ascending: false })
        .range(offset, offset + chunkSize - 1);
      if (error) {
        if (isMissingTableError(error)) {
          markConsignmentTableMissing(table);
          return { data: null, needsTableSetup: true, error: `Tabel ${table} belum tersedia di Supabase.` };
        }
        if (collected.length > 0) break;
        return { data: null, error: error.message };
      }
      const rows = data || [];
      for (const r of rows) {
        const mapped = mapper(r);
        const id = mapped?.id ? String(mapped.id) : '';
        if (id && !seenIds.has(id)) {
          seenIds.add(id);
          collected.push(mapped);
        } else if (!id) {
          collected.push(mapped);
        }
      }
      if (rows.length < chunkSize) break;
      offset += rows.length;
    }
    return { data: collected };
  } catch (err: any) {
    return { data: collected.length > 0 ? collected : null, error: err?.message || String(err) };
  }
}

export async function syncConsignmentReceiptToSupabase(receipt: ConsignmentReceipt) {
  return upsertGenericRows(CONSIGNMENT_TABLES.RECEIPTS, [receiptToRow(receipt)]);
}

export async function syncConsignmentLedgerEntriesToSupabase(entries: ConsignmentSaleLedgerEntry[]) {
  return upsertGenericRows(CONSIGNMENT_TABLES.SALES_LEDGER, entries.map(ledgerToRow));
}

export async function syncConsignmentSettlementToSupabase(record: ConsignmentSettlementRecord) {
  return upsertGenericRows(CONSIGNMENT_TABLES.SETTLEMENTS, [settlementToRow(record)]);
}

export async function syncConsignmentReturnToSupabase(record: ConsignmentReturnRecord) {
  return upsertGenericRows(CONSIGNMENT_TABLES.RETURNS, [returnToRow(record)]);
}

function mergeById<T extends { id: string; updatedAt?: string; createdAt?: string }>(
  localList: T[],
  remoteList: T[]
): T[] {
  const map = new Map<string, T>();
  remoteList.forEach((item) => {
    if (item?.id) map.set(item.id, item);
  });
  localList.forEach((item) => {
    if (!item?.id) return;
    const existing = map.get(item.id);
    if (!existing) {
      map.set(item.id, item);
    } else {
      const localTs = new Date(item.updatedAt || item.createdAt || 0).getTime();
      const remoteTs = new Date(existing.updatedAt || existing.createdAt || 0).getTime();
      if (localTs >= remoteTs) {
        map.set(item.id, item);
      }
    }
  });
  return Array.from(map.values()).sort((a, b) =>
    String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
  );
}

export async function syncAllConsignmentWithSupabase(
  localState: {
    receipts: ConsignmentReceipt[];
    salesLedger: ConsignmentSaleLedgerEntry[];
    settlements: ConsignmentSettlementRecord[];
    returns: ConsignmentReturnRecord[];
  },
  options?: { forceRefresh?: boolean }
): Promise<{
  success: boolean;
  needsTableSetup?: boolean;
  isDemo?: boolean;
  error?: string;
  receipts: ConsignmentReceipt[];
  salesLedger: ConsignmentSaleLedgerEntry[];
  settlements: ConsignmentSettlementRecord[];
  returns: ConsignmentReturnRecord[];
}> {
  if (isDemoMode()) {
    return {
      success: true,
      isDemo: true,
      ...localState
    };
  }
  if (options?.forceRefresh) {
    clearMissingConsignmentTablesCache();
  }

  // Push local records first (non-destructive upsert), then pull remote and merge
  const [pushR, pushL, pushS, pushRet] = await Promise.all([
    upsertGenericRows(CONSIGNMENT_TABLES.RECEIPTS, localState.receipts.map(receiptToRow)),
    upsertGenericRows(CONSIGNMENT_TABLES.SALES_LEDGER, localState.salesLedger.map(ledgerToRow)),
    upsertGenericRows(CONSIGNMENT_TABLES.SETTLEMENTS, localState.settlements.map(settlementToRow)),
    upsertGenericRows(CONSIGNMENT_TABLES.RETURNS, localState.returns.map(returnToRow))
  ]);

  const anyNeedsSetup = Boolean(
    pushR.needsTableSetup || pushL.needsTableSetup || pushS.needsTableSetup || pushRet.needsTableSetup
  );

  const [pullR, pullL, pullS, pullRet] = await Promise.all([
    fetchGenericRows(CONSIGNMENT_TABLES.RECEIPTS, rowToReceipt),
    fetchGenericRows(CONSIGNMENT_TABLES.SALES_LEDGER, rowToLedger),
    fetchGenericRows(CONSIGNMENT_TABLES.SETTLEMENTS, rowToSettlement),
    fetchGenericRows(CONSIGNMENT_TABLES.RETURNS, rowToReturn)
  ]);

  const needsSetup = Boolean(
    anyNeedsSetup ||
      pullR.needsTableSetup ||
      pullL.needsTableSetup ||
      pullS.needsTableSetup ||
      pullRet.needsTableSetup
  );

  const mergedReceipts = pullR.data ? mergeById(localState.receipts, pullR.data) : localState.receipts;
  const mergedLedger = pullL.data
    ? mergeById(localState.salesLedger, pullL.data)
    : localState.salesLedger;
  const mergedSettlements = pullS.data
    ? mergeById(localState.settlements, pullS.data)
    : localState.settlements;
  const mergedReturns = pullRet.data ? mergeById(localState.returns, pullRet.data) : localState.returns;

  const firstErr =
    pushR.error ||
    pushL.error ||
    pushS.error ||
    pushRet.error ||
    pullR.error ||
    pullL.error ||
    pullS.error ||
    pullRet.error;

  return {
    success: !needsSetup && !firstErr,
    needsTableSetup: needsSetup,
    error: firstErr,
    receipts: mergedReceipts,
    salesLedger: mergedLedger,
    settlements: mergedSettlements,
    returns: mergedReturns
  };
}
