import type {
  DutySchedule,
  Medicine,
  Mitra,
  MitraOrder,
  OnlineRegistration,
  Patient,
  PromoAd,
  SalesDiscount,
  StaffAttendanceRecord
} from '../types';
import { INITIAL_DUTY_SCHEDULES, INITIAL_MEDICINES } from '../data/initialData';
import { demoGetItem, isDemoMode } from './demoSandbox';
import { hasLocalServerBackend, safeBackendFetch } from './serverBridgeHelper';
import {
  fetchMitraOrdersFromSupabase,
  syncMitraOrderToSupabase,
  deleteMitraOrderFromSupabase
} from './supabaseClient';
import { notifyExternalTableMutation } from './realtimeSyncBus';

export async function fetchPortalPromosDiscountsFromServer(): Promise<{
  promos: PromoAd[];
  discounts: SalesDiscount[];
} | null> {
  if (isDemoMode()) return null;
  try {
    const res = await safeBackendFetch('/api/promo-discount');
    if (res && res.ok) {
      const json = await res.json();
      return {
        promos: Array.isArray(json?.promos) ? (json.promos as PromoAd[]) : [],
        discounts: Array.isArray(json?.discounts) ? (json.discounts as SalesDiscount[]) : []
      };
    }
  } catch {
    // non-fatal
  }
  return null;
}

export async function savePromosDiscountsToServer(payload: {
  discounts: SalesDiscount[];
  promos: PromoAd[];
}): Promise<{ ok: boolean }> {
  if (isDemoMode()) return { ok: true };
  try {
    const res = await safeBackendFetch('/api/promo-discount', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const ok = Boolean(res && res.ok);
    if (ok) notifyExternalTableMutation('promo_diskon', 'upsert');
    return { ok };
  } catch {
    return { ok: false };
  }
}

export async function fetchFacilityProfileFromServer(): Promise<{
  pharmacy?: Record<string, any>;
  apj?: Record<string, any>;
  dpj?: Record<string, any>;
  rolePermissions?: Record<string, string[]>;
  updatedAt?: number;
} | null> {
  if (isDemoMode()) return null;
  try {
    const res = await safeBackendFetch('/api/facility-profile');
    if (res && res.ok) {
      const json = await res.json();
      if (json && typeof json === 'object') return json;
    }
  } catch {
    // non-fatal
  }
  return null;
}

export async function saveFacilityProfileToServer(payload: {
  pharmacy?: Record<string, any>;
  apj?: Record<string, any>;
  dpj?: Record<string, any>;
  rolePermissions?: Record<string, string[]>;
}): Promise<{ ok: boolean }> {
  if (isDemoMode()) return { ok: true };
  try {
    const res = await safeBackendFetch('/api/facility-profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const ok = Boolean(res && res.ok);
    if (ok) notifyExternalTableMutation('profil_fasilitas', 'upsert');
    return { ok };
  } catch {
    return { ok: false };
  }
}

export interface PortalSyncHandlers {
  onConnected?: () => void;
  onDisconnected?: () => void;
  onCatalogUpdated?: (updatedAt: number) => void;
  onOrderUpdated?: (order: MitraOrder) => void;
  onOrdersSynced?: (updatedAt: number) => void;
  onOrderDeleted?: (id: string) => void;
  onMitraUpdated?: (mitra: Mitra) => void;
  onMitraDirectoryUpdated?: (updatedAt: number) => void;
  onMitraDeleted?: (id: string) => void;
  onPromoUpdated?: (updatedAt: number) => void;
  onFacilityUpdated?: (updatedAt: number) => void;
  onOnlineRegUpdated?: (reg: OnlineRegistration) => void;
  onOnlineRegsSynced?: (updatedAt: number) => void;
  onOnlineRegDeleted?: (id: string) => void;
  onSchedulesUpdated?: (updatedAt: number) => void;
  onPatientRegistered?: (patient: Patient) => void;
  onAttendanceUpdated?: (record: StaffAttendanceRecord) => void;
  onAttendanceSynced?: (updatedAt: number) => void;
  onAttendanceDeleted?: (id: string) => void;
}

const getLocalMedicinesFallback = (): Medicine[] => {
  if (typeof window !== 'undefined') {
    try {
      const saved = demoGetItem('latisha_medicines');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore parse errors
    }
  }
  return INITIAL_MEDICINES;
};

export async function fetchPortalCatalogFromServer(): Promise<{
  data: Medicine[];
  source: 'server' | 'local';
  updatedAt?: number;
  error?: string;
}> {
  if (isDemoMode()) {
    return { data: getLocalMedicinesFallback(), source: 'local' };
  }
  try {
    const res = await safeBackendFetch('/api/portal-store/catalog');
    if (res && res.ok) {
      const json = await res.json();
      if (Array.isArray(json?.items) && json.items.length > 0) {
        return {
          data: json.items as Medicine[],
          source: 'server',
          updatedAt: Number(json.updatedAt) || 0
        };
      }
    }
  } catch (err: any) {
    return {
      data: getLocalMedicinesFallback(),
      source: 'local',
      error: err?.message || 'Gagal memuat katalog dari server internal'
    };
  }
  return { data: getLocalMedicinesFallback(), source: 'local' };
}

export async function pushPortalCatalogToServer(
  items: Medicine[]
): Promise<{ ok: boolean; count?: number }> {
  if (isDemoMode() || !Array.isArray(items) || items.length === 0) {
    return { ok: false };
  }
  try {
    const res = await safeBackendFetch('/api/portal-store/catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items })
    });
    if (res && res.ok) {
      const json = await res.json();
      return { ok: Boolean(json?.ok), count: Number(json?.count) || items.length };
    }
  } catch {
    // non-fatal background sync
  }
  return { ok: false };
}

export async function fetchPortalMitraDirectoryFromServer(): Promise<{
  data: Mitra[];
  updatedAt?: number;
  error?: string;
}> {
  if (isDemoMode()) {
    return { data: [] };
  }
  try {
    const res = await safeBackendFetch('/api/portal-store/mitra-directory');
    if (res && res.ok) {
      const json = await res.json();
      if (Array.isArray(json?.items)) {
        return {
          data: json.items as Mitra[],
          updatedAt: Number(json.updatedAt) || 0
        };
      }
    }
    return { data: [], error: 'Server direktori mitra belum merespons.' };
  } catch (err: any) {
    return { data: [], error: err?.message || 'Gagal memuat daftar mitra dari server.' };
  }
}

export async function pushPortalMitraDirectoryToServer(
  items: Mitra[]
): Promise<{ ok: boolean; count?: number }> {
  if (isDemoMode() || !Array.isArray(items)) {
    return { ok: false };
  }
  try {
    const lightweight = items.map((m) => {
      if (
        typeof m.licenseFileUrl === 'string' &&
        m.licenseFileUrl.startsWith('data:') &&
        m.licenseFileUrl.length > 200_000
      ) {
        return {
          ...m,
          licenseFileUrl: `/api/mitra-registrations/${encodeURIComponent(m.id)}/file`
        };
      }
      return m;
    });
    const res = await safeBackendFetch('/api/portal-store/mitra-directory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: lightweight })
    });
    if (res && res.ok) {
      const json = await res.json();
      return { ok: Boolean(json?.ok), count: Number(json?.count) || items.length };
    }
  } catch {
    // non-fatal
  }
  return { ok: false };
}

