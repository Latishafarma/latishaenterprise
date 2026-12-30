import { LabTestRecord, Medicine, StockMutation, Transaction } from '../types';
import { allocateBatchesFEFO } from './batchHelper';
import { resolveMedicineUnitFactor } from './unitConversionHelper';
import { getSupabaseQuotaSettings } from './supabaseQuotaConfig';

export interface ExpectedLabProductUsage {
  medicineId: string;
  medicineName: string;
  baseQty: number;
  unit: string;
}

export interface MissingLabProductMutation {
  medicineId: string;
  medicineName: string;
  expectedQty: number;
  recordedQty: number;
  missingQty: number;
  unit: string;
  currentStock: number;
}

export type LabStockSyncStatusKind =
  | 'NO_PRODUCTS'
  | 'SYNCED'
  | 'NEEDS_FOLLOWUP_PAID'
  | 'PENDING_POS_OR_MANUAL';

export interface LabStockSyncStatus {
  paidPosTrx?: Transaction;
  isPaidInPos: boolean;
  hasProducts: boolean;
  totalExpectedQty: number;
  totalRecordedQty: number;
  missingItems: MissingLabProductMutation[];
  status: LabStockSyncStatusKind;
}

export const findPaidPosTransactionForLabRecord = (
  rec: LabTestRecord,
  transactions: Transaction[]
): Transaction | undefined => {
  const activeTrxs = (transactions || []).filter(
    (t) => t.status !== 'Dibatalkan' && t.status !== 'Diretur'
  );
  const targetCartItemId = `LAB-FEE-${rec.id}`;
  const recPatientLower = (rec.patientName || '').trim().toLowerCase();

  // 1. Prioritaskan kecocokan persis ID item LAB-FEE-{rec.id}
  const exactMatch = activeTrxs.find((trx) =>
    (trx.items || []).some((item) => item.id === targetCartItemId)
  );
  if (exactMatch) return exactMatch;

  // 2. Fallback: nama pasien sama + item Biaya Cek Lab pada tanggal yang sama
  if (!recPatientLower) return undefined;
  return activeTrxs.find((trx) => {
    const trxCustLower = (trx.customerName || '').trim().toLowerCase();
    const isSamePatient =
      trxCustLower === recPatientLower ||
      trxCustLower.includes(recPatientLower) ||
      recPatientLower.includes(trxCustLower);
    if (!isSamePatient) return false;
    return (trx.items || []).some(
      (item) =>
        item.id === targetCartItemId ||
        (item.name &&
          item.name.toLowerCase().includes('biaya cek lab') &&
          (!item.id.startsWith('LAB-FEE-') ? trx.date === rec.date : item.id === targetCartItemId))
    );
  });
};

export const getExpectedLabProductConsumption = (
  rec: LabTestRecord,
  medicines: Medicine[]
): Map<string, ExpectedLabProductUsage> => {
  const medById = new Map((medicines || []).map((m) => [m.id, m]));
  const map = new Map<string, ExpectedLabProductUsage>();

  const accumulateUsage = (
    medIdRaw?: string,
    prodNameRaw?: string,
    qtyRaw?: number,
    unitRaw?: string
  ) => {
    const medId = String(medIdRaw || '').trim();
    const prodName = String(prodNameRaw || '').trim();
    if (!medId || !prodName) return;

    const med = medById.get(medId);
    const factor = med ? Math.max(1, resolveMedicineUnitFactor(med, unitRaw)) : 1;
    const rawQty = Math.max(1, Number(qtyRaw) || 1);
    const baseQty = Math.max(1, Math.round(rawQty * factor));
    const unitLabel = med?.satuanKecil || med?.unit || unitRaw || 'Pcs';

    const existing = map.get(medId);
    if (existing) {
      existing.baseQty += baseQty;
    } else {
      map.set(medId, {
        medicineId: medId,
        medicineName: med?.name || prodName,
        baseQty,
        unit: unitLabel
      });
    }
  };

  (rec.items || []).forEach((it) => {
    accumulateUsage(it.productId, it.productName, it.productQty, it.productUnit);
  });

  (rec.bhpItems || []).forEach((bhp) => {
    accumulateUsage(bhp.productId, bhp.productName, bhp.qty, bhp.unit);
  });

  return map;
};

const parseLabRecordDateMs = (dateStr?: string): number | null => {
  const clean = String(dateStr || '').trim();
  if (!clean) return null;
  const isoMatch = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const ms = Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
    return Number.isFinite(ms) ? ms : null;
  }
  const parsed = Date.parse(clean);
  return Number.isFinite(parsed) ? parsed : null;
};

