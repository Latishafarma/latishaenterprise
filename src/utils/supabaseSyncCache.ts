import { isDemoMode } from './demoSandbox';

/**
 * In-memory incremental delta-sync cache & static-table TTL cache for Supabase.
 *
 * Goals:
 * 1. Keep full historical accuracy for reports (Laba Rugi, Pajak, Kartu Stok, RME)
 *    without re-downloading 1,000-10,000 full rows on every tab switch / focus / sync.
 * 2. Use updated_at / created_at watermarks with a 2-minute safety overlap so subsequent
 *    syncs only download newly created or modified rows (reducing Egress by >90%).
 * 3. Keep local writes and deletes immediately reflected in the cache.
 * 4. Periodically (or on explicit full sync) allow full reconciliation.
 */

interface TableDeltaCacheEntry<T> {
  rowsById: Map<string, T>;
  maxCursorIso: string | null;
  cursorColumn: 'updated_at' | 'created_at';
  lastFullSyncAt: number;
}

const tableCaches = new Map<string, TableDeltaCacheEntry<any>>();
const FULL_RECONCILE_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
const CURSOR_OVERLAP_MS = 2 * 60 * 1000; // 2-minute safety window for clock skew

const getScopedKey = (key: string): string =>
  `${isDemoMode() ? 'demo_' : 'prod_'}latisha_sync_cache_${key}`;

export function extractBestRowTimestamp(
  row: Record<string, any> | null | undefined,
  preferredCol: 'updated_at' | 'created_at' = 'updated_at'
): string | null {
  if (!row) return null;
  const candidate =
    preferredCol === 'updated_at'
      ? row.updated_at || row.updatedAt || row.created_at || row.createdAt
      : row.created_at || row.createdAt || row.updated_at || row.updatedAt;
  if (!candidate) return null;
  const str = String(candidate).trim();
  const parsed = Date.parse(str);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
}

export function getDeltaSyncState<T>(
  tableKey: string,
  options?: { forceFull?: boolean }
): {
  canUseDelta: boolean;
  sinceIso: string | null;
  cursorColumn: 'updated_at' | 'created_at';
  cachedItems: T[];
} {
  const entry = tableCaches.get(tableKey) as TableDeltaCacheEntry<T> | undefined;
  if (!entry || entry.rowsById.size === 0 || !entry.maxCursorIso) {
    return {
      canUseDelta: false,
      sinceIso: null,
      cursorColumn: 'updated_at',
      cachedItems: []
    };
  }
  const now = Date.now();
  if (options?.forceFull || now - entry.lastFullSyncAt > FULL_RECONCILE_INTERVAL_MS) {
    return {
      canUseDelta: false,
      sinceIso: null,
      cursorColumn: entry.cursorColumn,
      cachedItems: Array.from(entry.rowsById.values())
    };
  }

  const parsedCursor = Date.parse(entry.maxCursorIso);
  const safeSinceIso = Number.isNaN(parsedCursor)
    ? entry.maxCursorIso
    : new Date(Math.max(0, parsedCursor - CURSOR_OVERLAP_MS)).toISOString();

  return {
    canUseDelta: true,
    sinceIso: safeSinceIso,
    cursorColumn: entry.cursorColumn,
    cachedItems: Array.from(entry.rowsById.values())
  };
}

export function commitFullTableSnapshot<T>(
  tableKey: string,
  items: T[],
  getId: (item: T) => string,
  rawRows: Record<string, any>[],
  cursorColumn: 'updated_at' | 'created_at' = 'updated_at'
): void {
  const rowsById = new Map<string, T>();
  for (const item of items) {
    const id = String(getId(item) || '').trim();
    if (id) rowsById.set(id, item);
  }

  let maxTsMs = 0;
  for (const raw of rawRows) {
    const iso = extractBestRowTimestamp(raw, cursorColumn);
    if (iso) {
      const ms = Date.parse(iso);
      if (!Number.isNaN(ms) && ms > maxTsMs) maxTsMs = ms;
    }
  }

  tableCaches.set(tableKey, {
    rowsById,
    maxCursorIso: maxTsMs > 0 ? new Date(maxTsMs).toISOString() : new Date().toISOString(),
    cursorColumn,
    lastFullSyncAt: Date.now()
  });
}

export function mergeDeltaTableRows<T>(
  tableKey: string,
  deltaItems: T[],
  getId: (item: T) => string,
  rawRows: Record<string, any>[],
  cursorColumn: 'updated_at' | 'created_at' = 'updated_at'
): T[] {
  const existing = tableCaches.get(tableKey) as TableDeltaCacheEntry<T> | undefined;
  const rowsById = existing ? new Map<string, T>(existing.rowsById) : new Map<string, T>();

  for (const item of deltaItems) {
    const id = String(getId(item) || '').trim();
    if (id) rowsById.set(id, item);
  }

  let maxTsMs = existing?.maxCursorIso ? Date.parse(existing.maxCursorIso) || 0 : 0;
  for (const raw of rawRows) {
    const iso = extractBestRowTimestamp(raw, cursorColumn);
    if (iso) {
      const ms = Date.parse(iso);
      if (!Number.isNaN(ms) && ms > maxTsMs) maxTsMs = ms;
    }
  }

  tableCaches.set(tableKey, {
    rowsById,
    maxCursorIso: maxTsMs > 0 ? new Date(maxTsMs).toISOString() : new Date().toISOString(),
    cursorColumn,
    lastFullSyncAt: existing?.lastFullSyncAt || Date.now()
  });

  return Array.from(rowsById.values());
}

export function upsertCachedTableItem<T>(tableKey: string, id: string, item: T): void {
  const cleanId = String(id || '').trim();
  if (!cleanId) return;
  const entry = tableCaches.get(tableKey) as TableDeltaCacheEntry<T> | undefined;
  if (!entry) return;
  entry.rowsById.set(cleanId, item);
}

export function deleteCachedTableIds(tableKey: string, ids: string[]): void {
  const entry = tableCaches.get(tableKey);
  if (!entry) return;
  ids.forEach((id) => {
    const cleanId = String(id || '').trim();
    if (cleanId) entry.rowsById.delete(cleanId);
  });
}

export function invalidateTableDeltaCache(tableKey: string): void {
  tableCaches.delete(tableKey);
}

export function clearAllTableDeltaCaches(): void {
  tableCaches.clear();
}

// Lightweight persistent TTL helpers for rarely changing tables (icd10, profil_fasilitas, interaksi_obat)
export function getCachedTimestampMeta(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(getScopedKey(key));
  } catch {
    return null;
  }
}

export function setCachedTimestampMeta(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getScopedKey(key), value);
  } catch {}
}

export function isStaticCacheFresh(key: string, ttlMs: number): boolean {
  const raw = getCachedTimestampMeta(key);
  if (!raw) return false;
  const ts = Number(raw);
  if (!Number.isFinite(ts)) return false;
  return Date.now() - ts < ttlMs;
}

export function markStaticCacheFresh(key: string): void {
  setCachedTimestampMeta(key, String(Date.now()));
}
