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

// ============================================================================
// INDEXEDDB PERSISTENT DELTA SNAPSHOT CACHE (ANTI-5MB LOCALSTORAGE OVERFLOW)
// ============================================================================
const IDB_DB_NAME = 'latisha_supabase_delta_snapshots_v1';
const IDB_STORE_NAME = 'table_snapshots';
const IDB_DB_VERSION = 1;

interface IdbDeltaSnapshotRecord {
  key: string;
  scope: 'demo' | 'prod';
  tableKey: string;
  items: any[];
  maxCursorIso: string;
  cursorColumn: 'updated_at' | 'created_at';
  lastFullSyncAt: number;
  rowCount: number;
  savedAt: number;
}

let idbOpenPromise: Promise<IDBDatabase | null> | null = null;
const idbWriteTimers = new Map<string, number>();
const idbHydratedScopes = new Set<'demo' | 'prod'>();
const idbHydratedTables = new Set<string>();
const idbHydrationPromises = new Map<'demo' | 'prod', Promise<{ hydratedTables: number; totalRows: number }>>();

const getCurrentScope = (): 'demo' | 'prod' => (isDemoMode() ? 'demo' : 'prod');
const getIdbRecordKey = (tableKey: string, scope: 'demo' | 'prod' = getCurrentScope()): string =>
  `${scope}::${tableKey}`;

function isIndexedDbAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined' && window.indexedDB !== null;
  } catch {
    return false;
  }
}

function openDeltaSnapshotDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) return Promise.resolve(null);
  if (idbOpenPromise) return idbOpenPromise;

  idbOpenPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_DB_NAME, IDB_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          const store = db.createObjectStore(IDB_STORE_NAME, { keyPath: 'key' });
          store.createIndex('scope', 'scope', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          try {
            db.close();
          } catch {}
          idbOpenPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        idbOpenPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      idbOpenPromise = null;
      resolve(null);
    }
  });

  return idbOpenPromise;
}

function writeIdbSnapshotNow(tableKey: string): void {
  if (!isIndexedDbAvailable()) return;
  const entry = tableCaches.get(tableKey);
  const scope = getCurrentScope();
  const key = getIdbRecordKey(tableKey, scope);

  if (!entry || entry.rowsById.size === 0 || !entry.maxCursorIso) {
    deleteIdbSnapshotNow(tableKey, scope);
    return;
  }

  const record: IdbDeltaSnapshotRecord = {
    key,
    scope,
    tableKey,
    items: Array.from(entry.rowsById.values()),
    maxCursorIso: entry.maxCursorIso,
    cursorColumn: entry.cursorColumn,
    lastFullSyncAt: entry.lastFullSyncAt,
    rowCount: entry.rowsById.size,
    savedAt: Date.now()
  };

  void openDeltaSnapshotDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      tx.objectStore(IDB_STORE_NAME).put(record);
    } catch {
      // ignore IndexedDB write failure; memory & localStorage fallback still work
    }
  });
}

function deleteIdbSnapshotNow(tableKey: string, scope: 'demo' | 'prod' = getCurrentScope()): void {
  if (!isIndexedDbAvailable()) return;
  const key = getIdbRecordKey(tableKey, scope);
  void openDeltaSnapshotDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      tx.objectStore(IDB_STORE_NAME).delete(key);
    } catch {
      // ignore
    }
  });
}

function clearIdbSnapshotsForScope(scope: 'demo' | 'prod' = getCurrentScope()): void {
  if (!isIndexedDbAvailable()) return;
  void openDeltaSnapshotDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      const idx = store.index('scope');
      const req = idx.openCursor(IDBKeyRange.only(scope));
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
    } catch {
      // ignore
    }
  });
}

function scheduleIdbSnapshotWrite(tableKey: string): void {
  if (!isIndexedDbAvailable() || typeof window === 'undefined') return;
  const existingTimer = idbWriteTimers.get(tableKey);
  if (existingTimer !== undefined) {
    window.clearTimeout(existingTimer);
  }
  const tid = window.setTimeout(() => {
    idbWriteTimers.delete(tableKey);
    writeIdbSnapshotNow(tableKey);
  }, 250);
  idbWriteTimers.set(tableKey, tid);
}

function resolveSnapshotItemId(tableKey: string, item: any): string {
  const source = persistentSources.get(tableKey);
  if (source) {
    return String(source.getId(item) || '').trim();
  }
  return String(item?.id ?? item?.dbId ?? item?.code ?? '').trim();
}

/**
 * Hydrates in-memory delta table snapshots from IndexedDB on app boot.
 * Runs quickly (~5-20ms) with a strict timeout guard so boot is never delayed.
 * Eliminates unexpected full-table re-downloads caused by browser 5MB localStorage limits.
 */
