import {
  Medicine,
  MedicineBatch,
  StockOpnameApprovalStatus,
  StockOpnameBatchRecord,
  StockOpnameItemRecord,
  StockOpnameRecord
} from '../types';
import { getNormalizedBatches } from './batchHelper';
import { applyDeltaAcrossBatchesFEFO } from './opnameReconciliation';

export interface HppAnomaly {
  severity: 'error' | 'warning';
  code: 'ZERO_HPP' | 'SWAP_UNIT' | 'HPP_GE_SELL_PRICE' | 'DEVIATION_HIGH';
  message: string;
}

export interface ReconciledBatchResult {
  id?: string;
  batchNo: string;
  expDate: string;
  submittedSystemStock: number;
  liveSystemStockNow: number;
  verifiedPhysicalStock: number;
  postSubmitDelta: number;
  effectiveFinalStock: number;
  pureDifference: number;
  isNewPostSubmitBatch?: boolean;
}

export interface ReconciledPendingItemResult {
  submittedSystemStock: number;
  liveSystemStockNow: number;
  postSubmitDelta: number;
  verifiedPhysicalStock: number;
  pureDifference: number;
  effectiveFinalStock: number;
  effectiveBatches: ReconciledBatchResult[];
  newPostSubmitBatchesCount: number;
  newPostSubmitBatchesQty: number;
  submittedHppKecil: number;
  submittedHppBesar: number;
  liveHppKecilNow: number;
  liveHppBesarNow: number;
  liveHppChangedSinceSubmit: boolean;
  proposedHppKecil: number;
  proposedHppBesar: number;
  hppWillChangeMaster: boolean;
  estimatedSellPrice: number;
  anomalies: HppAnomaly[];
}

export function isOpnameRecordApproved(
  rec?: Pick<StockOpnameRecord, 'approvalStatus'> | null
): boolean {
  if (!rec) return false;
  return !rec.approvalStatus || rec.approvalStatus === 'APPROVED';
}

export function isOpnameRecordPending(
  rec?: Pick<StockOpnameRecord, 'approvalStatus'> | null
): boolean {
  return rec?.approvalStatus === 'PENDING_VERIFICATION';
}

export function isOpnameRecordRejected(
  rec?: Pick<StockOpnameRecord, 'approvalStatus'> | null
): boolean {
  return rec?.approvalStatus === 'REJECTED';
}

export function getMedicineMasterHppBesar(med?: Medicine | null): number {
  if (!med) return 0;
  const ratio = Math.max(1, Number(med.rasioKonversi) || 1);
  if (Number(med.hnaBesar) > 0) {
    return Math.round(Number(med.hnaBesar) * 1.11);
  }
  return Math.round((Number(med.hpp) || 0) * ratio);
}

export function estimateSellPriceFromHppBesar(
  med: Medicine | undefined,
  targetHppBesar: number
): number {
  if (!med) return 0;
  const ratio = Math.max(1, Number(med.rasioKonversi) || 1);
  const oldHppBesar = getMedicineMasterHppBesar(med);
  const oldHppKecil = Math.round(oldHppBesar / ratio);
  const newHppKecil = Math.round(Math.max(0, Math.round(targetHppBesar)) / ratio);
  if (newHppKecil <= 0) return Math.max(0, Number(med.sellPrice) || 0);

  let markup = typeof med.markupReguler === 'number' && !isNaN(med.markupReguler)
    ? med.markupReguler
    : 25;
  if (markup === 0 && oldHppKecil > 0 && (Number(med.sellPrice) || 0) > oldHppKecil * 1.02) {
    markup = Math.round((((Number(med.sellPrice) || 0) - oldHppKecil) / oldHppKecil) * 1000) / 10;
  } else if (med.markupReguler === undefined && oldHppKecil > 0 && (Number(med.sellPrice) || 0) > 0) {
    markup = Math.round((((Number(med.sellPrice) || 0) - oldHppKecil) / oldHppKecil) * 1000) / 10;
  }
  return Math.max(0, Math.round(newHppKecil * (1 + markup / 100)));
}

