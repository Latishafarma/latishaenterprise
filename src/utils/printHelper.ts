import {
  getSavedPharmacyProfile,
  getSavedAPJProfile,
  getSavedDPJProfile,
  syncFacilityProfileToServer
} from './facilityProfileHelper';
import { demoGetItem, demoSetItem, isDemoMode } from './demoSandbox';
import { hasLocalServerBackend, safeBackendFetch } from './serverBridgeHelper';

export const PRINT_PAYLOAD_KEY_MAP: Record<string, string> = {
  rme: 'latisha_active_print_rme',
  'rme-manual': 'latisha_active_print_rme_manual',
  'informed-consent': 'latisha_active_print_informed_consent',
  'copy-resep': 'latisha_active_print_rme',
  'surat-sakit': 'latisha_active_print_rme',
  'laporan-morbiditas': 'latisha_active_print_morbiditas',
  'hasil-lab': 'latisha_active_print_lab',
  'faktur-penjualan': 'latisha_active_print_trx',
  'kwitansi-penjualan': 'latisha_active_print_trx',
  'struk-pos': 'latisha_active_print_receipt',
  'kartu-pasien': 'latisha_active_print_patient',
  'nota-retur': 'latisha_active_print_retur',
  'retur-pembelian': 'latisha_active_print_retur',
  'telaah-drp': 'latisha_active_print_drp',
  'skrining-resep': 'latisha_active_print_skrining',
  'etiket-obat': 'latisha_active_print_etiket',
  'surat-pesanan': 'latisha_active_print_sp',
  'mutasi-stok': 'latisha_active_print_stock_card',
  'kartu-stok': 'latisha_active_print_stock_card'
};

// Keys that must NEVER be placed in the HTTP query string (to prevent 414 Request-URI Too Large)
const HASH_ONLY_PARAM_KEYS = new Set(['_pharm', '_apj', '_dpj', '_payload', 'data']);
const MAX_SINGLE_QUERY_PARAM_LENGTH = 200;
const MAX_TOTAL_QUERY_STRING_LENGTH = 1500;
// Hash fragments are strictly client-side (never sent to HTTP servers/proxies), so up to 250KB is safe
const MAX_HASH_INLINE_PAYLOAD_LENGTH = 250000;

/**
 * Merges URL query parameters (?...) and client-side hash parameters (#...) into a single
 * URLSearchParams instance. Because hash fragments are never sent to the HTTP server/proxy,
 * heavy inline print payloads can be passed safely without causing HTTP 414 errors.
 */
export function getMergedPrintSearchParams(): URLSearchParams {
  if (typeof window === 'undefined') return new URLSearchParams();
  const merged = new URLSearchParams(window.location.search || '');
  try {
    const rawHash = (window.location.hash || '').replace(/^#/, '');
    if (rawHash && rawHash.includes('=')) {
      const hashParams = new URLSearchParams(rawHash);
      hashParams.forEach((value, key) => {
        if (!merged.has(key)) {
          merged.set(key, value);
        }
      });
    }
  } catch {}
  return merged;
}

/**
 * Saves an active print payload cleanly to BOTH sessionStorage and localStorage (via demoSetItem)
 * so neither storage can drift stale, and returns the serialized JSON string.
 */
export function saveActivePrintPayload(storageKey: string, data: unknown): string {
  const serialized = typeof data === 'string' ? data : JSON.stringify(data);
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(storageKey, serialized);
    }
  } catch {}
  try {
    demoSetItem(storageKey, serialized);
  } catch {}
  return serialized;
}

/**
 * Reads the active print payload for the current print tab in strict isolation priority:
 * 1. Inline URL hash `_payload` (100% bound to THIS tab, immune to localStorage 5MB quota or cross-tab races)
 * 2. Tab-scoped `sessionStorage` keyed by print token (`_pt`) or mode storage key
 * 3. Shared `localStorage` via `demoGetItem` fallback
 */
