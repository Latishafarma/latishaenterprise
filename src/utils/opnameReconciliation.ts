import {
  Medicine,
  MedicineBatch,
  StockMutationBatchDetail,
  StockOpnameItemRecord,
  Transaction
} from '../types';
import { getNormalizedBatches, resolvePrimaryBatchAndStock } from './batchHelper';

export interface ParsedTimestamp {
  ms: number;
  hasTime: boolean;
  ymd: string;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

const toLocalYMDFromDate = (d: Date): string =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/**
 * Parses timestamps produced across LatishaEnterprise:
 * - Indonesian locale strings from POS: "29/11/2026, 06.43.10", "29/11/2026 06:43:10", "29/11/2026"
 * - ISO timestamps: "2026-11-29T06:43:10.123Z", "2026-11-29 06:43:10"
 * - Date-only strings: "2026-11-29"
 */
export function parseFlexibleTransactionTimestamp(rawDate?: string | null): ParsedTimestamp | null {
  if (!rawDate) return null;
  const trimmed = String(rawDate).trim();
  if (!trimmed) return null;

  // 1. DD/MM/YYYY with optional time (HH.MM.SS or HH:MM:SS or HH.MM)
  const idMatch = trimmed.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[,\s]+(\d{1,2})[.:](\d{2})(?:[.:](\d{2}))?)?/
  );
  if (idMatch) {
    const day = parseInt(idMatch[1], 10);
    const month = parseInt(idMatch[2], 10);
    const year = parseInt(idMatch[3], 10);
    const hasTime = idMatch[4] !== undefined && idMatch[5] !== undefined;
    const hour = hasTime ? parseInt(idMatch[4], 10) : 0;
    const minute = hasTime ? parseInt(idMatch[5], 10) : 0;
    const second = hasTime && idMatch[6] !== undefined ? parseInt(idMatch[6], 10) : 0;
    const d = new Date(year, month - 1, day, hour, minute, second);
    if (!Number.isNaN(d.getTime())) {
      return { ms: d.getTime(), hasTime, ymd: toLocalYMDFromDate(d) };
    }
  }

  // 2. Date-only YYYY-MM-DD (local midnight, no time component)
  const ymdOnly = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymdOnly) {
    const year = parseInt(ymdOnly[1], 10);
    const month = parseInt(ymdOnly[2], 10);
    const day = parseInt(ymdOnly[3], 10);
    const d = new Date(year, month - 1, day, 0, 0, 0);
    if (!Number.isNaN(d.getTime())) {
      return { ms: d.getTime(), hasTime: false, ymd: `${ymdOnly[1]}-${ymdOnly[2]}-${ymdOnly[3]}` };
    }
  }

  // 3. YYYY-MM-DD HH:MM(:SS) or HH.MM(.SS) without timezone (local time)
  const ymdTime = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})[\sT](\d{1,2})[.:](\d{2})(?:[.:](\d{2}))?$/
  );
  if (ymdTime) {
    const year = parseInt(ymdTime[1], 10);
    const month = parseInt(ymdTime[2], 10);
    const day = parseInt(ymdTime[3], 10);
    const hour = parseInt(ymdTime[4], 10);
    const minute = parseInt(ymdTime[5], 10);
    const second = ymdTime[6] !== undefined ? parseInt(ymdTime[6], 10) : 0;
    const d = new Date(year, month - 1, day, hour, minute, second);
    if (!Number.isNaN(d.getTime())) {
      return { ms: d.getTime(), hasTime: true, ymd: toLocalYMDFromDate(d) };
    }
  }

  // 4. Standard ISO / RFC date string
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const hasTime = trimmed.includes('T') || trimmed.includes(':');
    return { ms: parsed.getTime(), hasTime, ymd: toLocalYMDFromDate(parsed) };
  }

  return null;
}

/**
 * Computes total POS sales qty per medicine since a given ISO timestamp.
 * Properly handles Indonesian locale date strings from POSCashierView.
 */