export function detectHppAnomalies(params: {
  currentHppBesar: number;
  currentHppKecil: number;
  proposedHppBesar: number;
  proposedHppKecil: number;
  currentSellPrice: number;
  ratio: number;
}): HppAnomaly[] {
  const anomalies: HppAnomaly[] = [];
  const currB = Math.max(0, Math.round(Number(params.currentHppBesar) || 0));
  const currK = Math.max(0, Math.round(Number(params.currentHppKecil) || 0));
  const propB = Math.max(0, Math.round(Number(params.proposedHppBesar) || 0));
  const propK = Math.max(0, Math.round(Number(params.proposedHppKecil) || 0));
  const sellP = Math.max(0, Math.round(Number(params.currentSellPrice) || 0));
  const ratio = Math.max(1, Number(params.ratio) || 1);

  if (propB <= 0 || propK <= 0) {
    anomalies.push({
      severity: 'error',
      code: 'ZERO_HPP',
      message: 'HPP bernilai Rp 0 — wajib diperiksa sebelum disetujui'
    });
    return anomalies;
  }

  // Detect probable Unit Besar vs Unit Kecil swap
  if (ratio >= 2 && currB > 0 && currK > 0) {
    if (propK >= currB * 0.85 && propK > currK * 1.5) {
      anomalies.push({
        severity: 'error',
        code: 'SWAP_UNIT',
        message: `Diduga tertukar satuan! HPP Kecil (Rp ${propK.toLocaleString('id-ID')}) mendekati/melebihi HPP Besar sebelumnya (Rp ${currB.toLocaleString('id-ID')})`
      });
    } else if (propB <= currK * 1.25 && propB < currB * 0.5) {
      anomalies.push({
        severity: 'error',
        code: 'SWAP_UNIT',
        message: `Diduga tertukar satuan! HPP Besar (Rp ${propB.toLocaleString('id-ID')}) terlalu kecil mendekati HPP Kecil sebelumnya (Rp ${currK.toLocaleString('id-ID')})`
      });
    }
  }

  // Deviation > 25% from master HPP Besar
  if (currB > 0 && propB !== currB) {
    const deltaPct = ((propB - currB) / currB) * 100;
    if (Math.abs(deltaPct) > 25) {
      const sign = deltaPct > 0 ? '+' : '';
      anomalies.push({
        severity: Math.abs(deltaPct) >= 80 ? 'error' : 'warning',
        code: 'DEVIATION_HIGH',
        message: `HPP berubah drastis (${sign}${Math.round(deltaPct)}% dari HPP Master Rp ${currB.toLocaleString('id-ID')})`
      });
    }
  }

  // Proposed HPP Kecil >= current Sell Price
  if (sellP > 0 && propK >= sellP && propK !== currK) {
    anomalies.push({
      severity: 'warning',
      code: 'HPP_GE_SELL_PRICE',
      message: `HPP Kecil (Rp ${propK.toLocaleString('id-ID')}) ≥ Harga Jual saat ini (Rp ${sellP.toLocaleString('id-ID')}). Harga jual akan ikut naik sesuai markup.`
    });
  }

  return anomalies;
}

/**
 * Merekonsiliasi item stok opname yang berstatus PENDING_VERIFICATION (diajukan pada T1)
 * terhadap stok & HPP LIVE Master Obat saat APJ/Owner memverifikasi pada T2.
 *
 * - Semua transaksi PENJUALAN (-qty) dan PEMBELIAN (+qty) antara T1 dan T2 tetap terhitung otomatis.
 * - Batch baru yang masuk dari Faktur Pembelian setelah T1 dipertahankan utuh (tidak terhapus).
 * - Selisih murni opname = verifiedPhysical - submittedSystemStock.
 * - Stok Akhir Efektif = verifiedPhysical + (liveSystemStockNow - submittedSystemStock).
 */
