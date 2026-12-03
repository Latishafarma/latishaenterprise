import React, { useState } from 'react';
import {
  Sparkles,
  RefreshCw,
  CheckCircle2,
  X,
  ArrowUpCircle,
  ShieldCheck,
  Clock,
  Layers,
  Users,
  ChevronRight,
  BellRing,
  Database
} from 'lucide-react';
import {
  APP_RELEASE_NOTES,
  CURRENT_APP_VERSION,
  CURRENT_APP_RELEASE_DATE,
  AppReleaseFeatureItem,
  StaffAppUpdateRecord
} from '../utils/appUpdateHelper';

interface AppUpdateNotificationBannerProps {
  availableVersion: string;
  userName: string;
  activeRole: string;
  isUpdating: boolean;
  onUpdateAndSyncNow: () => void;
  onOpenDetailModal: () => void;
  onDismissBanner?: () => void;
}

export const AppUpdateNotificationBanner: React.FC<AppUpdateNotificationBannerProps> = ({
  availableVersion,
  userName,
  activeRole,
  isUpdating,
  onUpdateAndSyncNow,
  onOpenDetailModal,
  onDismissBanner
}) => {
  const latestNote =
    APP_RELEASE_NOTES.find((n) => n.version === availableVersion) || APP_RELEASE_NOTES[0];

  return (
    <div className="bg-gradient-to-r from-indigo-950 via-sky-900 to-emerald-900 text-white px-3 sm:px-5 py-2.5 border-b border-sky-400/30 shadow-md z-20 shrink-0">
      <div className="max-w-[1600px] mx-auto flex flex-col lg:flex-row items-start lg:items-center justify-between gap-2.5">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center shrink-0 mt-0.5 sm:mt-0">
            <BellRing className="w-4 h-4 text-amber-300 animate-bounce" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-400 text-slate-950 text-[10px] font-black uppercase tracking-wider">
                <Sparkles className="w-3 h-3" />
                Update Aplikasi {availableVersion}
              </span>
              <span className="text-xs sm:text-sm font-extrabold text-white truncate">
                {latestNote.headline}
              </span>
            </div>
            <p className="text-[11px] sm:text-xs text-sky-100/90 mt-0.5 line-clamp-1">
              Halo <strong className="text-white">{userName}</strong> ({activeRole}), mohon perbaharui aplikasi & sinkronkan data akun Anda terlebih dahulu sebelum melakukan transaksi agar data 100% seragam di semua akun.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-end lg:self-center shrink-0">
          <button
            type="button"
            onClick={onOpenDetailModal}
            className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/20 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1"
          >
            <span>Info Fitur Terbaru</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onUpdateAndSyncNow}
            disabled={isUpdating}
            className="px-3.5 py-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-black transition-all shadow-sm cursor-pointer whitespace-nowrap flex items-center gap-1.5 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isUpdating ? 'animate-spin' : ''}`} />
            <span>
              {isUpdating ? 'Memperbaharui & Sinkronisasi...' : 'Perbaharui & Sinkronkan Sekarang'}
            </span>
          </button>

          {onDismissBanner && (
            <button
              type="button"
              onClick={onDismissBanner}
              title="Sembunyikan sementara"
              className="p-1.5 rounded-lg text-sky-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

interface AppUpdateModalProps {
  isOpen: boolean;
  onClose: () => void;
  availableVersion: string;
  hasPendingUpdate: boolean;
  userName: string;
  activeRole: string;
  staffAckRecord: StaffAppUpdateRecord | null;
  lastFullSyncAt: string | null;
  isUpdating: boolean;
  updateProgressText?: string;
  onPerformUpdateAndSync: () => Promise<void> | void;
}

const CATEGORY_BADGE_STYLES: Record<AppReleaseFeatureItem['category'], string> = {
  'Sinkronisasi & Sistem': 'bg-sky-50 text-sky-800 border-sky-200',
  'POS Kasir & Faktur': 'bg-emerald-50 text-emerald-800 border-emerald-200',
  'Klinis & e-RME': 'bg-indigo-50 text-indigo-800 border-indigo-200',
  'Keuangan & Analitik': 'bg-amber-50 text-amber-900 border-amber-200',
  'Manajemen Role & UI': 'bg-purple-50 text-purple-800 border-purple-200'
};

export const AppUpdateModal: React.FC<AppUpdateModalProps> = ({
  isOpen,
  onClose,
  availableVersion,
  hasPendingUpdate,
  userName,
  activeRole,
  staffAckRecord,
  lastFullSyncAt,
  isUpdating,
  updateProgressText,
  onPerformUpdateAndSync
}) => {
  const [selectedVersionTab, setSelectedVersionTab] = useState<string>(
    availableVersion || CURRENT_APP_VERSION
  );

  if (!isOpen) return null;

  const activeNote =
    APP_RELEASE_NOTES.find((n) => n.version === selectedVersionTab) || APP_RELEASE_NOTES[0];

  const formatTimestamp = (iso?: string | null) => {
    if (!iso) return 'Belum pernah disinkronkan di sesi ini';
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return iso;
      return d.toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
    } catch {
      return iso;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="bg-gradient-to-r from-slate-900 via-sky-950 to-emerald-950 text-white px-5 py-4 flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-emerald-400/20 border border-emerald-300/40 flex items-center justify-center shrink-0 mt-0.5">
              <ArrowUpCircle className="w-6 h-6 text-emerald-300" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-white">
                  Pusat Pembaruan Aplikasi & Sinkronisasi Multi-Akun
                </h2>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-emerald-400 text-slate-950 uppercase tracking-wider">
                  Versi {availableVersion || CURRENT_APP_VERSION}
                </span>
              </div>
              <p className="text-xs text-sky-100/90 mt-1">
                Rilis Terbaru: {CURRENT_APP_RELEASE_DATE} · Pastikan seluruh akun petugas memperbaharui aplikasi & menyinkronkan data sebelum bertransaksi.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Status Bar per Akun Pegawai */}
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center border shrink-0 ${
                hasPendingUpdate
                  ? 'bg-amber-100 border-amber-300 text-amber-800'
                  : 'bg-emerald-100 border-emerald-300 text-emerald-800'
              }`}
            >
              {hasPendingUpdate ? (
                <Sparkles className="w-5 h-5" />
              ) : (
                <CheckCircle2 className="w-5 h-5" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-extrabold text-slate-900">
                  Akun Aktif: {userName} ({activeRole})
                </span>
                {hasPendingUpdate ? (
                  <span className="px-2 py-0.5 rounded-md bg-amber-200 text-amber-950 text-[10px] font-black uppercase">
                    Tersedia Update Baru — Wajib Sinkronisasi
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-md bg-emerald-200 text-emerald-950 text-[10px] font-black uppercase">
                    Sudah Diperbaharui ({availableVersion})
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 mt-0.5">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  Sinkronisasi Penuh Terakhir:{' '}
                  <strong className="text-slate-800">
                    {formatTimestamp(staffAckRecord?.updatedAt || lastFullSyncAt)}
                  </strong>
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void onPerformUpdateAndSync()}
            disabled={isUpdating}
            className={`px-4 py-2.5 rounded-xl text-xs font-black flex items-center justify-center gap-2 transition-all shadow-sm cursor-pointer shrink-0 disabled:opacity-60 ${
              hasPendingUpdate
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white ring-2 ring-emerald-300'
                : 'bg-sky-600 hover:bg-sky-700 text-white'
            }`}
          >
            <RefreshCw className={`w-4 h-4 ${isUpdating ? 'animate-spin' : ''}`} />
            <span>
              {isUpdating
                ? 'Memperbaharui & Menyinkronkan...'
                : hasPendingUpdate
                ? 'Perbaharui Aplikasi & Sinkronkan Sekarang'
                : 'Sinkronkan Ulang Semua Data Akun'}
            </span>
          </button>
        </div>

        {/* Live Progress Feedback during Update & Full Sync */}
        {isUpdating && (
          <div className="px-5 py-3 bg-sky-50 border-b border-sky-200 flex items-center gap-3 text-xs text-sky-900 font-bold shrink-0">
            <Database className="w-4 h-4 text-sky-600 animate-pulse shrink-0" />
            <span>
              {updateProgressText ||
                'Menyinkronkan seluruh tabel Cloud Supabase (Master Obat, Pasien, Antrean, e-RME, E-Resep, POS, Faktur, Stok Opname, Keuangan & Pegawai)...'}
            </span>
          </div>
        )}

        {/* Body: Version Selector & Feature List */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {/* Version Tabs */}
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-sky-700" />
              <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">
                Catatan Rilis & Informasi Pembaharuan Fitur
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {APP_RELEASE_NOTES.map((note) => (
                <button
                  key={note.version}
                  type="button"
                  onClick={() => setSelectedVersionTab(note.version)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                    selectedVersionTab === note.version
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {note.version} {note.version === CURRENT_APP_VERSION ? '(Terbaru)' : ''}
                </button>
              ))}
            </div>
          </div>

          {/* Active Version Summary Card */}
          <div className="p-4 rounded-xl bg-gradient-to-br from-sky-50 via-white to-emerald-50 border border-sky-200/80">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-extrabold text-slate-900">
                {activeNote.version} — {activeNote.headline}
              </span>
              <span className="text-[11px] font-bold text-slate-500">
                Dirilis: {activeNote.releaseDate}
              </span>
            </div>
            <p className="text-xs text-slate-700 mt-1.5 leading-relaxed">{activeNote.summary}</p>
          </div>

          {/* Detailed Feature Cards */}
          <div className="space-y-3">
            {activeNote.features.map((feat, idx) => (
              <div
                key={feat.id}
                className="p-4 rounded-xl bg-white border border-slate-200 hover:border-sky-300 transition-colors shadow-2xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-slate-900 text-white text-[11px] font-black flex items-center justify-center">
                      {idx + 1}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${
                        CATEGORY_BADGE_STYLES[feat.category]
                      }`}
                    >
                      {feat.category}
                    </span>
                    {feat.isNew && (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-black uppercase">
                        TERBARU
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1 text-[11px] text-slate-500 font-semibold">
                    <Users className="w-3.5 h-3.5 text-slate-400" />
                    <span>{feat.impactRoles.join(', ')}</span>
                  </div>
                </div>

                <h3 className="text-xs sm:text-sm font-extrabold text-slate-900">{feat.title}</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{feat.description}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Sinkronisasi otomatis berjalan di latar belakang setiap 25 detik & saat berpindah menu untuk menjaga kesamaan data di seluruh akun pegawai.
            </span>
          </div>

          <div className="flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