export function hydrateSupabaseDeltaCacheFromIdb(
  timeoutMs = 700
): Promise<{ hydratedTables: number; totalRows: number }> {
  const scope = getCurrentScope();
  if (!isIndexedDbAvailable()) {
    return Promise.resolve({ hydratedTables: 0, totalRows: 0 });
  }
  if (idbHydratedScopes.has(scope)) {
    return Promise.resolve({ hydratedTables: tableCaches.size, totalRows: 0 });
  }
  const existingPromise = idbHydrationPromises.get(scope);
  if (existingPromise) return existingPromise;

  const task = new Promise<{ hydratedTables: number; totalRows: number }>((resolve) => {
    let settled = false;
    const finish = (res: { hydratedTables: number; totalRows: number }) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    const guardTimer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => finish({ hydratedTables: 0, totalRows: 0 }), timeoutMs)
        : null;

    void openDeltaSnapshotDb().then((db) => {
      if (!db) {
        if (guardTimer !== null) window.clearTimeout(guardTimer);
        finish({ hydratedTables: 0, totalRows: 0 });
        return;
      }
      try {
        const tx = db.transaction(IDB_STORE_NAME, 'readonly');
        const store = tx.objectStore(IDB_STORE_NAME);
        const idx = store.index('scope');
        const req = idx.getAll(IDBKeyRange.only(scope));
        req.onsuccess = () => {
          if (guardTimer !== null) window.clearTimeout(guardTimer);
          const records = (req.result || []) as IdbDeltaSnapshotRecord[];
          const now = Date.now();
          let hydratedTables = 0;
          let totalRows = 0;

          for (const rec of records) {
            if (!rec?.tableKey || !Array.isArray(rec.items) || rec.items.length === 0) continue;
            if (!rec.maxCursorIso) continue;
            if (now - Number(rec.lastFullSyncAt || 0) > FULL_RECONCILE_INTERVAL_MS) continue;

            // Do not overwrite fresher in-memory data if already loaded in this session
            const existing = tableCaches.get(rec.tableKey);
            if (existing && existing.rowsById.size > 0) continue;

            const rowsById = new Map<string, any>();
            for (const item of rec.items) {
              const id = resolveSnapshotItemId(rec.tableKey, item);
              if (id) rowsById.set(id, item);
            }
            if (rowsById.size === 0) continue;

            tableCaches.set(rec.tableKey, {
              rowsById,
              maxCursorIso: rec.maxCursorIso,
              cursorColumn: rec.cursorColumn === 'created_at' ? 'created_at' : 'updated_at',
              lastFullSyncAt: rec.lastFullSyncAt
            });
            idbHydratedTables.add(rec.tableKey);
            hydratedTables += 1;
            totalRows += rowsById.size;
          }

          idbHydratedScopes.add(scope);
          finish({ hydratedTables, totalRows });
        };
        req.onerror = () => {
          if (guardTimer !== null) window.clearTimeout(guardTimer);
          finish({ hydratedTables: 0, totalRows: 0 });
        };
      } catch {
        if (guardTimer !== null) window.clearTimeout(guardTimer);
        finish({ hydratedTables: 0, totalRows: 0 });
      }
    });
  }).finally(() => {
    idbHydrationPromises.delete(scope);
  });

  idbHydrationPromises.set(scope, task);
  return task;
}

export interface IdbDeltaCacheStats {
  supported: boolean;
  tableCount: number;
  totalRows: number;
  estimatedBytes: number;
  tables: Array<{ tableKey: string; rowCount: number; savedAt: number }>;
}

export async function getIdbDeltaCacheStats(): Promise<IdbDeltaCacheStats> {
  if (!isIndexedDbAvailable()) {
    return { supported: false, tableCount: 0, totalRows: 0, estimatedBytes: 0, tables: [] };
  }
  const db = await openDeltaSnapshotDb();
  if (!db) {
    return { supported: false, tableCount: 0, totalRows: 0, estimatedBytes: 0, tables: [] };
  }
  const scope = getCurrentScope();
  return new Promise<IdbDeltaCacheStats>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const idx = tx.objectStore(IDB_STORE_NAME).index('scope');
      const req = idx.getAll(IDBKeyRange.only(scope));
      req.onsuccess = () => {
        const records = (req.result || []) as IdbDeltaSnapshotRecord[];
        const tables: Array<{ tableKey: string; rowCount: number; savedAt: number }> = [];
        let totalRows = 0;
        let estimatedBytes = 0;

        for (const rec of records) {
          if (!rec?.tableKey || !Array.isArray(rec.items)) continue;
          const rowCount = rec.items.length;
          totalRows += rowCount;
          tables.push({
            tableKey: rec.tableKey,
            rowCount,
            savedAt: Number(rec.savedAt || rec.lastFullSyncAt || 0)
          });
          try {
            estimatedBytes += JSON.stringify(rec.items).length;
          } catch {
            estimatedBytes += rowCount * 350;
          }
        }
        tables.sort((a, b) => b.rowCount - a.rowCount);
        resolve({
          supported: true,
          tableCount: tables.length,
          totalRows,
          estimatedBytes,
          tables
        });
      };
      req.onerror = () => {
        resolve({ supported: true, tableCount: 0, totalRows: 0, estimatedBytes: 0, tables: [] });
      };
    } catch {
      resolve({ supported: false, tableCount: 0, totalRows: 0, estimatedBytes: 0, tables: [] });
    }
  });
}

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
    // dan biarkan fallback full fetch memulihkan data penuh secara otomatis (lalu tersimpan aman di IndexedDB).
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
    // Backfill snapshot into IndexedDB asynchronously so future reloads are immune to 5MB localStorage limits
    scheduleIdbSnapshotWrite(tableKey);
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

