import React, { useEffect, useRef, useState } from 'react';
import { ShieldAlert, ArrowRightLeft, X, CheckCircle2, Layers } from 'lucide-react';
import { getDemoBroadcastChannelName, getScopedStorageKey } from '../utils/demoSandbox';

const LOCK_STORAGE_BASE_KEY = 'latisha_active_erp_tab_lock_v1';
const LOCK_CHANNEL_BASE_NAME = 'latisha_single_tab_guard_channel_v1';
const HEARTBEAT_INTERVAL_MS = 2500;
const STALE_LOCK_THRESHOLD_MS = 6500;
const PING_TIMEOUT_MS = 350;

interface TabLockPayload {
  tabId: string;
  acquiredAt: number;
  lastHeartbeatAt: number;
}

type GuardStatus = 'primary' | 'checking' | 'blocked';

type GuardChannelMessage =
  | { type: 'PING_PRIMARY'; requesterTabId: string }
  | { type: 'PONG_PRIMARY'; ownerTabId: string }
  | { type: 'TAKEOVER_PRIMARY'; newOwnerTabId: string }
  | { type: 'LOCK_RELEASED'; oldOwnerTabId: string };

/**
 * Halaman portal publik / mitra / pendaftaran tidak perlu diblokir oleh Single-Tab Guard
 * karena dapat dibuka terpisah tanpa menarik sinkronisasi penuh ERP.
 */