export async function verifyPortalMitraLoginFromServer(
  mitraName: string,
  mitraId: string
): Promise<{ mitra: Mitra | null; error?: string }> {
  if (isDemoMode()) {
    return { mitra: null };
  }
  try {
    const res = await safeBackendFetch('/api/portal-store/mitra-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mitraName, mitraId })
    });
    if (res && res.ok) {
      const json = await res.json();
      return { mitra: (json?.mitra as Mitra) || null };
    }
    return { mitra: null, error: 'Gagal memverifikasi akun mitra pada server internal.' };
  } catch (err: any) {
    return { mitra: null, error: err?.message || 'Koneksi server verifikasi mitra terputus.' };
  }
}

export async function fetchPortalOrdersFromServer(): Promise<{
  data: MitraOrder[] | null;
  updatedAt?: number;
  error?: string;
}> {
  if (isDemoMode()) {
    return { data: [] };
  }
  try {
    const res = await safeBackendFetch('/api/portal-store/orders');
    if (res && res.ok) {
      const json = await res.json();
      if (Array.isArray(json?.items)) {
        return {
          data: json.items as MitraOrder[],
          updatedAt: Number(json.updatedAt) || 0
        };
      }
    }
  } catch {
    // fallback to Supabase below
  }

  // Fallback for static hosting (e.g. GitHub Pages) or when local Express server is unavailable
  try {
    const sbRes = await fetchMitraOrdersFromSupabase();
    if (sbRes.data) {
      return {
        data: sbRes.data,
        updatedAt: Date.now()
      };
    }
    return { data: null, error: sbRes.error || 'Server pesanan internal belum merespons.' };
  } catch (err: any) {
    return { data: null, error: err?.message || 'Gagal memuat pesanan dari server.' };
  }
}

