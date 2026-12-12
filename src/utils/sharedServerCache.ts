import { isDemoMode } from './demoSandbox';
import { safeBackendFetch, hasLocalServerBackend } from './serverBridgeHelper';

/**
 * Shared in-memory Express server cache client bridge (Opsi 2).
 *
 * Strictly limited to non-PII operational catalog/reference datasets:
 * - 'medicines' (Master Obat catalog)
 * - 'discounts_promos' (Sales discounts & portal promos)
 * - 'mitra' (Light Mitra directory metadata — no Base64 license PDFs)
 *
 * Never used in Demo Mode, gracefully skipped on static hosting (via safeBackendFetch),
 * and immediately invalidated whenever any device writes/deletes a record.
 */

export type SharedCacheDomain = 'medicines' | 'discounts_promos' | 'mitra';

export interface SharedServerCacheMeta {
  hasData: boolean;
  version: number;
  updatedAt: number;
  maxCursorIso: string | null;
  rowCount: number;
  fresh: boolean;
  ageMs: number;
}

export interface SharedServerCacheReadResult<T> {
  hit: boolean;
  data?: T;
  version?: number;
  updatedAt?: number;
  maxCursorIso?: string | null;
}

const localSyncedVersions = new Map<string, { version: number; syncedAt: number }>();

const SHARED_CACHE_REQUEST_HEADER = 'LatishaSharedCache';

export function buildSharedCacheNamespace(supabaseUrl: string, tableName: string): string {
  try {
    const parsed = new URL(supabaseUrl);
    const host = parsed.hostname.toLowerCase().replace(/[^a-z0-9.-]/g, '').slice(0, 48);
    const tbl = String(tableName || '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '')
      .slice(0, 28);
    return `${host}_${tbl}`.slice(0, 80) || 'default';
  } catch {
    const tbl = String(tableName || '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '')
      .slice(0, 40);
    return tbl || 'default';
  }
}

function getVersionMapKey(domain: SharedCacheDomain, namespace: string): string {
  return `${domain}::${namespace}`;
}

export function getLocalSharedCacheVersion(domain: SharedCacheDomain, namespace: string): {
  version: number;
  syncedAt: number;
} | null {
  return localSyncedVersions.get(getVersionMapKey(domain, namespace)) || null;
}

export function setLocalSharedCacheVersion(
  domain: SharedCacheDomain,
  namespace: string,
  version: number
): void {
  if (typeof version === 'number' && version > 0) {
    localSyncedVersions.set(getVersionMapKey(domain, namespace), {
      version,
      syncedAt: Date.now()
    });
  }
}

export function clearLocalSharedCacheVersions(): void {
  localSyncedVersions.clear();
}

export async function tryCheckSharedServerCacheMeta(
  domain: SharedCacheDomain,
  namespace: string,
  timeoutMs = 1500
): Promise<SharedServerCacheMeta | null> {
  if (isDemoMode() || !hasLocalServerBackend()) return null;
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const res = await safeBackendFetch(
      `/api/shared-cache/${encodeURIComponent(domain)}/meta?ns=${encodeURIComponent(namespace)}`,
      {
        method: 'GET',
        headers: { 'X-Requested-With': SHARED_CACHE_REQUEST_HEADER },
        signal: controller?.signal
      }
    );
    if (timer) clearTimeout(timer);
    if (!res || !res.ok) return null;
    const json = await res.json();
    if (!json || typeof json !== 'object') return null;
    return {
      hasData: Boolean(json.hasData),
      version: Number(json.version) || 0,
      updatedAt: Number(json.updatedAt) || 0,
      maxCursorIso: typeof json.maxCursorIso === 'string' ? json.maxCursorIso : null,
      rowCount: Number(json.rowCount) || 0,
      fresh: Boolean(json.fresh),
      ageMs: Number(json.ageMs) || 0
    };
  } catch {
    return null;
  }
}

export async function tryReadSharedServerCache<T>(
  domain: SharedCacheDomain,
  namespace: string,
  timeoutMs = 3000
): Promise<SharedServerCacheReadResult<T>> {
  if (isDemoMode() || !hasLocalServerBackend()) return { hit: false };
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const res = await safeBackendFetch(
      `/api/shared-cache/${encodeURIComponent(domain)}?ns=${encodeURIComponent(namespace)}`,
      {
        method: 'GET',
        headers: { 'X-Requested-With': SHARED_CACHE_REQUEST_HEADER },
        signal: controller?.signal
      }
    );
    if (timer) clearTimeout(timer);
    if (!res || !res.ok) return { hit: false };
    const json = await res.json();
    if (!json?.hit || json.data === undefined) return { hit: false };

    const version = Number(json.version) || 0;
    if (version > 0) {
      setLocalSharedCacheVersion(domain, namespace, version);
    }

    return {
      hit: true,
      data: json.data as T,
      version,
      updatedAt: Number(json.updatedAt) || Date.now(),
      maxCursorIso: typeof json.maxCursorIso === 'string' ? json.maxCursorIso : null
    };
  } catch {
    return { hit: false };
  }
}

export async function publishSharedServerCache<T>(
  domain: SharedCacheDomain,
  namespace: string,
  data: T,
  maxCursorIso?: string | null
): Promise<number | null> {
  if (isDemoMode() || !hasLocalServerBackend()) return null;
  try {
    const res = await safeBackendFetch(
      `/api/shared-cache/${encodeURIComponent(domain)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': SHARED_CACHE_REQUEST_HEADER
        },
        body: JSON.stringify({
          ns: namespace,
          data,
          maxCursorIso: maxCursorIso || null
        })
      }
    );
    if (!res || !res.ok) return null;
    const json = await res.json();
    const version = Number(json?.version) || 0;
    if (version > 0) {
      setLocalSharedCacheVersion(domain, namespace, version);
      return version;
    }
    return null;
  } catch {
    return null;
  }
}

export function invalidateLocalSharedCacheVersion(
  domain: SharedCacheDomain,
  namespace?: string
): void {
  if (namespace) {
    localSyncedVersions.delete(getVersionMapKey(domain, namespace));
    return;
  }
  for (const key of Array.from(localSyncedVersions.keys())) {
    if (key.startsWith(`${domain}::`)) {
      localSyncedVersions.delete(key);
    }
  }
}

export async function invalidateSharedServerCache(
  domain: SharedCacheDomain,
  namespace?: string
): Promise<void> {
  if (isDemoMode()) return;
  invalidateLocalSharedCacheVersion(domain, namespace);
  if (!hasLocalServerBackend()) return;
  try {
    await safeBackendFetch(
      `/api/shared-cache/${encodeURIComponent(domain)}/invalidate`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': SHARED_CACHE_REQUEST_HEADER
        },
        body: JSON.stringify({ ns: namespace || '' })
      }
    );
  } catch {
    // Non-blocking best-effort invalidation
  }
}

export async function clearAllSharedServerCaches(): Promise<void> {
  clearLocalSharedCacheVersions();
  if (isDemoMode() || !hasLocalServerBackend()) return;
  await Promise.all([
    invalidateSharedServerCache('medicines'),
    invalidateSharedServerCache('discounts_promos'),
    invalidateSharedServerCache('mitra')
  ]);
}