export function readActivePrintPayload<T = any>(
  mode: string,
  searchParams?: URLSearchParams
): T | null {
  const tryParse = (raw: string | null | undefined): T | null => {
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      try {
        return JSON.parse(decodeURIComponent(raw)) as T;
      } catch {
        return null;
      }
    }
  };

  // 1. Highest priority: exact inline payload passed directly in URL hash for this tab
  const inlineRaw = searchParams?.get('_payload');
  if (inlineRaw) {
    const parsed = tryParse(inlineRaw);
    if (parsed !== null) return parsed;
  }

  const storageKey = PRINT_PAYLOAD_KEY_MAP[mode];
  if (!storageKey) return null;

  // 2. Second priority: tab-isolated sessionStorage (token-scoped first, then mode key)
  const printToken = searchParams?.get('_pt') || '';
  if (typeof sessionStorage !== 'undefined') {
    try {
      if (printToken) {
        const tokenVal = sessionStorage.getItem(`${storageKey}__${printToken}`);
        const parsed = tryParse(tokenVal);
        if (parsed !== null) return parsed;
      }
      const sessionVal = sessionStorage.getItem(storageKey);
      const parsed = tryParse(sessionVal);
      if (parsed !== null) return parsed;
    } catch {}
  }

  // 3. Fallback: localStorage via demoGetItem
  try {
    const localVal = demoGetItem(storageKey);
    const parsed = tryParse(localVal);
    if (parsed !== null) return parsed;
  } catch {}

  return null;
}

/**
 * Universal print window helper that opens a clean top-level tab
 * to bypass iframe sandbox restrictions (e.g. 'Ignored call to print()')
 * while keeping HTTP Request-URI strictly short to prevent 414 Request-URI Too Large.
 *
 * Pass `directPayload` whenever printing a specific record so the exact clicked object
 * travels directly into the new tab even if localStorage is full (5MB quota) or stale.
 */
