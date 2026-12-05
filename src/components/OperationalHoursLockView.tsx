import React from 'react';
import { Clock, LogOut, RefreshCw, ShieldAlert, ShieldCheck, WifiOff } from 'lucide-react';
import { OperationalHoursAccessResult } from '../utils/operationalHoursGuard';

interface OperationalHoursLockViewProps {
  access: OperationalHoursAccessResult;
  pharmacyName: string;
  userName: string;
  activeRole: string;
  onRecheckTime: () => void;
  onLogout: () => void;
}

export const OperationalHoursLockView: React.FC<OperationalHoursLockViewProps> = ({
  access,
  pharmacyName,
  userName,
  activeRole,
  onRecheckTime,
  onLogout
}) => {
  return (
    <div className="fixed inset-0 z-50 bg-slate-950 overflow-y-auto custom-scrollbar">
      <div className="min-h-full w-full flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-slate-800 overflow-hidden">
          {/* Header */}
          <div className="bg-slate-900 px-6 py-5 border-b border-slate-800 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-amber-500/15 border border-amber-400/40 text-amber-400 flex items-center justify-center shrink-0">
                <Clock className="w-6 h-6" />
              </div>
              <div className="min-w-0">
                <h1 className="text-base sm:text-lg font-black text-white leading-tight truncate">
                  Akses Ditutup Sementara
                </h1>
                <p className="text-xs font-semibold text-slate-400 truncate mt-0.5">
                  {pharmacyName || 'Apotek Latisha Farma'}
                </p>
              </div>
            </div>
            <div className="shrink-0 text-right bg-slate-800/90 border border-slate-700 px-3 py-1.5 rounded-xl">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Waktu WIB
              </div>
              <div className="text-sm font-black text-amber-300 tabular-nums">
                {access.wibTime.formattedTimeColon}
              </div>
            </div>
          </div>

          {/* Body */}
          <div className="p-6 space-y-5">
            <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs text-amber-950">
                <p className="font-extrabold text-sm text-amber-900">
                  Di Luar Jam Operasional Petugas Non-APJ
                </p>
                <p className="leading-relaxed">
                  Akses sistem untuk petugas non-APJ hanya dibuka setiap hari pada pukul{' '}
                  <strong className="font-black">{access.windowLabel}</strong>. Sistem akan terbuka
                  kembali otomatis pada pukul <strong className="font-black">{access.nextOpenLabel}</strong>.
                </p>
              </div>
            </div>

            {/* Active Session Details */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Akun Terdeteksi
                </div>
                <div className="font-extrabold text-slate-900 mt-1 truncate">
                  {userName || 'Petugas'}
                </div>
                <div className="text-[11px] font-semibold text-slate-600 mt-0.5 truncate">
                  Peran: {activeRole || 'Non-APJ'}
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                  <WifiOff className="w-3.5 h-3.5" />
                  <span>Mode Hemat Kuota Aktif</span>
                </div>
                <p className="text-[11px] font-semibold text-emerald-900 mt-1 leading-snug">
                  Seluruh koneksi &amp; sinkronisasi database Supabase dihentikan otomatis selama sesi terkunci.
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 flex items-start gap-2.5 text-xs text-sky-900">
              <ShieldCheck className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
              <span className="leading-snug">
                Perlu akses di luar jam operasional? Silakan keluar lalu login menggunakan akun{' '}
                <strong className="font-extrabold">APJ / Owner</strong> (akses penuh 24 jam).
              </span>
            </div>

            {/* Actions */}
            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                onClick={onRecheckTime}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs border border-slate-300 transition cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Periksa Waktu WIB</span>
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs shadow-sm transition cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Keluar / Login Akun APJ</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
