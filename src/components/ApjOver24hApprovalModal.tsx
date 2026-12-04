import React, { useState, useEffect } from 'react';
import { ShieldAlert, Lock, User, KeyRound, Clock, CheckCircle2, AlertCircle, X } from 'lucide-react';
import { Staff } from '../types';
import { verifyApjOwnerCredentials } from '../utils/apjEditApprovalGuard';

export interface ApjApprovalResult {
  approverName: string;
  approverId: string;
  reason: string;
  approvedAt: string;
}

interface ApjOver24hApprovalModalProps {
  isOpen: boolean;
  onClose: () => void;
  moduleTitle: string;
  recordTitle: string;
  initialInputLabel: string;
  elapsedLabel: string;
  requestedByName?: string;
  defaultReason?: string;
  staffList: Staff[];
  onApproved: (approval: ApjApprovalResult) => void;
}

export const ApjOver24hApprovalModal: React.FC<ApjOver24hApprovalModalProps> = ({
  isOpen,
  onClose,
  moduleTitle,
  recordTitle,
  initialInputLabel,
  elapsedLabel,
  requestedByName,
  defaultReason = '',
  staffList,
  onApproved
}) => {
  const [apjName, setApjName] = useState('');
  const [apjId, setApjId] = useState('');
  const [reason, setReason] = useState(defaultReason);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setApjName('');
      setApjId('');
      setReason(defaultReason || '');
      setErrorMsg(null);
    }
  }, [isOpen, defaultReason]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanReason = reason.trim();
    if (!cleanReason) {
      setErrorMsg('Harap isi alasan perubahan / retur data yang sudah melebihi 24 jam.');
      return;
    }

    const verification = verifyApjOwnerCredentials(apjName, apjId, staffList);
    if (!verification.valid || !verification.approver) {
      setErrorMsg(verification.error || 'Otorisasi APJ / Owner gagal.');
      return;
    }

    setErrorMsg(null);
    onApproved({
      approverName: verification.approver.name,
      approverId: verification.approver.id,
      reason: cleanReason,
      approvedAt: new Date().toISOString()
    });
  };

  return (
    <div className="fixed inset-0 z-[70] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-amber-300 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="bg-gradient-to-r from-slate-900 via-amber-950 to-slate-900 text-white px-5 py-4 flex items-start justify-between gap-3 border-b border-amber-500/40">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-amber-500/20 border border-amber-400/40 text-amber-300 shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-400/20 text-amber-300 text-[10px] font-black uppercase tracking-wider border border-amber-400/30 mb-1">
                <Lock className="w-2.5 h-2.5" /> Proteksi Data &gt; 24 Jam
              </div>
              <h3 className="font-black text-sm uppercase tracking-wide text-white">
                Wajib Persetujuan APJ / Owner
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 space-y-2 text-amber-950">
            <p className="font-bold leading-relaxed text-[11px]">
              Perubahan atau retur pada <strong>{moduleTitle}</strong> ini telah melewati batas waktu{' '}
              <strong>24 jam sejak input awal</strong>, sehingga memerlukan otorisasi langsung dari{' '}
              <strong>APJ / Owner</strong>.
            </p>
            <div className="grid grid-cols-1 gap-1 pt-1 border-t border-amber-200/80 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-amber-800 font-semibold">Data / Dokumen:</span>
                <strong className="font-mono text-slate-900 truncate max-w-[230px]" title={recordTitle}>
                  {recordTitle}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-amber-800 font-semibold">Waktu Input Awal:</span>
                <span className="font-mono font-bold text-slate-800">{initialInputLabel}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-amber-800 font-semibold">Durasi Berlalu:</span>
                <span className="inline-flex items-center gap-1 font-mono font-black text-rose-700 bg-rose-100 px-2 py-0.5 rounded border border-rose-200 text-[10px]">
                  <Clock className="w-3 h-3" /> {elapsedLabel} (&gt; 24 Jam)
                </span>
              </div>
              {requestedByName && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-amber-800 font-semibold">Petugas Pengaju:</span>
                  <span className="font-bold text-slate-800">{requestedByName}</span>
                </div>
              )}
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 flex items-start gap-2 text-[11px] font-bold">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label className="block font-extrabold text-slate-700 mb-1">
              Alasan Perubahan / Retur (&gt; 24 Jam) *
            </label>
            <textarea
              rows={2}
              required
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder="Contoh: Koreksi dosis resep atas konfirmasi DPJP / penyesuaian fisik retur..."
              className="w-full p-2.5 rounded-xl border border-slate-300 focus:ring-2 focus:ring-amber-500 outline-none font-medium text-slate-800"
            />
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-black text-slate-800 uppercase tracking-wider text-[10px] flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-amber-600" />
                Otorisasi Kredensial APJ / Owner
              </span>
              <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                Verifikasi Instan
              </span>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1 text-[11px]">
                Nama APJ / Owner *
              </label>
              <div className="relative">
                <input
                  type="text"
                  required
                  autoComplete="off"
                  value={apjName}
                  onChange={(e) => {
                    setApjName(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder="Masukkan nama APJ / Owner"
                  className="w-full py-2 pr-3 pl-8 rounded-xl border border-slate-300 bg-white font-bold text-slate-800 focus:ring-2 focus:ring-amber-500 outline-none"
                />
                <User className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1 text-[11px]">
                ID Pegawai APJ / Owner *
              </label>
              <div className="relative">
                <input
                  type="password"
                  required
                  autoComplete="off"
                  value={apjId}
                  onChange={(e) => {
                    setApjId(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder="Masukkan ID Pegawai APJ / Owner"
                  className="w-full py-2 pr-3 pl-8 rounded-xl border border-slate-300 bg-white font-mono font-bold text-slate-800 focus:ring-2 focus:ring-amber-500 outline-none uppercase"
                />
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-bold transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black shadow-md flex items-center gap-1.5 transition cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Setujui &amp; Proses Perubahan</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