export function computeLiveSalesSince(
  transactions: Transaction[],
  sinceIso: string
): Record<string, number> {
  const sinceDate = new Date(sinceIso);
  const sinceMs = Number.isNaN(sinceDate.getTime()) ? 0 : sinceDate.getTime();
  const sinceYmd = Number.isNaN(sinceDate.getTime())
    ? sinceIso.slice(0, 10)
    : toLocalYMDFromDate(sinceDate);

  const map: Record<string, number> = {};

  for (const trx of transactions) {
    if (trx.status === 'Dibatalkan' || trx.status === 'Diretur') continue;
    const parsed = parseFlexibleTransactionTimestamp(trx.date);
    if (!parsed) continue;

    // If transaction has an exact clock time, compare exact millisecond timestamp.
    // If date-only (e.g. non-POS invoice without clock time), only include strictly newer calendar days
    // so earlier-in-the-day invoices are not mistakenly counted as live POS sales.
    const isAfter = parsed.hasTime ? parsed.ms >= sinceMs : parsed.ymd > sinceYmd;
    if (!isAfter) continue;

    if (Array.isArray(trx.items)) {
      for (const item of trx.items) {
        if (item.id && Number(item.qty) > 0) {
          map[item.id] = (map[item.id] || 0) + Number(item.qty);
        }
      }
    }
  }

  return map;
}

/**
 * Computes exact POS sales qty for a single medicine that occurred AFTER `countedAtIso`.
 */
export function computePostCountSalesForMedicine(
  transactions: Transaction[],
  medicineId: string,
  countedAtIso?: string
): number {
  if (!countedAtIso) return 0;
  const countedDate = new Date(countedAtIso);
  if (Number.isNaN(countedDate.getTime())) return 0;
  const countedMs = countedDate.getTime();
  const countedYmd = toLocalYMDFromDate(countedDate);

  let soldAfter = 0;
  for (const trx of transactions) {
    if (trx.status === 'Dibatalkan' || trx.status === 'Diretur') continue;
    const parsed = parseFlexibleTransactionTimestamp(trx.date);
    if (!parsed) continue;
    const isAfter = parsed.hasTime ? parsed.ms >= countedMs : parsed.ymd > countedYmd;
    if (!isAfter) continue;

    if (Array.isArray(trx.items)) {
      for (const item of trx.items) {
        if (item.id === medicineId && Number(item.qty) > 0) {
          soldAfter += Number(item.qty);
        }
      }
    }
  }

  return soldAfter;
}

export interface StoredOpnameBatchEntry {
  id: string;
  batchNo: string;
  expDate: string;
  systemStock: number;
  /** Snapshot of this batch's system stock at the exact moment the officer counted it */
  systemStockAtCount?: number;
  /** ISO timestamp when this batch's physical stock was last entered/confirmed */
  countedAtIso?: string;
  physicalStock: string; // empty string = uncounted
  physicalBesar?: string;
  physicalKecil?: string;
}

export interface ReconciledOpnameBatchEntry extends StoredOpnameBatchEntry {
  /** Current live system stock of this batch (always up-to-date with real-time POS / mutations) */
  systemStock: number;
  /** Snapshot of system stock at the moment this batch was counted */
  systemStockAtCount: number;
  /** Raw physical stock typed by officer when counting (or current live system stock if uncounted) */
  rawPhysical: number;
  /** Net system stock movement after this batch was counted (negative = POS sales, positive = receipt/return) */
  postCountDelta: number;
  /** Auto-synchronized effective physical stock = max(0, rawPhysical + postCountDelta) with FEFO spillover */
  effectivePhysical: number;
  /** True opname discrepancy for this batch = effectivePhysical - currentLiveSystemStock */
  batchDifference: number;
}

export interface BatchReconciliationResult {
  entries: ReconciledOpnameBatchEntry[];
  liveSystemTotal: number;
  rawPhysicalTotal: number;
  effectivePhysicalTotal: number;
  postCountTotalDelta: number;
  hasPostCountAdjustment: boolean;
  totalDifference: number;
}

const normalizeBatchKey = (batchNo?: string, expDate?: string): string =>
  `${String(batchNo || '-').trim().toLowerCase()}__${String(expDate || '').trim()}`;

/**
 * Applies a net stock delta (typically negative from concurrent POS sales) across batches
 * in FEFO order (earliest expiration date first) so no batch goes negative and no sold unit is lost.
 */
export function applyDeltaAcrossBatchesFEFO<
  T extends { expDate?: string; stock: number }
