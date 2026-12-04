import { PatientQueue } from '../types';

export type QueueTombstoneMap = Record<string, string>;

const QUEUE_TOMBSTONE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 hari

const STATUS_PROGRESSION_RANK: Record<string, number> = {
  Menunggu: 1,
  Diperiksa: 2,
  Farmasi: 3,
  Selesai: 4,
  Batal: 4
};

const normalizeText = (val?: string): string =>
  String(val || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const normalizeRm = (val?: string): string => {
  const clean = normalizeText(val);
  return clean && clean !== '-' ? clean : '';
};

const normalizeName = (val?: string): string =>
  normalizeText(val)
    .replace(/^(tn\.?|ny\.?|nn\.?|an\.?|sdr\.?|sdri\.?|bpk\.?|ibu|dr\.?)\s+/i, '')
    .trim();

/**
 * Menghasilkan kunci deterministik per kunjungan antrean:
 * `${checkinDate || 'legacy'}::${nomor}::${rmId || name}`
 */
export function getQueueItemKey(
  item: Pick<PatientQueue, 'nomor' | 'rmId' | 'name' | 'checkinDate'>
): string {
  const datePart = String(item.checkinDate || 'legacy').trim() || 'legacy';
  const nomorPart = normalizeText(item.nomor) || 'no-num';
  const rmPart = normalizeRm(item.rmId);
  const namePart = normalizeName(item.name);
  const identityPart = rmPart || `name:${namePart || 'unknown'}`;
  return `${datePart}::${nomorPart}::${identityPart}`;
}

/**
 * Menghasilkan daftar kunci tombstone saat sebuah antrean diselesaikan/dikeluarkan.
 * - Kunci primer: spesifik kunjungan (tanggal + nomor + identitas pasien)
 * - Kunci sekunder nama: mengantisipasi kasus nomor RM berubah / belum lengkap di salah satu perangkat
 * - Kunci legacy: hanya akan mencocokkan entri antrean lama yang tidak memiliki `checkedInAtIso`
 */
export function buildQueueTombstoneKeys(
  item: Pick<PatientQueue, 'nomor' | 'rmId' | 'name' | 'checkinDate' | 'checkedInAtIso'>
): string[] {
  const keys = new Set<string>();
  const datePart = String(item.checkinDate || 'legacy').trim() || 'legacy';
  const nomorPart = normalizeText(item.nomor);
  const rmPart = normalizeRm(item.rmId);
  const namePart = normalizeName(item.name);

  keys.add(getQueueItemKey(item));

  if (nomorPart && namePart) {
    keys.add(`${datePart}::${nomorPart}::name:${namePart}`);
    keys.add(`legacy::${nomorPart}::name:${namePart}`);
  }
  if (nomorPart && rmPart) {
    keys.add(`${datePart}::${nomorPart}::${rmPart}`);
    keys.add(`legacy::${nomorPart}::${rmPart}`);
  }
  if (!item.checkedInAtIso) {
    if (rmPart) keys.add(`legacy-rm::${rmPart}`);
    if (namePart) keys.add(`legacy-name::${namePart}`);
  }

  return Array.from(keys);
}

/**
 * Menghapus entri tombstone yang sudah melewati masa simpan (7 hari)
 * agar ukuran payload JSON di cloud tetap ringan.
 */
export function pruneExpiredQueueTombstones(
  tombstones?: QueueTombstoneMap | null,
  nowMs: number = Date.now()
): QueueTombstoneMap {
  if (!tombstones || typeof tombstones !== 'object') return {};
  const cleaned: QueueTombstoneMap = {};
  for (const [key, ts] of Object.entries(tombstones)) {
    if (!key || typeof ts !== 'string' || !ts.trim()) continue;
    const parsedMs = Date.parse(ts);
    if (!Number.isFinite(parsedMs)) continue;
    if (nowMs - parsedMs <= QUEUE_TOMBSTONE_TTL_MS) {
      cleaned[key] = ts;
    }
  }
  return cleaned;
}

/**
 * Menggabungkan dua peta tombstone dengan mengambil timestamp terbaru untuk setiap kunci.
 */
export function mergeQueueTombstones(
  localTombstones?: QueueTombstoneMap | null,
  remoteTombstones?: QueueTombstoneMap | null,
  nowMs: number = Date.now()
): QueueTombstoneMap {
  const merged: QueueTombstoneMap = pruneExpiredQueueTombstones(localTombstones, nowMs);
  const cleanRemote = pruneExpiredQueueTombstones(remoteTombstones, nowMs);
  for (const [key, ts] of Object.entries(cleanRemote)) {
    if (!merged[key] || ts > merged[key]) {
      merged[key] = ts;
    }
  }
  return merged;
}

/**
 * Menambahkan satu atau beberapa item antrean yang sudah selesai/dikeluarkan ke peta tombstone.
 */
export function recordQueueTombstones(
  existing: QueueTombstoneMap | null | undefined,
  removedItems: Pick<PatientQueue, 'nomor' | 'rmId' | 'name' | 'checkinDate' | 'checkedInAtIso'>[],
  timestampIso: string = new Date().toISOString()
): QueueTombstoneMap {
  const next = pruneExpiredQueueTombstones(existing);
  for (const item of removedItems) {
    const keys = buildQueueTombstoneKeys(item);
    for (const key of keys) {
      if (!next[key] || timestampIso > next[key]) {
        next[key] = timestampIso;
      }
    }
  }
  return next;
}

/**
 * Mengecek apakah sebuah item antrean sudah ditandai selesai/dihapus di tombstone.
 * Jika pasien check-in ulang di waktu yang lebih baru (`checkedInAtIso > tombstoneTs`),
 * maka kunjungan baru tersebut TIDAK akan diblokir.
 */
export function isQueueItemTombstoned(
  item: Pick<PatientQueue, 'nomor' | 'rmId' | 'name' | 'checkinDate' | 'checkedInAtIso'>,
  tombstones?: QueueTombstoneMap | null
): boolean {
  if (!tombstones || typeof tombstones !== 'object') return false;
  const itemCheckedInIso = typeof item.checkedInAtIso === 'string' ? item.checkedInAtIso.trim() : '';

  const candidateKeys: string[] = [getQueueItemKey(item)];
  const datePart = String(item.checkinDate || 'legacy').trim() || 'legacy';
  const nomorPart = normalizeText(item.nomor);
  const rmPart = normalizeRm(item.rmId);
  const namePart = normalizeName(item.name);

  if (nomorPart && rmPart) {
    candidateKeys.push(`${datePart}::${nomorPart}::${rmPart}`);
    candidateKeys.push(`legacy::${nomorPart}::${rmPart}`);
  }
  if (nomorPart && namePart) {
    candidateKeys.push(`${datePart}::${nomorPart}::name:${namePart}`);
    candidateKeys.push(`legacy::${nomorPart}::name:${namePart}`);
  }
  // Khusus antrean lama (legacy) tanpa timestamp check-in, cocokkan juga dengan legacy-rm / legacy-name
  if (!itemCheckedInIso) {
    if (rmPart) candidateKeys.push(`legacy-rm::${rmPart}`);
    if (namePart) candidateKeys.push(`legacy-name::${namePart}`);
  }

  for (const key of candidateKeys) {
    const ts = tombstones[key];
    if (!ts) continue;
    // Jika item tidak punya timestamp check-in (entri lama), tombstone langsung menggugurkannya
    if (!itemCheckedInIso) return true;
    // Jika waktu selesai >= waktu check-in item tersebut, maka kunjungan ini sudah selesai
    if (ts >= itemCheckedInIso) return true;
  }

  return false;
}

const getStatusRank = (status?: string): number => STATUS_PROGRESSION_RANK[status || ''] || 0;

/**
 * Menggabungkan dua item antrean yang merujuk ke kunjungan yang sama tanpa memundurkan status.
 * Misal: akun Dokter sudah ubah status ke 'Diperiksa', lalu akun FO menyimpan dengan status lama 'Menunggu'
 * -> hasil gabungan tetap mempertahankan 'Diperiksa'.
 */
function mergeSameQueueItem(
  localItem: PatientQueue,
  remoteItem: PatientQueue,
  preferRemoteOnTie: boolean
): PatientQueue {
  const localRank = getStatusRank(localItem.status);
  const remoteRank = getStatusRank(remoteItem.status);

  const localTs = localItem.updatedAtIso || localItem.rmeDraft?.updatedAtIso || '';
  const remoteTs = remoteItem.updatedAtIso || remoteItem.rmeDraft?.updatedAtIso || '';

  const preferRemoteByTs =
    remoteTs && localTs
      ? remoteTs >= localTs
      : remoteTs
      ? true
      : localTs
      ? false
      : preferRemoteOnTie;

  const primary = preferRemoteByTs ? remoteItem : localItem;
  const secondary = primary === remoteItem ? localItem : remoteItem;

  const winningStatus =
    remoteRank > localRank
      ? remoteItem.status
      : localRank > remoteRank
      ? localItem.status
      : primary.status;

  const localDraftTs = localItem.rmeDraft?.updatedAtIso || '';
  const remoteDraftTs = remoteItem.rmeDraft?.updatedAtIso || '';
  const winningDraft =
    remoteDraftTs && localDraftTs
      ? remoteDraftTs >= localDraftTs
        ? remoteItem.rmeDraft
        : localItem.rmeDraft
      : remoteItem.rmeDraft || localItem.rmeDraft;

  return {
    ...secondary,
    ...primary,
    status: winningStatus,
    checkinDate: primary.checkinDate || secondary.checkinDate,
    checkedInAtIso: primary.checkedInAtIso || secondary.checkedInAtIso,
    updatedAtIso: [localTs, remoteTs].filter(Boolean).sort().pop() || undefined,
    vital: primary.vital || secondary.vital,
    complaint: primary.complaint ?? secondary.complaint,
    rmeDraft: winningDraft
  };
}

/**
 * CRDT-style Conflict-Free Merge untuk `liveQueue` lintas akun:
 * 1. Menggabungkan semua tombstone lokal & cloud (union) — pasien yang sudah selesai/dikeluarkan
 *    di salah satu akun TIDAK PERNAH bisa hidup kembali oleh akun lain.
 * 2. Menggabungkan seluruh antrean aktif lokal & cloud (union) — pasien baru yang baru di-check-in
 *    di Front Office TIDAK PERNAH hilang walau Dokter sedang menyelesaikan pasien lain di detik yang sama.
 * 3. Status antrean selalu maju (Menunggu -> Diperiksa -> Farmasi -> Selesai), tidak pernah mundur.
 */
export function mergeLiveQueues(params: {
  localQueue?: PatientQueue[] | null;
  remoteQueue?: PatientQueue[] | null;
  localTombstones?: QueueTombstoneMap | null;
  remoteTombstones?: QueueTombstoneMap | null;
  localUpdatedAt?: string;
  remoteUpdatedAt?: string;
}): {
  queue: PatientQueue[];
  tombstones: QueueTombstoneMap;
  updatedAt: string;
} {
  const localList = Array.isArray(params.localQueue) ? params.localQueue : [];
  const remoteList = Array.isArray(params.remoteQueue) ? params.remoteQueue : [];
  const nowIso = new Date().toISOString();

  let tombstones = mergeQueueTombstones(params.localTombstones, params.remoteTombstones);

  // Setiap item berstatus terminal ('Selesai' / 'Batal') dari sisi mana pun langsung dicatat ke tombstone
  const terminalItems = [...localList, ...remoteList].filter(
    (q) => q && (q.status === 'Selesai' || q.status === 'Batal')
  );
  if (terminalItems.length > 0) {
    const terminalTs =
      [params.localUpdatedAt || '', params.remoteUpdatedAt || '', nowIso].sort().pop() || nowIso;
    tombstones = recordQueueTombstones(tombstones, terminalItems, terminalTs);
  }

  const preferRemoteOnTie = Boolean(
    params.remoteUpdatedAt &&
      (!params.localUpdatedAt || params.remoteUpdatedAt >= params.localUpdatedAt)
  );

  const mergedMap = new Map<string, PatientQueue>();
  const insertItem = (item: PatientQueue, isRemote: boolean) => {
    if (!item || !item.nomor) return;
    if (item.status === 'Selesai' || item.status === 'Batal') return;
    if (isQueueItemTombstoned(item, tombstones)) return;

    const key = getQueueItemKey(item);
    const existing = mergedMap.get(key);
    if (!existing) {
      mergedMap.set(key, item);
      return;
    }
    const merged = isRemote
      ? mergeSameQueueItem(existing, item, preferRemoteOnTie)
      : mergeSameQueueItem(item, existing, !preferRemoteOnTie);
    if (merged.status === 'Selesai' || merged.status === 'Batal') {
      tombstones = recordQueueTombstones(tombstones, [merged], nowIso);
      mergedMap.delete(key);
    } else {
      mergedMap.set(key, merged);
    }
  };

  // Urutan: jika remote lebih baru, masukkan remote lalu gabungkan local; tetap menghasilkan union yang identik
  localList.forEach((item) => insertItem(item, false));
  remoteList.forEach((item) => insertItem(item, true));

  const mergedQueue = Array.from(mergedMap.values()).sort((a, b) => {
    const aIso = a.checkedInAtIso || '';
    const bIso = b.checkedInAtIso || '';
    if (aIso && bIso && aIso !== bIso) return aIso.localeCompare(bIso);
    const aDate = a.checkinDate || '';
    const bDate = b.checkinDate || '';
    if (aDate && bDate && aDate !== bDate) return aDate.localeCompare(bDate);
    return String(a.nomor || '').localeCompare(String(b.nomor || ''), 'id-ID', { numeric: true });
  });

  const latestTs =
    [params.localUpdatedAt || '', params.remoteUpdatedAt || '']
      .filter(Boolean)
      .sort()
      .pop() || nowIso;

  return {
    queue: mergedQueue,
    tombstones,
    updatedAt: latestTs
  };
}
