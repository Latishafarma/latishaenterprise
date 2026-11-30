import { Medicine, MedicineBatch, StockMutation, StockOpnameRecord } from '../types';
import { demoGetItem, demoSetItem } from './demoSandbox';
import { getDeletedIdsSet } from './deletionRegistry';
import {
  getCancelledOrDeletedOpnameRefsSet,
  normalizeOpnameRefKey
} from './opnameReportHelper';

export interface MedicineInitialStockBatchRecord {
  batchNo: string;
  expDate: string;
  qty: number;
}

export interface MedicineInitialStockMeta {
  initialStock: number;
  updatedAt: string; // e.g. '2026-11-29 09:15 WIB'
  updatedBy?: string;
  refNo?: string;
  batches?: MedicineInitialStockBatchRecord[];
}

export interface ResolvedMedicineInitialStockInfo {
  hasRecord: boolean;
  initialStock: number;
  updatedAt: string;
  updatedAtDisplay: string;
  updatedBy: string;
  refNo: string;
  batches: MedicineInitialStockBatchRecord[];
}

export const MEDICINE_INITIAL_STOCK_META_KEY = 'latisha_medicine_initial_stock_meta_v1';

const MONTHS_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des'
];

export function formatInitialStockTimestampId(rawTimestamp?: string): string {
  const clean = String(rawTimestamp || '').trim();
  if (!clean) return '';

  // Match 'YYYY-MM-DD HH:mm...' or 'YYYY-MM-DDTHH:mm...'
  const isoMatch = clean.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T\s]+(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?)?(?:\s*(WIB|WITA|WIT))?/i
  );
  if (isoMatch) {
    const year = isoMatch[1];
    const monthIdx = Math.max(0, Math.min(11, parseInt(isoMatch[2], 10) - 1));
    const day = parseInt(isoMatch[3], 10);
    const hh = isoMatch[4] ? isoMatch[4].padStart(2, '0') : '';
    const mm = isoMatch[5] ? isoMatch[5].padStart(2, '0') : '';
    const tz = isoMatch[6] ? isoMatch[6].toUpperCase() : 'WIB';
    const datePart = `${day} ${MONTHS_ID[monthIdx]} ${year}`;
    return hh && mm ? `${datePart}, ${hh}:${mm} ${tz}` : datePart;
  }

  return clean;
}

function parseSortableTimestampMs(rawTimestamp?: string): number {
  const clean = String(rawTimestamp || '').trim();
  if (!clean) return 0;

  const isoMatch = clean.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T\s]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?)?/
  );
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const mo = Number(isoMatch[2]) - 1;
    const d = Number(isoMatch[3]);
    const h = Number(isoMatch[4] || 0);
    const mi = Number(isoMatch[5] || 0);
    const s = Number(isoMatch[6] || 0);
    return new Date(y, mo, d, h, mi, s).getTime() || 0;
  }

  const parsed = Date.parse(clean);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function isStokAwalOpnameRecord(rec?: Pick<StockOpnameRecord, 'opnameKind' | 'notes'> | null): boolean {
  if (!rec) return false;
  if (rec.opnameKind === 'STOK_AWAL') return true;
  if (rec.opnameKind === 'PENYESUAIAN_STOK') return false;
  return /\[Jenis:\s*Stok Awal\]/i.test(String(rec.notes || ''));
}