export async function savePortalOrderToServer(
  order: MitraOrder
): Promise<{ success: boolean; cloudSynced?: boolean; order?: MitraOrder; error?: string }> {
  if (isDemoMode()) {
    return { success: true, cloudSynced: true, order };
  }
  let localOk = false;
  let savedOrder: MitraOrder = order;
  let localErr = '';

  try {
    const res = await safeBackendFetch('/api/portal-store/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order })
    });
    if (res && res.ok) {
      const json = await res.json();
      localOk = Boolean(json?.ok);
      if (json?.order) savedOrder = json.order as MitraOrder;
    } else if (res) {
      try {
        const j = await res.json();
        if (j?.error) localErr = String(j.error);
      } catch {
        // ignore
      }
    }
  } catch (err: any) {
    localErr = err?.message || 'Koneksi ke server internal terputus.';
  }

  // Mirror/fallback to Supabase pesanan_mitra so static hosting & multi-device stay strictly consistent
  if (localOk) {
    let cloudSynced = false;
    try {
      const sbRes = await syncMitraOrderToSupabase(savedOrder);
      cloudSynced = Boolean(sbRes.success);
    } catch {
      cloudSynced = false;
    }
    return { success: true, cloudSynced, order: savedOrder };
  }

  try {
    const sbRes = await syncMitraOrderToSupabase(order);
    if (sbRes.success) {
      return { success: true, cloudSynced: true, order };
    }
    return {
      success: false,
      cloudSynced: false,
      error: sbRes.error || localErr || 'Gagal menyimpan pesanan.'
    };
  } catch (err: any) {
    return {
      success: false,
      cloudSynced: false,
      error: err?.message || localErr || 'Gagal menyimpan pesanan.'
    };
  }
}

export async function pushBulkPortalOrdersToServer(
  orders: MitraOrder[]
): Promise<{ success: boolean; count?: number }> {
  if (isDemoMode() || !Array.isArray(orders) || orders.length === 0) {
    return { success: false };
  }
  try {
    const res = await safeBackendFetch('/api/portal-store/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orders })
    });
    if (res && res.ok) {
      const json = await res.json();
      return { success: Boolean(json?.ok), count: Number(json?.count) || orders.length };
    }
  } catch {
    // non-fatal
  }
  return { success: false };
}

export async function deletePortalOrderFromServer(
  orderId: string
): Promise<{ success: boolean; error?: string }> {
  if (isDemoMode()) {
    return { success: true };
  }
  const cleanId = String(orderId || '').trim();
  if (!cleanId) return { success: false, error: 'ID pesanan kosong.' };
  let localOk = false;
  try {
    const res = await safeBackendFetch(`/api/portal-store/orders/${encodeURIComponent(cleanId)}`, {
      method: 'DELETE'
    });
    if (res && res.ok) {
      localOk = true;
    }
  } catch {
    // fallback to Supabase below
  }

  if (localOk) {
    void deleteMitraOrderFromSupabase(cleanId).catch(() => {});
    return { success: true };
  }

  try {
    const sbRes = await deleteMitraOrderFromSupabase(cleanId);
    if (sbRes.success) {
      return { success: true };
    }
    return { success: false, error: sbRes.error || 'Gagal menghapus pesanan.' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Koneksi hapus pesanan terputus.' };
  }
}

// =========================================================================
// ONLINE PATIENT REGISTRATION, SCHEDULES & NIK LOOKUP (0% KUOTA SUPABASE)
// =========================================================================

export async function fetchOnlineRegistrationsFromServer(): Promise<{
  data: OnlineRegistration[] | null;
  updatedAt?: number;
  error?: string;
}> {
  if (isDemoMode()) return { data: [] };
  try {
    const res = await safeBackendFetch('/api/portal-store/online-registrations');
    if (res && res.ok) {
      const json = await res.json();
      if (Array.isArray(json?.items)) {
        return { data: json.items as OnlineRegistration[], updatedAt: Number(json.updatedAt) || 0 };
      }
    }
    return { data: null, error: 'Server pendaftaran online belum merespons.' };
  } catch (err: any) {
    return { data: null, error: err?.message || 'Gagal memuat pendaftaran online.' };
  }
}

export async function saveOnlineRegistrationToServer(
  registration: OnlineRegistration
): Promise<{ success: boolean; registration?: OnlineRegistration; error?: string }> {
  if (isDemoMode()) return { success: true, registration };
  try {
    const res = await safeBackendFetch('/api/portal-store/online-registrations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ registration })
    });
    if (res && res.ok) {
      const json = await res.json();
      return { success: Boolean(json?.ok), registration: json?.registration || registration };
    }
    return { success: false, error: 'Gagal mengirim pendaftaran online ke server internal.' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Koneksi ke server internal terputus.' };
  }
}

export async function pushBulkOnlineRegistrationsToServer(
  registrations: OnlineRegistration[]
): Promise<{ success: boolean; count?: number }> {
  if (isDemoMode() || !Array.isArray(registrations) || registrations.length === 0) {
    return { success: false };
  }
  try {
    const res = await safeBackendFetch('/api/portal-store/online-registrations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ registrations })
    });
    if (res && res.ok) {
      const json = await res.json();
      return { success: Boolean(json?.ok), count: Number(json?.count) || registrations.length };
    }
  } catch {
    // non-fatal
  }
  return { success: false };
}

