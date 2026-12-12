import { isDemoMode, demoGetItem } from './demoSandbox';

/**
 * Persistent & in-memory incremental delta-sync cache & static-table TTL cache for Supabase.
 *
 * Goals:
 * 1. Keep full historical accuracy for reports (Laba Rugi, Pajak, Kartu Stok, RME)
 *    without re-downloading 1,000-10,000 full rows on every tab switch, focus, or browser reload (F5 / Reload icon).
 * 2. Persist lightweight delta cursor metadata in localStorage so after a browser refresh/reload,
 *    the cache rehydrates from localStorage and only downloads newly created or modified rows (>90% less Egress).
 * 3. Keep local writes and deletes immediately reflected in the cache.
 * 4. Periodically (every 6 hours) or on explicit manual sync allow full reconciliation.
 */

interface TableDeltaCacheEntry<T> {
  rowsById: Map<string, T>;
  maxCursorIso: string | null;
  cursorColumn: 'updated_at' | 'created_at';
  lastFullSyncAt: number;
}

interface PersistedDeltaCursorMeta {
  maxCursorIso: string;
  cursorColumn: 'updated_at' | 'created_at';
  lastFullSyncAt: number;
  rowCount: number;
}

interface PersistentDeltaSource {
  storageBaseKey: string;
  getId: (item: any) => string;
}

const tableCaches = new Map<string, TableDeltaCacheEntry<any>>();
const persistentSources = new Map<string, PersistentDeltaSource>();

const FULL_RECONCILE_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days (manual sync still supports forceFull)
const CURSOR_OVERLAP_MS = 2 * 60 * 1000; // 2-minute safety window for clock skew

const getScopedPrefix = (): string => `${isDemoMode() ? 'demo_' : 'prod_'}latisha_`;
const getScopedKey = (key: string): string => `${getScopedPrefix()}sync_cache_${key}`;
const getDeltaCursorKey = (tableKey: string): string => `${getScopedPrefix()}delta_cursor_${tableKey}`;
const getBootCooldownKey = (domainKey: string): string => `${getScopedPrefix()}boot_sync_ts_${domainKey}`;

export function registerPersistentDeltaSource<T = any>(
  tableKey: string,
  storageBaseKey: string,
  getId: (item: T) => string
): void {
  if (!tableKey || !storageBaseKey) return;
  persistentSources.set(tableKey, { storageBaseKey, getId });
}

function readPersistedCursorMeta(tableKey: string): PersistedDeltaCursorMeta | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getDeltaCursorKey(tableKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedDeltaCursorMeta>;
    if (
      typeof parsed.maxCursorIso === 'string' &&
      parsed.maxCursorIso.length > 0 &&
      (parsed.cursorColumn === 'updated_at' || parsed.cursorColumn === 'created_at') &&
      typeof parsed.lastFullSyncAt === 'number' &&
      typeof parsed.rowCount === 'number'
    ) {
      return {
        maxCursorIso: parsed.maxCursorIso,
        cursorColumn: parsed.cursorColumn,
        lastFullSyncAt: parsed.lastFullSyncAt,
        rowCount: parsed.rowCount
      };
    }
  } catch {
    // ignore storage read error
  }
  return null;
}

function writePersistedCursorMeta(tableKey: string, meta: PersistedDeltaCursorMeta): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getDeltaCursorKey(tableKey), JSON.stringify(meta));
  } catch {
    // ignore quota warning for tiny ~120B metadata
  }
}

function removePersistedCursorMeta(tableKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(getDeltaCursorKey(tableKey));
  } catch {
    // ignore
  }
}