export const getRecordedLabMutationsByMedId = (
  recId: string,
  stockMutations: StockMutation[],
  paidPosTrx?: Transaction
): Map<string, number> => {
  const cleanId = String(recId || '').trim();
  const cleanPosId = String(paidPosTrx?.id || '').trim();
  const netByMed = new Map<string, number>();
  if (!cleanId && !cleanPosId) return netByMed;

  const marker = cleanId ? `(${cleanId})` : '';
  const seenMutIds = new Set<string>();

  (stockMutations || []).forEach((m, idx) => {
    if (!m || !m.medicineId) return;
    const dedupKey = m.id ? String(m.id) : `idx-${idx}`;
    if (seenMutIds.has(dedupKey)) return;

    const ketText = String(m.ket || '');
    const refText = String(m.refNo || '').trim();
    const ketMatch = Boolean(
      cleanId && ((marker && ketText.includes(marker)) || ketText.includes(cleanId))
    );
    const refMatch = Boolean(cleanId && refText === cleanId);
    const posRefMatch = Boolean(cleanPosId && refText === cleanPosId);

    if (!ketMatch && !refMatch && !posRefMatch) return;
    seenMutIds.add(dedupKey);

    const outQty = Math.max(0, Number(m.outQty) || 0);
    const inQty = Math.max(0, Number(m.inQty) || 0);
    const prev = netByMed.get(m.medicineId) || 0;
    netByMed.set(m.medicineId, prev + outQty - inQty);
  });

  // Pastikan nilai minimal 0
  netByMed.forEach((val, key) => {
    if (val <= 0) {
      netByMed.delete(key);
    }
  });

  return netByMed;
};

export const computeLabStockSyncStatus = (
  rec: LabTestRecord,
  medicines: Medicine[],
  stockMutations: StockMutation[],
  transactions: Transaction[]
): LabStockSyncStatus => {
  const paidPosTrx = findPaidPosTransactionForLabRecord(rec, transactions);
  const isPaidInPos = Boolean(paidPosTrx);
  const expectedMap = getExpectedLabProductConsumption(rec, medicines);
  const recordedMap = getRecordedLabMutationsByMedId(rec.id, stockMutations, paidPosTrx);
  const medById = new Map((medicines || []).map((m) => [m.id, m]));

  // Safeguard Hemat Kuota Supabase: jika dokumen lab lebih tua dari jendela riwayat kartu_stok
  // (saat mode Hemat/Ekstrem aktif & riwayat penuh belum dimuat), dan transaksi POS-nya sudah
  // memiliki bukti labConsumedProducts saat checkout, jangan munculkan peringatan palsu "Belum Mutasi".
  const quotaSettings = getSupabaseQuotaSettings();
  const isOutsideColdWindow = (() => {
    if (!quotaSettings.historyWindowDays || quotaSettings.fullHistoryLoadedAt) return false;
    const recMs = parseLabRecordDateMs(rec.date);
    if (!recMs) return false;
    const cutoffMs = Date.now() - quotaSettings.historyWindowDays * 24 * 60 * 60 * 1000;
    return recMs < cutoffMs;
  })();

  if (paidPosTrx && isOutsideColdWindow) {
    const targetCartItemId = `LAB-FEE-${rec.id}`;
    const matchedLabLine = (paidPosTrx.items || []).find((it) => it.id === targetCartItemId);
    if (matchedLabLine && Array.isArray(matchedLabLine.labConsumedProducts)) {
      matchedLabLine.labConsumedProducts.forEach((lp) => {
        if (!lp?.medicineId) return;
        const med = medById.get(lp.medicineId);
        const factor = med ? Math.max(1, resolveMedicineUnitFactor(med, lp.unit)) : 1;
        const consumedBase = Math.max(
          0,
          Math.round((Number(lp.qty) || 0) * Math.max(1, Number(matchedLabLine.qty) || 1) * factor)
        );
        if (consumedBase > (recordedMap.get(lp.medicineId) || 0)) {
          recordedMap.set(lp.medicineId, consumedBase);
        }
      });
    }
  }

  let totalExpectedQty = 0;
  let totalRecordedQty = 0;
  const missingItems: MissingLabProductMutation[] = [];

  expectedMap.forEach((exp, medId) => {
    const recQty = recordedMap.get(medId) || 0;
    totalExpectedQty += exp.baseQty;
    totalRecordedQty += Math.min(exp.baseQty, recQty);
    const missingQty = exp.baseQty - recQty;
    if (missingQty > 0) {
      const med = medById.get(medId);
      missingItems.push({
        medicineId: medId,
        medicineName: exp.medicineName,
        expectedQty: exp.baseQty,
        recordedQty: recQty,
        missingQty,
        unit: exp.unit,
        currentStock: med ? Number(med.stock) || 0 : 0
      });
    }
  });

  const hasProducts = expectedMap.size > 0;
  let status: LabStockSyncStatusKind = 'NO_PRODUCTS';
  if (!hasProducts) {
    status = 'NO_PRODUCTS';
  } else if (missingItems.length === 0) {
    status = 'SYNCED';
  } else if (isPaidInPos) {
    status = 'NEEDS_FOLLOWUP_PAID';
  } else {
    status = 'PENDING_POS_OR_MANUAL';
  }

  return {
    paidPosTrx,
    isPaidInPos,
    hasProducts,
    totalExpectedQty,
    totalRecordedQty,
    missingItems,
    status
  };
};

