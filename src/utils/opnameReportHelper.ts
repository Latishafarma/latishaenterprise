import {
  Medicine,
  StockMutation,
  StockOpnameItemRecord,
  StockOpnameRecord
} from '../types';
import { getDeletedIdsSet, getDeletedOpnameRefsSet } from './deletionRegistry';

export function normalizeOpnameRefKey(refNo?: string): string {
  return String(refNo || '').trim().toUpperCase();
}

export function normalizeOpnameDateToYMD(rawDate?: string): string {
  if (!rawDate) return '';
  const trimmed = String(rawDate).trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const dmyMatch = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  }
  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    const year = parsed.getFullYear();
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const day = String(parsed.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return trimmed.split(' ')[0].split('T')[0];
}

/**
 * Mengumpulkan seluruh nomor referensi Stok Opname yang sudah dihapus/dibatalkan,
 * baik dari registry penghapusan lokal (DELETED_OPNAME_REFS_KEY) maupun dari
 * mutasi pembalik `BATAL_OPNAME` pada Kartu Stok (aman lintas perangkat/Supabase).
 */
export function getCancelledOrDeletedOpnameRefsSet(
  stockMutations: StockMutation[] = []
): Set<string> {
  const refs = new Set<string>();
  getDeletedOpnameRefsSet().forEach((ref) => {
    const key = normalizeOpnameRefKey(ref);
    if (key) refs.add(key);
  });

  if (Array.isArray(stockMutations)) {
    stockMutations.forEach((m) => {
      if (m && m.type === 'BATAL_OPNAME') {
        const key = normalizeOpnameRefKey(m.refNo);
        if (key) refs.add(key);
      }
    });
  }

  return refs;
}

export function isOpnameRecordDeletedOrCancelled(
  rec: Pick<StockOpnameRecord, 'id' | 'refNo'> | null | undefined,
  stockMutations: StockMutation[] = [],
  precomputed?: {
    deletedIdsSet?: Set<string>;
    cancelledRefsSet?: Set<string>;
  }
): boolean {
  if (!rec) return true;
  const deletedIdsSet = precomputed?.deletedIdsSet ?? getDeletedIdsSet('opname_records');
  const cancelledRefsSet =
    precomputed?.cancelledRefsSet ?? getCancelledOrDeletedOpnameRefsSet(stockMutations);

  const cleanId = String(rec.id || '').trim();
  if (!cleanId || deletedIdsSet.has(cleanId)) return true;

  const refKey = normalizeOpnameRefKey(rec.refNo);
  if (refKey && cancelledRefsSet.has(refKey)) return true;

  return false;
}

/**
 * Membangun daftar riwayat Stok Opname aktif (non-hapus / non-batal) secara konsisten
 * untuk Laporan Keuangan, Laba Rugi, Riwayat Stok Opname, Cetak Laporan, dan Mode Mobile.
 *
 * Mutasi `STOK_OPNAME` historis tetap dipertahankan di Kartu Stok bersama `BATAL_OPNAME`
 * sebagai jejak audit, tetapi TIDAK PERNAH direkonstruksi kembali ke laporan hasil opname
 * maupun perhitungan laba rugi setelah riwayat opname dihapus/dibatalkan.
 */