export async function deleteOnlineRegistrationFromServer(
  regId: string
): Promise<{ success: boolean }> {
  if (isDemoMode()) return { success: true };
  try {
    const res = await safeBackendFetch(
      `/api/portal-store/online-registrations/${encodeURIComponent(regId)}`,
      { method: 'DELETE' }
    );
    return { success: Boolean(res && res.ok) };
  } catch {
    return { success: false };
  }
}

export async function lookupOnlineRegistrationFromServer(
  query: string
): Promise<OnlineRegistration[]> {
  if (isDemoMode()) return [];
  try {
    const res = await safeBackendFetch(
      `/api/portal-store/online-registrations/lookup?q=${encodeURIComponent(query)}`
    );
    if (res && res.ok) {
      const json = await res.json();
      return Array.isArray(json?.items) ? (json.items as OnlineRegistration[]) : [];
    }
  } catch {
    // non-fatal
  }
  return [];
}

export async function fetchPortalSchedulesFromServer(): Promise<{
  data: DutySchedule[];
  source: 'server' | 'local';
}> {
  if (!isDemoMode()) {
    try {
      const res = await safeBackendFetch('/api/portal-store/schedules');
      if (res && res.ok) {
        const json = await res.json();
        if (Array.isArray(json?.items) && json.items.length > 0) {
          return { data: json.items as DutySchedule[], source: 'server' };
        }
      }
    } catch {
      // fallback local
    }
  }
  try {
    const saved = demoGetItem('latisha_schedules');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return { data: parsed as DutySchedule[], source: 'local' };
      }
    }
  } catch {
    // ignore
  }
  return { data: INITIAL_DUTY_SCHEDULES, source: 'local' };
}

export async function pushPortalSchedulesToServer(
  items: DutySchedule[]
): Promise<{ ok: boolean }> {
  if (isDemoMode() || !Array.isArray(items) || items.length === 0) return { ok: false };
  try {
    const res = await safeBackendFetch('/api/portal-store/schedules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items })
    });
    return { ok: Boolean(res && res.ok) };
  } catch {
    return { ok: false };
  }
}

export async function pushPortalPatientIndexToServer(
  patients: Patient[]
): Promise<{ ok: boolean }> {
  if (isDemoMode() || !Array.isArray(patients) || patients.length === 0) return { ok: false };
  try {
    const compact = patients
      .filter((p) => String(p?.nik || '').replace(/\D/g, '').length === 16)
      .map((p) => ({
        id: p.id,
        noRm: p.noRm || p.id,
        nik: String(p.nik || '').replace(/\D/g, '').slice(0, 16),
        name: p.name,
        birthDate: p.birthDate,
        gender: p.gender,
        phone: p.phone,
        address: p.address,
        allergy: p.allergy,
        category: p.category
      }));
    if (compact.length === 0) return { ok: false };
    const res = await safeBackendFetch('/api/portal-store/patient-index', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: compact })
    });
    return { ok: Boolean(res && res.ok) };
  } catch {
    return { ok: false };
  }
}

