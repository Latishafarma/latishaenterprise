import React, { useEffect, useState } from 'react';
import {
  Download,
  Share,
  PlusSquare,
  WifiOff,
  X,
  CheckCircle2,
  MoreVertical,
  Smartphone,
  Zap,
  Copy,
  Check
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWA_LAUNCH_MODE_STORAGE_KEY = 'latisha_pwa_launch_mode';

export const OfflineIndicator: React.FC = () => {
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const goOnline = () => setIsOffline(false);
    const goOffline = () => setIsOffline(true);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  if (!isOffline) return null;

  return (
    <div
      role="status"
      className="bg-amber-50 border-b border-amber-300 text-amber-950 px-4 py-2 text-xs font-bold flex items-center justify-center gap-2"
    >
      <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
      <span>
        Koneksi internet terputus. Katalog &amp; draf opname yang tersimpan di HP masih dapat dilihat, dan akan otomatis tersinkron saat koneksi aktif kembali.
      </span>
    </div>
  );
};

export const syncDocumentManifestForMode = (mode: 'portal-pelanggan' | 'mobile-staff') => {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  try {
    const targetHref = mode === 'mobile-staff' ? './manifest-mobile.json' : './manifest-portal.json';
    const existingLink = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null;
    if (existingLink) {
      if (!existingLink.getAttribute('href')?.includes(targetHref.replace('./', ''))) {
        existingLink.setAttribute('href', targetHref);
      }
    } else {
      const link = document.createElement('link');
      link.rel = 'manifest';
      link.href = targetHref;
      document.head.appendChild(link);
    }
    if (mode === 'mobile-staff') {
      const url = new URL(window.location.href);
      if (url.searchParams.get('view') !== 'mobile-staff') {
        url.searchParams.set('view', 'mobile-staff');
        url.searchParams.delete('tab');
        url.searchParams.delete('room');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
    }
  } catch {}
};

interface PWAInstallButtonProps {
  compact?: boolean;
  launchMode?: 'portal-pelanggan' | 'mobile-staff';
  label?: string;
  onOpenInstallGuide?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  launchMode = 'portal-pelanggan',
  label,
  onOpenInstallGuide,
}) => {
  const { isInstalled, canPromptNatively, isIos, promptInstall } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [justInstalledToast, setJustInstalledToast] = useState(false);

  useEffect(() => {
    syncDocumentManifestForMode(launchMode);
  }, [launchMode]);

  const rememberLaunchMode = () => {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(PWA_LAUNCH_MODE_STORAGE_KEY, launchMode);
      }
      syncDocumentManifestForMode(launchMode);
    } catch {}
  };

  if (isInstalled && !justInstalledToast && launchMode !== 'mobile-staff') return null;

  const handleClick = async () => {
    rememberLaunchMode();
    if (canPromptNatively) {
      const outcome = await promptInstall();
      if (outcome === 'accepted') {
        setJustInstalledToast(true);
        setTimeout(() => setJustInstalledToast(false), 4000);
        return;
      }
    }
    if (onOpenInstallGuide) {
      onOpenInstallGuide();
    } else {
      setShowGuideModal(true);
    }
  };

  const defaultLabel = compact
    ? launchMode === 'mobile-staff'
      ? isInstalled
        ? 'App HP Aktif'
        : 'Instal di HP'
      : 'Pasang App'
    : launchMode === 'mobile-staff'
    ? 'Instal Aplikasi Mobile di HP'
    : 'Pasang di Layar Utama';

  return (
    <>
      {justInstalledToast ? (
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-bold">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          <span>Aplikasi Terpasang!</span>
        </span>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          className={
            compact
              ? launchMode === 'mobile-staff'
                ? 'min-h-[30px] px-2.5 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-extrabold flex items-center gap-1 cursor-pointer transition shadow-xs active:scale-95 border border-emerald-400/50'
                : 'min-h-[38px] px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shadow-xs active:scale-95'
              : 'min-h-[40px] px-3.5 rounded-xl bg-gradient-to-r from-emerald-600 to-sky-600 hover:from-emerald-700 hover:to-sky-700 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition shadow-sm active:scale-95'
          }
          title={
            launchMode === 'mobile-staff'
              ? 'Instal Mode Mobile Pegawai di HP (Ringan, Hemat Kuota & Tanpa Membebani Aplikasi Utama/Supabase)'
              : 'Pasang aplikasi Latisha Farma ke layar utama HP Android & iOS'
          }
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>{label || defaultLabel}</span>
        </button>
      )}

      {showGuideModal && (
        <PWAInstallGuideModal
          isIos={isIos}
          canPromptNatively={canPromptNatively}
          launchMode={launchMode}
          onTriggerNative={async () => {
            rememberLaunchMode();
            const outcome = await promptInstall();
            if (outcome === 'accepted') setShowGuideModal(false);
          }}
          onClose={() => setShowGuideModal(false)}
        />
      )}
    </>
  );
};