export function getTableCacheMaxCursorMs(tableKey: string): number {
  const entry = tableCaches.get(tableKey);
  if (entry?.maxCursorIso) {
    const ms = Date.parse(entry.maxCursorIso);
    if (!Number.isNaN(ms) && ms > 0) return ms;
  }
  const meta = readPersistedCursorMeta(tableKey);
  if (meta?.maxCursorIso) {
    const ms = Date.parse(meta.maxCursorIso);
    if (!Number.isNaN(ms) && ms > 0) return ms;
  }
  return 0;
}

function reconcileIdbHydratedEntryWithLocalStorage<T>(
  tableKey: string,
  entry: TableDeltaCacheEntry<T>
): void {
  if (!idbHydratedTables.has(tableKey)) return;
  idbHydratedTables.delete(tableKey);
  const source = persistentSources.get(tableKey);
  if (!source || typeof window === 'undefined') return;
  try {
    const rawList = demoGetItem(source.storageBaseKey);
    if (!rawList) return;
    const parsed = JSON.parse(rawList);
    if (!Array.isArray(parsed) || parsed.length === 0) return;

    let updatedAny = false;
    let maxTsMs = entry.maxCursorIso ? Date.parse(entry.maxCursorIso) || 0 : 0;

    for (const localItem of parsed) {
      const id = String(source.getId(localItem) || '').trim();
      if (!id) continue;
      const existingItem = entry.rowsById.get(id);
      const localIso = extractBestRowTimestamp(localItem as Record<string, any>, entry.cursorColumn);
      const localMs = localIso ? Date.parse(localIso) || 0 : 0;

      if (!existingItem) {
        // Only adopt missing localStorage item if it is newer than the IDB snapshot cursor
        // (e.g., created just before a reload before the debounced IDB snapshot wrote)
        if (localMs > 0 && localMs >= maxTsMs - CURSOR_OVERLAP_MS) {
          entry.rowsById.set(id, localItem as T);
          updatedAny = true;
          if (localMs > maxTsMs) maxTsMs = localMs;
        }
        continue;
      }

      const cachedIso = extractBestRowTimestamp(existingItem as Record<string, any>, entry.cursorColumn);
      const cachedMs = cachedIso ? Date.parse(cachedIso) || 0 : 0;
      if (localMs > cachedMs) {
        entry.rowsById.set(id, localItem as T);
        updatedAny = true;
        if (localMs > maxTsMs) maxTsMs = localMs;
      }
    }

    if (updatedAny) {
      if (maxTsMs > 0) {
        entry.maxCursorIso = new Date(maxTsMs).toISOString();
      }
      writePersistedCursorMeta(tableKey, {
        maxCursorIso: entry.maxCursorIso || new Date().toISOString(),
        cursorColumn: entry.cursorColumn,
        lastFullSyncAt: entry.lastFullSyncAt,
        rowCount: entry.rowsById.size
      });
      scheduleIdbSnapshotWrite(tableKey);
    }
  } catch {
    // non-fatal reconciliation
  }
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

  if (entry && entry.rowsById.size > 0 && !options?.forceFull && idbHydratedTables.has(tableKey)) {
    reconcileIdbHydratedEntryWithLocalStorage<T>(tableKey, entry);
  }

  // Fallback rehydrate from localStorage when IndexedDB didn't already populate tableCaches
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
  idbHydratedTables.delete(tableKey);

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
  if (rowsById.size > 0) {
    if (rowsById.size <= 2000) {
      const pendingTimer = idbWriteTimers.get(tableKey);
      if (pendingTimer !== undefined && typeof window !== 'undefined') {
        window.clearTimeout(pendingTimer);
        idbWriteTimers.delete(tableKey);
      }
      writeIdbSnapshotNow(tableKey);
    } else {
      scheduleIdbSnapshotWrite(tableKey);
    }
  } else {
    deleteIdbSnapshotNow(tableKey);
  }
}