export function reconcilePendingItemAgainstLiveMedicine(
  item: StockOpnameItemRecord,
  liveMed: Medicine | undefined,
  overrides?: {
    physicalStock?: number;
    hppBesar?: number;
    hppKecil?: number;
    batches?: StockOpnameBatchRecord[];
  }
): ReconciledPendingItemResult {
  const ratio = Math.max(1, Number(liveMed?.rasioKonversi) || 1);
  // PENTING: Pertahankan nilai negatif (signed) pada stok sistem T1 & T2 agar penjualan live
  // saat stok sistem 0 / minus (mis. 0 → -20) tidak terpotong menjadi 0 oleh Math.max(0, ...).
  const submittedSystemStock = Math.round(Number(item.submittedSystemStock ?? item.systemStock ?? 0));
  const liveSystemStockNow = liveMed
    ? Math.round(Number(liveMed.stock) || 0)
    : submittedSystemStock;
  const postSubmitDelta = liveSystemStockNow - submittedSystemStock;

  const submittedHppKecil = Math.max(0, Math.round(Number(item.submittedHpp ?? liveMed?.hpp ?? item.hpp ?? 0)));
  const submittedHppBesar = Math.max(
    0,
    Math.round(Number(item.submittedHppBesar ?? Math.round(submittedHppKecil * ratio)))
  );

  const liveHppKecilNow = liveMed ? Math.max(0, Math.round(Number(liveMed.hpp) || 0)) : submittedHppKecil;
  const liveHppBesarNow = liveMed ? getMedicineMasterHppBesar(liveMed) : submittedHppBesar;
  const liveHppChangedSinceSubmit = Math.abs(liveHppBesarNow - submittedHppBesar) >= 1;

  const proposedHppBesar =
    overrides?.hppBesar !== undefined
      ? Math.max(0, Math.round(overrides.hppBesar))
      : item.hppBesar !== undefined
      ? Math.max(0, Math.round(item.hppBesar))
      : Math.max(0, Math.round((Number(item.hpp) || 0) * ratio));

  const proposedHppKecil =
    overrides?.hppKecil !== undefined
      ? Math.max(0, Math.round(overrides.hppKecil))
      : Math.round(proposedHppBesar / ratio);

  const hppWillChangeMaster = Math.abs(proposedHppBesar - liveHppBesarNow) >= 1;

  const sourceBatches = overrides?.batches ?? item.batches;
  const effectiveBatches: ReconciledBatchResult[] = [];
  let verifiedPhysicalStock = 0;
  let effectiveFinalStock = 0;
  let newPostSubmitBatchesCount = 0;
  let newPostSubmitBatchesQty = 0;

  if (Array.isArray(sourceBatches) && sourceBatches.length > 0) {
    const liveBatches: MedicineBatch[] = liveMed ? getNormalizedBatches(liveMed, true) : [];

    const matchedLiveIndices = new Set<number>();
    let totalAppliedBatchPostDelta = 0;
    let negativeSpillover = 0;

    sourceBatches.forEach((sb) => {
      const subSys = Math.round(Number(sb.submittedSystemStock ?? sb.systemStock ?? 0));
      const verPhys = Math.max(0, Math.round(Number(sb.physicalStock ?? 0)));
      const sbNoLow = String(sb.batchNo || '').trim().toLowerCase();
      const sbExp = String(sb.expDate || '').trim();

      // Find matching live batch (by id, then exact batchNo+expDate, then batchNo)
      let matchIdx = -1;
      if (sb.id) {
        matchIdx = liveBatches.findIndex((lb, idx) => !matchedLiveIndices.has(idx) && lb.id === sb.id);
      }
      if (matchIdx < 0) {
        matchIdx = liveBatches.findIndex(
          (lb, idx) =>
            !matchedLiveIndices.has(idx) &&
            String(lb.batchNo || '').trim().toLowerCase() === sbNoLow &&
            String(lb.expDate || '').trim() === sbExp
        );
      }
      if (matchIdx < 0 && sbNoLow && sbNoLow !== '-') {
        matchIdx = liveBatches.findIndex(
          (lb, idx) =>
            !matchedLiveIndices.has(idx) &&
            String(lb.batchNo || '').trim().toLowerCase() === sbNoLow
        );
      }

      let liveBStock = 0;
      let batchPostDelta = 0;
      let matchedId = sb.id;

      if (matchIdx >= 0) {
        matchedLiveIndices.add(matchIdx);
        const lb = liveBatches[matchIdx];
        matchedId = lb.id || sb.id;
        liveBStock = Math.round(Number(lb.stock) || 0);
        batchPostDelta = liveBStock - subSys;
      } else if (subSys !== 0 && liveMed) {
        // Existed at T1, now sold out & pruned from liveBatches between T1 and T2
        liveBStock = 0;
        batchPostDelta = 0 - subSys;
      } else {
        // Newly discovered physical batch added during opname
        liveBStock = 0;
        batchPostDelta = 0;
      }

      totalAppliedBatchPostDelta += batchPostDelta;

      const rawEff = verPhys + batchPostDelta;
      let effFinal = rawEff;
      if (rawEff < 0) {
        negativeSpillover += Math.abs(rawEff);
        effFinal = 0;
      }
      verifiedPhysicalStock += verPhys;

      effectiveBatches.push({
        id: matchedId,
        batchNo: (sb.batchNo || '').trim() || '-',
        expDate: (sb.expDate || '').trim(),
        submittedSystemStock: subSys,
        liveSystemStockNow: liveBStock,
        verifiedPhysicalStock: verPhys,
        postSubmitDelta: batchPostDelta,
        effectiveFinalStock: effFinal,
        pureDifference: verPhys - subSys
      });
    });

    // Preserve any NEW batches added by Purchase Invoices (Pembelian) AFTER T1!
    liveBatches.forEach((lb, idx) => {
      if (matchedLiveIndices.has(idx)) return;
      const lbStock = Math.round(Number(lb.stock) || 0);
      if (lbStock <= 0) return;
      newPostSubmitBatchesCount += 1;
      newPostSubmitBatchesQty += lbStock;
      totalAppliedBatchPostDelta += lbStock;
      effectiveBatches.push({
        id: lb.id,
        batchNo: (lb.batchNo || '').trim() || '-',
        expDate: (lb.expDate || '').trim(),
        submittedSystemStock: 0,
        liveSystemStockNow: lbStock,
        verifiedPhysicalStock: 0,
        postSubmitDelta: lbStock,
        effectiveFinalStock: lbStock,
        pureDifference: 0,
        isNewPostSubmitBatch: true
      });
    });

    // Rekonsiliasi sisa delta item-level (termasuk spillover batch habis & penjualan live pada batch minus/berbeda) secara FEFO:
    // Current sum = verifiedPhysicalStock + totalAppliedBatchPostDelta + negativeSpillover
    // Target sum  = verifiedPhysicalStock + postSubmitDelta
    const residualItemDelta = postSubmitDelta - totalAppliedBatchPostDelta - negativeSpillover;
    if (residualItemDelta !== 0 && effectiveBatches.length > 0) {
      const fefoAdjusted = applyDeltaAcrossBatchesFEFO(
        effectiveBatches.map((b) => ({
          expDate: b.expDate,
          stock: b.effectiveFinalStock
        })),
        residualItemDelta
      );
      effectiveBatches.forEach((b, idx) => {
        b.effectiveFinalStock = fefoAdjusted[idx].stock;
        b.postSubmitDelta = b.isNewPostSubmitBatch
          ? b.effectiveFinalStock
          : b.effectiveFinalStock - b.verifiedPhysicalStock;
      });
    }

    effectiveFinalStock = effectiveBatches.reduce((sum, b) => sum + b.effectiveFinalStock, 0);
  } else {
    verifiedPhysicalStock = Math.max(
      0,
      Math.round(Number(overrides?.physicalStock ?? item.physicalStock ?? 0))
    );
    effectiveFinalStock = Math.max(0, verifiedPhysicalStock + postSubmitDelta);
  }

  const pureDifference = verifiedPhysicalStock - submittedSystemStock;
  const estimatedSellPrice = hppWillChangeMaster
    ? estimateSellPriceFromHppBesar(liveMed, proposedHppBesar)
    : Math.max(0, Math.round(Number(liveMed?.sellPrice ?? item.sellPrice ?? 0)));

  const anomalies = detectHppAnomalies({
    currentHppBesar: liveHppBesarNow,
    currentHppKecil: liveHppKecilNow,
    proposedHppBesar,
    proposedHppKecil,
    currentSellPrice: Math.max(0, Math.round(Number(liveMed?.sellPrice ?? item.sellPrice ?? 0))),
    ratio
  });

  return {
    submittedSystemStock,
    liveSystemStockNow,
    postSubmitDelta,
    verifiedPhysicalStock,
    pureDifference,
    effectiveFinalStock,
    effectiveBatches,
    newPostSubmitBatchesCount,
    newPostSubmitBatchesQty,
    submittedHppKecil,
    submittedHppBesar,
    liveHppKecilNow,
    liveHppBesarNow,
    liveHppChangedSinceSubmit,
    proposedHppKecil,
    proposedHppBesar,
    hppWillChangeMaster,
    estimatedSellPrice,
    anomalies
  };
}

