import React, { useMemo, useState } from 'react';
import {
  Lock,
  LogIn,
  LogOut,
  MapPin,
  RefreshCw,
  Clock,
  Calendar,
  Boxes,
  Smartphone,
  CheckCircle2,
  AlertTriangle,
  CalendarOff,
  ShieldCheck,
  UserCheck
} from 'lucide-react';
import { Branch, DutySchedule, Staff, StaffAttendanceRecord, StaffRole } from '../types';
import {
  AttendanceAccessGateResult,
  createQuickCheckInRecord,
  findMatchingShiftForStaffOnDate,
  formatIsoToIdDate,
  formatMinutesDuration,
  getCurrentTimeHHMM,
  getScheduleDayFromIso,
  isSundayDate,
  syncAllAttendanceWithSupabase,
  upsertAttendanceRecord,
  verifyAttendanceLocationWithinRadius
} from '../utils/attendanceService';

interface AttendanceAccessGateViewProps {
  gate: AttendanceAccessGateResult;
  staff: Staff | null;
  userName: string;
  activeRole: StaffRole;
  currentBranch: Branch;
  schedules: DutySchedule[];
  onAttendanceRecordsUpdated: (records: StaffAttendanceRecord[]) => void;
  onOpenMobileCekStok: () => void;
  onOpenMobileAbsensi: () => void;
  onLogout: () => void;
  onAuditLog?: (module: string, detail: string) => void;
}