export function buildUnifiedActiveOpnameRecords(params: {
  opnameRecords?: StockOpnameRecord[];
  stockMutations?: StockMutation[];
  medicines?: Medicine[];
  defaultBranchName?: string;
  includeUnapproved?: boolean;
}): StockOpnameRecord[] {
  const {
    opnameRecords = [],
    stockMutations = [],
    medicines = [],
    defaultBranchName = 'Apotek Latisha Farma',
    includeUnapproved = false
  } = params;

  const deletedIdsSet = getDeletedIdsSet('opname_records');
  const cancelledRefsSet = getCancelledOrDeletedOpnameRefsSet(stockMutations);
  const precomputed = { deletedIdsSet, cancelledRefsSet };

  const list: StockOpnameRecord[] = [];
  const existingRefKeys = new Set<string>();
  const seenIds = new Set<string>();

  (opnameRecords || []).forEach((rec) => {
    if (isOpnameRecordDeletedOrCancelled(rec, stockMutations, precomputed)) return;
    if (!includeUnapproved && rec.approvalStatus && rec.approvalStatus !== 'APPROVED') return;
    const cleanId = String(rec.id).trim();
    if (seenIds.has(cleanId)) return;
    seenIds.add(cleanId);

    const refKey = normalizeOpnameRefKey(rec.refNo);
    if (refKey) existingRefKeys.add(refKey);

    list.push({
      ...rec,
      date: normalizeOpnameDateToYMD(rec.date)
    });
  });

  // Rekonstruksi legacy STOK_OPNAME hanya untuk sesi yang belum ada di opnameRecords
  // dan TIDAK pernah dihapus / dibatalkan (`BATAL_OPNAME` atau deleted refs).
  const opnameMuts = (stockMutations || []).filter((m) => {
    if (!m || m.type !== 'STOK_OPNAME') return false;
    const refKey = normalizeOpnameRefKey(m.refNo);
    if (!refKey) return false;
    if (existingRefKeys.has(refKey)) return false;
    if (cancelledRefsSet.has(refKey)) return false;
    return true;
  });

  if (opnameMuts.length > 0) {
    const grouped = new Map<string, StockMutation[]>();
    opnameMuts.forEach((m) => {
      const cleanRef = String(m.refNo || '').trim();
      const rawDate = String(m.date || '').trim();
      const normalizedDate = normalizeOpnameDateToYMD(rawDate);
      const rawKey = `${rawDate}__${cleanRef}`;
      const normKey = `${normalizedDate}__${cleanRef}`;
      if (
        deletedIdsSet.has(`OPN-HIST-${rawKey}`) ||
        deletedIdsSet.has(`OPN-HIST-${normKey}`)
      ) {
        return;
      }
      if (!grouped.has(normKey)) grouped.set(normKey, []);
      grouped.get(normKey)!.push(m);
    });

    const medicineById = new Map<string, Medicine>();
    (medicines || []).forEach((med) => {
      if (med?.id) medicineById.set(med.id, med);
    });

    grouped.forEach((muts, key) => {
      const first = muts[0];
      const items: StockOpnameItemRecord[] = muts.map((m) => {
        const med = medicineById.get(m.medicineId);
        const hpp = m.hpp ?? med?.hpp ?? 0;
        const sellPrice = med?.sellPrice ?? 0;
        const diff = m.inQty > 0 ? m.inQty : -m.outQty;
        const sysStock = m.balance - diff;
        return {
          medicineId: m.medicineId,
          medicineName: m.medicineName,
          unit: med?.unit || 'Unit',
          hpp,
          sellPrice,
          systemStock: sysStock,
          physicalStock: m.balance,
          difference: diff,
          nominalDiffHpp: diff * hpp,
          nominalDiffSell: diff * sellPrice,
          reason: m.ket
        };
      });

      const surplusItems = items.filter((i) => i.difference > 0);
      const deficitItems = items.filter((i) => i.difference < 0);
      const totalSurplusNominal = surplusItems.reduce((acc, i) => acc + i.nominalDiffHpp, 0);
      const totalDeficitNominal = deficitItems.reduce(
        (acc, i) => acc + Math.abs(i.nominalDiffHpp),
        0
      );

      list.push({
        id: `OPN-HIST-${key}`,
        refNo: first.refNo,
        date: normalizeOpnameDateToYMD(first.date),
        time: first.time,
        petugas: first.petugas,
        branchId: first.branchId,
        branchName: defaultBranchName,
        totalItemsCounted: items.length,
        matchCount: items.filter((i) => i.difference === 0).length,
        surplusCount: surplusItems.length,
        deficitCount: deficitItems.length,
        totalSurplusNominal,
        totalDeficitNominal,
        netNominalDiff: totalSurplusNominal - totalDeficitNominal,
        notes: 'Rekonsiliasi Kartu Stok Opname',
        items
      });
    });
  }

  return list.sort((a, b) =>
    `${b.date || ''} ${b.time || ''}`.localeCompare(`${a.date || ''} ${a.time || ''}`)
  );
}