// =========================================================================
// Zero-Migration Supabase Notes Metadata Codec for Verification Workflow
// =========================================================================
const META_PREFIX = '__OPN_META__';
const META_SUFFIX = '__END_META__';

interface OpnameVerificationNotesMeta {
  s?: StockOpnameApprovalStatus;
  subAt?: string;
  subBy?: string;
  vBy?: string;
  vAt?: string;
  rej?: string;
}

export function stripOpnameInternalMeta(rawNotes?: string): string {
  const str = String(rawNotes || '');
  const idx = str.indexOf(META_PREFIX);
  if (idx < 0) return str.trim();
  const endIdx = str.indexOf(META_SUFFIX, idx + META_PREFIX.length);
  const cleaned =
    endIdx >= 0
      ? `${str.slice(0, idx)} ${str.slice(endIdx + META_SUFFIX.length)}`
      : str.slice(0, idx);
  return cleaned.replace(/\s+/g, ' ').trim();
}

export function encodeOpnameVerificationMetaIntoNotes(
  baseNotes: string,
  rec: Pick<
    StockOpnameRecord,
    'approvalStatus' | 'submittedAtIso' | 'submittedBy' | 'verifiedBy' | 'verifiedAt' | 'rejectionReason'
  >
): string {
  const cleanNotes = stripOpnameInternalMeta(baseNotes);
  const hasMeta =
    Boolean(rec.approvalStatus && rec.approvalStatus !== 'APPROVED') ||
    Boolean(rec.verifiedBy) ||
    Boolean(rec.verifiedAt) ||
    Boolean(rec.rejectionReason) ||
    Boolean(rec.submittedAtIso);

  if (!hasMeta) return cleanNotes;

  const meta: OpnameVerificationNotesMeta = {};
  if (rec.approvalStatus) meta.s = rec.approvalStatus;
  if (rec.submittedAtIso) meta.subAt = rec.submittedAtIso;
  if (rec.submittedBy) meta.subBy = rec.submittedBy;
  if (rec.verifiedBy) meta.vBy = rec.verifiedBy;
  if (rec.verifiedAt) meta.vAt = rec.verifiedAt;
  if (rec.rejectionReason) meta.rej = rec.rejectionReason;

  return `${cleanNotes} ${META_PREFIX}${JSON.stringify(meta)}${META_SUFFIX}`.trim();
}