export const AttendanceAccessGateView: React.FC<AttendanceAccessGateViewProps> = ({
  gate,
  staff,
  userName,
  activeRole,
  currentBranch,
  schedules,
  onAttendanceRecordsUpdated,
  onOpenMobileCekStok,
  onOpenMobileAbsensi,
  onLogout,
  onAuditLog
}) => {
  const [isVerifyingGps, setIsVerifyingGps] = useState(false);
  const [isRefreshingSync, setIsRefreshingSync] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  const resolvedStaff: Staff = useMemo(() => {
    if (staff) return staff;
    return {
      id: `STF-GATE-${userName.replace(/\s+/g, '-').toUpperCase()}`,
      name: userName,
      role: activeRole,
      phone: '',
      branchId: currentBranch.id,
      status: 'Aktif'
    };
  }, [staff, userName, activeRole, currentBranch.id]);

  const todayDayName = useMemo(() => getScheduleDayFromIso(gate.todayIso), [gate.todayIso]);
  const isTodaySunday = useMemo(() => isSundayDate(gate.todayIso), [gate.todayIso]);
  const todayMatchedShift = useMemo(
    () => findMatchingShiftForStaffOnDate(resolvedStaff.id, gate.todayIso, schedules),
    [resolvedStaff.id, gate.todayIso, schedules]
  );

  const handleDesktopQuickCheckIn = async () => {
    if (isVerifyingGps) return;
    setIsVerifyingGps(true);
    setFeedback(null);
    try {
      const locRes = await verifyAttendanceLocationWithinRadius({
        branchId: currentBranch.id || resolvedStaff.branchId
      });
      if (!locRes.allowed) {
        const msg =
          locRes.reason ||
          'Check-In ditolak: Lokasi berada di luar radius maksimal 50 meter dari lokasi Apotek.';
        setFeedback({ type: 'error', text: msg });
        onAuditLog?.(
          'Kehadiran Pegawai',
          `Check-In Gerbang Akses ditolak (GPS): ${resolvedStaff.name} — ${msg}`
        );
        return;
      }

      const gpsNote =
        typeof locRes.distanceMeters === 'number'
          ? `Check-In dari Gerbang Akses Desktop • GPS Terverifikasi (${locRes.distanceMeters} m dari ${locRes.targetSourceLabel || 'Apotek'})`
          : 'Check-In dari Gerbang Akses Desktop • GPS Terverifikasi';

      const newRecord = createQuickCheckInRecord({
        staff: resolvedStaff,
        date: gate.todayIso,
        schedules,
        sourceMode: 'desktop',
        isOwnerAdmin: false,
        notes: gpsNote
      });

      const updated = upsertAttendanceRecord(newRecord);
      onAttendanceRecordsUpdated(updated);
      setFeedback({
        type: 'success',
        text: `Check-In berhasil pukul ${newRecord.checkInTime} WIB (Jarak ${locRes.distanceMeters ?? 0} m). Akses aplikasi dibuka...`
      });
      onAuditLog?.(
        'Kehadiran Pegawai',
        `Check-In Gerbang Akses Desktop: ${resolvedStaff.name} (${newRecord.checkInTime} WIB • Jarak ${locRes.distanceMeters ?? 0} m)`
      );
    } finally {
      setIsVerifyingGps(false);
    }
  };

  const handleRefreshCloudAttendance = async () => {
    if (isRefreshingSync) return;
    setIsRefreshingSync(true);
    setFeedback(null);
    try {
      const res = await syncAllAttendanceWithSupabase();
      if (res.records) {
        onAttendanceRecordsUpdated(res.records);
      }
      setFeedback({
        type: 'info',
        text: 'Status absensi terbaru telah disinkronkan dari server.'
      });
    } catch {
      setFeedback({
        type: 'error',
        text: 'Gagal menyinkronkan absensi dari server. Periksa koneksi internet dan coba lagi.'
      });
    } finally {
      setIsRefreshingSync(false);
    }
  };

  const isCheckedOut = gate.state === 'CHECKED_OUT';
  const isOnLeave = gate.state === 'ON_LEAVE';
  const todayRec = gate.todayRecord;

  return (
    <div className="max-w-xl mx-auto my-6 sm:my-10 px-2">
      <div className="bg-white rounded-3xl border border-slate-200 shadow-xl overflow-hidden">
        {/* Top Accent Header */}
        <div
          className={`px-6 py-5 text-white ${
            isCheckedOut
              ? 'bg-gradient-to-r from-sky-700 via-sky-600 to-teal-600'
              : isOnLeave
              ? 'bg-gradient-to-r from-indigo-700 via-indigo-600 to-slate-700'
              : 'bg-gradient-to-r from-slate-900 via-slate-800 to-teal-900'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
                {isCheckedOut ? (
                  <CheckCircle2 className="w-6 h-6 text-emerald-200" />
                ) : isOnLeave ? (
                  <CalendarOff className="w-6 h-6 text-indigo-200" />
                ) : (
                  <Lock className="w-6 h-6 text-amber-300" />
                )}
              </div>
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-white/75">
                  Kebijakan Akses Latisha Enterprise · Efektif 1 Des 2026
                </p>
                <h2 className="text-lg font-black leading-tight mt-0.5">
                  {isCheckedOut
                    ? 'Shift Selesai — Akses Operasional Terkunci'
                    : isOnLeave
                    ? 'Status Cuti / Izin — Akses Operasional Terkunci'
                    : 'Wajib Check-In Absensi Sebelum Mengakses Aplikasi'}
                </h2>
              </div>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          {/* Staff & Today Schedule Summary */}
          <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-teal-600 shrink-0" />
                <span className="font-black text-slate-900 text-sm">{resolvedStaff.name}</span>
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-800 font-bold text-[11px]">
                {activeRole}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-slate-200/80 text-[11px]">
              <div className="flex items-center gap-1.5 text-slate-600">
                <Calendar className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                <span>
                  {todayDayName}, {formatIsoToIdDate(gate.todayIso)}
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-slate-600 sm:justify-end">
                <Clock className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                {todayMatchedShift ? (
                  <span className="font-mono font-bold text-teal-800">
                    Shift {todayMatchedShift.startTime}–{todayMatchedShift.endTime} ({todayMatchedShift.serviceUnit})
                  </span>
                ) : (
                  <span className="font-semibold text-amber-700">
                    {isTodaySunday ? 'Hari Minggu (Lembur)' : 'Tidak ada jadwal shift'}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Feedback Message */}
          {feedback && (
            <div
              className={`p-3.5 rounded-2xl border text-xs font-bold flex items-start gap-2.5 ${
                feedback.type === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : feedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-sky-50 border-sky-200 text-sky-800'
              }`}
            >
              {feedback.type === 'error' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              )}
              <span className="leading-relaxed">{feedback.text}</span>
            </div>
          )}

          {/* Contextual State Panel & Actions */}
          {isCheckedOut && todayRec ? (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-2 text-xs text-emerald-950">
                <div className="flex items-center justify-between font-extrabold">
                  <span>Rekap Absensi Hari Ini</span>
                  <span className="font-mono text-emerald-800">
                    {todayRec.checkInTime} – {todayRec.checkOutTime} WIB
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-emerald-800">
                  <span>Durasi Kerja: {formatMinutesDuration(todayRec.workDurationMinutes)}</span>
                  <span className="font-bold">{todayRec.status}</span>
                </div>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">
                Anda sudah melakukan <strong>Check-Out</strong> hari ini. Seluruh menu operasional desktop
                (POS Kasir, RME, Inventori, Laporan, dll.) dikunci hingga shift hari berikutnya.
                Setelah Check-Out, akun petugas <strong>hanya dapat mengakses fitur Cek Stok di Mode Mobile</strong>.
              </p>

              <button
                type="button"
                onClick={onOpenMobileCekStok}
                className="w-full py-3.5 px-4 bg-sky-600 hover:bg-sky-700 text-white font-extrabold rounded-2xl shadow-md transition flex items-center justify-center gap-2 text-xs sm:text-sm cursor-pointer"
              >
                <Boxes className="w-4 h-4 shrink-0" />
                <span>Buka Cek Stok (Mode Mobile)</span>
              </button>
            </div>
          ) : isOnLeave && todayRec ? (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-950 space-y-1.5">
                <p className="font-extrabold">
                  Status Kehadiran Hari Ini: Cuti ({todayRec.approvalStatus})
                </p>
                {todayRec.notes && (
                  <p className="text-[11px] text-indigo-800">Catatan: {todayRec.notes}</p>
                )}
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Akun petugas yang berstatus <strong>Cuti / Izin</strong> pada hari ini tidak dapat mengakses
                menu operasional aplikasi. Jika terdapat kesalahan pencatatan absensi, silakan hubungi{' '}
                <strong>APJ / Owner</strong>.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                Mulai <strong>1 Desember 2026</strong>, seluruh akun petugas non-APJ/Owner wajib melakukan{' '}
                <strong>Check-In Absensi (GPS ≤ 50 meter dari lokasi Apotek)</strong> terlebih dahulu untuk
                membuka akses aplikasi Latisha Enterprise.
              </p>

              <button
                type="button"
                onClick={handleDesktopQuickCheckIn}
                disabled={isVerifyingGps}
                className="w-full py-3.5 px-4 bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white font-extrabold rounded-2xl shadow-md transition flex items-center justify-center gap-2 text-xs sm:text-sm cursor-pointer"
              >
                {isVerifyingGps ? (
                  <MapPin className="w-4 h-4 animate-pulse shrink-0" />
                ) : (
                  <LogIn className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {isVerifyingGps
                    ? 'Memverifikasi Lokasi GPS Apotek...'
                    : `Check-In Absensi Sekarang (${getCurrentTimeHHMM()} WIB • GPS ≤ 50m)`}
                </span>
              </button>

              <button
                type="button"
                onClick={onOpenMobileAbsensi}
                className="w-full py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl border border-slate-200 transition flex items-center justify-center gap-2 text-xs cursor-pointer"
              >
                <Smartphone className="w-4 h-4 text-teal-600 shrink-0" />
                <span>Buka Tab Absensi (Mode Mobile)</span>
              </button>
            </div>
          )}

          {/* Secondary Utility Actions */}
          <div className="pt-3 border-t border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleRefreshCloudAttendance}
              disabled={isRefreshingSync}
              className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-sky-600 ${isRefreshingSync ? 'animate-spin' : ''}`} />
              <span>
                {isRefreshingSync ? 'Menyinkronkan...' : 'Sinkronkan Status dari HP / Server'}
              </span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar / Ganti Akun</span>
            </button>
          </div>

          {/* Policy Footnote */}
          <div className="flex items-center gap-2 text-[10px] text-slate-500 bg-slate-50 px-3 py-2 rounded-xl border border-slate-100">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>
              Sudah Check-In di HP? Klik <strong>Sinkronkan Status</strong> — atau tunggu beberapa detik untuk sinkronisasi otomatis.
              Akun <strong>APJ / Owner</strong> dan <strong>Mode Demo</strong> dikecualikan dari pembatasan ini.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