export interface BuildLabFollowUpResult {
  nextMedicines: Medicine[];
  modifiedMedicines: Medicine[];
  newMutations: StockMutation[];
  processedRecordIds: string[];
  summaryLines: string[];
}

export const buildLabFollowUpMutations = (params: {
  records: LabTestRecord[];
  currentMedicines: Medicine[];
  currentStockMutations: StockMutation[];
  currentTransactions: Transaction[];
  petugas: string;
  branchId: string;
  allowNegativeStock: boolean;
}): BuildLabFollowUpResult => {
  const {
    records,
    currentMedicines,
    currentStockMutations,
    currentTransactions,
    petugas,
    branchId,
    allowNegativeStock
  } = params;

  const workingMeds: Medicine[] = (currentMedicines || []).map((m) => ({
    ...m,
    batches: m.batches ? m.batches.map((b) => ({ ...b })) : undefined
  }));
  const medById = new Map<string, Medicine>();
  workingMeds.forEach((m) => medById.set(m.id, m));

  const workingMutations: StockMutation[] = [...(currentStockMutations || [])];
  const modifiedMedIds = new Set<string>();
  const newMutations: StockMutation[] = [];
  const processedRecordIds: string[] = [];
  const summaryLines: string[] = [];

  const now = new Date();
  const todayStr = now.toISOString().split('T')[0];
  const nowClock = now.toLocaleTimeString('id-ID');
  const nowStamp = Date.now();
  let seq = 0;

  (records || []).forEach((rec) => {
    const syncInfo = computeLabStockSyncStatus(
      rec,
      Array.from(medById.values()),
      workingMutations,
      currentTransactions
    );
    if (syncInfo.missingItems.length === 0) return;

    let docCreatedAny = false;
    syncInfo.missingItems.forEach((missing) => {
      const med = medById.get(missing.medicineId);
      if (!med) return;

      const allocResult = allocateBatchesFEFO(
        med,
        missing.missingQty,
        undefined,
        undefined,
        allowNegativeStock
      );

      const updatedMed: Medicine = {
        ...med,
        stock: allocResult.stock,
        batchNo: allocResult.batchNo,
        expDate: allocResult.expDate,
        batches: allocResult.batches
      };
      medById.set(med.id, updatedMed);
      modifiedMedIds.add(med.id);

      const resolvedBatchNo =
        allocResult.allocations.length > 0
          ? allocResult.allocations.map((a) => a.batchNo || '-').join(', ')
          : med.batchNo || '-';
      const resolvedExpDate =
        allocResult.allocations.length > 0
          ? Array.from(new Set(allocResult.allocations.map((a) => a.expDate).filter(Boolean))).join(', ') ||
            med.expDate ||
            ''
          : med.expDate || '';

      seq += 1;
      const mut: StockMutation = {
        id: `MUT-LAB-ADJ-${nowStamp}-${seq}-${Math.random().toString(36).slice(2, 5)}`,
        date: todayStr,
        time: nowClock,
        medicineId: med.id,
        medicineName: med.name,
        refNo: syncInfo.paidPosTrx ? syncInfo.paidPosTrx.id : rec.id,
        type: 'PENYESUAIAN',
        inQty: 0,
        outQty: missing.missingQty,
        balance: allocResult.stock,
        ket: `Pemakaian Produk Cek Lab (${rec.id}) - ${rec.patientName} · Tgl Lab ${rec.date} [Mutasi Susulan${
          syncInfo.paidPosTrx ? ` · POS ${syncInfo.paidPosTrx.id}` : ''
        }]`,
        petugas,
        branchId,
        hpp: (Number(med.hpp) || 0) * missing.missingQty,
        batchNo: resolvedBatchNo,
        expDate: resolvedExpDate,
        batchDetails:
          allocResult.allocations.length > 0
            ? allocResult.allocations
            : [{ batchNo: resolvedBatchNo, expDate: resolvedExpDate, qty: missing.missingQty }]
      };

      workingMutations.unshift(mut);
      newMutations.push(mut);
      docCreatedAny = true;
      summaryLines.push(
        `${med.name} -${missing.missingQty} ${missing.unit} (Saldo: ${allocResult.stock})`
      );
    });

    if (docCreatedAny) {
      processedRecordIds.push(rec.id);
    }
  });

  const nextMedicines = workingMeds.map((m) => medById.get(m.id) || m);
  const modifiedMedicines = Array.from(modifiedMedIds)
    .map((id) => medById.get(id))
    .filter((m): m is Medicine => Boolean(m));

  return {
    nextMedicines,
    modifiedMedicines,
    newMutations,
    processedRecordIds,
    summaryLines
  };
};