>(batches: T[], delta: number): T[] {
  const roundedDelta = Math.round(delta);
  if (roundedDelta === 0 || batches.length === 0) {
    return batches.map((b) => ({ ...b, stock: Math.max(0, Math.round(b.stock)) }));
  }

  const next = batches.map((b) => ({ ...b, stock: Math.max(0, Math.round(b.stock)) }));

  // Build FEFO index ordering (earliest valid expDate first, empty expDate last)
  const fefoOrder = next
    .map((b, index) => ({
      index,
      expKey: b.expDate && b.expDate.trim() ? b.expDate.trim() : '9999-12-31'
    }))
    .sort((a, b) => a.expKey.localeCompare(b.expKey))
    .map((x) => x.index);

  if (roundedDelta < 0) {
    let remainingToDeduct = Math.abs(roundedDelta);
    for (const idx of fefoOrder) {
      if (remainingToDeduct <= 0) break;
      const available = next[idx].stock;
      if (available <= 0) continue;
      const take = Math.min(available, remainingToDeduct);
      next[idx].stock = available - take;
      remainingToDeduct -= take;
    }
  } else {
    // Positive delta (e.g., retur penjualan or incoming stock): add back to primary FEFO batch
    const targetIdx = fefoOrder[0] ?? 0;
    next[targetIdx].stock += roundedDelta;
  }

  return next;
}

/**
 * Reconciles saved opname batch counts against the medicine's CURRENT live batches.
 * Solves Case B (sales/movements occurring AFTER officer counts physical stock, BEFORE clicking Apply):
 *
 *   postCountDelta    = currentLiveBatchStock - systemStockAtCount
 *   effectivePhysical = rawPhysicalAtCount + postCountDelta (with FEFO spillover if a batch hits 0)
 *   difference        = effectivePhysical - currentLiveSystemStock
 *
 * Guarantees POS sales during the gap are NEVER overwritten and never create phantom surplus.
 */