export function getCachedTableItems<T>(tableKey: string): T[] {
  const entry = tableCaches.get(tableKey) as TableDeltaCacheEntry<T> | undefined;
  if (!entry || entry.rowsById.size === 0) return [];
  return Array.from(entry.rowsById.values());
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
  idbHydratedTables.delete(tableKey);

  if (persistentSources.has(tableKey) && rowsById.size > 0) {
    writePersistedCursorMeta(tableKey, {
      maxCursorIso,
      cursorColumn,
      lastFullSyncAt,
      rowCount: rowsById.size
    });
  }
  if (rowsById.size > 0 && (deltaItems.length > 0 || rawRows.length > 0 || !existing)) {
    if (rowsById.size <= 2000) {
      const pendingTimer = idbWriteTimers.get(tableKey);
      if (pendingTimer !== undefined && typeof window !== 'undefined') {
        window.clearTimeout(pendingTimer);
        idbWriteTimers.delete(tableKey);
      }
      writeIdbSnapshotNow(tableKey);
    } else {
      scheduleIdbSnapshotWrite(tableKey);
    }
  }

  return Array.from(rowsById.values());
}

export function upsertCachedTableItem<T>(
  tableKey: string,
  id: string,
  item: T,
  options?: { flushIdbImmediately?: boolean }
): void {
  const cleanId = String(id || '').trim();
  if (!cleanId) return;
  let entry = tableCaches.get(tableKey) as TableDeltaCacheEntry<T> | undefined;
  if (!entry) {
    entry = tryRehydrateTableCacheFromLocalStorage<T>(tableKey) || undefined;
  }
  if (!entry) return;
  entry.rowsById.set(cleanId, item);

  const itemIso = extractBestRowTimestamp(item as Record<string, any>, entry.cursorColumn);
  if (itemIso) {
    const itemMs = Date.parse(itemIso);
    const curMs = entry.maxCursorIso ? Date.parse(entry.maxCursorIso) || 0 : 0;
    if (!Number.isNaN(itemMs) && itemMs > curMs) {
      entry.maxCursorIso = itemIso;
    }
  }

  if (persistentSources.has(tableKey) && entry.maxCursorIso) {
    writePersistedCursorMeta(tableKey, {
      maxCursorIso: entry.maxCursorIso,
      cursorColumn: entry.cursorColumn,
      lastFullSyncAt: entry.lastFullSyncAt,
      rowCount: entry.rowsById.size
    });
  }
  if (options?.flushIdbImmediately || entry.rowsById.size <= 2000) {
    const pendingTimer = idbWriteTimers.get(tableKey);
    if (pendingTimer !== undefined && typeof window !== 'undefined') {
      window.clearTimeout(pendingTimer);
      idbWriteTimers.delete(tableKey);
    }
    writeIdbSnapshotNow(tableKey);
  } else {
    scheduleIdbSnapshotWrite(tableKey);
  }
}

export function deleteCachedTableIds(tableKey: string, ids: string[]): void {
  const cleanIds = ids.map((id) => String(id || '').trim()).filter(Boolean);
  if (cleanIds.length === 0) return;

  let entry = tableCaches.get(tableKey);
  if (!entry) {
    entry = tryRehydrateTableCacheFromLocalStorage(tableKey) || undefined;
  }
  if (!entry) {
    const meta = readPersistedCursorMeta(tableKey);
    if (meta) {
      const nextCount = Math.max(0, meta.rowCount - cleanIds.length);
      if (nextCount === 0) {
        removePersistedCursorMeta(tableKey);
        deleteIdbSnapshotNow(tableKey);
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
  if (entry.rowsById.size === 0) {
    deleteIdbSnapshotNow(tableKey);
  } else if (entry.rowsById.size <= 2000) {
    const pendingTimer = idbWriteTimers.get(tableKey);
    if (pendingTimer !== undefined && typeof window !== 'undefined') {
      window.clearTimeout(pendingTimer);
      idbWriteTimers.delete(tableKey);
    }
    writeIdbSnapshotNow(tableKey);
  } else {
    scheduleIdbSnapshotWrite(tableKey);
  }
}

export function invalidatePersistedDeltaCursorOnly(tableKey: string): void {
  removePersistedCursorMeta(tableKey);
}

export function invalidateTableDeltaCache(tableKey: string): void {
  tableCaches.delete(tableKey);
  idbHydratedTables.delete(tableKey);
  removePersistedCursorMeta(tableKey);
  deleteIdbSnapshotNow(tableKey);
}

export function clearAllTableDeltaCaches(): void {
  tableCaches.clear();
  idbHydratedScopes.clear();
  idbHydratedTables.clear();
  clearIdbSnapshotsForScope('prod');
  clearIdbSnapshotsForScope('demo');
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