export function loadAllLocalInitialStockMeta(): Record<string, MedicineInitialStockMeta> {
  try {
    const raw = demoGetItem(MEDICINE_INITIAL_STOCK_META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getLocalMedicineInitialStockMeta(medId?: string): MedicineInitialStockMeta | null {
  const cleanId = String(medId || '').trim();
  if (!cleanId) return null;
  const all = loadAllLocalInitialStockMeta();
  const entry = all[cleanId];
  if (!entry || typeof entry !== 'object') return null;
  if (typeof entry.initialStock !== 'number' || !Number.isFinite(entry.initialStock)) {
    return null;
  }
  return entry;
}

export function saveLocalMedicineInitialStockMeta(
  medId: string,
  meta: MedicineInitialStockMeta | null
): void {
  const cleanId = String(medId || '').trim();
  if (!cleanId) return;
  try {
    const all = loadAllLocalInitialStockMeta();
    if (meta === null) {
      if (all[cleanId]) {
        delete all[cleanId];
        demoSetItem(MEDICINE_INITIAL_STOCK_META_KEY, JSON.stringify(all));
      }
      return;
    }
    all[cleanId] = {
      initialStock: Math.max(0, Math.round(Number(meta.initialStock) || 0)),
      updatedAt: String(meta.updatedAt || '').trim(),
      updatedBy: meta.updatedBy ? String(meta.updatedBy).trim() : undefined,
      refNo: meta.refNo ? String(meta.refNo).trim() : undefined,
      batches: Array.isArray(meta.batches)
        ? meta.batches.map((b) => ({
            batchNo: String(b.batchNo || '').trim() || '-',
            expDate: String(b.expDate || '').trim(),
            qty: Math.max(0, Math.round(Number(b.qty) || 0))
          }))
        : undefined
    };
    demoSetItem(MEDICINE_INITIAL_STOCK_META_KEY, JSON.stringify(all));
  } catch {
    // ignore storage quota errors
  }
}

export function findLatestStokAwalMetaFromOpnameRecords(
  medId: string,
  opnameRecords: StockOpnameRecord[] = [],
  excludeRecordId?: string,
  excludeRefNo?: string,
  stockMutations: StockMutation[] = []
): MedicineInitialStockMeta | null {
  const cleanId = String(medId || '').trim();
  if (!cleanId || !Array.isArray(opnameRecords) || opnameRecords.length === 0) return null;

  const deletedIds = getDeletedIdsSet('opname_records');
  const deletedRefs = getCancelledOrDeletedOpnameRefsSet(stockMutations);
  const cleanExcludeId = String(excludeRecordId || '').trim();
  const cleanExcludeRefKey = normalizeOpnameRefKey(excludeRefNo);

  let best: { meta: MedicineInitialStockMeta; ts: number; orderIdx: number } | null = null;

  opnameRecords.forEach((rec, idx) => {
    const recId = String(rec.id || '').trim();
    const recRef = String(rec.refNo || '').trim();
    const recRefKey = normalizeOpnameRefKey(recRef);
    if (!recId || deletedIds.has(recId) || (cleanExcludeId && recId === cleanExcludeId)) return;
    if (recRefKey && (deletedRefs.has(recRefKey) || (cleanExcludeRefKey && recRefKey === cleanExcludeRefKey))) return;
    if (rec.approvalStatus && rec.approvalStatus !== 'APPROVED') return;
    if (!isStokAwalOpnameRecord(rec)) return;
    if (!Array.isArray(rec.items)) return;

    const item = rec.items.find((it) => String(it.medicineId || '').trim() === cleanId);
    if (!item) return;

    const cleanTime = String(rec.time || '').trim();
    const combinedTs = [String(rec.date || '').trim(), cleanTime].filter(Boolean).join(' ');
    const tsMs = parseSortableTimestampMs(combinedTs);

    const batches: MedicineInitialStockBatchRecord[] =
      Array.isArray(item.batches) && item.batches.length > 0
        ? item.batches.map((b) => ({
            batchNo: String(b.batchNo || '').trim() || '-',
            expDate: String(b.expDate || '').trim(),
            qty: Math.max(0, Math.round(Number(b.physicalStock) || 0))
          }))
        : [
            {
              batchNo: String(item.batchNo || '').trim() || '-',
              expDate: String(item.expDate || '').trim(),
              qty: Math.max(0, Math.round(Number(item.physicalStock) || 0))
            }
          ];

    const candidate: MedicineInitialStockMeta = {
      initialStock: Math.max(0, Math.round(Number(item.physicalStock) || 0)),
      updatedAt: combinedTs,
      updatedBy: String(rec.petugas || '').trim() || undefined,
      refNo: recRef || undefined,
      batches
    };

    if (
      !best ||
      tsMs > best.ts ||
      (tsMs === best.ts && idx < best.orderIdx)
    ) {
      best = { meta: candidate, ts: tsMs, orderIdx: idx };
    }
  });

  return best ? (best as { meta: MedicineInitialStockMeta }).meta : null;
}

export function resolveMedicineInitialStockInfo(
  med?: Medicine | null,
  opnameRecords: StockOpnameRecord[] = [],
  stockMutations: StockMutation[] = []
): ResolvedMedicineInitialStockInfo {
  const empty: ResolvedMedicineInitialStockInfo = {
    hasRecord: false,
    initialStock: 0,
    updatedAt: '',
    updatedAtDisplay: '',
    updatedBy: '',
    refNo: '',
    batches: []
  };

  if (!med || !med.id) return empty;

  const deletedRefs = getCancelledOrDeletedOpnameRefsSet(stockMutations);

  // 1. Check active (non-deleted) STOK_AWAL opname records
  const fromOpname = findLatestStokAwalMetaFromOpnameRecords(
    med.id,
    opnameRecords,
    undefined,
    undefined,
    stockMutations
  );

  // 2. Check medicine-level fields + local storage cache (skip if its refNo was deleted)
  const localMeta = getLocalMedicineInitialStockMeta(med.id);
  const medHasField =
    typeof med.initialStock === 'number' &&
    Number.isFinite(med.initialStock) &&
    Boolean(med.initialStockUpdatedAt || med.initialStockRefNo);

  const rawMedMeta: MedicineInitialStockMeta | null = medHasField
    ? {
        initialStock: Math.max(0, Math.round(Number(med.initialStock) || 0)),
        updatedAt: String(med.initialStockUpdatedAt || localMeta?.updatedAt || '').trim(),
        updatedBy: String(med.initialStockUpdatedBy || localMeta?.updatedBy || '').trim() || undefined,
        refNo: String(med.initialStockRefNo || localMeta?.refNo || '').trim() || undefined,
        batches:
          Array.isArray(med.initialStockBatches) && med.initialStockBatches.length > 0
            ? med.initialStockBatches
            : localMeta?.batches
      }
    : localMeta;

  const rawMedRefKey = normalizeOpnameRefKey(rawMedMeta?.refNo);
  const validMedMeta =
    rawMedMeta && (!rawMedRefKey || !deletedRefs.has(rawMedRefKey))
      ? rawMedMeta
      : null;

  // Pick the fresher valid source between opnameRecords and medicine metadata
  let chosen: MedicineInitialStockMeta | null = null;
  if (fromOpname && validMedMeta) {
    const opTs = parseSortableTimestampMs(fromOpname.updatedAt);
    const medTs = parseSortableTimestampMs(validMedMeta.updatedAt);
    chosen = opTs >= medTs ? fromOpname : validMedMeta;
  } else {
    chosen = fromOpname || validMedMeta;
  }

  // 3. Fallback: historical STOK_AWAL stock mutation created from Stok Opname (refNo starts with SO-)
  if (!chosen && Array.isArray(stockMutations) && stockMutations.length > 0) {
    let bestMut: { meta: MedicineInitialStockMeta; ts: number; orderIdx: number } | null = null;
    stockMutations.forEach((m, idx) => {
      if (String(m.medicineId || '').trim() !== med.id) return;
      if (m.type !== 'STOK_AWAL') return;
      const rn = String(m.refNo || '').trim();
      const rnKey = normalizeOpnameRefKey(rn);
      const isFromOpname =
        rnKey.startsWith('SO-') || /stok opname/i.test(String(m.ket || ''));
      if (!isFromOpname) return;
      if (rnKey && deletedRefs.has(rnKey)) return;

      const combinedTs = [String(m.date || '').trim(), String(m.time || '').trim()]
        .filter(Boolean)
        .join(' ');
      const tsMs = parseSortableTimestampMs(combinedTs);
      const batches: MedicineInitialStockBatchRecord[] =
        Array.isArray(m.batchDetails) && m.batchDetails.length > 0
          ? m.batchDetails.map((b) => ({
              batchNo: String(b.batchNo || '').trim() || '-',
              expDate: String(b.expDate || '').trim(),
              qty: Math.max(0, Math.round(Number(b.qty) || 0))
            }))
          : [
              {
                batchNo: String(m.batchNo || '').trim() || '-',
                expDate: String(m.expDate || '').trim(),
                qty: Math.max(0, Math.round(Number(m.balance) || 0))
              }
            ];

      const candidate: MedicineInitialStockMeta = {
        initialStock: Math.max(0, Math.round(Number(m.balance) || 0)),
        updatedAt: combinedTs,
        updatedBy: String(m.petugas || '').trim() || undefined,
        refNo: rn || undefined,
        batches
      };

      if (!bestMut || tsMs > bestMut.ts || (tsMs === bestMut.ts && idx < bestMut.orderIdx)) {
        bestMut = { meta: candidate, ts: tsMs, orderIdx: idx };
      }
    });
    if (bestMut) {
      chosen = (bestMut as { meta: MedicineInitialStockMeta }).meta;
    }
  }

  if (!chosen) return empty;

  return {
    hasRecord: true,
    initialStock: Math.max(0, Math.round(Number(chosen.initialStock) || 0)),
    updatedAt: chosen.updatedAt || '',
    updatedAtDisplay: formatInitialStockTimestampId(chosen.updatedAt),
    updatedBy: chosen.updatedBy || '',
    refNo: chosen.refNo || '',
    batches: Array.isArray(chosen.batches) ? chosen.batches : []
  };
}

export function resolveBatchInitialStocksForForm(
  liveBatches: MedicineBatch[],
  info: ResolvedMedicineInitialStockInfo
): number[] {
  if (!Array.isArray(liveBatches) || liveBatches.length === 0) return [];
  if (!info.hasRecord) return liveBatches.map(() => 0);

  const recordedBatches = info.batches || [];
  const usedRecordedIdx = new Set<number>();

  const mapped = liveBatches.map((b) => {
    const bNo = String(b.batchNo || '').trim().toLowerCase();
    const bExp = String(b.expDate || '').trim();

    // Exact match (batchNo + expDate)
    let matchIdx = recordedBatches.findIndex(
      (rb, idx) =>
        !usedRecordedIdx.has(idx) &&
        String(rb.batchNo || '').trim().toLowerCase() === bNo &&
        String(rb.expDate || '').trim() === bExp
    );

    // Fallback: match by batchNo only
    if (matchIdx < 0 && bNo && bNo !== '-') {
      matchIdx = recordedBatches.findIndex(
        (rb, idx) =>
          !usedRecordedIdx.has(idx) &&
          String(rb.batchNo || '').trim().toLowerCase() === bNo
      );
    }

    if (matchIdx >= 0) {
      usedRecordedIdx.add(matchIdx);
      return Math.max(0, Math.round(Number(recordedBatches[matchIdx].qty) || 0));
    }

    if (typeof b.initialStock === 'number' && Number.isFinite(b.initialStock)) {
      return Math.max(0, Math.round(b.initialStock));
    }

    return 0;
  });

  // If live batches were pruned/rotated after sales and none matched, show total Stok Awal on the primary row
  const hasAnyPositiveBatch = mapped.some((v) => v > 0);
  if (usedRecordedIdx.size === 0 && !hasAnyPositiveBatch && info.initialStock > 0) {
    mapped[0] = info.initialStock;
  }

  return mapped;
}