export async function lookupPatientByNikFromServer(
  cleanNik: string,
  localPatients?: Patient[]
): Promise<{ found: boolean; patient: Patient | null }> {
  const digits = String(cleanNik || '').replace(/\D/g, '');
  if (digits.length !== 16) return { found: false, patient: null };

  // 1. Check in-memory / localStorage first (0 network)
  const localPool: Patient[] = Array.isArray(localPatients) && localPatients.length > 0
    ? localPatients
    : (() => {
        try {
          const raw = demoGetItem('latisha_patients');
          const parsed = raw ? JSON.parse(raw) : [];
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })();
  const localHit = localPool.find((p) => String(p?.nik || '').replace(/\D/g, '') === digits);
  if (localHit) {
    return { found: true, patient: localHit };
  }

  // 2. Check internal server NIK index (0% Supabase)
  if (!isDemoMode()) {
    try {
      const res = await safeBackendFetch('/api/portal-store/patient-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nik: digits })
      });
      if (res && res.ok) {
        const json = await res.json();
        if (json?.found && json?.patient) {
          return { found: true, patient: json.patient as Patient };
        }
      }
    } catch {
      // non-fatal
    }
  }
  return { found: false, patient: null };
}

export async function checkOrRegisterPatientOnServer(payload: {
  nik: string;
  name: string;
  birthDate: string;
  gender: 'Laki-laki' | 'Perempuan';
  phone: string;
  address: string;
  allergy: string;
  category?: string;
}): Promise<{ patient: any; isNew: boolean; message: string }> {
  const cleanNik = String(payload.nik || '').replace(/\D/g, '');
  if (!isDemoMode()) {
    try {
      const res = await safeBackendFetch('/api/portal-store/patient-register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, nik: cleanNik })
      });
      if (res && res.ok) {
        const json = await res.json();
        if (json?.ok && json?.patient) {
          return {
            patient: json.patient,
            isNew: Boolean(json.isNew),
            message: String(json.message || 'Pendaftaran berhasil tersinkron ke sistem klinik.')
          };
        }
      }
    } catch {
      // fallback local below
    }
  }
  const fallbackRm = `RM-${Date.now().toString().slice(-6)}`;
  return {
    patient: {
      id: fallbackRm,
      noRm: fallbackRm,
      ...payload,
      nik: cleanNik
    },
    isNew: true,
    message: isDemoMode()
      ? `Mode Demo: Pasien terdaftar lokal (${fallbackRm}).`
      : `Pendaftaran tersimpan (${fallbackRm}).`
  };
}

// =========================================================================
// STAFF ATTENDANCE STORE (100% SERVER INTERNAL — 0% KUOTA SUPABASE)
// =========================================================================

export async function fetchAttendanceFromServer(): Promise<{
  data: StaffAttendanceRecord[] | null;
  updatedAt?: number;
  error?: string;
}> {
  if (isDemoMode()) return { data: [] };
  try {
    const res = await safeBackendFetch('/api/portal-store/attendance');
    if (res && res.ok) {
      const json = await res.json();
      if (Array.isArray(json?.items)) {
        return {
          data: json.items as StaffAttendanceRecord[],
          updatedAt: Number(json.updatedAt) || 0
        };
      }
    }
    return { data: null, error: 'Server absensi internal belum merespons.' };
  } catch (err: any) {
    return { data: null, error: err?.message || 'Gagal memuat absensi dari server internal.' };
  }
}

export async function saveAttendanceToServer(
  record: StaffAttendanceRecord
): Promise<{ success: boolean; error?: string }> {
  if (isDemoMode()) return { success: true };
  try {
    const res = await safeBackendFetch('/api/portal-store/attendance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ record })
    });
    return { success: Boolean(res && res.ok) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Koneksi server absensi terputus.' };
  }
}

export async function pushBulkAttendanceToServer(
  records: StaffAttendanceRecord[]
): Promise<{ success: boolean; count?: number }> {
  if (isDemoMode() || !Array.isArray(records) || records.length === 0) {
    return { success: false };
  }
  try {
    const res = await safeBackendFetch('/api/portal-store/attendance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ records })
    });
    if (res && res.ok) {
      const json = await res.json();
      return { success: Boolean(json?.ok), count: Number(json?.count) || records.length };
    }
  } catch {
    // non-fatal
  }
  return { success: false };
}