function isBypassSingleTabGuardUrl(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const search = window.location.search || '';
    const pathname = window.location.pathname || '';
    const hash = window.location.hash || '';
    const sp = new URLSearchParams(search);
    const viewParam = (sp.get('view') || '').toLowerCase();

    if (sp.get('print')) return true;

    if (
      viewParam === 'mobile-staff' ||
      viewParam === 'mobile-lapangan' ||
      viewParam === 'mobile' ||
      pathname.includes('/mobile-staff') ||
      pathname.includes('/mobile-lapangan')
    ) {
      return false;
    }

    if (
      viewParam === 'registrasi-pegawai' ||
      pathname.includes('/registrasi-pegawai') ||
      hash.includes('registrasi-pegawai')
    ) {
      return true;
    }

    if (
      sp.get('tab')?.toLowerCase() === 'pasien' ||
      search.includes('view=portal-pelanggan') ||
      pathname.includes('/portal-pelanggan') ||
      hash.includes('portal-pelanggan') ||
      pathname.includes('/portal-mitra') ||
      search.includes('view=portal-mitra') ||
      search.includes('page=portal-mitra') ||
      hash.includes('portal-mitra') ||
      search.includes('view=daftar') ||
      search.includes('page=pendaftaran') ||
      pathname.includes('/pendaftaran') ||
      pathname.includes('/daftar-online')
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function readLockPayload(lockKey: string): TabLockPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(lockKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TabLockPayload>;
    if (
      typeof parsed.tabId === 'string' &&
      parsed.tabId.length > 0 &&
      typeof parsed.lastHeartbeatAt === 'number'
    ) {
      return {
        tabId: parsed.tabId,
        acquiredAt: typeof parsed.acquiredAt === 'number' ? parsed.acquiredAt : parsed.lastHeartbeatAt,
        lastHeartbeatAt: parsed.lastHeartbeatAt
      };
    }
  } catch {
    // ignore invalid JSON or storage access issue
  }
  return null;
}

function writeLockPayload(lockKey: string, payload: TabLockPayload): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(lockKey, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

function releaseLockIfOwner(lockKey: string, myTabId: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const existing = readLockPayload(lockKey);
    if (existing && existing.tabId === myTabId) {
      window.localStorage.removeItem(lockKey);
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export const SingleTabGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const bypassGuard = isBypassSingleTabGuardUrl();
  const tabIdRef = useRef<string>(
    `TAB-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  const lockKeyRef = useRef<string>(getScopedStorageKey(LOCK_STORAGE_BASE_KEY));
  const channelNameRef = useRef<string>(getDemoBroadcastChannelName(LOCK_CHANNEL_BASE_NAME));

  const [status, setStatus] = useState<GuardStatus>(() => {
    if (bypassGuard || typeof window === 'undefined') return 'primary';
    const myTabId = tabIdRef.current;
    const lockKey = lockKeyRef.current;
    const existing = readLockPayload(lockKey);
    const now = Date.now();

    if (!existing || existing.tabId === myTabId || now - existing.lastHeartbeatAt > STALE_LOCK_THRESHOLD_MS) {
      writeLockPayload(lockKey, {
        tabId: myTabId,
        acquiredAt: now,
        lastHeartbeatAt: now
      });
      return 'primary';
    }
    return 'checking';
  });

  const [closeFallbackHint, setCloseFallbackHint] = useState(false);

  // Verifikasi awal saat status === 'checking' via BroadcastChannel agar reload/crash tab lama tidak salah blokir
  useEffect(() => {
    if (bypassGuard || status !== 'checking') return;

    const myTabId = tabIdRef.current;
    const lockKey = lockKeyRef.current;
    const channelName = channelNameRef.current;
    let settled = false;
    let bc: BroadcastChannel | null = null;
    const supportsBroadcastChannel = typeof BroadcastChannel !== 'undefined';

    const promoteToPrimary = () => {
      if (settled) return;
      settled = true;
      const now = Date.now();
      writeLockPayload(lockKey, {
        tabId: myTabId,
        acquiredAt: now,
        lastHeartbeatAt: now
      });
      setStatus('primary');
    };

    const markBlocked = () => {
      if (settled) return;
      settled = true;
      setStatus('blocked');
    };

    if (supportsBroadcastChannel) {
      try {
        bc = new BroadcastChannel(channelName);
        bc.onmessage = (event: MessageEvent<GuardChannelMessage>) => {
          const msg = event.data;
          if (!msg) return;
          if (msg.type === 'PONG_PRIMARY' && msg.ownerTabId !== myTabId) {
            markBlocked();
          } else if (msg.type === 'LOCK_RELEASED' && msg.oldOwnerTabId !== myTabId) {
            promoteToPrimary();
          }
        };
        bc.postMessage({
          type: 'PING_PRIMARY',
          requesterTabId: myTabId
        } satisfies GuardChannelMessage);
      } catch {
        // Fallback ke timeout pengecekan lock storage
      }
    }

    const timer = window.setTimeout(() => {
      if (settled) return;
      const latestLock = readLockPayload(lockKey);
      const now = Date.now();
      if (!latestLock || now - latestLock.lastHeartbeatAt > STALE_LOCK_THRESHOLD_MS) {
        promoteToPrimary();
      } else if (supportsBroadcastChannel) {
        // Jika tab lama tidak merespons PING dalam 350ms, kemungkinan tab sebelumnya baru saja ditutup/crash
        promoteToPrimary();
      } else {
        markBlocked();
      }
    }, PING_TIMEOUT_MS);

    return () => {
      settled = true;
      window.clearTimeout(timer);
      try {
        bc?.close();
      } catch {
        // ignore
      }
    };
  }, [bypassGuard, status]);

  // Kelola heartbeat, pelepasan saat tab ditutup, dan deteksi Takeover ketika status === 'primary'
  useEffect(() => {
    if (bypassGuard || status !== 'primary') return;

    const myTabId = tabIdRef.current;
    const lockKey = lockKeyRef.current;
    const channelName = channelNameRef.current;
    const acquiredAt = Date.now();
    let bc: BroadcastChannel | null = null;

    writeLockPayload(lockKey, {
      tabId: myTabId,
      acquiredAt,
      lastHeartbeatAt: Date.now()
    });

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel(channelName);
        bc.onmessage = (event: MessageEvent<GuardChannelMessage>) => {
          const msg = event.data;
          if (!msg) return;
          if (msg.type === 'PING_PRIMARY' && msg.requesterTabId !== myTabId) {
            writeLockPayload(lockKey, {
              tabId: myTabId,
              acquiredAt,
              lastHeartbeatAt: Date.now()
            });
            bc?.postMessage({
              type: 'PONG_PRIMARY',
              ownerTabId: myTabId
            } satisfies GuardChannelMessage);
          } else if (msg.type === 'TAKEOVER_PRIMARY' && msg.newOwnerTabId !== myTabId) {
            setStatus('blocked');
          }
        };
      } catch {
        // ignore
      }
    }

    const heartbeatTimer = window.setInterval(() => {
      const current = readLockPayload(lockKey);
      if (current && current.tabId !== myTabId && Date.now() - current.lastHeartbeatAt <= STALE_LOCK_THRESHOLD_MS) {
        setStatus('blocked');
        return;
      }
      writeLockPayload(lockKey, {
        tabId: myTabId,
        acquiredAt,
        lastHeartbeatAt: Date.now()
      });
    }, HEARTBEAT_INTERVAL_MS);

    const handleStorageChange = (e: StorageEvent) => {
      if (e.key !== lockKey || !e.newValue) return;
      try {
        const parsed = JSON.parse(e.newValue) as Partial<TabLockPayload>;
        if (parsed.tabId && parsed.tabId !== myTabId) {
          setStatus('blocked');
        }
      } catch {
        // ignore
      }
    };

    const handleUnload = () => {
      const released = releaseLockIfOwner(lockKey, myTabId);
      if (released && bc) {
        try {
          bc.postMessage({
            type: 'LOCK_RELEASED',
            oldOwnerTabId: myTabId
          } satisfies GuardChannelMessage);
        } catch {
          // ignore
        }
      }
    };

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('beforeunload', handleUnload);
    window.addEventListener('pagehide', handleUnload);

    return () => {
      window.clearInterval(heartbeatTimer);
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('beforeunload', handleUnload);
      window.removeEventListener('pagehide', handleUnload);
      handleUnload();
      try {
        bc?.close();
      } catch {
        // ignore
      }
    };
  }, [bypassGuard, status]);

  // Saat tab dalam status 'blocked', otomatis aktif kembali jika tab utama ditutup
  useEffect(() => {
    if (bypassGuard || status !== 'blocked') return;

    const myTabId = tabIdRef.current;
    const lockKey = lockKeyRef.current;
    const channelName = channelNameRef.current;
    let bc: BroadcastChannel | null = null;

    const tryClaimIfReleased = () => {
      const latest = readLockPayload(lockKey);
      if (!latest || Date.now() - latest.lastHeartbeatAt > STALE_LOCK_THRESHOLD_MS) {
        const now = Date.now();
        writeLockPayload(lockKey, {
          tabId: myTabId,
          acquiredAt: now,
          lastHeartbeatAt: now
        });
        setStatus('primary');
      }
    };

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel(channelName);
        bc.onmessage = (event: MessageEvent<GuardChannelMessage>) => {
          const msg = event.data;
          if (msg?.type === 'LOCK_RELEASED' && msg.oldOwnerTabId !== myTabId) {
            tryClaimIfReleased();
          }
        };
      } catch {
        // ignore
      }
    }

    const handleStorage = (e: StorageEvent) => {
      if (e.key === lockKey && !e.newValue) {
        tryClaimIfReleased();
      }
    };

    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('storage', handleStorage);
      try {
        bc?.close();
      } catch {
        // ignore
      }
    };
  }, [bypassGuard, status]);

  const handleTakeOverAsPrimary = () => {
    const myTabId = tabIdRef.current;
    const lockKey = lockKeyRef.current;
    const channelName = channelNameRef.current;
    const now = Date.now();

    writeLockPayload(lockKey, {
      tabId: myTabId,
      acquiredAt: now,
      lastHeartbeatAt: now
    });

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        const bc = new BroadcastChannel(channelName);
        bc.postMessage({
          type: 'TAKEOVER_PRIMARY',
          newOwnerTabId: myTabId
        } satisfies GuardChannelMessage);
        bc.close();
      } catch {
        // ignore
      }
    }

    setCloseFallbackHint(false);
    setStatus('primary');
  };

  const handleAttemptCloseTab = () => {
    try {
      window.close();
    } catch {
      // ignore
    }
    setCloseFallbackHint(true);
  };

  if (bypassGuard || status === 'primary') {
    return <>{children}</>;
  }

  if (status === 'checking') {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <div className="bg-slate-900/90 border border-slate-800 rounded-2xl px-5 py-4 text-slate-200 text-xs font-semibold flex items-center gap-3 shadow-xl">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
          <span>Memeriksa sesi tab aktif...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-3xl shadow-2xl border border-amber-300 overflow-hidden">
        <div className="bg-gradient-to-r from-slate-900 via-amber-950 to-slate-900 text-white px-6 py-5 flex items-center gap-3.5 border-b border-amber-500/30">
          <div className="p-3 rounded-2xl bg-amber-500/20 border border-amber-400/40 text-amber-300 shrink-0">
            <Layers className="w-6 h-6" />
          </div>
          <div>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 text-[10px] font-black uppercase tracking-wider mb-1">
              <CheckCircle2 className="w-3 h-3" /> Pengaman Hemat Kuota Supabase
            </span>
            <h2 className="font-black text-base tracking-tight text-white">
              Tab Ganda Terdeteksi
            </h2>
          </div>
        </div>

        <div className="p-6 space-y-4 text-xs text-slate-700">
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 space-y-2">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <p className="font-bold leading-relaxed">
                Aplikasi Latisha Farma saat ini sudah aktif di tab lain pada browser ini.
              </p>
            </div>
            <p className="text-[11px] text-amber-900 leading-relaxed pl-6.5">
              Untuk mencegah pemborosan kuota Supabase (koneksi <em>realtime</em> &amp; unduhan ganda) serta menjaga kinerja komputer tetap ringan, sinkronisasi pada tab ini ditahan otomatis.
            </p>
          </div>

          <p className="text-[11px] text-slate-600 leading-relaxed">
            Silakan lanjutkan bekerja menggunakan tab utama yang sudah terbuka dan berpindah menu lewat <em>sidebar</em> di dalam tab tersebut.
          </p>

          {closeFallbackHint && (
            <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-[11px] font-semibold leading-relaxed">
              Browser tidak mengizinkan penutupan otomatis. Silakan tutup tab ini secara manual (klik tanda <strong>&times;</strong> di atas tab atau tekan <strong>Ctrl+W</strong>) lalu kembali ke tab utama.
            </div>
          )}

          <div className="flex flex-col gap-2.5 pt-2">
            <button
              type="button"
              onClick={handleAttemptCloseTab}
              className="w-full py-3 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-black flex items-center justify-center gap-2 transition cursor-pointer shadow-sm"
            >
              <X className="w-4 h-4" />
              <span>Tutup Tab Ini</span>
            </button>

            <button
              type="button"
              onClick={handleTakeOverAsPrimary}
              className="w-full py-2.5 px-4 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 font-bold flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <ArrowRightLeft className="w-4 h-4 text-amber-700" />
              <span>Gunakan Tab Ini Sebagai Tab Utama</span>
            </button>
          </div>

          <p className="text-[10px] text-center text-slate-400 leading-snug pt-1">
            Jika Anda memilih menggunakan tab ini sebagai tab utama, tab sebelumnya akan otomatis diistirahatkan agar tetap hanya 1 koneksi aktif ke Supabase.
          </p>
        </div>
      </div>
    </div>
  );
};
