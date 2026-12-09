import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import {
  getLocalSupabaseQuotaTelemetry,
  getSupabaseClient,
  LocalSupabaseQuotaTelemetry
} from './supabaseClient';
import { isDemoMode } from './demoSandbox';
import { hasLocalServerBackend, safeBackendFetch } from './serverBridgeHelper';

export interface ActiveStaffSession {
  sessionId: string;
  staffId: string;
  staffName: string;
  role: string;
  isOwnerAdmin: boolean;
  branchName: string;
  deviceMode: 'Desktop' | 'Mobile';
  activeTab: string;
  activeTabLabel: string;
  pageVisibility: 'visible' | 'hidden';
  connectedAt: number;
  lastActivityAt: number;
  originHost?: string;
  deviceId?: string;
  deviceInfo?: string;
  supabaseStats: LocalSupabaseQuotaTelemetry;
}

export interface QuotaDiagnosticAlert {
  id: string;
  severity: 'high' | 'medium' | 'info';
  title: string;
  detail: string;
  suggestedWarning: string;
}

export interface QuotaDiagnosticsSummary {
  riskLevel: 'safe' | 'watch' | 'high';
  totalReq5Min: number;
  totalWrites5Min: number;
  totalErrors5Min: number;
  totalKb5Min: number;
  topTables: Array<{ table: string; count: number }>;
  alerts: QuotaDiagnosticAlert[];
}

export interface StaffBroadcastAlert {
  id: string;
  message: string;
  severity: 'warning' | 'danger' | 'info';
  targetStaffName: string;
  senderName: string;
  createdAt: string;
  updatedAt: number;
}

export interface StaffPresenceSnapshot {
  sessions: ActiveStaffSession[];
  onlineCount: number;
  nonAdminOnlineCount: number;
  diagnostics: QuotaDiagnosticsSummary;
  activeAlert: StaffBroadcastAlert | null;
  serverTime: number;
}

interface AlertEnvelope {
  activeAlert: StaffBroadcastAlert | null;
  updatedAt: number;
}

const MENU_TAB_LABELS: Record<string, string> = {
  dashboard: 'Dashboard Eksekutif',
  'fo-antrean': 'Live Monitor & Suara Antrean',
  'fo-pasien': 'Master Pasien & Kartu QR',
  'fo-checkin': 'Check-in & Tanda Vital',
  'fo-online': 'Pendaftaran Online Pasien',
  'rme-pemeriksaan': 'Ruang Periksa Dokter (SOAP)',
  'rme-cek-lab': 'Cek Lab & Diagnostik',
  'rme-riwayat': 'Arsip e-RME & Riwayat Medis',
  'rme-laporan': 'Laporan Medis & Morbiditas',
  'rme-jadwal': 'Jadwal Dokter & Petugas',
  'pos-kasir': 'Form POS Kasir Multi-Tier',
  'pos-resep': 'Antrean E-Resep & Skrining',
  'pos-mitra-orders': 'Pesanan Penjualan Mitra',
  'pos-riwayat': 'Riwayat & Faktur Penjualan',
  'inv-master': 'Master Obat & Harga',
  'inv-kelola-produk': 'Kelola Produk (ED)',
  'inv-kartu-stok': 'Mutasi & Kartu Stok',
  'inv-stok-opname': 'Stok Opname Fisik & Sistem',
  'inv-pembelian': 'Pembelian & Faktur PBF',
  'inv-retur-riwayat': 'Retur Pembelian',
  'inv-konsinyasi': 'Produk Konsinyasi',
  'inv-defecta': 'Defecta & Rencana Pengadaan',
  'keuangan-labarugi': 'Laba Rugi & Valuasi Aset',
  'keuangan-pencatatan': 'Pencatatan Keuangan',
  'keuangan-hutang-piutang': 'Hutang & Piutang',
  'keuangan-setting': 'Gaji, Jasa, Fee & Lembur',
  'keuangan-pph': 'Estimasi PPh (WP OP)',
  'sys-cabang': 'Sinkronisasi Multi-Cabang',
  'sys-satusehat': 'Integrasi SATUSEHAT',
  'sys-audit': 'Audit Trail & Riwayat Log',
  'sys-marketing': 'Strategi Marketing',
  'setup-mitra': 'Setup Mitra Faskes',
  'setup-supplier': 'Setup Supplier & PBF',
  'setup-diskon-promo': 'Manajemen Diskon & Promo',
  'setup-metode-pembayaran': 'Metode Pembayaran',
  'setup-database': 'Export & Import Database'
};

const STAFF_PRESENCE_CHANNEL_NAME = 'latisha_staff_presence_global_v1';
const APJ_ALERT_STORAGE_KEY = 'latisha_staff_broadcast_alert_envelope_v1';

export function getMenuTabLabel(activeTab: string, isMobileMode: boolean): string {
  if (isMobileMode) return 'Mode Mobile Lapangan';
  return MENU_TAB_LABELS[activeTab] || activeTab || 'Dashboard';
}

