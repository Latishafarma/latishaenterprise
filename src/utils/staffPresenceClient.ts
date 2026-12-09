import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getLocalSupabaseQuotaTelemetry,
  LocalSupabaseQuotaTelemetry
} from './supabaseClient';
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

function buildPresenceWsUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws/staff-presence`;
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
    activeTab
  } = params;

  const sessionIdRef = useRef<string>(getOrCreateTabSessionId());
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef<number>(0);

  const [isWsConnected, setIsWsConnected] = useState(false);
  const [snapshot, setSnapshot] = useState<StaffPresenceSnapshot>({
    sessions: [],
    onlineCount: 0,
    nonAdminOnlineCount: 0,
    diagnostics: EMPTY_DIAGNOSTICS,
    activeAlert: null,
    serverTime: Date.now()
  });
  const [activeAlert, setActiveAlert] = useState<StaffBroadcastAlert | null>(null);

  const latestMetaRef = useRef({
    staffId,
    staffName,
    role,
    isOwnerAdmin,
    branchName,
    isMobileMode,
    activeTab
  });
  latestMetaRef.current = {
    staffId,
    staffName,
    role,
    isOwnerAdmin,
    branchName,
    isMobileMode,
    activeTab
  };

  const buildHeartbeatPayload = useCallback((type: 'presence:hello' | 'presence:heartbeat') => {
    const m = latestMetaRef.current;
    return {
      type,
      sessionId: sessionIdRef.current,
      staffId: m.staffId,
      staffName: m.staffName,
      role: m.role,
      isOwnerAdmin: m.isOwnerAdmin,
      branchName: m.branchName,
      deviceMode: m.isMobileMode ? 'Mobile' : 'Desktop',
      activeTab: m.activeTab,
      activeTabLabel: getMenuTabLabel(m.activeTab, m.isMobileMode),
      pageVisibility:
        typeof document !== 'undefined' && document.visibilityState === 'hidden'
          ? 'hidden'
          : 'visible',
      supabaseStats: getLocalSupabaseQuotaTelemetry()
    };
  }, []);

  const sendPresenceUpdate = useCallback(
    (type: 'presence:hello' | 'presence:heartbeat' = 'presence:heartbeat') => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      try {
        ws.send(JSON.stringify(buildHeartbeatPayload(type)));
      } catch {
        // ignore transient send error
      }
    },
    [buildHeartbeatPayload]
  );

  const refreshSnapshot = useCallback(async () => {
    if (!latestMetaRef.current.isOwnerAdmin || !hasLocalServerBackend()) return;
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: 'presence:request_snapshot' }));
        return;
      } catch {
        // fallback to REST below
      }
    }
    try {
      const res = await safeBackendFetch('/api/staff-presence/snapshot', { cache: 'no-store' });
      if (res && res.ok) {
        const data = await res.json();
        setSnapshot(data);
        setActiveAlert(data.activeAlert || null);
      }
    } catch {
      // ignore offline
    }
  }, []);

  const publishAlert = useCallback(
    async (payload: {
      message: string;
      severity: 'warning' | 'danger' | 'info';
      targetStaffName: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!latestMetaRef.current.isOwnerAdmin) {
        return { ok: false, error: 'Khusus akun APJ / Owner.' };
      }
      if (!hasLocalServerBackend()) {
        return {
          ok: false,
          error: 'Fitur siaran presence memerlukan server backend aktif (tidak tersedia di hosting statis GitHub Pages).'
        };
      }
      try {
        const res = await safeBackendFetch('/api/staff-presence/alert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            isOwnerAdmin: true,
            senderName: latestMetaRef.current.staffName || 'APJ / Owner',
            message: payload.message,
            severity: payload.severity,
            targetStaffName: payload.targetStaffName
          })
        });
        if (!res) {
          return { ok: false, error: 'Server backend presence tidak tersedia.' };
        }
        const data = await res.json();
        if (!res.ok || !data?.ok) {
          return { ok: false, error: data?.error || 'Gagal menyimpan pesan peringatan.' };
        }
        setActiveAlert(data.activeAlert || null);
        setSnapshot((prev) => ({ ...prev, activeAlert: data.activeAlert || null }));
        return { ok: true };
      } catch (err: any) {
        return { ok: false, error: err?.message || 'Koneksi server gagal.' };
      }
    },
    []
  );

  const clearAlert = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    if (!latestMetaRef.current.isOwnerAdmin) {
      return { ok: false, error: 'Khusus akun APJ / Owner.' };
    }
    if (!hasLocalServerBackend()) {
      return {
        ok: false,
        error: 'Server backend presence tidak tersedia di hosting statis.'
      };
    }
    try {
      const res = await safeBackendFetch('/api/staff-presence/alert', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'x-is-owner-admin': 'true'
        },
        body: JSON.stringify({ isOwnerAdmin: true })
      });
      if (!res) {
        return { ok: false, error: 'Server backend presence tidak tersedia.' };
      }
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        return { ok: false, error: data?.error || 'Gagal menghapus pesan peringatan.' };
      }
      setActiveAlert(null);
      setSnapshot((prev) => ({ ...prev, activeAlert: null }));
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Koneksi server gagal.' };
    }
  }, []);

  // Main WebSocket connection lifecycle (0% Supabase, skipped automatically on static hosting like GitHub Pages)
  useEffect(() => {
    if (!enabled || !hasLocalServerBackend()) {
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
      setIsWsConnected(false);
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
          setIsWsConnected(true);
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
              setSnapshot({
                sessions: Array.isArray(msg.sessions) ? msg.sessions : [],
                onlineCount: Number(msg.onlineCount || 0),
                nonAdminOnlineCount: Number(msg.nonAdminOnlineCount || 0),
                diagnostics: msg.diagnostics || EMPTY_DIAGNOSTICS,
                activeAlert: msg.activeAlert || null,
                serverTime: Number(msg.serverTime || Date.now())
              });
              setActiveAlert(msg.activeAlert || null);
            } else if (msg.type === 'presence:alert_updated') {
              const nextAlert = msg.activeAlert || null;
              setActiveAlert(nextAlert);
              setSnapshot((prev) => ({ ...prev, activeAlert: nextAlert }));
            }
          } catch {
            // ignore malformed message
          }
        };

        ws.onclose = () => {
          if (wsRef.current === ws) {
            wsRef.current = null;
          }
          setIsWsConnected(false);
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
        setIsWsConnected(false);
      }
    };

    // Probe local Express backend via safeBackendFetch before opening WebSocket so custom static domains also never trigger WS 404 loops
    safeBackendFetch('/api/staff-presence/alert', { cache: 'no-store' })
      .then((r) => (r && r.ok ? r.json() : null))
      .then((data) => {
        if (disposed) return;
        if (data && 'activeAlert' in data) {
          setActiveAlert(data.activeAlert || null);
        }
        if (hasLocalServerBackend()) {
          connect();
        }
      })
      .catch(() => {});

    const heartbeatTimer = window.setInterval(() => {
      sendPresenceUpdate('presence:heartbeat');
    }, 20_000);

    const onVisibilityChange = () => {
      sendPresenceUpdate('presence:heartbeat');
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
      setIsWsConnected(false);
    };
  }, [enabled, buildHeartbeatPayload, sendPresenceUpdate]);

  // Immediately emit update whenever user switches menu, mode, role, or branch
  useEffect(() => {
    if (!enabled) return;
    sendPresenceUpdate('presence:heartbeat');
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
    isWsConnected,
    snapshot,
    activeAlert,
    visibleSidebarAlertForNonApj,
    refreshSnapshot,
    publishAlert,
    clearAlert
  };
}