function tryRehydrateTableCacheFromLocalStorage<T>(tableKey: string): TableDeltaCacheEntry<T> | null {
  if (typeof window === 'undefined') return null;
  const source = persistentSources.get(tableKey);
  if (!source) return null;

  const meta = readPersistedCursorMeta(tableKey);
  if (!meta) return null;

  const now = Date.now();
  if (now - meta.lastFullSyncAt > FULL_RECONCILE_INTERVAL_MS) {
    return null;
  }

  try {
    const rawList = demoGetItem(source.storageBaseKey);
    if (!rawList) return null;
    const parsed = JSON.parse(rawList);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;

    // Safeguard: jika localStorage terpotong oleh batas 5MB (mis. gagal tulis QuotaExceededError),
    // jangan gunakan rehidrasi parsial/kedaluwarsa untuk delta sync — hapus kursor persisten
    // dan biarkan fallback full fetch memulihkan data penuh secara otomatis.
    if (parsed.length < meta.rowCount) {
      removePersistedCursorMeta(tableKey);
      return null;
    }

    const rowsById = new Map<string, T>();
    let maxParsedTsMs = 0;
    for (const item of parsed) {
      const id = String(source.getId(item) || '').trim();
      if (id) rowsById.set(id, item as T);
      const itemIso = extractBestRowTimestamp(item as Record<string, any>, meta.cursorColumn);
      if (itemIso) {
        const ms = Date.parse(itemIso);
        if (!Number.isNaN(ms) && ms > maxParsedTsMs) {
          maxParsedTsMs = ms;
        }
      }
    }

    if (rowsById.size < meta.rowCount) {
      removePersistedCursorMeta(tableKey);
      return null;
    }

    const persistedCursorMs = Date.parse(meta.maxCursorIso);
    if (
      !Number.isNaN(persistedCursorMs) &&
      maxParsedTsMs > 0 &&
      persistedCursorMs - maxParsedTsMs > CURSOR_OVERLAP_MS
    ) {
      removePersistedCursorMeta(tableKey);
      return null;
    }

    const entry: TableDeltaCacheEntry<T> = {
      rowsById,
      maxCursorIso: meta.maxCursorIso,
      cursorColumn: meta.cursorColumn,
      lastFullSyncAt: meta.lastFullSyncAt
    };
    tableCaches.set(tableKey, entry);
    return entry;
  } catch {
    return null;
  }
}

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
  let entry = tableCaches.get(tableKey) as TableDeltaCacheEntry<T> | undefined;

  // Rehydrate from localStorage after a browser refresh/reload when cursor metadata is still valid
  if ((!entry || entry.rowsById.size === 0) && !options?.forceFull) {
    const rehydrated = tryRehydrateTableCacheFromLocalStorage<T>(tableKey);
    if (rehydrated) {
      entry = rehydrated;
    }
  }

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
  cursorColumn: 'updated_at' | 'created_at' = 'updated_at',
  overrideMaxCursorIso?: string | null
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

  const normalizedOverride =
    overrideMaxCursorIso && !Number.isNaN(Date.parse(overrideMaxCursorIso))
      ? new Date(Date.parse(overrideMaxCursorIso)).toISOString()
      : null;

  const maxCursorIso =
    normalizedOverride || (maxTsMs > 0 ? new Date(maxTsMs).toISOString() : new Date().toISOString());
  const lastFullSyncAt = Date.now();

  tableCaches.set(tableKey, {
    rowsById,
    maxCursorIso,
    cursorColumn,
    lastFullSyncAt
  });

  if (persistentSources.has(tableKey)) {
    if (rowsById.size > 0) {
      writePersistedCursorMeta(tableKey, {
        maxCursorIso,
        cursorColumn,
        lastFullSyncAt,
        rowCount: rowsById.size
      });
    } else {
      removePersistedCursorMeta(tableKey);
    }
  }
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

  const maxCursorIso = maxTsMs > 0 ? new Date(maxTsMs).toISOString() : new Date().toISOString();
  const lastFullSyncAt = existing?.lastFullSyncAt || Date.now();

  tableCaches.set(tableKey, {
    rowsById,
    maxCursorIso,
    cursorColumn,
    lastFullSyncAt
  });

  if (persistentSources.has(tableKey) && rowsById.size > 0) {
    writePersistedCursorMeta(tableKey, {
      maxCursorIso,
      cursorColumn,
      lastFullSyncAt,
      rowCount: rowsById.size
    });
  }

  return Array.from(rowsById.values());
}