export function reconcileOpnameBatchesWithLiveDelta(params: {
  med: Medicine;
  savedEntries?: StoredOpnameBatchEntry[];
  legacyPhysicalStock?: string;
  legacyPhysicalBesar?: string;
  legacyPhysicalKecil?: string;
  legacyCountedAtIso?: string;
  ratio: number;
}): BatchReconciliationResult {
  const {
    med,
    savedEntries,
    legacyPhysicalStock,
    legacyPhysicalBesar,
    legacyPhysicalKecil,
    legacyCountedAtIso,
    ratio
  } = params;

  // Pertahankan nilai negatif (preserveNegative = true) agar penjualan live saat stok sistem 0 / minus tetap terdeteksi
  const liveBatches: MedicineBatch[] = getNormalizedBatches(med, true);
  const liveById = new Map<string, MedicineBatch>();
  const liveByKey = new Map<string, MedicineBatch>();
  for (const lb of liveBatches) {
    if (lb.id) liveById.set(lb.id, lb);
    const k = normalizeBatchKey(lb.batchNo, lb.expDate);
    if (!liveByKey.has(k)) liveByKey.set(k, lb);
  }

  const matchedLiveIds = new Set<string>();

  const buildBaseStoredEntries = (): StoredOpnameBatchEntry[] => {
    if (savedEntries && savedEntries.length > 0) {
      return savedEntries.map((be) => {
        const hasB = be.physicalStock !== '';
        const parsedB = hasB ? parseFloat(be.physicalStock) || 0 : be.systemStock;
        let curB = be.physicalBesar;
        let curK = be.physicalKecil;
        if (hasB && curB === undefined && curK === undefined) {
          if (ratio > 1) {
            curB = Math.floor(parsedB / ratio).toString();
            curK = (parsedB % ratio).toString();
          } else {
            curB = '';
            curK = parsedB.toString();
          }
        }
        return {
          ...be,
          physicalBesar: curB ?? '',
          physicalKecil: curK ?? ''
        };
      });
    }

    const legacyCounted = legacyPhysicalStock !== undefined && legacyPhysicalStock !== '';
    return liveBatches.map((b, idx) => {
      const pStr = legacyCounted && idx === 0 ? legacyPhysicalStock! : '';
      const pNum = pStr !== '' ? parseFloat(pStr) || 0 : b.stock;
      let bBesar = idx === 0 ? legacyPhysicalBesar : undefined;
      let bKecil = idx === 0 ? legacyPhysicalKecil : undefined;
      if (pStr !== '' && bBesar === undefined && bKecil === undefined) {
        if (ratio > 1) {
          bBesar = Math.floor(pNum / ratio).toString();
          bKecil = (pNum % ratio).toString();
        } else {
          bBesar = '';
          bKecil = pNum.toString();
        }
      }
      return {
        id: b.id,
        batchNo: b.batchNo,
        expDate: b.expDate,
        systemStock: b.stock,
        systemStockAtCount: b.stock,
        countedAtIso: pStr !== '' ? legacyCountedAtIso : undefined,
        physicalStock: pStr,
        physicalBesar: bBesar ?? '',
        physicalKecil: bKecil ?? ''
      };
    });
  };

  const baseEntries = buildBaseStoredEntries();

  interface WorkingBatch {
    stored: StoredOpnameBatchEntry;
    liveSystemStock: number;
    baselineSystemAtCount: number;
    isCounted: boolean;
    rawPhysical: number;
    postCountDelta: number;
    effectivePhysical: number;
  }

  const working: WorkingBatch[] = baseEntries.map((be) => {
    const matchedLive =
      (be.id ? liveById.get(be.id) : undefined) ||
      liveByKey.get(normalizeBatchKey(be.batchNo, be.expDate));
    if (matchedLive?.id) {
      matchedLiveIds.add(matchedLive.id);
    }

    const liveSystemStock = matchedLive ? Math.round(Number(matchedLive.stock) || 0) : 0;
    const isCounted = be.physicalStock !== '';
    const baselineSystemAtCount = isCounted
      ? Math.round(
          Number(be.systemStockAtCount !== undefined ? be.systemStockAtCount : be.systemStock) || 0
        )
      : liveSystemStock;

    const rawPhysical = isCounted
      ? Math.max(0, Math.round(parseFloat(be.physicalStock) || 0))
      : Math.max(0, liveSystemStock);

    const postCountDelta = isCounted ? liveSystemStock - baselineSystemAtCount : 0;

    return {
      stored: be,
      liveSystemStock,
      baselineSystemAtCount,
      isCounted,
      rawPhysical,
      postCountDelta,
      effectivePhysical: isCounted ? rawPhysical + postCountDelta : Math.max(0, liveSystemStock)
    };
  });

  // Preserve any brand-new live batch that arrived AFTER the officer started counting (e.g. Penerimaan Barang)
  // dan kumpulkan delta negatif dari batch live yang tidak cocok (mis. batch '-' menjadi minus karena POS live
  // sementara petugas mengisi nomor batch baru saat Stok Awal).
  let unmatchedNegativeLiveDelta = 0;
  if (savedEntries && savedEntries.length > 0) {
    for (const lb of liveBatches) {
      if (lb.id && matchedLiveIds.has(lb.id)) continue;
      const alreadyByKey = working.some(
        (w) => normalizeBatchKey(w.stored.batchNo, w.stored.expDate) === normalizeBatchKey(lb.batchNo, lb.expDate)
      );
      if (alreadyByKey) continue;
      const liveQty = Math.round(Number(lb.stock) || 0);
      if (liveQty < 0) {
        unmatchedNegativeLiveDelta += liveQty;
        continue;
      }
      working.push({
        stored: {
          id: lb.id,
          batchNo: lb.batchNo,
          expDate: lb.expDate,
          systemStock: liveQty,
          systemStockAtCount: liveQty,
          physicalStock: '',
          physicalBesar: '',
          physicalKecil: ''
        },
        liveSystemStock: liveQty,
        baselineSystemAtCount: liveQty,
        isCounted: false,
        rawPhysical: liveQty,
        postCountDelta: 0,
        effectivePhysical: liveQty
      });
    }
  }

  // FEFO spillover pass: if any counted batch went negative after postCountDelta, clamp to 0
  // and spill the remaining deduction (plus any unmatched negative live batch delta) to earliest-ED batches.
  let negativeSpillover = Math.abs(unmatchedNegativeLiveDelta);
  for (const w of working) {
    if (w.effectivePhysical < 0) {
      negativeSpillover += Math.abs(w.effectivePhysical);
      w.effectivePhysical = 0;
    }
  }

  if (negativeSpillover > 0) {
    const fefoIndices = working
      .map((w, idx) => ({
        idx,
        expKey: w.stored.expDate && w.stored.expDate.trim() ? w.stored.expDate.trim() : '9999-12-31'
      }))
      .sort((a, b) => a.expKey.localeCompare(b.expKey))
      .map((x) => x.idx);

    for (const idx of fefoIndices) {
      if (negativeSpillover <= 0) break;
      const avail = working[idx].effectivePhysical;
      if (avail <= 0) continue;
      const take = Math.min(avail, negativeSpillover);
      working[idx].effectivePhysical = avail - take;
      negativeSpillover -= take;
    }
  }

  const entries: ReconciledOpnameBatchEntry[] = working.map((w) => {
    const effectivePostDelta = w.isCounted ? w.effectivePhysical - w.rawPhysical : 0;
    return {
      ...w.stored,
      systemStock: w.liveSystemStock,
      systemStockAtCount: w.baselineSystemAtCount,
      rawPhysical: w.rawPhysical,
      postCountDelta: effectivePostDelta,
      effectivePhysical: w.effectivePhysical,
      batchDifference: w.isCounted ? w.effectivePhysical - w.liveSystemStock : 0
    };
  });

  const liveSystemTotal = entries.reduce((sum, e) => sum + e.systemStock, 0) + unmatchedNegativeLiveDelta;
  const rawPhysicalTotal = entries.reduce((sum, e) => sum + e.rawPhysical, 0);
  const effectivePhysicalTotal = entries.reduce((sum, e) => sum + e.effectivePhysical, 0);
  const postCountTotalDelta = entries.reduce((sum, e) => sum + e.postCountDelta, 0);
  const hasPostCountAdjustment = entries.some((e) => e.physicalStock !== '' && e.postCountDelta !== 0);
  const totalDifference = effectivePhysicalTotal - liveSystemTotal;

  return {
    entries,
    liveSystemTotal,
    rawPhysicalTotal,
    effectivePhysicalTotal,
    postCountTotalDelta,
    hasPostCountAdjustment,
    totalDifference
  };
}