interface PWAInstallGuideModalProps {
  isIos: boolean;
  canPromptNatively: boolean;
  launchMode?: 'portal-pelanggan' | 'mobile-staff';
  onTriggerNative: () => void;
  onClose: () => void;
}

export const PWAInstallGuideModal: React.FC<PWAInstallGuideModalProps> = ({
  isIos,
  canPromptNatively,
  launchMode = 'portal-pelanggan',
  onTriggerNative,
  onClose,
}) => {
  const [copiedUrl, setCopiedUrl] = useState(false);

  const isStaffMobile = launchMode === 'mobile-staff';
  const mobileDirectUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}?view=mobile-staff`
      : '?view=mobile-staff';

  const handleCopyMobileUrl = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(mobileDirectUrl).catch(() => {});
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2500);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in">
        <div className="p-4 sm:p-5 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-white p-1 flex items-center justify-center shrink-0 shadow-xs overflow-hidden">
              <img
                src={`${import.meta.env.BASE_URL}assets/aistudio/logo_resmi_apotek_673c56f0.png`}
                alt="Ikon Aplikasi Latisha Farma"
                className="w-full h-full object-contain"
              />
            </div>
            <div>
              <h3 className="text-sm font-extrabold">
                {isStaffMobile
                  ? 'Instal Aplikasi Mobile Staf di HP'
                  : 'Pasang Aplikasi di Layar Utama HP'}
              </h3>
              <p className="text-[11px] text-slate-300">
                {isStaffMobile
                  ? 'Absensi GPS, Cek Stok & Stok Opname — Ringan & Hemat Kuota'
                  : 'Akses cepat Order Obat & Layanan Pasien seperti aplikasi native'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs text-slate-700 max-h-[75vh] overflow-y-auto">
          {isStaffMobile && (
            <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 space-y-2">
              <div className="flex items-center gap-1.5 font-extrabold text-sky-950 text-xs">
                <Zap className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Arsitektur Mobile Lite (Hemat Supabase &amp; RAM HP)</span>
              </div>
              <p className="text-[11px] text-slate-700 leading-relaxed">
                Aplikasi Mobile ini dirancang khusus agar <strong>tidak membebani aplikasi utama kasir/dokter maupun kuota Supabase</strong>. Saat dibuka dari layar utama HP, aplikasi otomatis melewati unduhan tabel berat desktop (RME, histori transaksi, faktur, akuntansi) dan hanya menyinkronkan data Absensi GPS, Cek Stok &amp; Sesi Opname.
              </p>
              <div className="pt-1 flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={mobileDirectUrl}
                  className="flex-1 bg-white border border-sky-200 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-slate-700 outline-none"
                />
                <button
                  type="button"
                  onClick={handleCopyMobileUrl}
                  className="px-2.5 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-bold text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedUrl ? 'Disalin' : 'Salin Link HP'}</span>
                </button>
              </div>
            </div>
          )}

          {canPromptNatively && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-2.5">
              <p className="font-bold text-emerald-950">
                Perangkat Anda mendukung pemasangan instan satu ketuk:
              </p>
              <button
                type="button"
                onClick={onTriggerNative}
                className="w-full min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs flex items-center justify-center gap-2 cursor-pointer shadow-sm"
              >
                <Download className="w-4 h-4" />
                <span>
                  {isStaffMobile
                    ? 'Instal Aplikasi Mobile Staf Sekarang'
                    : 'Instal Sekarang ke Layar Utama'}
                </span>
              </button>
            </div>
          )}

          {/* Android Instructions */}
          <div className={`p-3.5 rounded-2xl border space-y-2 ${!isIos ? 'bg-emerald-50/70 border-emerald-200' : 'bg-slate-50 border-slate-200'}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-extrabold text-slate-900 flex items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5 text-emerald-700" />
                <span>HP Android (Chrome / Edge)</span>
              </span>
              {!isIos && (
                <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold">
                  Rekomendasi Chrome
                </span>
              )}
            </div>
            <ol className="space-y-2 text-[11px] text-slate-700">
              <li className="flex items-start gap-2">
                <span className="w-5 h-5 rounded-full bg-emerald-700 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                  1
                </span>
                <span>
                  Buka tautan aplikasi di browser <strong>Chrome HP</strong>, lalu ketuk menu titik tiga{' '}
                  <strong className="inline-flex items-center text-slate-900">
                    <MoreVertical className="w-3.5 h-3.5" />
                  </strong>{' '}
                  di pojok kanan atas.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="w-5 h-5 rounded-full bg-emerald-700 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                  2
                </span>
                <span>
                  Pilih <strong>Instal aplikasi</strong> (<em>Install app</em>) atau <strong>Tambahkan ke layar utama</strong>.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="w-5 h-5 rounded-full bg-emerald-700 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                  3
                </span>
                <span>
                  Konfirmasi <strong>Instal</strong>. Aplikasi <strong>LatishaFarma</strong> siap dibuka langsung dalam Mode Mobile penuh layar.
                </span>
              </li>
            </ol>
          </div>

          {/* iPhone / iPad Instructions */}
          <div className={`p-3.5 rounded-2xl border space-y-2 ${isIos ? 'bg-sky-50 border-sky-300 ring-2 ring-sky-200' : 'bg-slate-50 border-slate-200'}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-extrabold text-slate-900">iPhone / iPad (Safari)</span>
              {isIos && (
                <span className="px-2 py-0.5 rounded bg-sky-600 text-white text-[10px] font-bold">
                  Perangkat Anda
                </span>
              )}
            </div>
            <ol className="space-y-2 text-[11px] text-slate-700">
              <li className="flex items-start gap-2">
                <span className="w-5 h-5 rounded-full bg-slate-900 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                  1
                </span>
                <span>
                  Buka halaman ini di browser <strong>Safari</strong>, lalu ketuk ikon{' '}
                  <strong className="inline-flex items-center gap-0.5 text-sky-700">
                    <Share className="w-3.5 h-3.5" /> Bagikan (Share)
                  </strong>{' '}
                  di bilah bawah layar.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="w-5 h-5 rounded-full bg-slate-900 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                  2
                </span>
                <span>
                  Gulir ke bawah lalu pilih{' '}
                  <strong className="inline-flex items-center gap-0.5 text-slate-900">
                    <PlusSquare className="w-3.5 h-3.5" /> Tambah ke Layar Utama
                  </strong>{' '}
                  (<em>Add to Home Screen</em>).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="w-5 h-5 rounded-full bg-slate-900 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                  3
                </span>
                <span>
                  Ketuk <strong>Tambah</strong>. Ikon <strong>LatishaFarma</strong> langsung muncul di Home Screen iPhone Anda.
                </span>
              </li>
            </ol>
          </div>
        </div>

        <div className="p-4 border-t border-slate-100 bg-slate-50">
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[40px] rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs cursor-pointer"
          >
            Mengerti
          </button>
        </div>
      </div>
    </div>
  );
};