export function decodeOpnameVerificationMetaFromNotes(rawNotes?: string): {
  cleanNotes: string;
  approvalStatus?: StockOpnameApprovalStatus;
  submittedAtIso?: string;
  submittedBy?: string;
  verifiedBy?: string;
  verifiedAt?: string;
  rejectionReason?: string;
} {
  const str = String(rawNotes || '');
  const idx = str.indexOf(META_PREFIX);
  if (idx < 0) {
    return { cleanNotes: str.trim() };
  }
  const endIdx = str.indexOf(META_SUFFIX, idx + META_PREFIX.length);
  const jsonStr =
    endIdx >= 0
      ? str.slice(idx + META_PREFIX.length, endIdx)
      : str.slice(idx + META_PREFIX.length);
  const cleanNotes = stripOpnameInternalMeta(str);

  try {
    const parsed = JSON.parse(jsonStr) as OpnameVerificationNotesMeta;
    const validStatus: StockOpnameApprovalStatus | undefined =
      parsed.s === 'PENDING_VERIFICATION' || parsed.s === 'REJECTED' || parsed.s === 'APPROVED'
        ? parsed.s
        : undefined;
    return {
      cleanNotes,
      approvalStatus: validStatus,
      submittedAtIso: parsed.subAt,
      submittedBy: parsed.subBy,
      verifiedBy: parsed.vBy,
      verifiedAt: parsed.vAt,
      rejectionReason: parsed.rej
    };
  } catch {
    return { cleanNotes };
  }
}