export function upsertCachedTableItem<T>(tableKey: string, id: string, item: T): void {
  const cleanId = String(id || '').trim();
  if (!cleanId) return;
  const entry = tableCaches.get(tableKey) as TableDeltaCacheEntry<T> | undefined;
  if (!entry) return;
  entry.rowsById.set(cleanId, item);
  if (persistentSources.has(tableKey) && entry.maxCursorIso) {
    writePersistedCursorMeta(tableKey, {
      maxCursorIso: entry.maxCursorIso,
      cursorColumn: entry.cursorColumn,
      lastFullSyncAt: entry.lastFullSyncAt,
      rowCount: entry.rowsById.size
    });
  }
}

export function deleteCachedTableIds(tableKey: string, ids: string[]): void {
  const cleanIds = ids.map((id) => String(id || '').trim()).filter(Boolean);
  if (cleanIds.length === 0) return;

  const entry = tableCaches.get(tableKey);
  if (!entry) {
    const meta = readPersistedCursorMeta(tableKey);
    if (meta) {
      const nextCount = Math.max(0, meta.rowCount - cleanIds.length);
      if (nextCount === 0) {
        removePersistedCursorMeta(tableKey);
      } else {
        writePersistedCursorMeta(tableKey, {
          ...meta,
          rowCount: nextCount
        });
      }
    }
    return;
  }

  cleanIds.forEach((cleanId) => {
    entry.rowsById.delete(cleanId);
  });
  if (persistentSources.has(tableKey)) {
    if (entry.rowsById.size === 0 || !entry.maxCursorIso) {
      removePersistedCursorMeta(tableKey);
    } else {
      writePersistedCursorMeta(tableKey, {
        maxCursorIso: entry.maxCursorIso,
        cursorColumn: entry.cursorColumn,
        lastFullSyncAt: entry.lastFullSyncAt,
        rowCount: entry.rowsById.size
      });
    }
  }
}

export function invalidatePersistedDeltaCursorOnly(tableKey: string): void {
  removePersistedCursorMeta(tableKey);
}

export function invalidateTableDeltaCache(tableKey: string): void {
  tableCaches.delete(tableKey);
  removePersistedCursorMeta(tableKey);
}

export function clearAllTableDeltaCaches(): void {
  tableCaches.clear();
  if (typeof window === 'undefined') return;
  try {
    const keysToDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      if (k.includes('latisha_delta_cursor_') || k.includes('latisha_boot_sync_ts_')) {
        keysToDelete.push(k);
      }
    }
    keysToDelete.forEach((k) => {
      try {
        window.localStorage.removeItem(k);
      } catch {}
    });
  } catch {
    // ignore
  }
}

// Rapid-reload cooldown helpers for low-churn reference tables (staff, branches, schedules, promo, mitra)
export function isBootDomainFresh(domainKey: string, ttlMs: number): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(getBootCooldownKey(domainKey));
    if (!raw) return false;
    const ts = Number(raw);
    if (!Number.isFinite(ts) || ts <= 0) return false;
    return Date.now() - ts < ttlMs;
  } catch {
    return false;
  }
}

export function markBootDomainSynced(domainKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getBootCooldownKey(domainKey), String(Date.now()));
  } catch {
    // ignore
  }
}

export function invalidateBootDomainFreshness(domainKey?: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (domainKey) {
      window.localStorage.removeItem(getBootCooldownKey(domainKey));
      return;
    }
    const keysToDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.includes('latisha_boot_sync_ts_')) {
        keysToDelete.push(k);
      }
    }
    keysToDelete.forEach((k) => {
      try {
        window.localStorage.removeItem(k);
      } catch {}
    });
  } catch {
    // ignore
  }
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