export async function deleteAttendanceFromServer(
  id: string
): Promise<{ success: boolean; error?: string }> {
  if (isDemoMode()) return { success: true };
  try {
    const res = await safeBackendFetch(
      `/api/portal-store/attendance/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
    return { success: Boolean(res && res.ok) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Koneksi hapus absensi terputus.' };
  }
}

export function connectPortalSyncWebSocket(handlers: PortalSyncHandlers): () => void {
  if (typeof window === 'undefined' || isDemoMode() || !hasLocalServerBackend()) {
    return () => {};
  }

  let disposed = false;
  let ws: WebSocket | null = null;
  let reconnectTimer: number | null = null;
  let pingTimer: number | null = null;
  let reconnectAttempt = 0;

  const clearTimers = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pingTimer !== null) {
      window.clearInterval(pingTimer);
      pingTimer = null;
    }
  };

  const buildWsUrl = (): string | null => {
    try {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${protocol}//${window.location.host}/ws/portal-sync`;
    } catch {
      return null;
    }
  };

  const scheduleReconnect = () => {
    if (disposed) return;
    clearTimers();
    const delay = Math.min(15000, 2500 * Math.pow(1.6, reconnectAttempt));
    reconnectAttempt = Math.min(reconnectAttempt + 1, 5);
    reconnectTimer = window.setTimeout(connect, delay);
  };

  const connect = () => {
    if (disposed) return;
    const url = buildWsUrl();
    if (!url) return;
    try {
      ws = new WebSocket(url);
    } catch {
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      reconnectAttempt = 0;
      handlers.onConnected?.();
      clearTimers();
      pingTimer = window.setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: 'portal:ping' }));
          } catch {
            // ignore
          }
        }
      }, 30_000);
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data || '{}'));
        if (!msg || typeof msg.type !== 'string') return;
        switch (msg.type) {
          case 'portal:catalog_updated':
            handlers.onCatalogUpdated?.(Number(msg.updatedAt) || Date.now());
            break;
          case 'portal:order_updated':
            if (msg.order?.id) handlers.onOrderUpdated?.(msg.order as MitraOrder);
            break;
          case 'portal:orders_synced':
            handlers.onOrdersSynced?.(Number(msg.updatedAt) || Date.now());
            break;
          case 'portal:order_deleted':
            if (msg.id) handlers.onOrderDeleted?.(String(msg.id));
            break;
          case 'portal:mitra_updated':
            if (msg.mitra?.id) handlers.onMitraUpdated?.(msg.mitra as Mitra);
            break;
          case 'portal:mitra_directory_updated':
            handlers.onMitraDirectoryUpdated?.(Number(msg.updatedAt) || Date.now());
            break;
          case 'portal:mitra_deleted':
            if (msg.id) handlers.onMitraDeleted?.(String(msg.id));
            break;
          case 'portal:promo_updated':
            handlers.onPromoUpdated?.(Number(msg.updatedAt) || Date.now());
            break;
          case 'portal:facility_updated':
            handlers.onFacilityUpdated?.(Number(msg.updatedAt) || Date.now());
            break;
          case 'portal:online_reg_updated':
            if (msg.registration?.id) {
              handlers.onOnlineRegUpdated?.(msg.registration as OnlineRegistration);
            }
            break;
          case 'portal:online_regs_synced':
            handlers.onOnlineRegsSynced?.(Number(msg.updatedAt) || Date.now());
            break;
          case 'portal:online_reg_deleted':
            if (msg.id) handlers.onOnlineRegDeleted?.(String(msg.id));
            break;
          case 'portal:schedules_updated':
            handlers.onSchedulesUpdated?.(Number(msg.updatedAt) || Date.now());
            break;
          case 'portal:patient_registered':
            if (msg.patient?.id) handlers.onPatientRegistered?.(msg.patient as Patient);
            break;
          case 'portal:attendance_updated':
            if (msg.record?.id) {
              handlers.onAttendanceUpdated?.(msg.record as StaffAttendanceRecord);
            }
            break;
          case 'portal:attendance_synced':
            handlers.onAttendanceSynced?.(Number(msg.updatedAt) || Date.now());
            break;
          case 'portal:attendance_deleted':
            if (msg.id) handlers.onAttendanceDeleted?.(String(msg.id));
            break;
          default:
            break;
        }
      } catch {
        // ignore malformed WS frames
      }
    };

    ws.onclose = () => {
      clearTimers();
      handlers.onDisconnected?.();
      scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose will trigger reconnect
    };
  };

  connect();

  return () => {
    disposed = true;
    clearTimers();
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore
      }
      ws = null;
    }
  };
}