/**
 * Status terminal berarti dokumen SO sudah memiliki keputusan final APJ/Owner
 * (`APPROVED` atau `REJECTED`, termasuk arsip legacy tanpa metadata status).
 * Status terminal TIDAK BOLEH PERNAH diturunkan kembali menjadi `PENDING_VERIFICATION`.
 */
export function isTerminalOpnameRecord(
  rec: Pick<StockOpnameRecord, 'approvalStatus'> | null | undefined
): boolean {
  if (!rec) return false;
  return !isOpnameRecordPending(rec);
}

/**
 * Resolusi monotonik antar dua salinan dokumen Stok Opname dengan ID yang sama.
 * Menjamin status `APPROVED` / `REJECTED` tidak pernah tertimpa balik menjadi
 * `PENDING_VERIFICATION` oleh cache lokal / `pendingSyncSet` / event Realtime / tab lama.
 */
export function resolveAuthoritativeOpnameRecord(
  existing: StockOpnameRecord | undefined,
  incoming: StockOpnameRecord
): StockOpnameRecord {
  if (!existing) return incoming;

  const existingPending = isOpnameRecordPending(existing);
  const incomingPending = isOpnameRecordPending(incoming);

  // Guard utama anti-regresi: keputusan final APJ tidak boleh pernah mundur ke PENDING_VERIFICATION
  if (!existingPending && incomingPending) {
    return existing;
  }
  if (existingPending && !incomingPending) {
    return incoming;
  }

  // Keduanya terminal (APPROVED / REJECTED)
  if (!existingPending && !incomingPending) {
    const existingApproved = isOpnameRecordApproved(existing);
    const incomingApproved = isOpnameRecordApproved(incoming);
    if (existingApproved && !incomingApproved) {
      return existing;
    }
    if (!existingApproved && incomingApproved) {
      return incoming;
    }
    const existingHasVerifMeta = Boolean(existing.verifiedBy || existing.verifiedAt);
    const incomingHasVerifMeta = Boolean(incoming.verifiedBy || incoming.verifiedAt);
    if (existingHasVerifMeta && !incomingHasVerifMeta) {
      return existing;
    }
    return incoming;
  }

  // Keduanya masih PENDING_VERIFICATION: pertahankan yang lebih baru
  const existingSub = String(existing.submittedAtIso || '');
  const incomingSub = String(incoming.submittedAtIso || '');
  if (existingSub && incomingSub && existingSub > incomingSub) {
    return existing;
  }
  return incoming;
}

/**
 * Menentukan apakah record lokal yang masih tercatat di `pendingSyncSet`
 * harus DILEWATI saat upload ke Supabase (dan langsung dihapus dari antrean pending sync)
 * agar tidak menimpa status `APPROVED` / `REJECTED` di cloud atau meng-upsert ulang
 * ajuan `PENDING_VERIFICATION` yang sebenarnya sudah mendarat di Supabase.
 */