function getOrCreateTabSessionId(): string {
  const storageKey = 'latisha_presence_tab_session_id';
  try {
    const existing = sessionStorage.getItem(storageKey);
    if (existing && existing.length >= 8) return existing;
    const created = `SES-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    sessionStorage.setItem(storageKey, created);
    return created;
  } catch {
    return `SES-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
}

function getOrCreateDeviceId(): string {
  const storageKey = 'latisha_presence_device_id_v1';
  try {
    const existing = localStorage.getItem(storageKey);
    if (existing && existing.length >= 6) return existing;
    const created = `DEV-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    localStorage.setItem(storageKey, created);
    return created;
  } catch {
    return `DEV-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  }
}

function getCompactDeviceInfo(): string {
  if (typeof navigator === 'undefined') return '';
  const ua = String(navigator.userAgent || '');
  let os = 'Perangkat';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  const screenRes =
    typeof window !== 'undefined' && window.screen?.width && window.screen?.height
      ? `${window.screen.width}×${window.screen.height}`
      : '';
  return [os, browser, screenRes].filter(Boolean).join(' · ').slice(0, 64);
}

function getCompactOriginHost(): string {
  if (typeof window === 'undefined') return '';
  const host = String(window.location?.host || '').trim();
  if (!host) return '';
  if (host.length <= 36) return host;
  if (host.endsWith('.run.app')) {
    const prefix = host.split('.')[0] || host;
    return `${prefix.slice(0, 18)}...run.app`;
  }
  return host.slice(0, 36);
}

function buildPresenceWsUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws/staff-presence`;
}

function normalizeSupabaseStats(raw: any): LocalSupabaseQuotaTelemetry {
  const topTables = Array.isArray(raw?.topTables)
    ? raw.topTables
        .slice(0, 4)
        .map((t: any) => ({
          table: String(t?.table || '').slice(0, 60),
          count: Math.max(0, Math.round(Number(t?.count || 0)))
        }))
        .filter((t: any) => t.table)
    : [];
  return {
    requestsLast5Min: Math.max(0, Math.round(Number(raw?.requestsLast5Min || 0))),
    writesLast5Min: Math.max(0, Math.round(Number(raw?.writesLast5Min || 0))),
    failedOr522Last5Min: Math.max(0, Math.round(Number(raw?.failedOr522Last5Min || 0))),
    estimatedKbLast5Min: Math.max(0, Math.round(Number(raw?.estimatedKbLast5Min || 0) * 10) / 10),
    totalRequestsSession: Math.max(0, Math.round(Number(raw?.totalRequestsSession || 0))),
    topTables,
    lastRequestAt: raw?.lastRequestAt ? Number(raw.lastRequestAt) : null
  };
}

function normalizeActiveSession(raw: any, fallbackNow = Date.now()): ActiveStaffSession | null {
  const sessionId = String(raw?.sessionId || '').trim();
  if (!sessionId) return null;
  const connectedAt = Number(raw?.connectedAt || 0);
  const lastActivityAt = Number(raw?.lastActivityAt || 0);
  return {
    sessionId,
    staffId: String(raw?.staffId || '').trim(),
    staffName: String(raw?.staffName || 'Petugas').trim() || 'Petugas',
    role: String(raw?.role || 'Petugas').trim() || 'Petugas',
    isOwnerAdmin: Boolean(raw?.isOwnerAdmin),
    branchName: String(raw?.branchName || 'Pusat').trim() || 'Pusat',
    deviceMode: raw?.deviceMode === 'Mobile' ? 'Mobile' : 'Desktop',
    activeTab: String(raw?.activeTab || 'dashboard').trim(),
    activeTabLabel: String(raw?.activeTabLabel || 'Dashboard').trim(),
    pageVisibility: raw?.pageVisibility === 'hidden' ? 'hidden' : 'visible',
    connectedAt: Number.isFinite(connectedAt) && connectedAt > 0 ? connectedAt : fallbackNow,
    lastActivityAt:
      Number.isFinite(lastActivityAt) && lastActivityAt > 0 ? lastActivityAt : fallbackNow,
    originHost: raw?.originHost ? String(raw.originHost).slice(0, 60) : undefined,
    deviceId: raw?.deviceId ? String(raw.deviceId).slice(0, 32) : undefined,
    deviceInfo: raw?.deviceInfo ? String(raw.deviceInfo).slice(0, 64) : undefined,
    supabaseStats: normalizeSupabaseStats(raw?.supabaseStats)
  };
}

function buildQuotaDiagnostics(sessions: ActiveStaffSession[]): QuotaDiagnosticsSummary {
  const tableTotals = new Map<string, number>();
  const accountCounts = new Map<string, ActiveStaffSession[]>();
  let totalReq5Min = 0;
  let totalWrites5Min = 0;
  let totalErrors5Min = 0;
  let totalKb5Min = 0;

  for (const s of sessions) {
    totalReq5Min += s.supabaseStats.requestsLast5Min;
    totalWrites5Min += s.supabaseStats.writesLast5Min;
    totalErrors5Min += s.supabaseStats.failedOr522Last5Min;
    totalKb5Min += s.supabaseStats.estimatedKbLast5Min;
    for (const t of s.supabaseStats.topTables) {
      tableTotals.set(t.table, (tableTotals.get(t.table) || 0) + t.count);
    }
    const key = (s.staffId || s.staffName || '').trim().toLowerCase();
    if (key) {
      const list = accountCounts.get(key) || [];
      list.push(s);
      accountCounts.set(key, list);
    }
  }

  const alerts: QuotaDiagnosticAlert[] = [];

  // 1. Deteksi Tab/Perangkat Ganda pada Akun yang Sama (prioritas tinggi jika akun APJ / Owner)
  for (const [, list] of accountCounts.entries()) {
    if (list.length > 1) {
      const name = list[0].staffName;
      const isApjAccount = list.some((x) => x.isOwnerAdmin);
      const distinctDeviceIds = new Set(
        list.map((x) => (x.deviceId ? x.deviceId : `legacy-${x.sessionId}`))
      );
      const modes = list
        .map(
          (x) =>
            `${x.deviceInfo || x.deviceMode}${x.originHost ? ` @ ${x.originHost}` : ''} -> ${x.activeTabLabel}`
        )
        .join(' | ');
      alerts.push({
        id: `dup-${name}`,
        severity: isApjAccount || list.length >= 3 ? 'high' : 'medium',
        title: isApjAccount
          ? `Akses Ganda Akun APJ/Owner: ${name} (${list.length} tab · ${distinctDeviceIds.size} perangkat)`
          : `Tab / Sesi Ganda Terdeteksi: ${name} (${list.length} tab aktif)`,
        detail: isApjAccount
          ? `Terdeteksi ${list.length} sesi APJ/Owner aktif bersamaan (${modes}). Gunakan tombol "Keluarkan Sesi" jika ada tab/perangkat lain yang tidak dikenal atau lupa logout.`
          : `Membuka ${list.length} tab bersamaan (${modes}). Setiap tab menjalankan sinkronisasi terpisah sehingga menggandakan konsumsi kuota Supabase.`,
        suggestedWarning: `Halo ${name}, terdeteksi membuka ${list.length} tab aplikasi bersamaan. Mohon tutup tab ganda agar kuota database tetap hemat dan aplikasi lancar.`
      });
    }
  }

  // 2. Deteksi Sesi dengan Frekuensi Request Tinggi
  for (const s of sessions) {
    if (s.supabaseStats.requestsLast5Min >= 25) {
      const topTbl = s.supabaseStats.topTables
        .slice(0, 2)
        .map((t) => `${t.table} (${t.count}x)`)
        .join(', ');
      alerts.push({
        id: `spike-${s.sessionId}`,
        severity: s.supabaseStats.requestsLast5Min >= 50 ? 'high' : 'medium',
        title: `Lonjakan Akses Database: ${s.staffName} (${s.supabaseStats.requestsLast5Min} req/5 mnt)`,
        detail: `Sedang di menu "${s.activeTabLabel}" (${s.deviceMode})${topTbl ? ` · Tabel tertinggi: ${topTbl}` : ''}. Hindari klik Sinkronkan / Refresh halaman berulang kali.`,
        suggestedWarning: `Halo ${s.staffName}, aktivitas sinkronisasi di menu ${s.activeTabLabel} terdeteksi tinggi. Mohon tidak menekan tombol Refresh / Sinkronkan berulang kali.`
      });
    }
  }

  // 3. Deteksi Retry / Error / HTTP 522 / 429 Berulang
  for (const s of sessions) {
    if (s.supabaseStats.failedOr522Last5Min >= 3) {
      alerts.push({
        id: `err-${s.sessionId}`,
        severity: 'high',
        title: `Retry / Gagal Koneksi Berulang: ${s.staffName} (${s.supabaseStats.failedOr522Last5Min}x / 5 mnt)`,
        detail: `Perangkat mengalami error/timeout berulang saat menghubungi Supabase sehingga memicu percobaan ulang otomatis yang memboroskan request.`,
        suggestedWarning: `Halo ${s.staffName}, koneksi internet perangkat Anda terdeteksi tidak stabil. Mohon periksa WiFi/jaringan agar sistem tidak melakukan retry terus-menerus.`
      });
    }
  }

  // 4. Deteksi Tab Latar Belakang (Hidden/Idle) Terbuka > 15 Menit
  const now = Date.now();
  const hiddenLongSessions = sessions.filter(
    (s) => s.pageVisibility === 'hidden' && now - s.connectedAt > 15 * 60 * 1000 && !s.isOwnerAdmin
  );
  if (hiddenLongSessions.length > 0) {
    const names = Array.from(new Set(hiddenLongSessions.map((s) => s.staffName))).join(', ');
    alerts.push({
      id: 'hidden-tabs',
      severity: 'info',
      title: `${hiddenLongSessions.length} Tab Dibiarkan Terbuka di Latar Belakang`,
      detail: `Petugas: ${names}. Membiarkan aplikasi terbuka saat tidak dipakai dapat memicu sinkronisasi berkala setiap kali tab dibuka kembali.`,
      suggestedWarning: `Mohon tutup tab Latisha Enterprise atau logout apabila sudah tidak digunakan agar menghemat kuota server.`
    });
  }

  // 5. Deteksi Egress / Bandwidth Tinggi (> 1.5 MB / 5 menit)
  if (totalKb5Min >= 1536) {
    alerts.push({
      id: 'egress-high',
      severity: totalKb5Min >= 4096 ? 'high' : 'medium',
      title: `Estimasi Transfer Data (Egress) Tinggi: ${(totalKb5Min / 1024).toFixed(2)} MB / 5 mnt`,
      detail: `Total transfer data gabungan seluruh perangkat cukup besar. Hindari reload penuh (F5) atau sinkronisasi seluruh data saat jam sibuk.`,
      suggestedWarning: `Perhatian seluruh petugas: hindari refresh penuh (F5) atau menekan tombol SyncSemuaAkun berulang kali untuk menjaga kuota database.`
    });
  }

  const topTables = Array.from(tableTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([table, count]) => ({ table, count }));

  const hasHigh = alerts.some((a) => a.severity === 'high') || totalReq5Min >= 90;
  const hasMedium = alerts.some((a) => a.severity === 'medium') || totalReq5Min >= 45;
  const riskLevel: 'safe' | 'watch' | 'high' = hasHigh ? 'high' : hasMedium ? 'watch' : 'safe';

  return {
    riskLevel,
    totalReq5Min,
    totalWrites5Min,
    totalErrors5Min,
    totalKb5Min: Math.round(totalKb5Min * 10) / 10,
    topTables,
    alerts
  };
}

function readStoredApjAlertEnvelope(): AlertEnvelope {
  try {
    const raw = localStorage.getItem(APJ_ALERT_STORAGE_KEY);
    if (!raw) return { activeAlert: null, updatedAt: 0 };
    const parsed = JSON.parse(raw);
    const updatedAt = Number(parsed?.updatedAt || 0);
    const activeAlert = parsed?.activeAlert?.message ? (parsed.activeAlert as StaffBroadcastAlert) : null;
    return { activeAlert, updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0 };
  } catch {
    return { activeAlert: null, updatedAt: 0 };
  }
}

function writeStoredApjAlertEnvelope(envelope: AlertEnvelope): void {
  try {
    localStorage.setItem(APJ_ALERT_STORAGE_KEY, JSON.stringify(envelope));
  } catch {
    // ignore storage quota errors
  }
}

const EMPTY_DIAGNOSTICS: QuotaDiagnosticsSummary = {
  riskLevel: 'safe',
  totalReq5Min: 0,
  totalWrites5Min: 0,
  totalErrors5Min: 0,
  totalKb5Min: 0,
  topTables: [],
  alerts: []
};

export interface UseStaffPresenceMonitorParams {
  enabled: boolean;
  staffId: string;
  staffName: string;
  role: string;
  isOwnerAdmin: boolean;
  branchName: string;
  isMobileMode: boolean;
  activeTab: string;
  onForcedLogout?: (info: { issuedBy: string; reason: string }) => void;
}

export function useStaffPresenceMonitor(params: UseStaffPresenceMonitorParams) {
  const {
    enabled,
    staffId,
    staffName,
    role,
    isOwnerAdmin,
    branchName,
    isMobileMode,
    activeTab,
    onForcedLogout
  } = params;

  const sessionIdRef = useRef<string>(getOrCreateTabSessionId());
  const deviceIdRef = useRef<string>(getOrCreateDeviceId());
  const deviceInfoRef = useRef<string>(getCompactDeviceInfo());
  const connectedAtRef = useRef<number>(Date.now());
  const originHostRef = useRef<string>(getCompactOriginHost());
  const onForcedLogoutRef = useRef(onForcedLogout);
  onForcedLogoutRef.current = onForcedLogout;

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef<number>(0);

  const realtimeChannelRef = useRef<RealtimeChannel | null>(null);
  const realtimeSubscribedRef = useRef<boolean>(false);
  const localWsConnectedRef = useRef<boolean>(false);
  const trackDebounceTimerRef = useRef<number | null>(null);
  const lastTrackedStatsKeyRef = useRef<string>('');
  const lastTrackedAtRef = useRef<number>(0);

  const localWsSessionsRef = useRef<ActiveStaffSession[]>([]);
  const realtimeSessionsRef = useRef<ActiveStaffSession[]>([]);

  const initialAlertEnv = isOwnerAdmin ? readStoredApjAlertEnvelope() : { activeAlert: null, updatedAt: 0 };
  const alertEnvelopeRef = useRef<AlertEnvelope>(initialAlertEnv);

  const [isWsConnected, setIsWsConnected] = useState(false);
  const [activeAlert, setActiveAlert] = useState<StaffBroadcastAlert | null>(initialAlertEnv.activeAlert);
  const [snapshot, setSnapshot] = useState<StaffPresenceSnapshot>({
    sessions: [],
    onlineCount: 0,
    nonAdminOnlineCount: 0,
    diagnostics: EMPTY_DIAGNOSTICS,
    activeAlert: initialAlertEnv.activeAlert,
    serverTime: Date.now()
  });

  const latestMetaRef = useRef({
    enabled,
    staffId,
    staffName,
    role,
    isOwnerAdmin,
    branchName,
    isMobileMode,
    activeTab
  });
  latestMetaRef.current = {
    enabled,
    staffId,
    staffName,
    role,
    isOwnerAdmin,
    branchName,
    isMobileMode,
    activeTab
  };

  useEffect(() => {
    if (enabled) {
      connectedAtRef.current = Date.now();
      if (latestMetaRef.current.isOwnerAdmin) {
        const stored = readStoredApjAlertEnvelope();
        if (stored.updatedAt > alertEnvelopeRef.current.updatedAt) {
          alertEnvelopeRef.current = stored;
          setActiveAlert(stored.activeAlert);
        }
      }
    }
  }, [enabled, isOwnerAdmin]);

  const syncConnectionFlag = useCallback(() => {
    setIsWsConnected(realtimeSubscribedRef.current || localWsConnectedRef.current);
  }, []);

  const buildSelfSession = useCallback((): ActiveStaffSession => {
    const m = latestMetaRef.current;
    const now = Date.now();
    return {
      sessionId: sessionIdRef.current,
      staffId: m.staffId,
      staffName: m.staffName || 'Petugas',
      role: m.role || 'Petugas',
      isOwnerAdmin: m.isOwnerAdmin,
      branchName: m.branchName || 'Pusat',
      deviceMode: m.isMobileMode ? 'Mobile' : 'Desktop',
      activeTab: m.activeTab || 'dashboard',
      activeTabLabel: getMenuTabLabel(m.activeTab, m.isMobileMode),
      pageVisibility:
        typeof document !== 'undefined' && document.visibilityState === 'hidden'
          ? 'hidden'
          : 'visible',
      connectedAt: connectedAtRef.current,
      lastActivityAt: now,
      originHost: originHostRef.current || undefined,
      deviceId: deviceIdRef.current || undefined,
      deviceInfo: deviceInfoRef.current || undefined,
      supabaseStats: getLocalSupabaseQuotaTelemetry()
    };
  }, []);

  const buildHeartbeatPayload = useCallback(
    (type: 'presence:hello' | 'presence:heartbeat') => {
      const self = buildSelfSession();
      return {
        type,
        sessionId: self.sessionId,
        staffId: self.staffId,
        staffName: self.staffName,
        role: self.role,
        isOwnerAdmin: self.isOwnerAdmin,
        branchName: self.branchName,
        deviceMode: self.deviceMode,
        activeTab: self.activeTab,
        activeTabLabel: self.activeTabLabel,
        pageVisibility: self.pageVisibility,
        originHost: self.originHost,
        deviceId: self.deviceId,
        deviceInfo: self.deviceInfo,
        supabaseStats: self.supabaseStats
      };
    },
    [buildSelfSession]
  );

  const recomputeCombinedSnapshot = useCallback(() => {
    const m = latestMetaRef.current;
    if (!m.enabled) {
      setSnapshot({
        sessions: [],
        onlineCount: 0,
        nonAdminOnlineCount: 0,
        diagnostics: EMPTY_DIAGNOSTICS,
        activeAlert: null,
        serverTime: Date.now()
      });
      return;
    }

    const bySession = new Map<string, ActiveStaffSession>();
    const mergeSession = (incoming: ActiveStaffSession) => {
      const existing = bySession.get(incoming.sessionId);
      if (!existing) {
        bySession.set(incoming.sessionId, incoming);
        return;
      }
      const newer = incoming.lastActivityAt >= existing.lastActivityAt ? incoming : existing;
      const older = newer === incoming ? existing : incoming;
      bySession.set(incoming.sessionId, {
        ...newer,
        connectedAt: Math.min(existing.connectedAt, incoming.connectedAt),
        originHost: newer.originHost || older.originHost,
        deviceId: newer.deviceId || older.deviceId,
        deviceInfo: newer.deviceInfo || older.deviceInfo
      });
    };

    for (const s of localWsSessionsRef.current) mergeSession(s);
    for (const s of realtimeSessionsRef.current) mergeSession(s);

    // Ensure self session is always reflected cleanly
    mergeSession(buildSelfSession());

    const mergedSessions = Array.from(bySession.values()).sort(
      (a, b) => b.lastActivityAt - a.lastActivityAt
    );

    const diagnostics = m.isOwnerAdmin ? buildQuotaDiagnostics(mergedSessions) : EMPTY_DIAGNOSTICS;
    const onlineCount = mergedSessions.length;
    const nonAdminOnlineCount = mergedSessions.filter((s) => !s.isOwnerAdmin).length;

    setSnapshot({
      sessions: mergedSessions,
      onlineCount,
      nonAdminOnlineCount,
      diagnostics,
      activeAlert: alertEnvelopeRef.current.activeAlert,
      serverTime: Date.now()
    });
  }, [buildSelfSession]);

  const applyAlertEnvelope = useCallback(
    (incoming: AlertEnvelope) => {
      const updatedAt = Number(incoming?.updatedAt || 0);
      if (!Number.isFinite(updatedAt)) return;
      if (updatedAt < alertEnvelopeRef.current.updatedAt) return;

      const normalizedAlert = incoming?.activeAlert?.message ? incoming.activeAlert : null;
      if (
        updatedAt === alertEnvelopeRef.current.updatedAt &&
        Boolean(normalizedAlert) === Boolean(alertEnvelopeRef.current.activeAlert) &&
        normalizedAlert?.id === alertEnvelopeRef.current.activeAlert?.id
      ) {
        return;
      }

      alertEnvelopeRef.current = {
        activeAlert: normalizedAlert,
        updatedAt
      };
      if (latestMetaRef.current.isOwnerAdmin) {
        writeStoredApjAlertEnvelope(alertEnvelopeRef.current);
      }
      setActiveAlert(normalizedAlert);
      setSnapshot((prev) => ({
        ...prev,
        activeAlert: normalizedAlert
      }));
    },
    []
  );

  const trackRealtimePresence = useCallback(
    (force = false) => {
      const channel = realtimeChannelRef.current;
      if (!channel || !realtimeSubscribedRef.current || !latestMetaRef.current.enabled) return;

      const self = buildSelfSession();
      const statsKey = [
        self.staffId,
        self.staffName,
        self.role,
        self.isOwnerAdmin ? 1 : 0,
        self.branchName,
        self.deviceMode,
        self.activeTab,
        self.pageVisibility,
        self.supabaseStats.requestsLast5Min,
        self.supabaseStats.writesLast5Min,
        self.supabaseStats.failedOr522Last5Min,
        self.supabaseStats.estimatedKbLast5Min,
        self.supabaseStats.totalRequestsSession,
        self.isOwnerAdmin ? alertEnvelopeRef.current.updatedAt : 0
      ].join('|');

      if (!force && statsKey === lastTrackedStatsKeyRef.current) {
        return;
      }

      lastTrackedStatsKeyRef.current = statsKey;
      lastTrackedAtRef.current = Date.now();

      const trackedPayload: Record<string, any> = {
        ...self
      };
      if (self.isOwnerAdmin) {
        trackedPayload.publishedAlertState = alertEnvelopeRef.current;
      }

      channel.track(trackedPayload).catch(() => {});
    },
    [buildSelfSession]
  );

  const scheduleRealtimeTrack = useCallback(
    (force = false) => {
      if (trackDebounceTimerRef.current) {
        window.clearTimeout(trackDebounceTimerRef.current);
      }
      trackDebounceTimerRef.current = window.setTimeout(() => {
        trackDebounceTimerRef.current = null;
        trackRealtimePresence(force);
      }, 280);
    },
    [trackRealtimePresence]
  );

  const sendPresenceUpdate = useCallback(
    (type: 'presence:hello' | 'presence:heartbeat' = 'presence:heartbeat', forceRealtime = false) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify(buildHeartbeatPayload(type)));
        } catch {
          // ignore transient send error
        }
      }
      scheduleRealtimeTrack(forceRealtime);
      recomputeCombinedSnapshot();
    },
    [buildHeartbeatPayload, recomputeCombinedSnapshot, scheduleRealtimeTrack]
  );

  const refreshSnapshot = useCallback(async () => {
    if (!latestMetaRef.current.isOwnerAdmin) return;

    // 1. Trigger Supabase Realtime clients to push latest stats immediately (0 DB queries)
    const ch = realtimeChannelRef.current;
    if (ch && realtimeSubscribedRef.current) {
      trackRealtimePresence(true);
      ch.send({
        type: 'broadcast',
        event: 'presence_request_refresh',
        payload: { requestedAt: Date.now() }
      }).catch(() => {});
    }

    // 2. Also ask local Express server if running on a backend host
    if (hasLocalServerBackend()) {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'presence:request_snapshot' }));
        } catch {
          // fallback below
        }
      } else {
        try {
          const res = await safeBackendFetch('/api/staff-presence/snapshot', { cache: 'no-store' });
          if (res && res.ok) {
            const data = await res.json();
            if (Array.isArray(data?.sessions)) {
              localWsSessionsRef.current = data.sessions
                .map((s: any) => normalizeActiveSession(s))
                .filter((x: ActiveStaffSession | null): x is ActiveStaffSession => Boolean(x));
            }
            if ('activeAlert' in (data || {})) {
              applyAlertEnvelope({
                activeAlert: data.activeAlert || null,
                updatedAt: Number(data.activeAlert?.updatedAt || 0)
              });
            }
          }
        } catch {
          // ignore offline
        }
      }
    }

    recomputeCombinedSnapshot();
  }, [applyAlertEnvelope, recomputeCombinedSnapshot, trackRealtimePresence]);

  const publishAlert = useCallback(
    async (payload: {
      message: string;
      severity: 'warning' | 'danger' | 'info';
      targetStaffName: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!latestMetaRef.current.isOwnerAdmin) {
        return { ok: false, error: 'Khusus akun APJ / Owner.' };
      }

      const cleanMessage = String(payload.message || '').trim().slice(0, 500);
      if (!cleanMessage) {
        return { ok: false, error: 'Isi pesan peringatan tidak boleh kosong.' };
      }

      const now = Date.now();
      const nextAlert: StaffBroadcastAlert = {
        id: `ALT-${now}`,
        message: cleanMessage,
        severity: payload.severity === 'danger' || payload.severity === 'info' ? payload.severity : 'warning',
        targetStaffName: String(payload.targetStaffName || '').trim().slice(0, 120),
        senderName: latestMetaRef.current.staffName || 'APJ / Owner',
        createdAt: new Date(now).toISOString(),
        updatedAt: now
      };

      const envelope: AlertEnvelope = { activeAlert: nextAlert, updatedAt: now };
      applyAlertEnvelope(envelope);

      let deliveredViaRealtime = false;
      const ch = realtimeChannelRef.current;
      if (ch && realtimeSubscribedRef.current) {
        try {
          await ch.send({
            type: 'broadcast',
            event: 'alert_updated',
            payload: envelope
          });
          trackRealtimePresence(true);
          deliveredViaRealtime = true;
        } catch {
          // fallback check below
        }
      }

      let deliveredViaLocalServer = false;
      if (hasLocalServerBackend()) {
        try {
          const res = await safeBackendFetch('/api/staff-presence/alert', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              isOwnerAdmin: true,
              senderName: nextAlert.senderName,
              message: nextAlert.message,
              severity: nextAlert.severity,
              targetStaffName: nextAlert.targetStaffName
            })
          });
          if (res && res.ok) {
            deliveredViaLocalServer = true;
          }
        } catch {
          // ignore local server failure if Realtime succeeded
        }
      }

      if (!deliveredViaRealtime && !deliveredViaLocalServer) {
        return {
          ok: false,
          error: 'Koneksi real-time belum tersambung. Pastikan koneksi internet aktif lalu coba kirim ulang.'
        };
      }

      return { ok: true };
    },
    [applyAlertEnvelope, trackRealtimePresence]
  );

  const clearAlert = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    if (!latestMetaRef.current.isOwnerAdmin) {
      return { ok: false, error: 'Khusus akun APJ / Owner.' };
    }

    const now = Date.now();
    const envelope: AlertEnvelope = { activeAlert: null, updatedAt: now };
    applyAlertEnvelope(envelope);

    let deliveredViaRealtime = false;
    const ch = realtimeChannelRef.current;
    if (ch && realtimeSubscribedRef.current) {
      try {
        await ch.send({
          type: 'broadcast',
          event: 'alert_updated',
          payload: envelope
        });
        trackRealtimePresence(true);
        deliveredViaRealtime = true;
      } catch {
        // fallback check below
      }
    }

    let deliveredViaLocalServer = false;
    if (hasLocalServerBackend()) {
      try {
        const res = await safeBackendFetch('/api/staff-presence/alert', {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            'x-is-owner-admin': 'true'
          },
          body: JSON.stringify({ isOwnerAdmin: true })
        });
        if (res && res.ok) {
          deliveredViaLocalServer = true;
        }
      } catch {
        // ignore
      }
    }

    if (!deliveredViaRealtime && !deliveredViaLocalServer) {
      return {
        ok: false,
        error: 'Koneksi real-time belum tersambung. Coba beberapa detik lagi.'
      };
    }

    return { ok: true };
  }, [applyAlertEnvelope, trackRealtimePresence]);

  const forceLogoutSession = useCallback(
    async (
      targetSessionId: string,
      reason = 'Sesi ditutup oleh APJ / Owner dari Panel Pemantauan.'
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!latestMetaRef.current.isOwnerAdmin) {
        return { ok: false, error: 'Khusus akun APJ / Owner.' };
      }
      const cleanTarget = String(targetSessionId || '').trim();
      if (!cleanTarget || cleanTarget === sessionIdRef.current) {
        return { ok: false, error: 'Sesi target tidak valid atau merupakan tab yang sedang Anda pakai.' };
      }

      const issuedBy = latestMetaRef.current.staffName || 'APJ / Owner';
      let sentRealtime = false;
      const ch = realtimeChannelRef.current;
      if (ch && realtimeSubscribedRef.current) {
        try {
          await ch.send({
            type: 'broadcast',
            event: 'force_logout_session',
            payload: {
              targetSessionId: cleanTarget,
              issuedBy,
              reason,
              issuedAt: Date.now()
            }
          });
          sentRealtime = true;
        } catch {
          // ignore
        }
      }

      let sentWs = false;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(
            JSON.stringify({
              type: 'presence:force_logout',
              targetSessionId: cleanTarget,
              issuedBy,
              reason
            })
          );
          sentWs = true;
        } catch {
          // ignore
        }
      }

      if (!sentRealtime && !sentWs) {
        return { ok: false, error: 'Koneksi real-time belum tersambung.' };
      }
      return { ok: true };
    },
    []
  );

  // 1. Cross-Origin Supabase Realtime Presence + Broadcast (0% Supabase DB Queries / Egress)
  useEffect(() => {
    const client = enabled && !isDemoMode() ? getSupabaseClient() : null;
    if (!enabled || !client) {
      realtimeSubscribedRef.current = false;
      realtimeSessionsRef.current = [];
      if (realtimeChannelRef.current && client) {
        try {
          realtimeChannelRef.current.untrack().catch(() => {});
          client.removeChannel(realtimeChannelRef.current);
        } catch {
          // ignore
        }
      }
      realtimeChannelRef.current = null;
      syncConnectionFlag();
      recomputeCombinedSnapshot();
      return;
    }

    let disposed = false;
    const channel = client.channel(STAFF_PRESENCE_CHANNEL_NAME, {
      config: {
        presence: { key: sessionIdRef.current },
        broadcast: { self: false }
      }
    });
    realtimeChannelRef.current = channel;

    const syncFromPresenceState = () => {
      if (disposed) return;
      const now = Date.now();
      const rawState = channel.presenceState();
      const collected: ActiveStaffSession[] = [];
      let newestApjEnvelope: AlertEnvelope | null = null;

      Object.entries(rawState).forEach(([, presences]) => {
        const entries = Array.isArray(presences) ? presences : [];
        if (entries.length === 0) return;

        // Pick latest presence meta entry for this session key
        let latestRaw: any = entries[entries.length - 1];
        for (const item of entries) {
          if (Number((item as any)?.lastActivityAt || 0) >= Number(latestRaw?.lastActivityAt || 0)) {
            latestRaw = item;
          }
        }

        const normalized = normalizeActiveSession(latestRaw, now);
        if (normalized) {
          collected.push(normalized);
        }

        if (latestRaw?.isOwnerAdmin && latestRaw?.publishedAlertState) {
          const envUpdatedAt = Number(latestRaw.publishedAlertState.updatedAt || 0);
          if (
            Number.isFinite(envUpdatedAt) &&
            envUpdatedAt > 0 &&
            (!newestApjEnvelope || envUpdatedAt > newestApjEnvelope.updatedAt)
          ) {
            newestApjEnvelope = {
              activeAlert: latestRaw.publishedAlertState.activeAlert || null,
              updatedAt: envUpdatedAt
            };
          }
        }
      });

      realtimeSessionsRef.current = collected;
      if (newestApjEnvelope) {
        applyAlertEnvelope(newestApjEnvelope);
      }
      recomputeCombinedSnapshot();
    };

    channel
      .on('presence', { event: 'sync' }, syncFromPresenceState)
      .on('presence', { event: 'join' }, syncFromPresenceState)
      .on('presence', { event: 'leave' }, syncFromPresenceState)
      .on('broadcast', { event: 'alert_updated' }, ({ payload }) => {
        if (disposed || !payload) return;
        applyAlertEnvelope({
          activeAlert: payload.activeAlert || null,
          updatedAt: Number(payload.updatedAt || Date.now())
        });
      })
      .on('broadcast', { event: 'presence_request_refresh' }, () => {
        if (disposed) return;
        // Avoid spamming if just tracked < 2s ago
        if (Date.now() - lastTrackedAtRef.current < 2000) return;
        trackRealtimePresence(true);
      })
      .on('broadcast', { event: 'force_logout_session' }, ({ payload }) => {
        if (disposed || !payload) return;
        if (String(payload.targetSessionId || '').trim() === sessionIdRef.current) {
          try {
            channel.untrack().catch(() => {});
          } catch {}
          onForcedLogoutRef.current?.({
            issuedBy: String(payload.issuedBy || 'APJ / Owner'),
            reason: String(
              payload.reason || 'Sesi ini telah dihentikan dari jarak jauh oleh APJ / Owner.'
            )
          });
        }
      })
      .subscribe((status) => {
        if (disposed) return;
        if (status === 'SUBSCRIBED') {
          realtimeSubscribedRef.current = true;
          syncConnectionFlag();
          trackRealtimePresence(true);
          syncFromPresenceState();
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          realtimeSubscribedRef.current = false;
          syncConnectionFlag();
        }
      });

    // Gentle periodic sync (30s): ONLY re-tracks if stats/state actually changed
    const statsSyncInterval = window.setInterval(() => {
      if (disposed) return;
      trackRealtimePresence(false);
    }, 30_000);

    const onVisibilityChange = () => {
      if (disposed) return;
      trackRealtimePresence(true);
    };

    const onBeforeUnload = () => {
      try {
        channel.untrack().catch(() => {});
      } catch {
        // ignore
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      disposed = true;
      window.clearInterval(statsSyncInterval);
      if (trackDebounceTimerRef.current) {
        window.clearTimeout(trackDebounceTimerRef.current);
        trackDebounceTimerRef.current = null;
      }
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('beforeunload', onBeforeUnload);
      realtimeSubscribedRef.current = false;
      realtimeSessionsRef.current = [];
      syncConnectionFlag();
      try {
        channel.untrack().catch(() => {});
        client.removeChannel(channel);
      } catch {
        // ignore
      }
      if (realtimeChannelRef.current === channel) {
        realtimeChannelRef.current = null;
      }
    };
  }, [
    enabled,
    applyAlertEnvelope,
    recomputeCombinedSnapshot,
    syncConnectionFlag,
    trackRealtimePresence
  ]);

  // 2. Local Express WebSocket fallback/bridge (only when running against local/Node backend, skipped on static hosts)
  useEffect(() => {
    if (!enabled || !hasLocalServerBackend()) {
      localWsConnectedRef.current = false;
      localWsSessionsRef.current = [];
      if (wsRef.current) {
        try {
          if (wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(
              JSON.stringify({ type: 'presence:leave', sessionId: sessionIdRef.current })
            );
          }
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
      syncConnectionFlag();
      return;
    }

    let disposed = false;

    const connect = () => {
      if (disposed || !hasLocalServerBackend()) return;
      try {
        const ws = new WebSocket(buildPresenceWsUrl());
        wsRef.current = ws;

        ws.onopen = () => {
          if (disposed) {
            ws.close();
            return;
          }
          reconnectAttemptRef.current = 0;
          localWsConnectedRef.current = true;
          syncConnectionFlag();
          try {
            ws.send(JSON.stringify(buildHeartbeatPayload('presence:hello')));
          } catch {
            // ignore
          }
        };

        ws.onmessage = (evt) => {
          if (disposed) return;
          try {
            const msg = JSON.parse(String(evt.data || '{}'));
            if (msg.type === 'presence:snapshot') {
              localWsSessionsRef.current = Array.isArray(msg.sessions)
                ? msg.sessions
                    .map((s: any) => normalizeActiveSession(s))
                    .filter((x: ActiveStaffSession | null): x is ActiveStaffSession => Boolean(x))
                : [];
              if (msg.activeAlert) {
                applyAlertEnvelope({
                  activeAlert: msg.activeAlert,
                  updatedAt: Number(msg.activeAlert?.updatedAt || 0)
                });
              }
              recomputeCombinedSnapshot();
            } else if (msg.type === 'presence:alert_updated') {
              if (msg.activeAlert) {
                applyAlertEnvelope({
                  activeAlert: msg.activeAlert,
                  updatedAt: Number(msg.activeAlert?.updatedAt || 0)
                });
              }
            } else if (
              msg.type === 'presence:force_logout' &&
              String(msg.targetSessionId || '').trim() === sessionIdRef.current
            ) {
              try {
                ws.send(JSON.stringify({ type: 'presence:leave', sessionId: sessionIdRef.current }));
              } catch {}
              onForcedLogoutRef.current?.({
                issuedBy: String(msg.issuedBy || 'APJ / Owner'),
                reason: String(
                  msg.reason || 'Sesi ini telah dihentikan dari jarak jauh oleh APJ / Owner.'
                )
              });
            }
          } catch {
            // ignore malformed message
          }
        };

        ws.onclose = () => {
          if (wsRef.current === ws) {
            wsRef.current = null;
          }
          localWsConnectedRef.current = false;
          syncConnectionFlag();
          if (!disposed && hasLocalServerBackend()) {
            const delay = Math.min(15000, 1500 * Math.pow(1.6, reconnectAttemptRef.current));
            reconnectAttemptRef.current++;
            reconnectTimerRef.current = window.setTimeout(connect, delay);
          }
        };

        ws.onerror = () => {
          try {
            ws.close();
          } catch {
            // ignore
          }
        };
      } catch {
        localWsConnectedRef.current = false;
        syncConnectionFlag();
      }
    };

    safeBackendFetch('/api/staff-presence/alert', { cache: 'no-store' })
      .then((r) => (r && r.ok ? r.json() : null))
      .then((data) => {
        if (disposed) return;
        if (data && data.activeAlert) {
          applyAlertEnvelope({
            activeAlert: data.activeAlert,
            updatedAt: Number(data.activeAlert?.updatedAt || 0)
          });
        }
        if (hasLocalServerBackend()) {
          connect();
        }
      })
      .catch(() => {});

    const heartbeatTimer = window.setInterval(() => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify(buildHeartbeatPayload('presence:heartbeat')));
        } catch {
          // ignore
        }
      }
    }, 25_000);

    const onVisibilityChange = () => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify(buildHeartbeatPayload('presence:heartbeat')));
        } catch {
          // ignore
        }
      }
    };

    const onBeforeUnload = () => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'presence:leave', sessionId: sessionIdRef.current }));
        } catch {
          // ignore
        }
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      disposed = true;
      window.clearInterval(heartbeatTimer);
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('beforeunload', onBeforeUnload);
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        try {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'presence:leave', sessionId: sessionIdRef.current }));
          }
          ws.close();
        } catch {
          // ignore
        }
      }
      localWsConnectedRef.current = false;
      localWsSessionsRef.current = [];
      syncConnectionFlag();
    };
  }, [
    enabled,
    applyAlertEnvelope,
    buildHeartbeatPayload,
    recomputeCombinedSnapshot,
    syncConnectionFlag
  ]);

  // Immediately emit update whenever user switches menu, mode, role, or branch
  useEffect(() => {
    if (!enabled) return;
    sendPresenceUpdate('presence:heartbeat', true);
  }, [enabled, staffId, staffName, role, isOwnerAdmin, branchName, isMobileMode, activeTab, sendPresenceUpdate]);

  // Alert visible on non-APJ sidebar (strictly hidden for APJ/Owner)
  const visibleSidebarAlertForNonApj = useMemo<StaffBroadcastAlert | null>(() => {
    if (isOwnerAdmin || !activeAlert || !activeAlert.message.trim()) return null;
    const target = (activeAlert.targetStaffName || '').trim().toLowerCase();
    if (!target) return activeAlert;
    const current = (staffName || '').trim().toLowerCase();
    return current === target ? activeAlert : null;
  }, [isOwnerAdmin, activeAlert, staffName]);

  return {
    currentSessionId: sessionIdRef.current,
    currentDeviceId: deviceIdRef.current,
    isWsConnected,
    snapshot,
    activeAlert,
    visibleSidebarAlertForNonApj,
    refreshSnapshot,
    publishAlert,
    clearAlert,
    forceLogoutSession
  };
}