export interface OpnameReversalResult {
  changed: boolean;
  updatedMed: Medicine;
  prevStock: number;
  nextStock: number;
  /** Desired reversal delta (-item.difference) */
  targetReverseDelta: number;
  /** Actual applied stock delta (nextStock - prevStock, clamped at 0) */
  actualDelta: number;
  reversedBatchDetails: StockMutationBatchDetail[];
  primaryBatchNo: string;
  primaryExpDate: string;
}

/**
 * Reverses a previously posted Stock Opname item on a live Medicine (per-batch & FEFO-safe).
 * - If opname added +N (surplus), reversal subtracts N from matching batch(es) with FEFO spillover.
 * - If opname reduced -N (deficit), reversal restores +N to matching batch(es) (re-inserting batch if zeroed/removed).
 * Preserves all intervening sales/purchases that happened after the opname.
 */
export function reverseOpnameItemOnMedicine(
  med: Medicine,
  item: StockOpnameItemRecord
): OpnameReversalResult {
  const prevStock = Math.max(0, Math.round(Number(med.stock) || 0));
  const rawItemDiff = Math.round(Number(item.difference) || 0);
  const targetReverseDelta = -rawItemDiff;

  const opnameBatchesWithDiff = Array.isArray(item.batches)
    ? item.batches.filter((b) => Math.round(Number(b.difference) || 0) !== 0)
    : [];

  if (opnameBatchesWithDiff.length === 0 && targetReverseDelta === 0) {
    return {
      changed: false,
      updatedMed: med,
      prevStock,
      nextStock: prevStock,
      targetReverseDelta: 0,
      actualDelta: 0,
      reversedBatchDetails: [],
      primaryBatchNo: med.batchNo || '-',
      primaryExpDate: med.expDate || ''
    };
  }

  let workingBatches: MedicineBatch[] = getNormalizedBatches(med).map((b) => ({
    ...b,
    stock: Math.max(0, Math.round(Number(b.stock) || 0))
  }));

  const findMatchingBatchIndex = (batchNo?: string, expDate?: string): number => {
    const cleanNo = String(batchNo || '-').trim().toLowerCase();
    const cleanExp = String(expDate || '').trim();
    const exactIdx = workingBatches.findIndex(
      (wb) =>
        String(wb.batchNo || '-').trim().toLowerCase() === cleanNo &&
        String(wb.expDate || '').trim() === cleanExp
    );
    if (exactIdx !== -1) return exactIdx;
    if (cleanNo && cleanNo !== '-') {
      return workingBatches.findIndex(
        (wb) => String(wb.batchNo || '-').trim().toLowerCase() === cleanNo
      );
    }
    return -1;
  };

  const reversedBatchDetails: StockMutationBatchDetail[] = [];

  if (opnameBatchesWithDiff.length > 0) {
    let remainingDeductSpillover = 0;

    opnameBatchesWithDiff.forEach((ob, idx) => {
      const bDiff = Math.round(Number(ob.difference) || 0);
      const bReverse = -bDiff;
      const bNo = String(ob.batchNo || '-').trim() || '-';
      const eDate = String(ob.expDate || '').trim();

      reversedBatchDetails.push({
        batchNo: bNo,
        expDate: eDate,
        qty: Math.abs(bReverse)
      });

      const matchIdx = findMatchingBatchIndex(bNo, eDate);
      if (bReverse > 0) {
        if (matchIdx !== -1) {
          workingBatches[matchIdx].stock += bReverse;
        } else {
          workingBatches.push({
            id: `${med.id}-REV-${Date.now().toString().slice(-5)}-${idx + 1}`,
            batchNo: bNo,
            expDate: eDate,
            stock: bReverse
          });
        }
      } else if (bReverse < 0) {
        const toDeduct = Math.abs(bReverse);
        if (matchIdx !== -1) {
          const take = Math.min(workingBatches[matchIdx].stock, toDeduct);
          workingBatches[matchIdx].stock -= take;
          remainingDeductSpillover += toDeduct - take;
        } else {
          remainingDeductSpillover += toDeduct;
        }
      }
    });

    if (remainingDeductSpillover > 0) {
      workingBatches = applyDeltaAcrossBatchesFEFO(workingBatches, -remainingDeductSpillover);
    }
  } else {
    const bNo = String(item.batchNo || med.batchNo || '-').trim() || '-';
    const eDate = String(item.expDate || med.expDate || '').trim();
    reversedBatchDetails.push({
      batchNo: bNo,
      expDate: eDate,
      qty: Math.abs(targetReverseDelta)
    });

    if (targetReverseDelta > 0) {
      const matchIdx = findMatchingBatchIndex(bNo, eDate);
      if (matchIdx !== -1) {
        workingBatches[matchIdx].stock += targetReverseDelta;
      } else if (bNo !== '-' || eDate) {
        workingBatches.push({
          id: `${med.id}-REV-${Date.now().toString().slice(-5)}`,
          batchNo: bNo,
          expDate: eDate,
          stock: targetReverseDelta
        });
      } else {
        workingBatches = applyDeltaAcrossBatchesFEFO(workingBatches, targetReverseDelta);
      }
    } else {
      const matchIdx = findMatchingBatchIndex(bNo, eDate);
      let remaining = Math.abs(targetReverseDelta);
      if (matchIdx !== -1 && (bNo !== '-' || eDate)) {
        const take = Math.min(workingBatches[matchIdx].stock, remaining);
        workingBatches[matchIdx].stock -= take;
        remaining -= take;
      }
      if (remaining > 0) {
        workingBatches = applyDeltaAcrossBatchesFEFO(workingBatches, -remaining);
      }
    }
  }

  const resolved = resolvePrimaryBatchAndStock(workingBatches, med.batchNo, med.expDate, true);
  const actualDelta = resolved.stock - prevStock;
  const updatedMed: Medicine = {
    ...med,
    stock: resolved.stock,
    batchNo: resolved.batchNo,
    expDate: resolved.expDate,
    batches: resolved.batches
  };

  return {
    changed: actualDelta !== 0 || resolved.batchNo !== med.batchNo || resolved.expDate !== med.expDate,
    updatedMed,
    prevStock,
    nextStock: resolved.stock,
    targetReverseDelta,
    actualDelta,
    reversedBatchDetails:
      reversedBatchDetails.length > 0
        ? reversedBatchDetails
        : [{ batchNo: resolved.batchNo || '-', expDate: resolved.expDate || '', qty: Math.abs(actualDelta) }],
    primaryBatchNo: resolved.batchNo || '-',
    primaryExpDate: resolved.expDate || ''
  };
}