export function shouldSkipLocalOpnameUpload(
  localRec: StockOpnameRecord,
  remoteRec: StockOpnameRecord | undefined
): boolean {
  if (!remoteRec) return false;

  const localPending = isOpnameRecordPending(localRec);
  const remotePending = isOpnameRecordPending(remoteRec);

  // Jika lokal masih PENDING_VERIFICATION dan di Supabase sudah ada (baik sudah APPROVED/REJECTED
  // maupun sudah tercatat sebagai PENDING_VERIFICATION), JANGAN pernah upsert ulang!
  if (localPending) {
    return true;
  }

  // Jika lokal sudah terminal (APPROVED/REJECTED) dan remote juga sudah terminal dengan status sama
  // dan metadata verifikasi sudah lengkap, tidak perlu upload ulang.
  if (!remotePending && localRec.approvalStatus === remoteRec.approvalStatus) {
    const remoteHasVerif = Boolean(remoteRec.verifiedBy || remoteRec.verifiedAt);
    const localHasVerif = Boolean(localRec.verifiedBy || localRec.verifiedAt);
    if (remoteHasVerif || !localHasVerif) {
      return true;
    }
  }

  return false;
}

/**
 * Menggabungkan dua daftar `StockOpnameRecord` secara monotonik tanpa pernah
 * menurunkan status `APPROVED`/`REJECTED` kembali menjadi `PENDING_VERIFICATION`.
 */
export function mergeOpnameRecordsMonotonic(
  baseRecords: StockOpnameRecord[],
  incomingRecords: StockOpnameRecord[]
): StockOpnameRecord[] {
  const map = new Map<string, StockOpnameRecord>();
  (baseRecords || []).forEach((rec) => {
    const cleanId = String(rec?.id || '').trim();
    if (!cleanId) return;
    const prev = map.get(cleanId);
    map.set(cleanId, resolveAuthoritativeOpnameRecord(prev, rec));
  });
  (incomingRecords || []).forEach((rec) => {
    const cleanId = String(rec?.id || '').trim();
    if (!cleanId) return;
    const prev = map.get(cleanId);
    map.set(cleanId, resolveAuthoritativeOpnameRecord(prev, rec));
  });
  return Array.from(map.values()).sort((a, b) =>
    `${b.date || ''} ${b.time || ''}`.localeCompare(`${a.date || ''} ${a.time || ''}`)
  );
}

export interface PendingOpnameMedicineInfo {
  recordId: string;
  refNo: string;
  petugas: string;
  date: string;
  time: string;
  physicalStock: number;
}

/**
 * Membangun peta `medicineId -> info ajuan PENDING_VERIFICATION aktif` sehingga
 * petugas (Desktop & Mobile) langsung melihat obat yang sudah di-SO & sedang
 * menunggu verifikasi APJ, dan tidak melakukan SO ganda pada obat yang sama.
 */
export function buildPendingOpnameMedicineMap(
  opnameRecords: StockOpnameRecord[] = [],
  options?: {
    deletedIdsSet?: Set<string>;
    cancelledRefsSet?: Set<string>;
  }
): Record<string, PendingOpnameMedicineInfo> {
  const map: Record<string, PendingOpnameMedicineInfo> = {};
  const deletedIdsSet = options?.deletedIdsSet;
  const cancelledRefsSet = options?.cancelledRefsSet;

  (opnameRecords || []).forEach((rec) => {
    if (!rec?.id || !isOpnameRecordPending(rec)) return;
    const cleanId = String(rec.id).trim();
    if (deletedIdsSet?.has(cleanId)) return;
    const refKey = String(rec.refNo || '').trim().toUpperCase();
    if (refKey && cancelledRefsSet?.has(refKey)) return;

    const stamp = `${rec.date || ''} ${rec.time || ''}`;
    (rec.items || []).forEach((it) => {
      if (!it?.medicineId) return;
      const existing = map[it.medicineId];
      const existingStamp = existing ? `${existing.date} ${existing.time}` : '';
      if (!existing || stamp >= existingStamp) {
        map[it.medicineId] = {
          recordId: cleanId,
          refNo: rec.refNo || cleanId,
          petugas: rec.petugas || '-',
          date: rec.date || '',
          time: rec.time || '',
          physicalStock: Math.max(0, Math.round(Number(it.physicalStock) || 0))
        };
      }
    });
  });

  return map;
}