export function openPrintWindow(
  mode: string,
  params: Record<string, string> = {},
  directPayload?: unknown
) {
  const demoActive = isDemoMode();
  const backendAvailable = hasLocalServerBackend();
  const queryParams = new URLSearchParams();
  const hashParams = new URLSearchParams();

  queryParams.set('print', mode);

  // Route short routing/filter params to query string, and large/sensitive payloads to client-side hash
  Object.entries(params || {}).forEach(([key, rawVal]) => {
    if (rawVal === undefined || rawVal === null) return;
    const val = String(rawVal);
    const shouldGoToHash =
      HASH_ONLY_PARAM_KEYS.has(key) ||
      val.length > MAX_SINGLE_QUERY_PARAM_LENGTH ||
      queryParams.toString().length + key.length + encodeURIComponent(val).length + 4 >
        MAX_TOTAL_QUERY_STRING_LENGTH;

    if (shouldGoToHash) {
      hashParams.set(key, val);
    } else {
      queryParams.set(key, val);
    }
  });

  if (demoActive && !queryParams.get('mode')) {
    queryParams.set('mode', 'demo');
  }

  try {
    const pharmProfile = getSavedPharmacyProfile();
    const apjProfile = getSavedAPJProfile();
    const dpjProfile = getSavedDPJProfile();

    if (pharmProfile.logoUrl) {
      try {
        demoSetItem('latisha_facility_logo', pharmProfile.logoUrl);
      } catch {}
    }

    if (!demoActive && backendAvailable) {
      syncFacilityProfileToServer({
        pharmacy: pharmProfile,
        apj: apjProfile,
        dpj: dpjProfile
      });
    }

    const { logoUrl, ...pharmWithoutLogo } = pharmProfile;
    const pharmForHash = logoUrl
      ? demoActive || !backendAvailable
        ? logoUrl.length < 4000
          ? pharmProfile
          : pharmWithoutLogo
        : { ...pharmWithoutLogo, logoUrl: `/api/facility-logo?t=${Date.now()}` }
      : pharmWithoutLogo;

    // Place profile JSON strictly in the URL fragment (#) so it is NEVER sent in the HTTP Request-URI
    hashParams.set('_pharm', JSON.stringify(pharmForHash));
    hashParams.set('_apj', JSON.stringify(apjProfile));
    hashParams.set('_dpj', JSON.stringify(dpjProfile));

    const savedUserName = demoGetItem('latisha_user_name');
    if (savedUserName && !queryParams.get('petugas') && !hashParams.get('petugas')) {
      if (savedUserName.length <= 100 && queryParams.toString().length < MAX_TOTAL_QUERY_STRING_LENGTH) {
        queryParams.set('petugas', savedUserName);
      } else {
        hashParams.set('petugas', savedUserName);
      }
    }

    const storageKey = PRINT_PAYLOAD_KEY_MAP[mode];
    let rawPayload: string | null = null;

    if (directPayload !== undefined && directPayload !== null) {
      rawPayload =
        typeof directPayload === 'string' ? directPayload : JSON.stringify(directPayload);
      if (storageKey) {
        saveActivePrintPayload(storageKey, rawPayload);
      }
    } else if (storageKey) {
      // IMPORTANT: Prefer demoGetItem (localStorage) over stale sessionStorage because many callers
      // historically called demoSetItem() without updating sessionStorage.
      const localVal = demoGetItem(storageKey);
      const sessionVal =
        typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(storageKey) : null;
      rawPayload = localVal || sessionVal || null;
      if (rawPayload && typeof sessionStorage !== 'undefined') {
        try {
          sessionStorage.setItem(storageKey, rawPayload);
        } catch {}
      }
    }

    if (storageKey && rawPayload) {
      const printToken = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      queryParams.set('_pt', printToken);

      if (!demoActive && backendAvailable) {
        // Store under token-scoped key so concurrent tabs/users NEVER overwrite each other's document
        void safeBackendFetch('/api/print-payload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          keepalive: true,
          body: JSON.stringify({ key: `${storageKey}__${printToken}`, payload: rawPayload })
        });
      }

      // Put inline payload ONLY in the client-side hash fragment (#), never in ?query
      if (rawPayload.length < MAX_HASH_INLINE_PAYLOAD_LENGTH) {
        hashParams.set('_payload', rawPayload);
      }
    }
  } catch (e) {
    console.warn('Error serializing print parameters:', e);
  }

  const queryStr = queryParams.toString();
  const hashStr = hashParams.toString();
  const printUrl = hashStr ? `?${queryStr}#${hashStr}` : `?${queryStr}`;

  let opened = false;
  try {
    const win = window.open(printUrl, '_blank');
    if (win) {
      opened = true;
    }
  } catch (e) {
    console.warn('window.open blocked:', e);
  }

  // Fallback anchor click to ensure popup is not blocked
  if (!opened) {
    try {
      const a = document.createElement('a');
      a.href = printUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      opened = true;
    } catch (e) {
      console.warn('Fallback anchor click blocked:', e);
    }
  }
}

/**
 * Normalizes a document title into a safe, clean PDF download filename
 * (replaces slashes with dashes and strips OS-illegal characters).
 */
export function sanitizeDownloadFileName(raw: string, fallback = 'Dokumen-Apotek'): string {
  const cleaned = String(raw || '')
    .replace(/[\/\\]+/g, '-')
    .replace(/[:*?"<>|\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*-\s*-\s*/g, ' - ')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > 140 ? cleaned.slice(0, 140).trim() : cleaned;
}

export function setPrintDocumentTitle(title: string): string {
  const sanitized = sanitizeDownloadFileName(title);
  if (typeof document !== 'undefined' && sanitized && document.title !== sanitized) {
    document.title = sanitized;
  }
  return sanitized;
}

export function printWithDocumentTitle(title: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const previousTitle = document.title;
  const sanitized = sanitizeDownloadFileName(title);
  let restored = false;

  const restoreTitle = () => {
    if (restored) return;
    restored = true;
    window.removeEventListener('afterprint', restoreTitle);
    try {
      document.title = previousTitle;
    } catch {}
  };

  try {
    if (sanitized) document.title = sanitized;
    window.addEventListener('afterprint', restoreTitle, { once: true });
    window.print();
  } finally {
    window.setTimeout(restoreTitle, 1500);
  }
}
