import React, { useState, useMemo, useEffect, useRef, useCallback, useDeferredValue, lazy, Suspense } from 'react';
import {
  Smartphone,
  Stethoscope,
  Boxes,
  Volume2,
  Search,
  User,
  CheckCircle,
  Pill,
  ArrowLeft,
  AlertTriangle,
  ClipboardCheck,
  Check,
  Plus,
  Minus,
  RotateCcw,
  Sparkles,
  Save,
  Filter,
  CheckCheck,
  Building,
  TrendingDown,
  TrendingUp,
  FileCheck2,
  RefreshCw,
  X,
  Calendar,
  Trash2,
  Lock,
  Unlock,
  Radio,
  UserCheck,
  Clock,
  LogIn,
  LogOut,
  CalendarOff,
  Flame,
  MapPin,
  ScanBarcode,
  Camera,
  ChevronLeft,
  ChevronRight,
  Play,
  Monitor
} from 'lucide-react';
import {
  Medicine,
  PatientQueue,
  Transaction,
  StockOpnameRecord,
  StockOpnameKind,
  StockMutation,
  LiveOpnameItemActivity,
  Staff,
  DutySchedule,
  StaffAttendanceRecord,
  SundayOvertimeType,
  Branch,
  normalizeStaffRole,
  isConsignmentMedicine
} from '../types';
import { announceQueueVoice } from '../utils/audio';
import { getNormalizedBatches, resolvePrimaryBatchAndStock } from '../utils/batchHelper';
import {
  computeLiveSalesSince,
  reconcileOpnameBatchesWithLiveDelta
} from '../utils/opnameReconciliation';
import {
  getCancelledOrDeletedOpnameRefsSet,
  normalizeOpnameRefKey
} from '../utils/opnameReportHelper';
import {
  buildPendingOpnameMedicineMap,
  detectHppAnomalies,
  isOpnameRecordApproved
} from '../utils/opnameVerificationHelper';
import {
  OPNAME_SESSION_DURATION_MINUTES,
  OPNAME_SESSION_DURATION_MS,
  OPNAME_MAX_ITEMS_PER_SESSION,
  OPNAME_COUNTS_STORAGE_KEY,
  OpnameSessionStatus,
  OfficerOpnameSession,
  DEFAULT_IDLE_OPNAME_SESSION,
  formatCountdownMMSS,
  formatDeviceTimeHMS,
  loadOfficerOpnameSessions,
  saveOfficerOpnameSessions
} from '../utils/opnameSessionHelper';
import {
  getDeletedIdsSet,
} from '../utils/deletionRegistry';
import {
  getClientOpnameSessionId,
  subscribeLiveOpnameActivityChannel,
  LiveOpnameActivityController,
  fetchMedicineByBarcodeOrIdFromSupabase,
  fetchLiteSalesHeadersForApjMobile,
  LiteSalesHeaderRow
} from '../utils/supabaseClient';
import { isDemoMode, demoGetItem, demoSetItem } from '../utils/demoSandbox';
import { playBarcodeBeep } from '../utils/barcodeBeep';
import { isPhoneDevice } from '../utils/deviceModeHelper';
import { PWAInstallButton, OfflineIndicator, PWA_LAUNCH_MODE_STORAGE_KEY } from './PWAInstallBanner';
const CameraBarcodeScannerModal = lazy(() =>
  import('./CameraBarcodeScannerModal').then((m) => ({ default: m.CameraBarcodeScannerModal }))
);
import { useIsOwnerAdmin } from '../utils/roleAccess';
import {
  ATTENDANCE_UPDATED_EVENT,
  loadLocalAttendanceRecords,
  syncAllAttendanceWithSupabase,
  upsertAttendanceRecord,
  createQuickCheckInRecord,
  applyCheckOutOnRecord,
  findMatchingShiftForStaffOnDate,
  evaluateAttendanceMetrics,
  getTodayIsoLocal,
  getCurrentTimeHHMM,
  getScheduleDayFromIso,
  isSundayDate,
  formatIsoToIdDate,
  formatMinutesDuration,
  verifyAttendanceLocationWithinRadius,
  evaluateAttendanceAccessGate,
  findTodayAttendanceRecordForStaff,
  isAttendanceRecordCheckedOutNow,
  evaluateCheckOutAvailability,
  getWibDateTimeSnapshot
} from '../utils/attendanceService';

interface MobileBatchEntry {
  id: string;
  batchNo: string;
  expDate: string;
  systemStock: number;
  systemStockAtCount?: number;
  countedAtIso?: string;
  physicalStock: string;
  physicalBesar?: string;
  physicalKecil?: string;
}

interface MobileCountState {
  physicalStock: string;
  physicalBesar?: string;
  physicalKecil?: string;
  batchEntries?: MobileBatchEntry[];
  batchModified?: boolean;
  hppBesar?: string;
  hppKecil?: string;
  countedAt?: string;
  countedAtIso?: string;
  notes?: string;
}

const EMPTY_MOBILE_COUNTS: Record<string, MobileCountState> = {};

interface MobileFieldStaffViewProps {
  medicines: Medicine[];
  queue: PatientQueue[];
  transactions?: Transaction[];
  onApplyStockOpname?: (
    adjustments: {
      medicineId: string;
      medicineName: string;
      finalStock: number;
      difference: number;
      reason: string;
      systemStock?: number;
      hpp?: number;
      hppBesar?: number;
      hppUpdated?: boolean;
      sellPrice?: number;
      unit?: string;
      batchNo?: string;
      expDate?: string;
      batches?: {
        id?: string;
        batchNo: string;
        expDate: string;
        systemStock?: number;
        physicalStock?: number;
        stock?: number;
        difference?: number;
      }[];
    }[],
    notes?: string,
    customPetugas?: string,
    opnameKind?: StockOpnameKind
  ) => void;
  onCloseMobileMode?: () => void;
  onLogout?: () => void;
  staffName?: string;
  opnameRecords?: StockOpnameRecord[];
  stockMutations?: StockMutation[];
  staffList?: Staff[];
  schedules?: DutySchedule[];
  currentStaffId?: string;
  currentBranch?: Branch;
  onAuditLog?: (module: string, action: string) => void;
  initialTab?: 'stokopname' | 'cekstok' | 'antrean' | 'absensi';
  initialOpnameStatusFilter?: 'ALL' | 'PRIORITY_NEGATIVE';
  priorityFilterTrigger?: number;
  isDemoSandbox?: boolean;
}

export const MobileFieldStaffView: React.FC<MobileFieldStaffViewProps> = ({
  medicines,
  queue,
  transactions = [],
  onApplyStockOpname,
  onCloseMobileMode,
  onLogout,
  staffName = 'Petugas Lapangan',
  opnameRecords = [],
  stockMutations = [],
  staffList = [],
  schedules = [],
  currentStaffId,
  currentBranch,
  onAuditLog,
  initialTab,
  initialOpnameStatusFilter = 'ALL',
  priorityFilterTrigger = 0,
  isDemoSandbox = false
}) => {
  // Mobile Tab: default to initialTab or 'stokopname'
  const [mobileTab, setMobileTab] = useState<'stokopname' | 'cekstok' | 'antrean' | 'absensi'>(
    initialTab || 'stokopname'
  );
  const isOwnerAdmin = useIsOwnerAdmin();
  const [dismissedPreGateBanner, setDismissedPreGateBanner] = useState(false);

  // ================= KHUSUS AKUN APJ / OWNER: RINGKASAN OMZET & ESTIMASI LABA (ULTRA-LITE) =================
  const [apjPeriodFilter, setApjPeriodFilter] = useState<'harian' | 'mingguan' | 'bulanan'>('harian');
  const [apjLiteSalesRows, setApjLiteSalesRows] = useState<LiteSalesHeaderRow[] | null>(null);
  const [isSyncingApjSales, setIsSyncingApjSales] = useState<boolean>(false);

  const loadApjLiteSales = useCallback(
    async (forceRefresh = false) => {
      if (!isOwnerAdmin || isDemoSandbox || isDemoMode()) return;
      setIsSyncingApjSales(true);
      try {
        const res = await fetchLiteSalesHeadersForApjMobile({ forceRefresh });
        if (res.data) {
          setApjLiteSalesRows(res.data);
        }
      } catch {
        // Fallback to local transactions prop
      } finally {
        setIsSyncingApjSales(false);
      }
    },
    [isOwnerAdmin, isDemoSandbox]
  );

  useEffect(() => {
    if (!isOwnerAdmin || isDemoSandbox || isDemoMode()) return;
    void loadApjLiteSales(false);
  }, [isOwnerAdmin, isDemoSandbox, loadApjLiteSales]);

  const apjFinancialSummary = useMemo(() => {
    if (!isOwnerAdmin) return null;

    const toLocalYMD = (d: Date): string => {
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    };

    const normalizeDateToYMD = (rawDate?: string): string => {
      if (!rawDate) return '';
      const trimmed = rawDate.trim();
      const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
      const dmyMatch = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
      if (dmyMatch) {
        return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
      }
      const parsed = new Date(trimmed);
      if (!isNaN(parsed.getTime())) {
        return toLocalYMD(parsed);
      }
      return trimmed.split(' ')[0].split('T')[0];
    };

    const deletedTrxIds = getDeletedIdsSet('transactions');
    const sourceRows: LiteSalesHeaderRow[] =
      apjLiteSalesRows && apjLiteSalesRows.length > 0
        ? apjLiteSalesRows
        : transactions.map((t) => ({
            id: String(t.id || '').trim(),
            date: String(t.date || '').trim(),
            type: String(t.type || 'REGULER').trim(),
            status: String(t.status || 'Selesai').trim(),
            total: Number(t.total) || 0,
            profit: Number(t.profit) || 0,
          }));

    const validRows = sourceRows.filter((r) => {
      if (!r.id || deletedTrxIds.has(r.id)) return false;
      const upperType = r.type.toUpperCase();
      const upperId = r.id.toUpperCase();
      if (upperType === 'PIUTANG_AWAL' || upperId.startsWith('PTG-AWAL-')) return false;
      if (r.status === 'Dibatalkan' || r.status === 'Diretur') return false;
      return true;
    });

    const now = new Date();
    const todayYMD = toLocalYMD(now);
    const weekStartDate = new Date(now);
    weekStartDate.setDate(weekStartDate.getDate() - 6);
    const weekStartYMD = toLocalYMD(weekStartDate);
    const monthStartYMD = toLocalYMD(new Date(now.getFullYear(), now.getMonth(), 1));

    const matched = validRows.filter((r) => {
      const trxYMD = normalizeDateToYMD(r.date);
      if (!trxYMD) return false;
      if (apjPeriodFilter === 'harian') return trxYMD === todayYMD;
      if (apjPeriodFilter === 'mingguan') return trxYMD >= weekStartYMD && trxYMD <= todayYMD;
      return trxYMD >= monthStartYMD && trxYMD <= todayYMD;
    });

    const revenue = matched.reduce((acc, r) => acc + (Number(r.total) || 0), 0);
    const profit = matched.reduce((acc, r) => acc + (Number(r.profit) || 0), 0);
    const marginPct = revenue > 0 ? (profit / revenue) * 100 : 0;
    const periodLabel =
      apjPeriodFilter === 'harian'
        ? 'Hari Ini'
        : apjPeriodFilter === 'mingguan'
        ? '7 Hari Terakhir'
        : 'Bulan Ini';

    return {
      revenue,
      profit,
      marginPct,
      receiptCount: matched.length,
      periodLabel,
    };
  }, [isOwnerAdmin, apjLiteSalesRows, transactions, apjPeriodFilter]);

  // ================= MOBILE ATTENDANCE (KEHADIRAN, CUTI & LEMBUR MINGGU) STATE =================
  const [mobileAttendanceRecords, setMobileAttendanceRecords] = useState<StaffAttendanceRecord[]>(() =>
    loadLocalAttendanceRecords()
  );
  const [mobileAttendanceSynced, setMobileAttendanceSynced] = useState(false);
  const [isRefreshingGateSync, setIsRefreshingGateSync] = useState(false);
  const [mobileAttendanceStaffId, setMobileAttendanceStaffId] = useState<string>('');
  const [mobileRequestMode, setMobileRequestMode] = useState<'none' | 'cuti' | 'lembur'>('none');
  const [mobileReqDate, setMobileReqDate] = useState<string>(() => getTodayIsoLocal());
  const [mobileReqStart, setMobileReqStart] = useState<string>('08:00');
  const [mobileReqEnd, setMobileReqEnd] = useState<string>('12:00');
  const [mobileReqOvertimeType, setMobileReqOvertimeType] = useState<SundayOvertimeType>('Lembur Terencana');
  const [mobileReqReason, setMobileReqReason] = useState<string>('');
  const [mobileAttendanceNotice, setMobileAttendanceNotice] = useState<string | null>(null);
  const [mobileAttendanceNoticeType, setMobileAttendanceNoticeType] = useState<'success' | 'error'>('success');
  const [isVerifyingMobileLocation, setIsVerifyingMobileLocation] = useState(false);

  // Logged-in staff identity (always bound to current account — non-APJ/Owner cannot spoof another staff)
  const loggedInMobileStaff: Staff | null = useMemo(() => {
    if (currentStaffId) {
      const byId = staffList.find((s) => s.id === currentStaffId);
      if (byId) return byId;
    }
    const cleanName = (staffName || '').trim().toLowerCase();
    const byName = staffList.find(
      (s) => s.name.trim().toLowerCase() === cleanName || cleanName.includes(s.name.trim().toLowerCase())
    );
    if (byName) return byName;
    if (staffList.length > 0 && isOwnerAdmin) return staffList[0];
    return {
      id: currentStaffId || 'STF-MOBILE',
      name: staffName || 'Petugas Lapangan',
      role: 'Apoteker',
      phone: '',
      branchId: currentBranch?.id || 'BR-01',
      status: 'Aktif'
    };
  }, [currentStaffId, staffName, staffList, isOwnerAdmin, currentBranch?.id]);

  const resolvedMobileStaff: Staff | null = useMemo(() => {
    if (isOwnerAdmin && mobileAttendanceStaffId) {
      const picked = staffList.find((s) => s.id === mobileAttendanceStaffId);
      if (picked) return picked;
    }
    return loggedInMobileStaff;
  }, [isOwnerAdmin, mobileAttendanceStaffId, staffList, loggedInMobileStaff]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleUpdated = () => setMobileAttendanceRecords(loadLocalAttendanceRecords());
    window.addEventListener(ATTENDANCE_UPDATED_EVENT, handleUpdated);
    return () => window.removeEventListener(ATTENDANCE_UPDATED_EVENT, handleUpdated);
  }, []);

  // Keep WIB clock & todayIso reactive every 15s (pure local timer) so Check-Out unlocks right at shift end
  const [mobileClockTick, setMobileClockTick] = useState<number>(() => Date.now());
  useEffect(() => {
    const refresh = () => setMobileClockTick(Date.now());
    const timer = window.setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  const todayIsoMobile = useMemo(
    () => getWibDateTimeSnapshot(new Date(mobileClockTick)).isoDate,
    [mobileClockTick]
  );

  const isEffectiveDemoMobile = isDemoSandbox || isDemoMode();

  // Evaluate Mandatory Check-In Access Gate (Effective 1 Desember 2026)
  const mobileAttendanceGate = useMemo(
    () =>
      evaluateAttendanceAccessGate({
        records: mobileAttendanceRecords,
        staffId: loggedInMobileStaff?.id || currentStaffId,
        staffName: loggedInMobileStaff?.name || staffName,
        isOwnerAdmin,
        isDemo: isEffectiveDemoMobile,
        todayIso: todayIsoMobile
      }),
    [
      mobileAttendanceRecords,
      loggedInMobileStaff?.id,
      loggedInMobileStaff?.name,
      currentStaffId,
      staffName,
      isOwnerAdmin,
      isEffectiveDemoMobile,
      todayIsoMobile
    ]
  );

  // Sync attendance from Supabase immediately on mount (non-demo) so cross-device check-in/out is recognized immediately
  useEffect(() => {
    if (mobileAttendanceSynced || isEffectiveDemoMobile) return;
    setMobileAttendanceSynced(true);
    syncAllAttendanceWithSupabase()
      .then((res) => {
        if (res.records) setMobileAttendanceRecords(res.records);
      })
      .catch(() => {});
  }, [mobileAttendanceSynced, isEffectiveDemoMobile]);

  // Periodically refresh attendance from Supabase while access is restricted (e.g. checked in on desktop)
  useEffect(() => {
    if (isEffectiveDemoMobile) return;
    const isRestrictedState =
      mobileAttendanceGate.state === 'NEEDS_CHECKIN' ||
      mobileAttendanceGate.state === 'ON_LEAVE' ||
      mobileAttendanceGate.state === 'CHECKED_OUT';
    if (!isRestrictedState) return;
    const interval = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      syncAllAttendanceWithSupabase()
        .then((res) => {
          if (res.records) setMobileAttendanceRecords(res.records);
        })
        .catch(() => {});
    }, 60000);
    return () => window.clearInterval(interval);
  }, [isEffectiveDemoMobile, mobileAttendanceGate.state]);

  // Respect requested initialTab when allowed by gate
  useEffect(() => {
    if (!initialTab) return;
    if (initialTab === 'stokopname' && !mobileAttendanceGate.canAccessMobileOpname) return;
    if (initialTab === 'cekstok' && !mobileAttendanceGate.canAccessMobileCekStok) return;
    if (initialTab === 'antrean' && !mobileAttendanceGate.canAccessMobileAntrean) return;
    setMobileTab(initialTab);
  }, [
    initialTab,
    mobileAttendanceGate.canAccessMobileOpname,
    mobileAttendanceGate.canAccessMobileCekStok,
    mobileAttendanceGate.canAccessMobileAntrean
  ]);

  // Auto-redirect away from locked tabs when Attendance Access Gate restricts access
  useEffect(() => {
    if (mobileTab === 'stokopname' && !mobileAttendanceGate.canAccessMobileOpname) {
      setMobileTab(mobileAttendanceGate.canAccessMobileCekStok ? 'cekstok' : 'absensi');
    } else if (mobileTab === 'cekstok' && !mobileAttendanceGate.canAccessMobileCekStok) {
      setMobileTab('absensi');
    } else if (mobileTab === 'antrean' && !mobileAttendanceGate.canAccessMobileAntrean) {
      setMobileTab(mobileAttendanceGate.canAccessMobileCekStok ? 'cekstok' : 'absensi');
    }
  }, [
    mobileTab,
    mobileAttendanceGate.canAccessMobileOpname,
    mobileAttendanceGate.canAccessMobileCekStok,
    mobileAttendanceGate.canAccessMobileAntrean
  ]);

  const handleManualRefreshAttendanceGate = async () => {
    if (isRefreshingGateSync || isEffectiveDemoMobile) return;
    setIsRefreshingGateSync(true);
    try {
      const res = await syncAllAttendanceWithSupabase();
      if (res.records) setMobileAttendanceRecords(res.records);
      setMobileAttendanceNoticeType('success');
      setMobileAttendanceNotice('Status absensi terbaru telah disinkronkan dari server.');
      setTimeout(() => setMobileAttendanceNotice(null), 4000);
    } catch {
      setMobileAttendanceNoticeType('error');
      setMobileAttendanceNotice('Gagal menyinkronkan absensi dari server.');
    } finally {
      setIsRefreshingGateSync(false);
    }
  };

  const isTodaySundayMobile = useMemo(() => isSundayDate(todayIsoMobile), [todayIsoMobile]);
  const todayDayNameMobile = useMemo(() => getScheduleDayFromIso(todayIsoMobile), [todayIsoMobile]);

  const todayMatchedShiftMobile = useMemo(() => {
    if (!resolvedMobileStaff) return null;
    return findMatchingShiftForStaffOnDate(resolvedMobileStaff.id, todayIsoMobile, schedules);
  }, [resolvedMobileStaff, todayIsoMobile, schedules]);

  const todayStaffRecordMobile = useMemo(() => {
    if (!resolvedMobileStaff) return null;
    return findTodayAttendanceRecordForStaff({
      records: mobileAttendanceRecords,
      todayIso: todayIsoMobile,
      staffId: resolvedMobileStaff.id,
      staffName: resolvedMobileStaff.name
    });
  }, [mobileAttendanceRecords, resolvedMobileStaff, todayIsoMobile]);

  const recentStaffRecordsMobile = useMemo(() => {
    if (!resolvedMobileStaff) return [];
    return mobileAttendanceRecords
      .filter((r) => r.staffId === resolvedMobileStaff.id)
      .slice(0, 8);
  }, [mobileAttendanceRecords, resolvedMobileStaff]);

  const handleMobileCheckIn = async () => {
    if (!resolvedMobileStaff || isVerifyingMobileLocation) return;

    setIsVerifyingMobileLocation(true);
    try {
      const locRes = await verifyAttendanceLocationWithinRadius({
        branchId: currentBranch?.id || resolvedMobileStaff.branchId
      });
      if (!locRes.allowed) {
        setMobileAttendanceNoticeType('error');
        setMobileAttendanceNotice(
          locRes.reason ||
            'Check-In ditolak: Lokasi berada di luar radius maksimal 50 meter dari lokasi Apotek.'
        );
        onAuditLog?.(
          'Kehadiran Pegawai',
          `Check-In Mobile ditolak (GPS): ${resolvedMobileStaff.name} — ${locRes.reason || 'Di luar radius 50 m'}`
        );
        return;
      }

      const gpsNote =
        typeof locRes.distanceMeters === 'number'
          ? `Check-In dari Mode Mobile Lapangan • GPS Terverifikasi (${locRes.distanceMeters} m dari ${locRes.targetSourceLabel || 'Apotek'})`
          : 'Check-In dari Mode Mobile Lapangan • GPS Terverifikasi';

      const newRec = createQuickCheckInRecord({
        staff: resolvedMobileStaff,
        date: todayIsoMobile,
        schedules,
        sourceMode: 'mobile',
        isOwnerAdmin,
        notes: gpsNote
      });
      const updated = upsertAttendanceRecord(newRec);
      setMobileAttendanceRecords(updated);
      setMobileAttendanceNoticeType('success');
      setMobileAttendanceNotice(
        newRec.status === 'Lembur'
          ? `Check-In Lembur Minggu tercatat (${newRec.checkInTime} WIB) — ${newRec.overtimeType} (Jarak ${locRes.distanceMeters ?? 0} m).`
          : `Check-In berhasil tercatat pukul ${newRec.checkInTime} WIB (Jarak ${locRes.distanceMeters ?? 0} m dari Apotek).`
      );
      onAuditLog?.(
        'Kehadiran Pegawai',
        `Check-In Mobile: ${resolvedMobileStaff.name} (${newRec.checkInTime} WIB • Jarak ${locRes.distanceMeters ?? 0} m)`
      );
      setTimeout(() => setMobileAttendanceNotice(null), 5000);
    } finally {
      setIsVerifyingMobileLocation(false);
    }
  };

  const handleMobileCheckOut = () => {
    if (!todayStaffRecordMobile || !resolvedMobileStaff) return;
    const availability = evaluateCheckOutAvailability({
      record: todayStaffRecordMobile,
      schedules
    });
    if (!availability.canCheckOut) {
      setMobileAttendanceNoticeType('error');
      setMobileAttendanceNotice(
        availability.reason ||
          'Check-Out belum diperbolehkan sebelum jam akhir shift tiba.'
      );
      return;
    }
    const checkedOut = applyCheckOutOnRecord({
      record: todayStaffRecordMobile,
      checkOutTime: availability.currentWibHHMM,
      isOwnerAdmin,
      approverName: staffName
    });
    const updated = upsertAttendanceRecord(checkedOut);
    setMobileAttendanceRecords(updated);
    setMobileAttendanceNoticeType('success');
    setMobileAttendanceNotice(
      checkedOut.isSunday && checkedOut.overtimeMinutes > 0
        ? `Check-Out ${checkedOut.checkOutTime} WIB — Terdeteksi Lembur Minggu ${formatMinutesDuration(checkedOut.overtimeMinutes)} (${checkedOut.overtimeType}).`
        : `Check-Out berhasil pukul ${checkedOut.checkOutTime} WIB (${formatMinutesDuration(checkedOut.workDurationMinutes)}).`
    );
    onAuditLog?.('Kehadiran Pegawai', `Check-Out Mobile: ${resolvedMobileStaff.name} (${checkedOut.checkOutTime} WIB)`);
    setTimeout(() => setMobileAttendanceNotice(null), 5500);
  };

  const handleSubmitMobileRequest = (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvedMobileStaff || mobileRequestMode === 'none') return;

    const reqIsSunday = isSundayDate(mobileReqDate);
    if (mobileRequestMode === 'lembur' && !reqIsSunday) {
      setMobileAttendanceNoticeType('error');
      setMobileAttendanceNotice('Lembur hanya berlaku pada hari Minggu. Pilih tanggal hari Minggu.');
      return;
    }

    const matchedShift = findMatchingShiftForStaffOnDate(resolvedMobileStaff.id, mobileReqDate, schedules);
    const hasShift = Boolean(matchedShift);
    const metrics = evaluateAttendanceMetrics({
      date: mobileReqDate,
      requestedStatus: mobileRequestMode === 'cuti' ? 'Cuti' : 'Lembur',
      checkInTime: mobileRequestMode === 'cuti' ? undefined : mobileReqStart,
      checkOutTime: mobileRequestMode === 'cuti' ? undefined : mobileReqEnd,
      scheduledStartTime: matchedShift?.startTime,
      scheduledEndTime: matchedShift?.endTime,
      hasScheduledShift: hasShift,
      requestedOvertimeType: mobileRequestMode === 'lembur' ? mobileReqOvertimeType : undefined
    });

    const nowIso = new Date().toISOString();
    const approvalStatus = isOwnerAdmin ? 'Disetujui' : 'Menunggu Persetujuan';
    const record: StaffAttendanceRecord = {
      id: `ATT-${mobileReqDate.replace(/-/g, '')}-${resolvedMobileStaff.id}-${Date.now().toString().slice(-4)}`,
      staffId: resolvedMobileStaff.id,
      staffName: resolvedMobileStaff.name,
      staffRole: normalizeStaffRole(resolvedMobileStaff.role, 'Apoteker'),
      date: mobileReqDate,
      dayName: metrics.dayName,
      status: metrics.status,
      scheduleId: matchedShift?.id,
      scheduledStartTime: matchedShift?.startTime,
      scheduledEndTime: matchedShift?.endTime,
      serviceUnit: matchedShift?.serviceUnit,
      checkInTime: mobileRequestMode === 'cuti' ? undefined : mobileReqStart,
      checkOutTime: mobileRequestMode === 'cuti' ? undefined : mobileReqEnd,
      workDurationMinutes: metrics.workDurationMinutes,
      isSunday: metrics.isSunday,
      overtimeMinutes: metrics.overtimeMinutes,
      overtimeType: metrics.overtimeType,
      overtimeSource: metrics.overtimeSource,
      leaveReason: mobileRequestMode === 'cuti' ? mobileReqReason.trim() || 'Cuti / Izin Pegawai' : undefined,
      approvalStatus,
      approvedBy: isOwnerAdmin ? staffName : undefined,
      approvedAt: isOwnerAdmin ? nowIso : undefined,
      sourceMode: 'mobile',
      notes: mobileRequestMode === 'lembur' ? mobileReqReason.trim() : '',
      createdAt: nowIso,
      updatedAt: nowIso
    };

    const updated = upsertAttendanceRecord(record);
    setMobileAttendanceRecords(updated);
    setMobileRequestMode('none');
    setMobileReqReason('');
    setMobileAttendanceNoticeType('success');
    setMobileAttendanceNotice(
      mobileRequestMode === 'cuti'
        ? `Pengajuan Cuti tanggal ${formatIsoToIdDate(mobileReqDate)} tersimpan (${approvalStatus}).`
        : `Catatan ${metrics.overtimeType} Minggu (${formatMinutesDuration(metrics.overtimeMinutes)}) tersimpan (${approvalStatus}).`
    );
    onAuditLog?.(
      'Kehadiran Pegawai',
      `${mobileRequestMode === 'cuti' ? 'Pengajuan Cuti' : `Catat ${metrics.overtimeType}`} Mobile: ${resolvedMobileStaff.name} (${mobileReqDate})`
    );
    setTimeout(() => setMobileAttendanceNotice(null), 5500);
  };
  
  // ================= STOK OPNAME (LIVE) STATE =================
  // Per-officer opname session & draft counts (berlaku sama untuk SEMUA petugas termasuk APJ/Owner)
  const [selectedOpnameStaff, setSelectedOpnameStaff] = useState<string>(staffName);
  useEffect(() => {
    setSelectedOpnameStaff(staffName);
  }, [staffName]);

  const activeOfficerName = (selectedOpnameStaff || staffName || 'Petugas Lapangan').trim();
  const activeOfficerKey = activeOfficerName.toLowerCase();

  const [sessionsByOfficer, setSessionsByOfficer] = useState<Record<string, OfficerOpnameSession>>(
    () => loadOfficerOpnameSessions()
  );

  const [countsByOfficer, setCountsByOfficer] = useState<
    Record<string, Record<string, MobileCountState>>
  >(() => {
    try {
      const saved = demoGetItem(OPNAME_COUNTS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore corrupted storage
    }
    return {};
  });

  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now());
  const fallbackSessionAnchorRef = useRef<string>(new Date().toISOString());

  const rawOfficerSession = sessionsByOfficer[activeOfficerKey] || DEFAULT_IDLE_OPNAME_SESSION;
  const isTimerExpiredNow =
    rawOfficerSession.status === 'ACTIVE' &&
    rawOfficerSession.expiresAtMs !== null &&
    nowTickMs >= rawOfficerSession.expiresAtMs;

  const effectiveSessionStatus: OpnameSessionStatus = isTimerExpiredNow
    ? 'LOCKED_TIMEOUT'
    : rawOfficerSession.status;

  const remainingMs =
    effectiveSessionStatus === 'ACTIVE' && rawOfficerSession.expiresAtMs !== null
      ? Math.max(0, rawOfficerSession.expiresAtMs - nowTickMs)
      : effectiveSessionStatus === 'LOCKED_QUOTA'
      ? Math.max(0, rawOfficerSession.frozenRemainingMs ?? 0)
      : effectiveSessionStatus === 'LOCKED_TIMEOUT'
      ? 0
      : OPNAME_SESSION_DURATION_MS;

  const sessionStartTime = rawOfficerSession.startedAtIso || fallbackSessionAnchorRef.current;

  const mobileCounts = countsByOfficer[activeOfficerKey] || EMPTY_MOBILE_COUNTS;

  const setMobileCounts = useCallback(
    (
      updater:
        | Record<string, MobileCountState>
        | ((prev: Record<string, MobileCountState>) => Record<string, MobileCountState>)
    ) => {
      setCountsByOfficer((prevAll) => {
        const prevForOfficer = prevAll[activeOfficerKey] || EMPTY_MOBILE_COUNTS;
        const nextForOfficer =
          typeof updater === 'function' ? updater(prevForOfficer) : updater;
        if (nextForOfficer === prevForOfficer) return prevAll;
        return {
          ...prevAll,
          [activeOfficerKey]: nextForOfficer
        };
      });
    },
    [activeOfficerKey]
  );

  // Persist per-officer sessions & counts (shared with Desktop StockOpnameView)
  useEffect(() => {
    saveOfficerOpnameSessions(sessionsByOfficer);
  }, [sessionsByOfficer]);

  useEffect(() => {
    try {
      demoSetItem(OPNAME_COUNTS_STORAGE_KEY, JSON.stringify(countsByOfficer));
    } catch {
      // ignore storage quota errors
    }
  }, [countsByOfficer]);

  const [opnameKind, setOpnameKind] = useState<StockOpnameKind>(() => {
    const saved = demoGetItem('latisha_opname_kind');
    return saved === 'STOK_AWAL' ? 'STOK_AWAL' : 'PENYESUAIAN_STOK';
  });

  useEffect(() => {
    demoSetItem('latisha_opname_kind', opnameKind);
  }, [opnameKind]);

  const [opnameSearch, setOpnameSearch] = useState('');
  const deferredOpnameSearch = useDeferredValue(opnameSearch);
  const [selectedRack, setSelectedRack] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<
    'ALL' | 'PRIORITY_NEGATIVE' | 'UNCOUNTED' | 'COUNTED' | 'DIFF' | 'BEING_COUNTED_OTHER'
  >(initialOpnameStatusFilter || 'ALL');
  const [opnamePage, setOpnamePage] = useState(1);
  const OPNAME_PAGE_SIZE = 20;

  useEffect(() => {
    setOpnamePage(1);
  }, [deferredOpnameSearch, selectedRack, statusFilter]);

  useEffect(() => {
    if (!priorityFilterTrigger) return;
    if (mobileAttendanceGate.canAccessMobileOpname) {
      setMobileTab('stokopname');
    }
    setStatusFilter('PRIORITY_NEGATIVE');
    setOpnameSearch('');
    setSelectedRack('ALL');
    setOpnamePage(1);
  }, [priorityFilterTrigger, mobileAttendanceGate.canAccessMobileOpname]);

  const [showPostingConfirmModal, setShowPostingConfirmModal] = useState(false);
  const [postingSuccessMessage, setPostingSuccessMessage] = useState<string | null>(null);
  const [scannerTargetTab, setScannerTargetTab] = useState<'opname' | 'cekstok' | null>(null);
  const [mobileScanBanner, setMobileScanBanner] = useState<{
    type: 'success' | 'warning';
    text: string;
  } | null>(null);
  const [extraScannedMeds, setExtraScannedMeds] = useState<Medicine[]>([]);

  // Real-Time Multi-User Opname Activity (Anti Double-Opname)
  const myMobileSessionId = useMemo(() => `${getClientOpnameSessionId()}-MOB`, []);
  const [remoteOpnameActivities, setRemoteOpnameActivities] = useState<
    Record<string, LiveOpnameItemActivity[]>
  >({});
  const [focusedMedicineId, setFocusedMedicineId] = useState<string | null>(null);
  const [overriddenLocks, setOverriddenLocks] = useState<Record<string, boolean>>({});
  const activityControllerRef = useRef<LiveOpnameActivityController | null>(null);

  // Clear focused row when switching active officer
  useEffect(() => {
    setFocusedMedicineId(null);
    setNowTickMs(Date.now());
  }, [activeOfficerKey]);

  useEffect(() => {
    const controller = subscribeLiveOpnameActivityChannel({
      sessionId: myMobileSessionId,
      onRemoteActivitiesChange: (grouped) => {
        setRemoteOpnameActivities(grouped);
      }
    });
    activityControllerRef.current = controller;
    return () => {
      controller.unsubscribe();
      activityControllerRef.current = null;
    };
  }, [myMobileSessionId]);

  // List of unique racks
  const availableRacks = useMemo(() => {
    const set = new Set(medicines.map((m) => m.rack).filter(Boolean));
    return Array.from(set);
  }, [medicines]);

  // Live sales map during this opname session from POS transactions (Indonesian locale date-safe)
  const liveSalesMap = useMemo(
    () => computeLiveSalesSince(transactions, sessionStartTime),
    [transactions, sessionStartTime]
  );

  const combinedMobileMedicines = useMemo(() => {
    if (extraScannedMeds.length === 0) return medicines;
    const seen = new Set(medicines.map((m) => m.id));
    return [...medicines, ...extraScannedMeds.filter((em) => !seen.has(em.id))];
  }, [medicines, extraScannedMeds]);

  // Distinct items counted/edited in this officer's active session (strictly capped at 10 items)
  const countedSessionItemIds = useMemo(() => {
    const set = new Set<string>();
    Object.entries(mobileCounts).forEach(([medId, st]) => {
      if (!st) return;
      const anyBatchCounted = Boolean(st.batchEntries?.some((b) => b.physicalStock !== ''));
      const hasHppEdit =
        (st.hppBesar !== undefined && st.hppBesar.trim() !== '') ||
        (st.hppKecil !== undefined && st.hppKecil.trim() !== '');
      if (anyBatchCounted || st.physicalStock !== '' || st.batchModified || hasHppEdit) {
        set.add(medId);
      }
    });
    return set;
  }, [mobileCounts]);

  const sessionItemCount = countedSessionItemIds.size;
  const remainingQuota = Math.max(0, OPNAME_MAX_ITEMS_PER_SESSION - sessionItemCount);

  const lockCurrentOfficerSession = useCallback(
    (reason: 'TIMEOUT' | 'QUOTA', silent?: boolean) => {
      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      setSessionsByOfficer((prevAll) => {
        const cur = prevAll[activeOfficerKey];
        if (!cur || cur.status !== 'ACTIVE') return prevAll;
        const frozenMs =
          reason === 'TIMEOUT' ? 0 : Math.max(0, (cur.expiresAtMs ?? now) - now);
        return {
          ...prevAll,
          [activeOfficerKey]: {
            ...cur,
            status: reason === 'TIMEOUT' ? 'LOCKED_TIMEOUT' : 'LOCKED_QUOTA',
            lockedAtIso: nowIso,
            lockedReason: reason,
            frozenRemainingMs: frozenMs
          }
        };
      });
      setFocusedMedicineId(null);
      if (!silent) {
        setMobileScanBanner({
          type: 'warning',
          text:
            reason === 'TIMEOUT'
              ? `Timer ${OPNAME_SESSION_DURATION_MINUTES} menit habis untuk ${activeOfficerName}! Sesi dikunci otomatis. Klik "Posting Hasil Opname" atau "Reset Sesi".`
              : `Kuota maks. ${OPNAME_MAX_ITEMS_PER_SESSION} item tercapai untuk ${activeOfficerName}! Sesi dikunci otomatis meskipun waktu masih tersisa. Klik "Posting Hasil Opname" atau "Reset Sesi".`
        });
      }
    },
    [activeOfficerKey, activeOfficerName]
  );

  // Automatic 1-second timer tick while current officer's session is ACTIVE
  useEffect(() => {
    if (rawOfficerSession.status !== 'ACTIVE') return;
    setNowTickMs(Date.now());
    const intervalId = window.setInterval(() => {
      setNowTickMs(Date.now());
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [rawOfficerSession.status, rawOfficerSession.expiresAtMs, activeOfficerKey]);

  // Rule 1: Auto-lock session immediately when timer reaches 00:00
  useEffect(() => {
    if (
      rawOfficerSession.status === 'ACTIVE' &&
      rawOfficerSession.expiresAtMs !== null &&
      nowTickMs >= rawOfficerSession.expiresAtMs
    ) {
      lockCurrentOfficerSession('TIMEOUT');
    }
  }, [
    rawOfficerSession.status,
    rawOfficerSession.expiresAtMs,
    nowTickMs,
    lockCurrentOfficerSession
  ]);

  // Rule 2: Auto-lock session when 10 distinct items have been input (even if timer still has time left)
  useEffect(() => {
    if (
      effectiveSessionStatus === 'ACTIVE' &&
      sessionItemCount >= OPNAME_MAX_ITEMS_PER_SESSION &&
      (!focusedMedicineId || !countedSessionItemIds.has(focusedMedicineId))
    ) {
      lockCurrentOfficerSession('QUOTA');
    }
  }, [
    effectiveSessionStatus,
    sessionItemCount,
    focusedMedicineId,
    countedSessionItemIds,
    lockCurrentOfficerSession
  ]);

  // Start a new opname session (30-minute timer / max 10 items) using exact device clock
  const handleStartOpnameSession = () => {
    const now = new Date();
    const startedAtIso = now.toISOString();
    const expiresAtMs = now.getTime() + OPNAME_SESSION_DURATION_MS;

    setNowTickMs(now.getTime());
    setSessionsByOfficer((prevAll) => ({
      ...prevAll,
      [activeOfficerKey]: {
        status: 'ACTIVE',
        startedAtIso,
        expiresAtMs,
        lockedAtIso: null,
        lockedReason: null,
        frozenRemainingMs: null
      }
    }));
    setMobileCounts({});
    setFocusedMedicineId(null);
    setOverriddenLocks({});
    setMobileScanBanner({
      type: 'success',
      text: `Sesi opname ${activeOfficerName} dimulai pukul ${formatDeviceTimeHMS(startedAtIso)} WIB (Timer ${OPNAME_SESSION_DURATION_MINUTES} menit · Maks. ${OPNAME_MAX_ITEMS_PER_SESSION} item).`
    });
  };

  // Reset active/locked session back to IDLE for current officer
  const handleResetMobileSession = () => {
    setMobileCounts({});
    setSessionsByOfficer((prevAll) => ({
      ...prevAll,
      [activeOfficerKey]: { ...DEFAULT_IDLE_OPNAME_SESSION }
    }));
    setFocusedMedicineId(null);
    setOverriddenLocks({});
    activityControllerRef.current?.clearMyActivities();
    setMobileScanBanner({
      type: 'warning',
      text: `Sesi opname ${activeOfficerName} direset. Klik "Mulai Opname" untuk memulai sesi baru.`
    });
  };

  // Gate every input/mutation handler by session active status & 10-item quota (applies to ALL officers incl. APJ/Owner)
  const canModifyMedicineInSession = (medId: string): boolean => {
    if (!isOwnerAdmin && pendingOpnameMedicineMap[medId]) {
      const pInfo = pendingOpnameMedicineMap[medId];
      setMobileScanBanner({
        type: 'warning',
        text: `Obat ini sudah diajukan SO oleh ${pInfo.petugas} (${pInfo.date} ${pInfo.time}) dan sedang menunggu verifikasi APJ/Owner. Tidak perlu SO ulang.`
      });
      return false;
    }
    if (effectiveSessionStatus === 'IDLE') {
      setMobileScanBanner({
        type: 'warning',
        text: `Klik tombol "Mulai Opname" terlebih dahulu untuk memulai sesi ${activeOfficerName} (batas ${OPNAME_SESSION_DURATION_MINUTES} menit / maks. ${OPNAME_MAX_ITEMS_PER_SESSION} item).`
      });
      return false;
    }
    if (effectiveSessionStatus === 'LOCKED_TIMEOUT') {
      setMobileScanBanner({
        type: 'warning',
        text: `Sesi opname ${activeOfficerName} terkunci karena timer ${OPNAME_SESSION_DURATION_MINUTES} menit habis. Klik "Posting Hasil Opname" atau "Reset Sesi".`
      });
      return false;
    }
    if (effectiveSessionStatus === 'LOCKED_QUOTA') {
      setMobileScanBanner({
        type: 'warning',
        text: `Sesi opname ${activeOfficerName} terkunci karena kuota maks. ${OPNAME_MAX_ITEMS_PER_SESSION} item tercapai. Klik "Posting Hasil Opname" atau "Reset Sesi".`
      });
      return false;
    }
    if (!countedSessionItemIds.has(medId) && sessionItemCount >= OPNAME_MAX_ITEMS_PER_SESSION) {
      lockCurrentOfficerSession('QUOTA');
      return false;
    }
    return true;
  };

  // Helper to get current batch entries merged with LIVE systemStock (preserving systemStockAtCount baselines for Case B)
  const getMutableMobileBatchEntries = (
    medId: string,
    prevCounts: Record<string, MobileCountState>
  ): MobileBatchEntry[] => {
    const med = combinedMobileMedicines.find((m) => m.id === medId);
    const liveBatches = med ? getNormalizedBatches(med, true) : [];
    const liveById = new Map(liveBatches.map((b) => [b.id, b]));
    const existing = prevCounts[medId]?.batchEntries;
    if (existing && existing.length > 0) {
      const matchedIds = new Set<string>();
      const synced = existing.map((b) => {
        const live = liveById.get(b.id);
        if (live) matchedIds.add(live.id);
        const liveStock = live ? Math.round(Number(live.stock) || 0) : b.systemStock;
        return {
          ...b,
          systemStock: liveStock,
          systemStockAtCount:
            b.systemStockAtCount !== undefined
              ? b.systemStockAtCount
              : b.physicalStock !== ''
              ? b.systemStock
              : liveStock
        };
      });
      for (const lb of liveBatches) {
        if (!matchedIds.has(lb.id)) {
          synced.push({
            id: lb.id,
            batchNo: lb.batchNo,
            expDate: lb.expDate,
            systemStock: lb.stock,
            systemStockAtCount: lb.stock,
            physicalStock: '',
            physicalBesar: '',
            physicalKecil: ''
          });
        }
      }
      return synced;
    }
    if (!med) return [];
    return liveBatches.map((b) => ({
      id: b.id,
      batchNo: b.batchNo,
      expDate: b.expDate,
      systemStock: b.stock,
      systemStockAtCount: b.stock,
      physicalStock: '',
      physicalBesar: '',
      physicalKecil: ''
    }));
  };

  const computeMobileSummaryFromEntries = (entries: MobileBatchEntry[]) => {
    const anyFilled = entries.some((b) => b.physicalStock !== '');
    if (!anyFilled) return '';
    const total = entries.reduce((sum, b) => {
      const val = b.physicalStock !== '' ? parseFloat(b.physicalStock) || 0 : b.systemStock;
      return sum + Math.max(0, Math.round(val));
    }, 0);
    return total.toString();
  };

  // Handle batch field edit (Batch No or Expired Date)
  const handleBatchFieldChange = (
    medId: string,
    batchId: string,
    field: 'batchNo' | 'expDate',
    value: string
  ) => {
    if (!canModifyMedicineInSession(medId)) return;
    setFocusedMedicineId(medId);
    setMobileCounts((prev) => {
      const entries = getMutableMobileBatchEntries(medId, prev);
      const updatedEntries = entries.map((b) =>
        b.id === batchId ? { ...b, [field]: value } : b
      );
      return {
        ...prev,
        [medId]: {
          ...(prev[medId] || {}),
          physicalStock: computeMobileSummaryFromEntries(updatedEntries),
          batchEntries: updatedEntries,
          batchModified: true,
          notes: prev[medId]?.notes || ''
        }
      };
    });
  };

  // Add new Batch & ED row
  const handleAddBatchRow = (medId: string) => {
    if (!canModifyMedicineInSession(medId)) return;
    setFocusedMedicineId(medId);
    setMobileCounts((prev) => {
      const entries = getMutableMobileBatchEntries(medId, prev);
      const newEntry: MobileBatchEntry = {
        id: `${medId}-MB-${Date.now().toString().slice(-5)}-${entries.length + 1}`,
        batchNo: '',
        expDate: '',
        systemStock: 0,
        systemStockAtCount: 0,
        physicalStock: '',
        physicalBesar: '',
        physicalKecil: ''
      };
      const updatedEntries = [...entries, newEntry];
      return {
        ...prev,
        [medId]: {
          ...(prev[medId] || {}),
          physicalStock: computeMobileSummaryFromEntries(updatedEntries),
          batchEntries: updatedEntries,
          batchModified: true,
          notes: prev[medId]?.notes || ''
        }
      };
    });
  };

  // Remove Batch & ED row (when >1 exists)
  const handleRemoveBatchRow = (medId: string, batchId: string) => {
    if (!canModifyMedicineInSession(medId)) return;
    setMobileCounts((prev) => {
      const entries = getMutableMobileBatchEntries(medId, prev);
      if (entries.length <= 1) return prev;
      const updatedEntries = entries.filter((b) => b.id !== batchId);
      return {
        ...prev,
        [medId]: {
          ...(prev[medId] || {}),
          physicalStock: computeMobileSummaryFromEntries(updatedEntries),
          batchEntries: updatedEntries,
          batchModified: true,
          notes: prev[medId]?.notes || ''
        }
      };
    });
  };

  // Handle single count change per batch (captures live systemStockAtCount baseline for Case B)
  const handleBatchCountChange = (medId: string, batchId: string, val: string) => {
    if (!canModifyMedicineInSession(medId)) return;
    const nowIso = new Date().toISOString();
    const nowLabel = new Date().toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit'
    });
    setMobileCounts((prev) => {
      const entries = getMutableMobileBatchEntries(medId, prev);
      const updatedEntries = entries.map((b) =>
        b.id === batchId
          ? {
              ...b,
              physicalStock: val,
              physicalBesar: '',
              physicalKecil: val,
              systemStockAtCount: b.systemStock,
              countedAtIso: val !== '' ? nowIso : undefined
            }
          : b
      );
      return {
        ...prev,
        [medId]: {
          ...(prev[medId] || {}),
          physicalStock: computeMobileSummaryFromEntries(updatedEntries),
          batchEntries: updatedEntries,
          countedAt: nowLabel,
          countedAtIso: nowIso,
          notes: prev[medId]?.notes || ''
        }
      };
    });
  };

  // Handle dual count change per batch (Satuan Besar & Satuan Kecil)
  // Rumus: Total Fisik = (Satuan Besar × Rasio) + Satuan Kecil
  const handleBatchDualCountChange = (
    medId: string,
    batchId: string,
    besarVal: string,
    kecilVal: string,
    ratio: number
  ) => {
    if (!canModifyMedicineInSession(medId)) return;
    const safeRatio = Math.max(1, ratio);
    const isBesarFilled = besarVal.trim() !== '';
    const isKecilFilled = kecilVal.trim() !== '';
    const nowIso = new Date().toISOString();
    const nowLabel = new Date().toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit'
    });

    setMobileCounts((prev) => {
      const entries = getMutableMobileBatchEntries(medId, prev);
      const updatedEntries = entries.map((b) => {
        if (b.id !== batchId) return b;
        if (!isBesarFilled && !isKecilFilled) {
          return {
            ...b,
            physicalStock: '',
            physicalBesar: '',
            physicalKecil: '',
            systemStockAtCount: b.systemStock,
            countedAtIso: undefined
          };
        }
        const numBesar = isBesarFilled ? parseFloat(besarVal) || 0 : 0;
        const numKecil = isKecilFilled ? parseFloat(kecilVal) || 0 : 0;
        const total = Math.round(numBesar * safeRatio + numKecil);
        return {
          ...b,
          physicalStock: total.toString(),
          physicalBesar: besarVal,
          physicalKecil: kecilVal,
          systemStockAtCount: b.systemStock,
          countedAtIso: nowIso
        };
      });

      return {
        ...prev,
        [medId]: {
          ...(prev[medId] || {}),
          physicalStock: computeMobileSummaryFromEntries(updatedEntries),
          batchEntries: updatedEntries,
          countedAt: nowLabel,
          countedAtIso: nowIso,
          notes: prev[medId]?.notes || ''
        }
      };
    });
  };

  // Handle bidirectional HPP edit per medicine (Satuan Besar <-> Satuan Kecil), synced with main app
  const handleMobileHppChange = (
    medId: string,
    unitType: 'besar' | 'kecil',
    rawVal: string,
    ratio: number
  ) => {
    if (!canModifyMedicineInSession(medId)) return;
    const safeRatio = Math.max(1, ratio || 1);
    const sanitized = rawVal.replace(/[^\d.]/g, '');
    const nowLabel = new Date().toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit'
    });
    setMobileCounts((prev) => {
      const cur = prev[medId] || { physicalStock: '' };
      if (sanitized === '') {
        return {
          ...prev,
          [medId]: {
            ...cur,
            hppBesar: '',
            hppKecil: ''
          }
        };
      }
      const numVal = Math.max(0, Math.round(parseFloat(sanitized) || 0));
      const nextBesar = unitType === 'besar' ? numVal : Math.round(numVal * safeRatio);
      const nextKecil = unitType === 'kecil' ? numVal : Math.round(numVal / safeRatio);
      return {
        ...prev,
        [medId]: {
          ...cur,
          hppBesar: unitType === 'besar' ? sanitized : nextBesar.toString(),
          hppKecil: unitType === 'kecil' ? sanitized : nextKecil.toString(),
          countedAt: cur.countedAt || nowLabel
        }
      };
    });
  };

  const handleMobileResetHpp = (medId: string) => {
    if (!canModifyMedicineInSession(medId)) return;
    setMobileCounts((prev) => {
      const cur = prev[medId];
      if (!cur) return prev;
      const next = { ...cur };
      delete next.hppBesar;
      delete next.hppKecil;
      return {
        ...prev,
        [medId]: next
      };
    });
  };

  // Adjust count by step (+1, -1, +5, etc.) per batch
  const handleBatchStepCount = (
    medId: string,
    batchId: string,
    step: number,
    fallbackSystemStock: number
  ) => {
    if (!canModifyMedicineInSession(medId)) return;
    setFocusedMedicineId(medId);
    const entries = getMutableMobileBatchEntries(medId, mobileCounts);
    const target = entries.find((b) => b.id === batchId);
    const currentValStr = target?.physicalStock;
    const currentNum =
      currentValStr !== undefined && currentValStr !== ''
        ? parseFloat(currentValStr) || 0
        : fallbackSystemStock;
    const nextVal = Math.max(0, currentNum + step);
    handleBatchCountChange(medId, batchId, String(nextVal));
  };

  // Quick Match all batches with live system stock
  const handleMatchWithSystem = (med: Medicine) => {
    if (!canModifyMedicineInSession(med.id)) return;
    const willReachQuotaNow =
      !countedSessionItemIds.has(med.id) &&
      sessionItemCount + 1 >= OPNAME_MAX_ITEMS_PER_SESSION;

    const ratio = Math.max(1, med.rasioKonversi || 1);
    const nowIso = new Date().toISOString();
    const nowLabel = new Date().toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit'
    });

    setMobileCounts((prev) => {
      const source = getMutableMobileBatchEntries(med.id, prev);
      const matchedEntries: MobileBatchEntry[] = source.map((b) => {
        const sStock = Math.max(0, b.systemStock);
        return {
          ...b,
          systemStockAtCount: sStock,
          countedAtIso: nowIso,
          physicalStock: sStock.toString(),
          physicalBesar: ratio > 1 ? Math.floor(sStock / ratio).toString() : '',
          physicalKecil: ratio > 1 ? (sStock % ratio).toString() : sStock.toString()
        };
      });

      return {
        ...prev,
        [med.id]: {
          ...(prev[med.id] || {}),
          physicalStock: computeMobileSummaryFromEntries(matchedEntries),
          batchEntries: matchedEntries,
          countedAt: nowLabel,
          countedAtIso: nowIso,
          notes: prev[med.id]?.notes || ''
        }
      };
    });

    if (willReachQuotaNow) {
      lockCurrentOfficerSession('QUOTA');
    }
  };

  // Reset count for single med
  const handleResetCount = (medId: string) => {
    if (!canModifyMedicineInSession(medId)) return;
    setMobileCounts((prev) => {
      const copy = { ...prev };
      delete copy[medId];
      return copy;
    });
  };

  // 4-Month Cutoff Date & Historical Opname Tracking (per Medicine & per User Account, excluding deleted records)
  const fourMonthsAgoStr = useMemo(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 4);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }, []);

  const medicineOpnameHistoryMap = useMemo(() => {
    const deletedIdsSet = getDeletedIdsSet('opname_records');
    const cancelledRefsSet = getCancelledOrDeletedOpnameRefsSet(stockMutations);
    const map: Record<
      string,
      { lastOpnameDate: string; lastPetugas: string; opnamedInLast4Months: boolean }
    > = {};

    opnameRecords.forEach((rec) => {
      if (!rec?.id || deletedIdsSet.has(String(rec.id).trim())) return;
      if (!isOpnameRecordApproved(rec)) return;
      const refKey = normalizeOpnameRefKey(rec.refNo);
      if (refKey && cancelledRefsSet.has(refKey)) return;
      const recDate = rec.date ? rec.date.split('T')[0].split(' ')[0] : '';
      if (!recDate) return;
      rec.items?.forEach((it) => {
        if (!it.medicineId) return;
        const existing = map[it.medicineId];
        if (!existing || recDate > existing.lastOpnameDate) {
          map[it.medicineId] = {
            lastOpnameDate: recDate,
            lastPetugas: rec.petugas || '-',
            opnamedInLast4Months: recDate >= fourMonthsAgoStr
          };
        } else if (recDate >= fourMonthsAgoStr && !existing.opnamedInLast4Months) {
          existing.opnamedInLast4Months = true;
        }
      });
    });

    stockMutations
      .filter((m) => {
        if (m.type !== 'STOK_OPNAME' && m.type !== 'STOK_AWAL') return false;
        const refKey = normalizeOpnameRefKey(m.refNo);
        return !refKey || !cancelledRefsSet.has(refKey);
      })
      .forEach((m) => {
        const mutDate = m.date ? m.date.split('T')[0].split(' ')[0] : '';
        if (!mutDate || !m.medicineId) return;
        const existing = map[m.medicineId];
        if (!existing || mutDate > existing.lastOpnameDate) {
          map[m.medicineId] = {
            lastOpnameDate: mutDate,
            lastPetugas: m.petugas || '-',
            opnamedInLast4Months: mutDate >= fourMonthsAgoStr
          };
        } else if (mutDate >= fourMonthsAgoStr && !existing.opnamedInLast4Months) {
          existing.opnamedInLast4Months = true;
        }
      });

    return map;
  }, [opnameRecords, stockMutations, fourMonthsAgoStr]);

  // Peta obat yang sudah diajukan SO dan sedang menunggu verifikasi APJ/Owner (mencegah SO ganda di Mobile)
  const pendingOpnameMedicineMap = useMemo(() => {
    return buildPendingOpnameMedicineMap(opnameRecords, {
      deletedIdsSet: getDeletedIdsSet('opname_records'),
      cancelledRefsSet: getCancelledOrDeletedOpnameRefsSet(stockMutations)
    });
  }, [opnameRecords, stockMutations]);

  const userOpnameStatus = useMemo(() => {
    const deletedIdsSet = getDeletedIdsSet('opname_records');
    const cancelledRefsSet = getCancelledOrDeletedOpnameRefsSet(stockMutations);
    const normalizeOfficer = (name: string) =>
      name
        .replace(/\b(apt|dr|drg|ns|prof|hj|h)\b\.?\s*/gi, '')
        .replace(/,\s*(s\.?farm|m\.?farm|sp\.?pd|sp\.?a|sp\.?og|s\.?kep|a\.?md\.?far|a\.?md\.?kep|s\.?ked|m\.?kes|apt)\b.*/gi, '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');

    const targetNorm = normalizeOfficer(activeOfficerName || '');
    const isSameUser = (petugasName?: string) => {
      if (!petugasName || !targetNorm) return false;
      const pNorm = normalizeOfficer(petugasName);
      if (!pNorm) return false;
      return (
        pNorm === targetNorm ||
        (pNorm.length >= 3 &&
          targetNorm.length >= 3 &&
          (pNorm.includes(targetNorm) || targetNorm.includes(pNorm)))
      );
    };

    let lastUserOpnameDate = '';
    let hasOpnameInLast4Months = false;

    opnameRecords.forEach((rec) => {
      if (!rec?.id || deletedIdsSet.has(String(rec.id).trim())) return;
      if (!isOpnameRecordApproved(rec)) return;
      const refKey = normalizeOpnameRefKey(rec.refNo);
      if (refKey && cancelledRefsSet.has(refKey)) return;
      if (!isSameUser(rec.petugas)) return;
      const recDate = rec.date ? rec.date.split('T')[0].split(' ')[0] : '';
      if (!recDate) return;
      if (!lastUserOpnameDate || recDate > lastUserOpnameDate) {
        lastUserOpnameDate = recDate;
      }
      if (recDate >= fourMonthsAgoStr) {
        hasOpnameInLast4Months = true;
      }
    });

    stockMutations
      .filter((m) => {
        if (m.type !== 'STOK_OPNAME') return false;
        const refKey = normalizeOpnameRefKey(m.refNo);
        return !refKey || !cancelledRefsSet.has(refKey);
      })
      .forEach((m) => {
        if (!isSameUser(m.petugas)) return;
        const mutDate = m.date ? m.date.split('T')[0].split(' ')[0] : '';
        if (!mutDate) return;
        if (!lastUserOpnameDate || mutDate > lastUserOpnameDate) {
          lastUserOpnameDate = mutDate;
        }
        if (mutDate >= fourMonthsAgoStr) {
          hasOpnameInLast4Months = true;
        }
      });

    return {
      hasOpnameInLast4Months,
      lastUserOpnameDate
    };
  }, [opnameRecords, stockMutations, activeOfficerName, fourMonthsAgoStr]);

  // Reconciled items for mobile (Multi-Batch, Dual-Satuan & Case B Auto-Reconciliation with Live POS)
  const reconciledItems = useMemo(() => {
    return combinedMobileMedicines.map((med) => {
      const liveSales = liveSalesMap[med.id] || 0;
      const countState = mobileCounts[med.id];

      const ratio = Math.max(1, med.rasioKonversi || 1);
      const satuanBesar = med.satuanBesar || 'Box';
      const satuanKecil = med.satuanKecil || med.unit || 'Unit';

      const reconciliation = reconcileOpnameBatchesWithLiveDelta({
        med,
        savedEntries: countState?.batchEntries,
        legacyPhysicalStock: countState?.physicalStock,
        legacyPhysicalBesar: countState?.physicalBesar,
        legacyPhysicalKecil: countState?.physicalKecil,
        legacyCountedAtIso: countState?.countedAtIso,
        ratio
      });

      const batchEntries = reconciliation.entries;
      const systemStock = reconciliation.liveSystemTotal;

      const anyBatchCounted = batchEntries.some((b) => b.physicalStock !== '');
      const hasBatchModified = Boolean(countState?.batchModified);
      const hasCounted = anyBatchCounted || hasBatchModified;

      const medHistory = medicineOpnameHistoryMap[med.id];
      const opnamedInLast4Months = Boolean(medHistory?.opnamedInLast4Months);
      const lastOpnameDate = medHistory?.lastOpnameDate || '';
      const lastOpnamePetugas = medHistory?.lastPetugas || '';
      const pendingVerificationInfo = pendingOpnameMedicineMap[med.id];
      const hasPendingVerification = Boolean(pendingVerificationInfo);
      const isOpnamed4MonthsOrSession = hasCounted || opnamedInLast4Months || hasPendingVerification;

      const rawParsedPhysical = hasCounted ? reconciliation.rawPhysicalTotal : systemStock;
      const parsedPhysical = hasCounted ? reconciliation.effectivePhysicalTotal : systemStock;
      const postCountDelta = hasCounted ? reconciliation.postCountTotalDelta : 0;
      const hasPostCountAdjustment = hasCounted && reconciliation.hasPostCountAdjustment;

      // HPP calculation & bidirectional override (identical to main StockOpnameView)
      const currentHppBesar = Math.round(
        (med.hnaBesar || ((med.hpp || 0) * ratio) / 1.11) * 1.11
      );
      const currentHppKecil = Math.round(currentHppBesar / ratio);

      const hasHppBesarInput = countState?.hppBesar !== undefined;
      const hasHppKecilInput = countState?.hppKecil !== undefined;
      const parsedHppBesarInput =
        hasHppBesarInput && countState.hppBesar!.trim() !== ''
          ? Math.max(0, Math.round(parseFloat(countState.hppBesar!) || 0))
          : null;
      const parsedHppKecilInput =
        hasHppKecilInput && countState.hppKecil!.trim() !== ''
          ? Math.max(0, Math.round(parseFloat(countState.hppKecil!) || 0))
          : null;

      const effectiveHppBesar =
        parsedHppBesarInput !== null
          ? parsedHppBesarInput
          : parsedHppKecilInput !== null
          ? Math.round(parsedHppKecilInput * ratio)
          : currentHppBesar;
      const effectiveHppKecil =
        parsedHppKecilInput !== null
          ? parsedHppKecilInput
          : Math.round(effectiveHppBesar / ratio);
      const hasHppModified =
        (parsedHppBesarInput !== null || parsedHppKecilInput !== null) &&
        (effectiveHppBesar !== currentHppBesar || effectiveHppKecil !== currentHppKecil);

      const difference = hasCounted ? parsedPhysical - systemStock : 0;
      const diffHpp = difference * effectiveHppKecil;

      let status: 'MATCH' | 'SURPLUS' | 'DEFICIT' | 'UNCOUNTED' = 'UNCOUNTED';
      if (hasCounted) {
        if (difference === 0) status = 'MATCH';
        else if (difference > 0) status = 'SURPLUS';
        else status = 'DEFICIT';
      }

      const previewResolved = resolvePrimaryBatchAndStock(
        batchEntries.map((b) => ({
          id: b.id,
          batchNo: b.batchNo,
          expDate: b.expDate,
          stock: b.effectivePhysical
        })),
        med.batchNo,
        med.expDate,
        true
      );

      return {
        ...med,
        systemStock,
        liveSales,
        hasCounted,
        opnamedInLast4Months,
        hasPendingVerification,
        pendingVerificationInfo,
        isOpnamed4MonthsOrSession,
        lastOpnameDate,
        lastOpnamePetugas,
        hasBatchModified,
        rawParsedPhysical,
        physicalStock: parsedPhysical,
        postCountDelta,
        hasPostCountAdjustment,
        currentHppBesar,
        currentHppKecil,
        effectiveHppBesar,
        effectiveHppKecil,
        hppBesarInput: countState?.hppBesar,
        hppKecilInput: countState?.hppKecil,
        hasHppModified,
        batchEntries,
        previewPrimaryBatchNo: previewResolved.batchNo,
        previewPrimaryExpDate: previewResolved.expDate,
        ratio,
        satuanBesar,
        satuanKecil,
        notes: countState?.notes || '',
        difference,
        diffHpp,
        status
      };
    });
  }, [combinedMobileMedicines, mobileCounts, liveSalesMap, medicineOpnameHistoryMap, pendingOpnameMedicineMap]);

  const priorityNegativeOpnameCount = useMemo(
    () => reconciledItems.filter((item) => (Number(item.systemStock) || 0) < 0).length,
    [reconciledItems]
  );

  // Filtered items based on search, rack, and status
  const filteredOpnameItems = useMemo(() => {
    const q = deferredOpnameSearch.toLowerCase();
    const filtered = reconciledItems.filter((item) => {
      const matchSearch =
        !q ||
        item.name.toLowerCase().includes(q) ||
        (item.barcode || '').toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        (item.rack && item.rack.toLowerCase().includes(q)) ||
        item.batchEntries.some((b) => b.batchNo.toLowerCase().includes(q));

      const matchRack = selectedRack === 'ALL' || item.rack === selectedRack;

      let matchStatus = true;
      if (statusFilter === 'PRIORITY_NEGATIVE') matchStatus = (Number(item.systemStock) || 0) < 0;
      if (statusFilter === 'UNCOUNTED') matchStatus = !item.isOpnamed4MonthsOrSession;
      if (statusFilter === 'COUNTED') matchStatus = item.isOpnamed4MonthsOrSession;
      if (statusFilter === 'DIFF') matchStatus = item.hasCounted && item.difference !== 0;
      if (statusFilter === 'BEING_COUNTED_OTHER') {
        matchStatus = (remoteOpnameActivities[item.id]?.length || 0) > 0;
      }

      return matchSearch && matchRack && matchStatus;
    });

    if (statusFilter === 'PRIORITY_NEGATIVE') {
      return [...filtered].sort(
        (a, b) => (Number(a.systemStock) || 0) - (Number(b.systemStock) || 0) || a.name.localeCompare(b.name)
      );
    }
    return filtered;
  }, [reconciledItems, deferredOpnameSearch, selectedRack, statusFilter, remoteOpnameActivities]);

  const totalOpnamePages = Math.max(1, Math.ceil(filteredOpnameItems.length / OPNAME_PAGE_SIZE));
  const safeOpnamePage = Math.min(opnamePage, totalOpnamePages);
  const paginatedOpnameItems = useMemo(() => {
    const startIdx = (safeOpnamePage - 1) * OPNAME_PAGE_SIZE;
    return filteredOpnameItems.slice(startIdx, startIdx + OPNAME_PAGE_SIZE);
  }, [filteredOpnameItems, safeOpnamePage]);

  const reconciledByIdMap = useMemo(() => {
    const map = new Map<string, (typeof reconciledItems)[number]>();
    reconciledItems.forEach((item) => map.set(item.id, item));
    return map;
  }, [reconciledItems]);

  // Publish active mobile opname counts in real time (debounced O(counted) lookup)
  useEffect(() => {
    if (!activityControllerRef.current) return;
    const timer = window.setTimeout(() => {
      if (!activityControllerRef.current) return;
      const nowIso = new Date().toISOString();
      const nowLabel = new Date().toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit'
      });
      const candidateIds = new Set<string>(Object.keys(mobileCounts));
      if (focusedMedicineId) candidateIds.add(focusedMedicineId);

      const myItems: LiveOpnameItemActivity[] = [];
      candidateIds.forEach((medId) => {
        const r = reconciledByIdMap.get(medId);
        if (!r) return;
        const isFocused = focusedMedicineId === r.id;
        if (!r.hasCounted && !isFocused) return;
        myItems.push({
          medicineId: r.id,
          medicineName: r.name,
          staffName: `${activeOfficerName} (Mobile)`,
          sessionId: myMobileSessionId,
          physicalStock: r.hasCounted ? String(r.physicalStock) : '',
          unit: r.unit,
          batchCount: r.batchEntries.length,
          statusText: r.hasCounted
            ? `Input Fisik: ${r.physicalStock} ${r.unit}`
            : 'Sedang mengisi angka fisik...',
          isFocused,
          updatedAt: nowIso,
          updatedTimeLabel: nowLabel
        });
      });
      activityControllerRef.current.publishMyActivities(myItems);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [mobileCounts, reconciledByIdMap, focusedMedicineId, activeOfficerName, myMobileSessionId]);

  // Opname KPI summary metrics
  const opnameMetrics = useMemo(() => {
    const totalItems = medicines.length;
    const countedItems = reconciledItems.filter((i) => i.hasCounted).length;
    const hppModifiedCount = reconciledItems.filter((i) => i.hasHppModified).length;
    const readyToApplyCount = reconciledItems.filter((i) => i.hasCounted || i.hasHppModified).length;
    const sudahOpnameCount = reconciledItems.filter((i) => i.isOpnamed4MonthsOrSession).length;
    const belumOpnameCount = reconciledItems.filter((i) => !i.isOpnamed4MonthsOrSession).length;
    const beingCountedByOtherCount = reconciledItems.filter(
      (i) => (remoteOpnameActivities[i.id]?.length || 0) > 0
    ).length;
    const matchCount = reconciledItems.filter((i) => i.hasCounted && i.difference === 0).length;
    const diffItems = reconciledItems.filter((i) => i.hasCounted && i.difference !== 0);
    const deficitCount = diffItems.filter((i) => i.difference < 0).length;
    const surplusCount = diffItems.filter((i) => i.difference > 0).length;
    const totalDiffHpp = diffItems.reduce((acc, curr) => acc + curr.diffHpp, 0);
    const postCountAdjustedItems = reconciledItems.filter((i) => i.hasPostCountAdjustment);
    const postCountAdjustedCount = postCountAdjustedItems.length;
    const postCountNetDeltaTotal = postCountAdjustedItems.reduce(
      (acc, curr) => acc + curr.postCountDelta,
      0
    );

    return {
      totalItems,
      countedItems,
      hppModifiedCount,
      readyToApplyCount,
      sudahOpnameCount,
      belumOpnameCount,
      beingCountedByOtherCount,
      matchCount,
      diffCount: diffItems.length,
      deficitCount,
      surplusCount,
      totalDiffHpp,
      postCountAdjustedCount,
      postCountNetDeltaTotal
    };
  }, [medicines.length, reconciledItems, remoteOpnameActivities]);

  const isPostingMobileOpnameRef = useRef(false);

  // Execute Posting Opname from Mobile (with Multi-Batch, FEFO, HPP update, Case B Post-Count Auto-Sync & Session Reset)
  const handleExecutePostingOpname = () => {
    if (isPostingMobileOpnameRef.current) return;
    isPostingMobileOpnameRef.current = true;
    try {
    if (!onApplyStockOpname) {
      setMobileScanBanner({
        type: 'warning',
        text: 'Fungsi posting stok opname belum terhubung.'
      });
      return;
    }

    const rawCountedItems = reconciledItems.filter((i) => i.hasCounted || i.hasHppModified);
    const countedItems = isOwnerAdmin
      ? rawCountedItems
      : rawCountedItems.filter((i) => !pendingOpnameMedicineMap[i.id]);
    const skippedPendingCount = rawCountedItems.length - countedItems.length;

    if (countedItems.length === 0) {
      setShowPostingConfirmModal(false);
      setMobileScanBanner({
        type: 'warning',
        text:
          skippedPendingCount > 0
            ? `${skippedPendingCount} obat yang dipilih sudah ada di antrean Verifikasi APJ/Owner sehingga tidak diajukan ganda.`
            : 'Belum ada item obat yang dihitung, diubah HPP-nya, atau diubah Batch/ED-nya.'
      });
      return;
    }

    const isStokAwal = opnameKind === 'STOK_AWAL';
    const adjustments = countedItems.map((item) => {
      const finalBatchPayload = item.batchEntries.map((b) => {
        const pStock = b.effectivePhysical;
        return {
          id: b.id,
          batchNo: (b.batchNo || '').trim() || '-',
          expDate: (b.expDate || '').trim(),
          systemStock: b.systemStock,
          physicalStock: pStock,
          stock: pStock,
          difference: pStock - b.systemStock
        };
      });

      const resolvedFEFO = resolvePrimaryBatchAndStock(
        finalBatchPayload.map((b) => ({
          id: b.id,
          batchNo: b.batchNo,
          expDate: b.expDate,
          stock: b.stock
        })),
        item.batchNo,
        item.expDate,
        true
      );

      const finalDiff = resolvedFEFO.stock - item.systemStock;
      const postCountNote = item.hasPostCountAdjustment
        ? ` [Auto-Sinkron POS pasca-hitung: ${item.postCountDelta > 0 ? '+' : ''}${item.postCountDelta} ${item.unit}]`
        : '';
      const hppNote = item.hasHppModified
        ? ` · Update HPP/${item.satuanBesar}: Rp ${item.effectiveHppBesar.toLocaleString('id-ID')}`
        : '';

      const baseReason =
        item.notes ||
        (isStokAwal
          ? `Stok Awal SO Mobile (${resolvedFEFO.stock} ${item.unit})`
          : finalDiff === 0
          ? item.hasHppModified
            ? 'Update HPP & Harga Jual via SO Mobile'
            : 'Stok opname cocok (SO Mobile)'
          : `Penyesuaian SO Mobile (${finalDiff > 0 ? '+' : ''}${finalDiff} ${item.unit})`);

      return {
        medicineId: item.id,
        medicineName: item.name,
        finalStock: resolvedFEFO.stock,
        difference: finalDiff,
        systemStock: item.systemStock,
        hpp: item.effectiveHppKecil,
        hppBesar: item.effectiveHppBesar,
        hppUpdated: item.hasHppModified,
        sellPrice: item.sellPrice,
        unit: item.unit,
        batchNo: resolvedFEFO.batchNo,
        expDate: resolvedFEFO.expDate,
        batches: finalBatchPayload,
        reason: `${baseReason}${postCountNote}${hppNote}`
      };
    });

    onApplyStockOpname(adjustments, undefined, activeOfficerName, opnameKind);
    setMobileCounts({});
    setSessionsByOfficer((prevAll) => ({
      ...prevAll,
      [activeOfficerKey]: { ...DEFAULT_IDLE_OPNAME_SESSION }
    }));
    setFocusedMedicineId(null);
    setOverriddenLocks({});
    activityControllerRef.current?.clearMyActivities();
    setShowPostingConfirmModal(false);
    setPostingSuccessMessage(
      isOwnerAdmin
        ? `Berhasil memposting ${adjustments.length} item (${isStokAwal ? 'Stok Awal' : 'Penyesuaian Stok'} — stok & Batch/ED FEFO diperbarui). Sesi ${activeOfficerName} selesai.`
        : `Berhasil mengajukan ${adjustments.length} item (${isStokAwal ? 'Stok Awal' : 'Penyesuaian Stok'}) ke antrean Verifikasi APJ/Owner. Stok & HPP akan diperbarui setelah disetujui (penjualan/pembelian tetap tersinkron otomatis).`
    );
    setTimeout(() => {
      setPostingSuccessMessage(null);
    }, 6000);
    } finally {
      window.setTimeout(() => {
        isPostingMobileOpnameRef.current = false;
      }, 1200);
    }
  };

  // Barcode scan handler for Mobile Opname & Cek Stok (Camera & HID Physical Scanner)
  const handleMobileBarcodeScan = async (
    rawCode: string,
    target: 'opname' | 'cekstok'
  ) => {
    const cleaned = rawCode.trim();
    if (!cleaned) return;
    const lower = cleaned.toLowerCase();

    const pool = [...medicines, ...extraScannedMeds];
    let found = pool.find(
      (m) =>
        (m.barcode && m.barcode.trim().toLowerCase() === lower) ||
        m.id.trim().toLowerCase() === lower
    );

    if (!found && !isDemoMode()) {
      try {
        const res = await fetchMedicineByBarcodeOrIdFromSupabase(cleaned);
        if (res.data) {
          found = res.data;
          setExtraScannedMeds((prev) =>
            prev.some((x) => x.id === found!.id) ? prev : [found!, ...prev]
          );
        }
      } catch {
        // Fallback to text filter below
      }
    }

    if (found) {
      playBarcodeBeep();
      if (target === 'opname') {
        setSelectedRack('ALL');
        setStatusFilter('ALL');
        setOpnamePage(1);
        setOpnameSearch(found.barcode || found.id || found.name);
        setFocusedMedicineId(found.id);
      } else {
        setStockPage(1);
        setStockSearch(found.barcode || found.id || found.name);
      }
      setMobileScanBanner({
        type: 'success',
        text: `Barcode cocok: ${found.name} (${found.barcode || found.id})`
      });
    } else {
      if (target === 'opname') {
        setOpnameSearch(cleaned);
      } else {
        setStockSearch(cleaned);
      }
      setMobileScanBanner({
        type: 'warning',
        text: `Kode "${cleaned}" tidak ditemukan di master obat.`
      });
    }
    setTimeout(() => {
      setMobileScanBanner(null);
    }, 4000);
  };

  // ================= CEK STOK CEPAT STATE =================
  const [stockSearch, setStockSearch] = useState('');
  const deferredStockSearch = useDeferredValue(stockSearch);
  const [stockPage, setStockPage] = useState(1);
  const STOCK_PAGE_SIZE = 25;

  useEffect(() => {
    setStockPage(1);
  }, [deferredStockSearch]);

  const currentQueuePatient = queue[0] || null;

  const filteredMeds = useMemo(() => {
    const combined = extraScannedMeds.length === 0 ? medicines : (() => {
      const seen = new Set(medicines.map((m) => m.id));
      return [...medicines, ...extraScannedMeds.filter((em) => !seen.has(em.id))];
    })();
    const q = deferredStockSearch.trim().toLowerCase();
    if (!q) return combined;
    return combined.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        (m.barcode || '').toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        (m.batchNo || '').toLowerCase().includes(q)
    );
  }, [medicines, extraScannedMeds, deferredStockSearch]);

  const totalStockPages = Math.max(1, Math.ceil(filteredMeds.length / STOCK_PAGE_SIZE));
  const safeStockPage = Math.min(stockPage, totalStockPages);
  const paginatedMeds = useMemo(() => {
    const startIdx = (safeStockPage - 1) * STOCK_PAGE_SIZE;
    return filteredMeds.slice(startIdx, startIdx + STOCK_PAGE_SIZE);
  }, [filteredMeds, safeStockPage]);

  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(PWA_LAUNCH_MODE_STORAGE_KEY, 'mobile-staff');
      }
    } catch {}
  }, []);

  return (
    <div className="max-w-md mx-auto bg-slate-100 min-h-screen sm:min-h-[820px] sm:rounded-3xl sm:border-4 sm:border-slate-800 shadow-2xl overflow-hidden flex flex-col font-sans relative">
      {/* Offline Indicator Strip */}
      <OfflineIndicator />

      {/* Mobile Smartphone Header — Paten & Profesional Khusus Mode Mobile */}
      <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between shadow-md shrink-0 gap-2.5 border-b border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-white p-1 flex items-center justify-center shrink-0 shadow-xs border border-slate-700 overflow-hidden">
            <img
              src={`${import.meta.env.BASE_URL}assets/aistudio/logo_resmi_apotek_673c56f0.png`}
              alt="Logo Latisha Farma"
              className="w-full h-full object-contain"
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-extrabold text-xs sm:text-sm text-white tracking-tight truncate">
                Latisha Mobile
              </span>
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[9px] font-mono font-bold shrink-0">
                LITE
              </span>
            </div>
            <span className="text-[10px] text-slate-400 font-semibold block truncate">
              {currentBranch?.name || 'Apotek Latisha Farma'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onCloseMobileMode && !isPhoneDevice() && (
            <button
              type="button"
              onClick={onCloseMobileMode}
              title="Kembali ke Mode Browser Komputer"
              className="px-2 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-400/40 text-[10px] font-extrabold flex items-center gap-1 transition cursor-pointer"
            >
              <Monitor className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xs:inline">Desktop</span>
            </button>
          )}
          <PWAInstallButton compact launchMode="mobile-staff" />
          <div className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800/90 border border-slate-700">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
            <span className="text-[9px] text-emerald-400 font-mono font-bold">ONLINE</span>
          </div>
          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              title="Keluar Akun (Logout)"
              className="p-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 transition cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Staff ID, Mode Hemat Supabase Info & Live Opname Session Strip */}
      <div className="bg-gradient-to-r from-slate-900 via-sky-900 to-indigo-900 text-white px-3.5 py-2 text-xs flex justify-between items-center border-b border-slate-700/60 shrink-0 gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <User className="w-3.5 h-3.5 text-sky-300 shrink-0" />
          <span className="font-bold truncate max-w-[140px] text-[11px]">{activeOfficerName}</span>
          {isOwnerAdmin ? (
            <span className="text-[9px] bg-amber-400/20 text-amber-200 px-1.5 py-0.5 rounded-md border border-amber-300/40 font-extrabold shrink-0">
              APJ / OWNER
            </span>
          ) : (
            <span
              className="text-[9px] bg-sky-500/20 text-sky-200 px-1.5 py-0.5 rounded-md border border-sky-400/30 font-semibold hidden xs:inline-block"
              title="Mode Mobile Lite aktif: Hanya memuat data stok, jadwal & absensi tanpa membebani aplikasi utama atau kuota Supabase"
            >
              Hemat Data
            </span>
          )}
        </div>
        {effectiveSessionStatus === 'ACTIVE' ? (
          <span
            className={`text-[9px] font-mono px-2 py-0.5 rounded-full font-bold border flex items-center gap-1 shrink-0 ${
              remainingMs <= 120000
                ? 'bg-rose-500/25 text-rose-200 border-rose-400/50 animate-pulse'
                : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
            }`}
          >
            <Clock className="w-3 h-3" />
            <span>
              {formatCountdownMMSS(remainingMs)} · {sessionItemCount}/{OPNAME_MAX_ITEMS_PER_SESSION}
            </span>
          </span>
        ) : effectiveSessionStatus === 'LOCKED_TIMEOUT' || effectiveSessionStatus === 'LOCKED_QUOTA' ? (
          <span className="text-[9px] bg-rose-500/25 text-rose-200 font-mono px-2 py-0.5 rounded-full font-bold border border-rose-400/50 flex items-center gap-1 shrink-0">
            <Lock className="w-3 h-3" />
            <span>
              Terkunci ({sessionItemCount}/{OPNAME_MAX_ITEMS_PER_SESSION})
            </span>
          </span>
        ) : (
          <span className="text-[9px] bg-amber-500/20 text-amber-200 font-mono px-2 py-0.5 rounded-full font-bold border border-amber-400/40 flex items-center gap-1 shrink-0">
            <Clock className="w-3 h-3" />
            <span>Belum Dimulai</span>
          </span>
        )}
      </div>

      {/* KHUSUS AKUN APJ / OWNER: Ringkasan Eksekutif Omzet Penjualan & Estimasi Laba (Ringan & Hemat Supabase) */}
      {isOwnerAdmin && apjFinancialSummary && (
        <div className="bg-slate-950 text-white px-3.5 py-2.5 border-b border-slate-800 shrink-0 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-200">
                Ringkasan APJ ({apjFinancialSummary.periodLabel})
              </span>
              <span className="text-[9px] font-mono text-slate-400">
                · {apjFinancialSummary.receiptCount} Trx
              </span>
            </div>
            <div className="flex items-center gap-1">
              <div className="inline-flex bg-slate-900 p-0.5 rounded-lg border border-slate-800 text-[9px] font-bold">
                {(['harian', 'mingguan', 'bulanan'] as const).map((period) => (
                  <button
                    key={period}
                    type="button"
                    onClick={() => setApjPeriodFilter(period)}
                    className={`px-2 py-0.5 rounded-md transition cursor-pointer ${
                      apjPeriodFilter === period
                        ? 'bg-emerald-600 text-white shadow-2xs'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {period === 'harian' ? 'Hari Ini' : period === 'mingguan' ? '7 Hari' : 'Bulan'}
                  </button>
                ))}
              </div>
              {!isEffectiveDemoMobile && (
                <button
                  type="button"
                  onClick={() => void loadApjLiteSales(true)}
                  disabled={isSyncingApjSales}
                  title="Perbarui Omzet & Estimasi Laba (Hemat Kuota)"
                  className="p-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 transition cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${isSyncingApjSales ? 'animate-spin text-emerald-400' : ''}`} />
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="p-2 rounded-xl bg-slate-900/90 border border-slate-800 flex flex-col justify-between">
              <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wide">
                Omzet Penjualan
              </span>
              <span className="font-mono font-black text-xs sm:text-sm text-white mt-0.5 truncate">
                Rp {apjFinancialSummary.revenue.toLocaleString('id-ID')}
              </span>
            </div>
            <div className="p-2 rounded-xl bg-emerald-950/50 border border-emerald-500/30 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[9px] font-bold text-emerald-300 uppercase tracking-wide">
                  Estimasi Laba
                </span>
                <span className="text-[9px] font-mono font-bold text-emerald-400">
                  {apjFinancialSummary.marginPct.toFixed(1)}%
                </span>
              </div>
              <span className="font-mono font-black text-xs sm:text-sm text-emerald-300 mt-0.5 truncate">
                Rp {apjFinancialSummary.profit.toLocaleString('id-ID')}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Success Notification Banner */}
      {postingSuccessMessage && (
        <div className="bg-emerald-600 text-white p-3 text-xs font-bold flex items-center justify-between shadow-md animate-fade-in shrink-0">
          <div className="flex items-center gap-2">
            <CheckCheck className="w-4 h-4 shrink-0" />
            <span>{postingSuccessMessage}</span>
          </div>
          <button onClick={() => setPostingSuccessMessage(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 4 Navigation Tabs */}
      <div className="grid grid-cols-4 bg-white border-b text-[10px] font-bold shrink-0">
        <button
          type="button"
          disabled={!mobileAttendanceGate.canAccessMobileOpname}
          onClick={() => {
            if (mobileAttendanceGate.canAccessMobileOpname) setMobileTab('stokopname');
          }}
          title={
            !mobileAttendanceGate.canAccessMobileOpname
              ? mobileAttendanceGate.state === 'CHECKED_OUT'
                ? 'Terkunci setelah Check-Out — hanya Cek Stok yang dapat diakses'
                : 'Wajib Check-In absensi terlebih dahulu'
              : 'Stok Opname'
          }
          className={`py-2.5 flex flex-col items-center gap-1 border-b-2 transition ${
            !mobileAttendanceGate.canAccessMobileOpname
              ? 'border-transparent text-slate-300 bg-slate-50/70 cursor-not-allowed'
              : mobileTab === 'stokopname'
              ? 'border-emerald-600 text-emerald-700 bg-emerald-50/60'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <span className="relative inline-flex items-center justify-center">
            <ClipboardCheck
              className={`w-4 h-4 ${
                !mobileAttendanceGate.canAccessMobileOpname
                  ? 'text-slate-300'
                  : mobileTab === 'stokopname'
                  ? 'text-emerald-600'
                  : 'text-slate-400'
              }`}
            />
            {!mobileAttendanceGate.canAccessMobileOpname && (
              <Lock className="w-2.5 h-2.5 text-rose-500 absolute -top-1 -right-2" />
            )}
          </span>
          <span>Opname</span>
        </button>

        <button
          type="button"
          disabled={!mobileAttendanceGate.canAccessMobileCekStok}
          onClick={() => {
            if (mobileAttendanceGate.canAccessMobileCekStok) setMobileTab('cekstok');
          }}
          title={
            !mobileAttendanceGate.canAccessMobileCekStok
              ? 'Wajib Check-In absensi terlebih dahulu'
              : 'Cek Stok'
          }
          className={`py-2.5 flex flex-col items-center gap-1 border-b-2 transition ${
            !mobileAttendanceGate.canAccessMobileCekStok
              ? 'border-transparent text-slate-300 bg-slate-50/70 cursor-not-allowed'
              : mobileTab === 'cekstok'
              ? 'border-sky-600 text-sky-700 bg-sky-50/60'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <span className="relative inline-flex items-center justify-center">
            <Boxes
              className={`w-4 h-4 ${
                !mobileAttendanceGate.canAccessMobileCekStok
                  ? 'text-slate-300'
                  : mobileTab === 'cekstok'
                  ? 'text-sky-600'
                  : 'text-slate-400'
              }`}
            />
            {!mobileAttendanceGate.canAccessMobileCekStok && (
              <Lock className="w-2.5 h-2.5 text-rose-500 absolute -top-1 -right-2" />
            )}
          </span>
          <span>Cek Stok</span>
        </button>

        <button
          type="button"
          onClick={() => setMobileTab('absensi')}
          className={`py-2.5 flex flex-col items-center gap-1 border-b-2 transition ${
            mobileTab === 'absensi'
              ? 'border-teal-600 text-teal-700 bg-teal-50/60'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <UserCheck className={`w-4 h-4 ${mobileTab === 'absensi' ? 'text-teal-600' : 'text-slate-400'}`} />
          <span>Absensi</span>
        </button>

        <button
          type="button"
          disabled={!mobileAttendanceGate.canAccessMobileAntrean}
          onClick={() => {
            if (mobileAttendanceGate.canAccessMobileAntrean) setMobileTab('antrean');
          }}
          title={
            !mobileAttendanceGate.canAccessMobileAntrean
              ? mobileAttendanceGate.state === 'CHECKED_OUT'
                ? 'Terkunci setelah Check-Out — hanya Cek Stok yang dapat diakses'
                : 'Wajib Check-In absensi terlebih dahulu'
              : 'Panggil Antrean'
          }
          className={`py-2.5 flex flex-col items-center gap-1 border-b-2 transition ${
            !mobileAttendanceGate.canAccessMobileAntrean
              ? 'border-transparent text-slate-300 bg-slate-50/70 cursor-not-allowed'
              : mobileTab === 'antrean'
              ? 'border-amber-600 text-amber-700 bg-amber-50/60'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <span className="relative inline-flex items-center justify-center">
            <Volume2
              className={`w-4 h-4 ${
                !mobileAttendanceGate.canAccessMobileAntrean
                  ? 'text-slate-300'
                  : mobileTab === 'antrean'
                  ? 'text-amber-600'
                  : 'text-slate-400'
              }`}
            />
            {!mobileAttendanceGate.canAccessMobileAntrean && (
              <Lock className="w-2.5 h-2.5 text-rose-500 absolute -top-1 -right-2" />
            )}
          </span>
          <span>Panggil</span>
        </button>
      </div>

      {/* Content Area */}
      <div className="flex-1 p-3.5 overflow-y-auto space-y-3 text-xs custom-scrollbar">
        {/* Mandatory Check-In Gate Status Banner */}
        {mobileAttendanceGate.state === 'NEEDS_CHECKIN' && (
          <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 space-y-2 shadow-xs">
            <div className="flex items-start gap-2">
              <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="text-[11px] leading-relaxed">
                <p className="font-black text-amber-950">
                  Wajib Check-In Absensi Terlebih Dahulu (Efektif 1 Des 2026)
                </p>
                <p className="text-[10px] text-amber-900 mt-0.5">
                  Fitur Opname, Cek Stok, dan Panggil Antrean terkunci sampai Anda melakukan Check-In hari ini.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleManualRefreshAttendanceGate}
              disabled={isRefreshingGateSync}
              className="w-full py-1.5 px-3 bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl font-bold text-[10px] flex items-center justify-center gap-1.5 transition"
            >
              <RefreshCw className={`w-3 h-3 ${isRefreshingGateSync ? 'animate-spin' : ''}`} />
              <span>{isRefreshingGateSync ? 'Menyinkronkan...' : 'Sinkronkan Status Absensi dari Server'}</span>
            </button>
          </div>
        )}

        {mobileAttendanceGate.state === 'ON_LEAVE' && (
          <div className="p-3 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-950 flex items-start gap-2 shadow-xs">
            <Lock className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
            <div className="text-[11px] leading-relaxed">
              <p className="font-black">Status Cuti — Fitur Operasional Terkunci</p>
              <p className="text-[10px] text-indigo-800 mt-0.5">
                Anda tercatat sedang Cuti hari ini. Menu operasional tidak dapat diakses.
              </p>
            </div>
          </div>
        )}

        {mobileAttendanceGate.state === 'CHECKED_OUT' && (
          <div className="p-3 rounded-2xl bg-sky-50 border border-sky-200 text-sky-950 flex items-center justify-between gap-2 shadow-xs">
            <div className="flex items-start gap-2">
              <Boxes className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
              <div className="text-[11px] leading-relaxed">
                <p className="font-black text-sky-950">Mode Pasca Check-Out — Hanya Akses Cek Stok</p>
                <p className="text-[10px] text-sky-800 mt-0.5">
                  Anda sudah Check-Out hari ini ({mobileAttendanceGate.todayRecord?.checkInTime}–{mobileAttendanceGate.todayRecord?.checkOutTime} WIB). Opname &amp; Panggil terkunci.
                </p>
              </div>
            </div>
            {mobileTab !== 'cekstok' && (
              <button
                type="button"
                onClick={() => setMobileTab('cekstok')}
                className="px-2.5 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded-xl font-extrabold text-[10px] shrink-0 transition"
              >
                Buka Cek Stok
              </button>
            )}
          </div>
        )}

        {mobileAttendanceGate.state === 'PRE_ENFORCEMENT' && !dismissedPreGateBanner && (
          <div className="p-2.5 rounded-2xl bg-slate-900 text-white border border-teal-500/40 flex items-start justify-between gap-2 text-[10px] shadow-xs">
            <div className="flex items-start gap-2">
              <Clock className="w-3.5 h-3.5 text-teal-300 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                <strong className="text-teal-300">Info Kebijakan (Mulai 1 Des 2026):</strong> Seluruh akun petugas wajib Check-In absensi sebelum mengakses aplikasi.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDismissedPreGateBanner(true)}
              className="p-0.5 text-slate-400 hover:text-white shrink-0"
              aria-label="Tutup pemberitahuan"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* ================= TAB 1: STOK OPNAME (LIVE) ================= */}
        {mobileTab === 'stokopname' && mobileAttendanceGate.canAccessMobileOpname && (
          <div className="space-y-3">
            {/* Alarm Peringatan Akun User: Belum Melakukan Stok Opname 4 Bulan Terakhir */}
            {!userOpnameStatus.hasOpnameInLast4Months && (
              <div className="p-3 bg-gradient-to-r from-rose-600 to-red-700 text-white rounded-2xl border-2 border-rose-300 shadow-md flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-200 shrink-0 mt-0.5 animate-bounce" />
                <div>
                  <p className="font-black text-[11px] uppercase tracking-wide">
                    PERINGATAN ! ANDA BELUM MELAKUKAN STOK OPNAME. SEGERA LAKUKAN OPNAME !!!
                  </p>
                  <p className="text-[10px] text-rose-100 mt-0.5">
                    Akun <strong>{staffName}</strong> belum melakukan stok opname pada 4 bulan terakhir. Terdapat <strong>{opnameMetrics.belumOpnameCount} obat Belum Opname</strong>.
                  </p>
                </div>
              </div>
            )}

            {/* Real-Time Multi-User In-Progress Counting Banner (Anti Double-Opname) */}
            {opnameMetrics.beingCountedByOtherCount > 0 && (
              <div className="p-3 bg-gradient-to-r from-amber-500 to-orange-600 text-white rounded-2xl border-2 border-amber-200 shadow-md space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <Radio className="w-4 h-4 text-white shrink-0 mt-0.5 animate-pulse" />
                    <div>
                      <p className="font-black text-[11px] uppercase">
                        LIVE LOCK: {opnameMetrics.beingCountedByOtherCount} Obat Sedang Dihitung Petugas Lain
                      </p>
                      <p className="text-[10px] text-amber-50">
                        Item yang ditandai sedang diinput oleh rekan kerja lain (belum klik Terapkan Hasil Opname). Dikunci otomatis agar tidak double opname.
                      </p>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setStatusFilter(
                      statusFilter === 'BEING_COUNTED_OTHER' ? 'ALL' : 'BEING_COUNTED_OTHER'
                    )
                  }
                  className="w-full py-1.5 bg-white text-amber-900 rounded-xl font-black text-[10px] shadow-xs"
                >
                  {statusFilter === 'BEING_COUNTED_OTHER'
                    ? 'Tampilkan Semua Obat'
                    : `Filter Obat Sedang Dihitung Petugas Lain (${opnameMetrics.beingCountedByOtherCount})`}
                </button>
              </div>
            )}

            {/* ================= KONTROL SESI OPNAME MOBILE (TIMER 30 MENIT & KUOTA MAKS 10 ITEM) ================= */}
            <div
              className={`p-3 rounded-2xl border-2 shadow-sm space-y-2.5 ${
                effectiveSessionStatus === 'ACTIVE'
                  ? remainingMs <= 120000
                    ? 'bg-gradient-to-br from-rose-950 via-slate-900 to-slate-900 text-white border-rose-500'
                    : 'bg-gradient-to-br from-emerald-950 via-slate-900 to-slate-900 text-white border-emerald-500/70'
                  : effectiveSessionStatus === 'LOCKED_TIMEOUT' || effectiveSessionStatus === 'LOCKED_QUOTA'
                  ? 'bg-gradient-to-br from-rose-50 to-amber-50 text-rose-950 border-rose-400'
                  : 'bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 text-white border-sky-500/50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-extrabold text-xs">
                  {effectiveSessionStatus === 'LOCKED_TIMEOUT' || effectiveSessionStatus === 'LOCKED_QUOTA' ? (
                    <Lock className="w-4 h-4 text-rose-600 shrink-0" />
                  ) : effectiveSessionStatus === 'ACTIVE' ? (
                    <Clock className="w-4 h-4 text-emerald-400 shrink-0 animate-pulse" />
                  ) : (
                    <Sparkles className="w-4 h-4 text-sky-400 shrink-0" />
                  )}
                  <span>
                    {effectiveSessionStatus === 'IDLE'
                      ? 'Sesi Opname Belum Dimulai'
                      : effectiveSessionStatus === 'ACTIVE'
                      ? 'Sesi Opname Aktif (Live Sync)'
                      : effectiveSessionStatus === 'LOCKED_TIMEOUT'
                      ? `Sesi Terkunci — Timer ${OPNAME_SESSION_DURATION_MINUTES} Menit Habis`
                      : `Sesi Terkunci — Kuota ${OPNAME_MAX_ITEMS_PER_SESSION} Item Tercapai`}
                  </span>
                </div>
                <span
                  className={`text-[9px] font-mono font-bold px-2 py-0.5 rounded-full shrink-0 ${
                    effectiveSessionStatus === 'ACTIVE'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                      : effectiveSessionStatus === 'LOCKED_TIMEOUT' || effectiveSessionStatus === 'LOCKED_QUOTA'
                      ? 'bg-rose-200 text-rose-900'
                      : 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                  }`}
                >
                  Maks {OPNAME_MAX_ITEMS_PER_SESSION} Item · 10 Mnt
                </span>
              </div>

              {/* Officer Selector (Per-Petugas; aturan timer & kuota berlaku ke SEMUA termasuk APJ/Owner) */}
              {staffList.length > 0 && (
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="mobile-opname-officer"
                    className={`text-[10px] font-bold shrink-0 ${
                      effectiveSessionStatus === 'LOCKED_TIMEOUT' || effectiveSessionStatus === 'LOCKED_QUOTA'
                        ? 'text-rose-800'
                        : 'text-slate-300'
                    }`}
                  >
                    Petugas:
                  </label>
                  <select
                    id="mobile-opname-officer"
                    value={activeOfficerName}
                    onChange={(e) => setSelectedOpnameStaff(e.target.value)}
                    className={`flex-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold outline-none border ${
                      effectiveSessionStatus === 'LOCKED_TIMEOUT' || effectiveSessionStatus === 'LOCKED_QUOTA'
                        ? 'bg-white border-rose-300 text-slate-900'
                        : 'bg-slate-800 border-slate-700 text-white'
                    }`}
                  >
                    {!staffList.some((s) => s.name === staffName) && (
                      <option value={staffName}>{staffName}</option>
                    )}
                    {staffList.map((s) => (
                      <option key={s.id} value={s.name}>
                        {s.name} ({s.role})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* IDLE STATE: Prominent Mulai Opname CTA */}
              {effectiveSessionStatus === 'IDLE' && (
                <div className="space-y-2">
                  <p className="text-[10px] text-slate-300 leading-relaxed">
                    Klik <strong>Mulai Opname</strong> untuk mencatat jam mulai sesuai waktu perangkat. Timer <strong>{OPNAME_SESSION_DURATION_MINUTES} menit</strong> berjalan otomatis dengan batas maksimal <strong>{OPNAME_MAX_ITEMS_PER_SESSION} item per sesi</strong> untuk setiap petugas (termasuk APJ/Owner).
                  </p>
                  <button
                    type="button"
                    onClick={handleStartOpnameSession}
                    className="w-full py-2.5 px-4 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-white rounded-xl font-black text-xs shadow-lg flex items-center justify-center gap-2 transition active:scale-[0.98]"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>Mulai Opname Sekarang</span>
                  </button>
                </div>
              )}

              {/* ACTIVE STATE: Live Timer + Start Time + Quota Bar + Reset */}
              {effectiveSessionStatus === 'ACTIVE' && (
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-1.5 font-mono text-center">
                    <div className="bg-slate-800/80 border border-slate-700/70 rounded-xl p-1.5">
                      <span className="text-[9px] text-slate-400 font-sans block">Jam Mulai</span>
                      <strong className="text-[11px] text-sky-300">
                        {formatDeviceTimeHMS(rawOfficerSession.startedAtIso)}
                      </strong>
                    </div>
                    <div
                      className={`rounded-xl p-1.5 border ${
                        remainingMs <= 120000
                          ? 'bg-rose-900/70 border-rose-400 text-rose-100'
                          : 'bg-emerald-900/50 border-emerald-500/50 text-emerald-200'
                      }`}
                    >
                      <span className="text-[9px] font-sans block opacity-85">Sisa Timer</span>
                      <strong className="text-sm font-black">{formatCountdownMMSS(remainingMs)}</strong>
                    </div>
                    <div
                      className={`rounded-xl p-1.5 border ${
                        sessionItemCount >= OPNAME_MAX_ITEMS_PER_SESSION
                          ? 'bg-amber-900/70 border-amber-400 text-amber-200'
                          : 'bg-slate-800/80 border-slate-700/70 text-white'
                      }`}
                    >
                      <span className="text-[9px] text-slate-400 font-sans block">Kuota Sesi</span>
                      <strong className="text-sm font-black">
                        {sessionItemCount}/{OPNAME_MAX_ITEMS_PER_SESSION}
                      </strong>
                    </div>
                  </div>

                  <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        sessionItemCount >= OPNAME_MAX_ITEMS_PER_SESSION
                          ? 'bg-amber-400'
                          : 'bg-emerald-400'
                      }`}
                      style={{
                        width: `${Math.min(100, Math.round((sessionItemCount / OPNAME_MAX_ITEMS_PER_SESSION) * 100))}%`
                      }}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="text-slate-300">
                      Sisa kuota: <strong className="text-white">{remainingQuota} item</strong> · POS Live Auto-Sync aktif
                    </span>
                    <button
                      type="button"
                      onClick={handleResetMobileSession}
                      className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-rose-700 text-slate-200 hover:text-white font-bold flex items-center gap-1 transition shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset Sesi</span>
                    </button>
                  </div>
                </div>
              )}

              {/* LOCKED STATE (TIMEOUT OR QUOTA) */}
              {(effectiveSessionStatus === 'LOCKED_TIMEOUT' || effectiveSessionStatus === 'LOCKED_QUOTA') && (
                <div className="space-y-2">
                  <p className="text-[10px] text-rose-900 leading-relaxed font-medium">
                    {effectiveSessionStatus === 'LOCKED_TIMEOUT' ? (
                      <>
                        Batas waktu <strong>{OPNAME_SESSION_DURATION_MINUTES} menit</strong> untuk <strong>{activeOfficerName}</strong> (mulai{' '}
                        <span className="font-mono font-bold">{formatDeviceTimeHMS(rawOfficerSession.startedAtIso)} WIB</span>) telah habis. Input dikunci otomatis.
                      </>
                    ) : (
                      <>
                        Kuota maksimal <strong>{OPNAME_MAX_ITEMS_PER_SESSION} item</strong> untuk{' '}
                        <strong>{activeOfficerName}</strong> telah tercapai (sisa timer{' '}
                        <span className="font-mono font-bold">{formatCountdownMMSS(remainingMs)}</span>). Input dikunci otomatis meskipun waktu masih tersisa.
                      </>
                    )}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={opnameMetrics.countedItems === 0}
                      onClick={() => setShowPostingConfirmModal(true)}
                      className="flex-1 py-2 px-3 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:text-slate-500 text-white rounded-xl font-extrabold text-[11px] flex items-center justify-center gap-1.5 shadow-sm"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>Posting ({opnameMetrics.countedItems})</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleResetMobileSession}
                      className="py-2 px-3 bg-white hover:bg-rose-100 text-rose-800 border border-rose-300 rounded-xl font-extrabold text-[11px] flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset Sesi</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Opname Mini KPIs */}
              <div
                className={`grid grid-cols-4 gap-1.5 pt-1.5 border-t text-center font-mono ${
                  effectiveSessionStatus === 'LOCKED_TIMEOUT' || effectiveSessionStatus === 'LOCKED_QUOTA'
                    ? 'border-rose-200'
                    : 'border-slate-700/70'
                }`}
              >
                <div
                  className={`p-1.5 rounded-xl ${
                    effectiveSessionStatus === 'LOCKED_TIMEOUT' || effectiveSessionStatus === 'LOCKED_QUOTA'
                      ? 'bg-white/80'
                      : 'bg-slate-800/70'
                  }`}
                >
                  <span className="text-[9px] text-slate-400 block font-sans">Sudah Opname</span>
                  <strong
                    className={`text-xs ${
                      effectiveSessionStatus === 'LOCKED_TIMEOUT' || effectiveSessionStatus === 'LOCKED_QUOTA'
                        ? 'text-slate-900'
                        : 'text-white'
                    }`}
                  >
                    {opnameMetrics.sudahOpnameCount}/{opnameMetrics.totalItems}
                  </strong>
                </div>
                <div
                  className={`p-1.5 rounded-xl ${
                    effectiveSessionStatus === 'LOCKED_TIMEOUT' || effectiveSessionStatus === 'LOCKED_QUOTA'
                      ? 'bg-white/80'
                      : 'bg-slate-800/70'
                  }`}
                >
                  <span className="text-[9px] text-emerald-500 block font-sans">Cocok</span>
                  <strong className="text-emerald-500 text-xs">{opnameMetrics.matchCount}</strong>
                </div>
                <div
                  className={`p-1.5 rounded-xl ${
                    effectiveSessionStatus === 'LOCKED_TIMEOUT' || effectiveSessionStatus === 'LOCKED_QUOTA'
                      ? 'bg-white/80'
                      : 'bg-slate-800/70'
                  }`}
                >
                  <span className="text-[9px] text-rose-500 block font-sans">Kurang</span>
                  <strong className="text-rose-500 text-xs">{opnameMetrics.deficitCount}</strong>
                </div>
                <div
                  className={`p-1.5 rounded-xl ${
                    effectiveSessionStatus === 'LOCKED_TIMEOUT' || effectiveSessionStatus === 'LOCKED_QUOTA'
                      ? 'bg-white/80'
                      : 'bg-slate-800/70'
                  }`}
                >
                  <span className="text-[9px] text-sky-500 block font-sans">Lebih</span>
                  <strong className="text-sky-500 text-xs">{opnameMetrics.surplusCount}</strong>
                </div>
              </div>
            </div>

            {/* Case B Auto-Sync Notification Banner when POS moved stock AFTER officer counted */}
            {opnameMetrics.postCountAdjustedCount > 0 && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-300 rounded-2xl text-emerald-900 text-[10px] font-bold flex items-start gap-2">
                <RefreshCw className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-black block">
                    Auto-Sinkron POS Aktif ({opnameMetrics.postCountAdjustedCount} item)
                  </span>
                  <span className="font-medium text-emerald-800">
                    Transaksi kasir pasca-hitung ({opnameMetrics.postCountNetDeltaTotal > 0 ? '+' : ''}
                    {opnameMetrics.postCountNetDeltaTotal} unit) otomatis dikalkulasi pada angka fisik efektif agar stok tidak tertimpa.
                  </span>
                </div>
              </div>
            )}

            {/* Jenis Stok Opname Selector (Stok Awal vs Penyesuaian Stok) */}
            <div className="p-3 bg-white rounded-2xl border border-indigo-200 shadow-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="mobile-jenis-stok-opname"
                  className="text-[10px] font-black text-slate-700 uppercase tracking-wide"
                >
                  Jenis Stok Opname
                </label>
                <span
                  className={`text-[9px] font-extrabold px-2 py-0.5 rounded-full ${
                    opnameKind === 'STOK_AWAL'
                      ? 'bg-indigo-100 text-indigo-800'
                      : 'bg-emerald-100 text-emerald-800'
                  }`}
                >
                  {opnameKind === 'STOK_AWAL' ? 'Stok Awal' : 'Penyesuaian Stok'}
                </span>
              </div>
              <select
                id="mobile-jenis-stok-opname"
                value={opnameKind}
                onChange={(e) => setOpnameKind(e.target.value as StockOpnameKind)}
                className="w-full px-3 py-2 border border-indigo-300 rounded-xl text-xs font-extrabold bg-indigo-50 text-indigo-950 focus:bg-white focus:ring-2 focus:ring-indigo-500 outline-none cursor-pointer"
              >
                <option value="STOK_AWAL">Stok Awal</option>
                <option value="PENYESUAIAN_STOK">Penyesuaian Stok</option>
              </select>
              <p className="text-[10px] text-slate-500 leading-snug">
                {opnameKind === 'STOK_AWAL'
                  ? 'Memperbarui Stok Awal (rekap + update terakhir) & Stok Saat Ini (sistem real-time) di Master Obat, serta tercatat sebagai STOK_AWAL.'
                  : 'Hanya memperbarui Stok Saat Ini (sistem real-time) di Master Obat tanpa mengubah Stok Awal, serta mencatat selisihnya sebagai STOK_OPNAME.'}
              </p>
            </div>

            {mobileScanBanner && (
              <div
                className={`p-2.5 rounded-xl text-[11px] font-bold flex items-center justify-between gap-2 border ${
                  mobileScanBanner.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <span className="truncate">{mobileScanBanner.text}</span>
                <button
                  type="button"
                  onClick={() => setMobileScanBanner(null)}
                  className="shrink-0 p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Search, Barcode Scan & Rack Filter Row */}
            <div className="space-y-2">
              <div className="flex gap-1.5 items-center">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Cari obat / scan barcode..."
                    value={opnameSearch}
                    onChange={(e) => setOpnameSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && opnameSearch.trim()) {
                        e.preventDefault();
                        handleMobileBarcodeScan(opnameSearch, 'opname');
                      }
                    }}
                    className="w-full pl-9 pr-7 py-2 bg-white border border-slate-200 rounded-xl font-medium text-xs outline-none focus:ring-2 focus:ring-emerald-500 shadow-xs"
                  />
                  {opnameSearch && (
                    <button
                      type="button"
                      onClick={() => setOpnameSearch('')}
                      aria-label="Hapus pencarian opname"
                      className="absolute right-2 top-2 text-slate-400 hover:text-slate-600 p-0.5"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setScannerTargetTab('opname')}
                  className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-extrabold text-[11px] flex items-center gap-1.5 shadow-xs shrink-0 transition active:scale-95"
                  title="Scan Barcode dengan Kamera HP"
                >
                  <Camera className="w-4 h-4" />
                  <span>Scan</span>
                </button>
              </div>

              <div className="flex gap-2 items-center">
                <select
                  value={selectedRack}
                  onChange={(e) => setSelectedRack(e.target.value)}
                  className="flex-1 p-2 bg-white border border-slate-200 rounded-xl font-bold text-[11px] text-slate-700 outline-none shadow-xs"
                >
                  <option value="ALL">Semua Lokasi Rak ({availableRacks.length})</option>
                  {availableRacks.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>

                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as any)}
                  className={`w-40 p-2 rounded-xl font-bold text-[11px] outline-none shadow-xs border ${
                    statusFilter === 'PRIORITY_NEGATIVE'
                      ? 'bg-rose-50 border-rose-400 text-rose-900'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  <option value="ALL">Semua Status</option>
                  <option value="PRIORITY_NEGATIVE">
                    Prioritas Stok Minus ({priorityNegativeOpnameCount})
                  </option>
                  <option value="UNCOUNTED">Belum Opname ({opnameMetrics.belumOpnameCount})</option>
                  <option value="COUNTED">Sudah Opname ({opnameMetrics.sudahOpnameCount})</option>
                  <option value="DIFF">Ada Selisih</option>
                  <option value="BEING_COUNTED_OTHER">
                    Sedang Dihitung Petugas Lain ({opnameMetrics.beingCountedByOtherCount})
                  </option>
                </select>
              </div>

              {statusFilter === 'PRIORITY_NEGATIVE' && (
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-rose-50 border border-rose-300 text-[11px] text-rose-900">
                  <div className="flex items-center gap-1.5 font-extrabold min-w-0">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    <span className="truncate">
                      Mode Prioritas Stok Minus ({priorityNegativeOpnameCount} produk)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('ALL')}
                    className="text-[10px] font-black text-rose-700 underline shrink-0"
                  >
                    Tampilkan Semua
                  </button>
                </div>
              )}
            </div>

            {/* List of Medicines for Stock Opname */}
            <div className="space-y-2.5 pb-20">
              {filteredOpnameItems.length > 0 && (
                <div className="flex items-center justify-between text-[11px] text-slate-600 bg-white border border-slate-200 rounded-xl px-3 py-1.5">
                  <span>
                    Menampilkan <strong className="font-mono text-slate-900">{paginatedOpnameItems.length}</strong> dari{' '}
                    <strong className="font-mono text-slate-900">{filteredOpnameItems.length}</strong> item
                  </span>
                  {totalOpnamePages > 1 && (
                    <span className="font-mono font-bold text-slate-700">
                      Hal {safeOpnamePage}/{totalOpnamePages}
                    </span>
                  )}
                </div>
              )}
              {filteredOpnameItems.length === 0 ? (
                <div className="p-8 text-center bg-white rounded-2xl border border-slate-200 space-y-2">
                  <Boxes className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="font-bold text-slate-600 text-xs">Tidak ada obat yang cocok dengan filter.</p>
                  <button
                    onClick={() => {
                      setOpnameSearch('');
                      setSelectedRack('ALL');
                      setStatusFilter('ALL');
                    }}
                    className="text-[11px] text-emerald-600 font-bold underline"
                  >
                    Reset Filter
                  </button>
                </div>
              ) : (
                paginatedOpnameItems.map((med) => {
                  const isCounted = med.hasCounted;
                  const diff = med.difference;
                  const remoteActs = remoteOpnameActivities[med.id] || [];
                  const isBeingCountedByOther = remoteActs.length > 0;
                  const isLockedByOther = isBeingCountedByOther && !overriddenLocks[med.id];
                  const isLockedBySession =
                    effectiveSessionStatus !== 'ACTIVE' ||
                    (!countedSessionItemIds.has(med.id) &&
                      sessionItemCount >= OPNAME_MAX_ITEMS_PER_SESSION);
                  const isInputDisabled = isLockedByOther || isLockedBySession;

                  return (
                    <div
                      key={med.id}
                      className={`mobile-card-cv p-3 rounded-2xl border shadow-xs space-y-2.5 ${
                        isBeingCountedByOther
                          ? 'bg-amber-50/70 border-amber-400 ring-1 ring-amber-300'
                          : !isCounted
                          ? 'bg-white border-slate-200'
                          : diff === 0
                          ? 'bg-emerald-50/40 border-emerald-200'
                          : diff < 0
                          ? 'bg-rose-50/40 border-rose-200'
                          : 'bg-sky-50/40 border-sky-200'
                      }`}
                    >
                      {/* Real-time Warning Banner if another staff is currently counting this item */}
                      {isBeingCountedByOther && (
                        <div className="p-2 rounded-xl bg-amber-100 border border-amber-300 text-amber-950 text-[10px] space-y-1">
                          {remoteActs.map((act) => (
                            <div key={`${act.sessionId}-${act.medicineId}`} className="flex items-start justify-between gap-2">
                              <div>
                                <div className="font-black text-amber-900 flex items-center gap-1">
                                  <span className="w-2 h-2 rounded-full bg-amber-600" />
                                  <Lock className="w-3 h-3 text-amber-700" />
                                  <span>Sedang dihitung oleh {act.staffName}</span>
                                </div>
                                <div className="text-[9px] text-amber-800 pl-3.5">
                                  Belum klik &ldquo;Terapkan Hasil Opname&rdquo;
                                  {act.statusText ? ` · ${act.statusText}` : ''}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setOverriddenLocks((prev) => ({
                                    ...prev,
                                    [med.id]: !prev[med.id]
                                  }))
                                }
                                className="px-2 py-0.5 bg-white border border-amber-300 rounded-md font-extrabold text-[9px] text-amber-900 shrink-0"
                              >
                                {isLockedByOther ? 'Ambil Alih' : 'Kunci'}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      {/* Medicine Info Header */}
                      <div className="flex justify-between items-start gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h4 className="font-extrabold text-slate-900 text-xs leading-snug">
                              {med.name}
                            </h4>
                            {isConsignmentMedicine(med) && (
                              <span
                                title={`Barang Titipan Konsinyasi • Penitip: ${med.consignorName || med.supplier || '-'}`}
                                className="px-1.5 py-0.2 rounded bg-violet-100 text-violet-800 border border-violet-200 text-[9px] font-black uppercase"
                              >
                                Konsinyasi
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-500 flex flex-wrap gap-x-1.5 gap-y-0.5 items-center">
                            <span className="bg-slate-100 text-slate-700 font-bold px-1.5 py-0.2 rounded font-mono">
                              Rak: {med.rack || '-'}
                            </span>
                            {med.batchEntries.length > 1 ? (
                              <span className="bg-sky-100 text-sky-800 px-1.5 py-0.2 rounded font-bold">
                                {med.batchEntries.length} Batch (FEFO)
                              </span>
                            ) : (
                              <span>FEFO: {med.previewPrimaryBatchNo}</span>
                            )}
                            {med.previewPrimaryExpDate && (
                              <span>· ED {med.previewPrimaryExpDate}</span>
                            )}
                          </div>
                        </div>

                        {/* Status Badge */}
                        <div className="shrink-0">
                          {!isCounted ? (
                            med.hasPendingVerification ? (
                              <span
                                className="text-[10px] bg-violet-100 text-violet-900 border border-violet-300 px-2 py-0.5 rounded-full font-bold flex items-center gap-1"
                                title={`Diajukan oleh ${med.pendingVerificationInfo?.petugas} (${med.pendingVerificationInfo?.time || med.pendingVerificationInfo?.date})`}
                              >
                                <Clock className="w-3 h-3" />
                                Menunggu APJ
                              </span>
                            ) : med.opnamedInLast4Months ? (
                              <span className="text-[10px] bg-sky-100 text-sky-800 px-2 py-0.5 rounded-full font-bold flex items-center gap-1">
                                <Check className="w-3 h-3" />
                                Sudah Opname
                              </span>
                            ) : (
                              <span className="text-[10px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full font-bold">
                                Belum Opname
                              </span>
                            )
                          ) : diff === 0 ? (
                            <span className="text-[10px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-bold flex items-center gap-1">
                              <Check className="w-3 h-3" />
                              Cocok
                            </span>
                          ) : diff < 0 ? (
                            <span className="text-[10px] bg-rose-100 text-rose-800 px-2 py-0.5 rounded-full font-bold flex items-center gap-1 font-mono">
                              <TrendingDown className="w-3 h-3" />
                              {diff} {med.unit}
                            </span>
                          ) : (
                            <span className="text-[10px] bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full font-bold flex items-center gap-1 font-mono">
                              <TrendingUp className="w-3 h-3" />
                              +{diff} {med.unit}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Kolom Sinkron Aplikasi Utama: Stok Sistem | Terjual Live | Selisih | Nilai Selisih (HPP) */}
                      <div className="grid grid-cols-2 gap-1.5 p-2 bg-slate-50/90 rounded-xl border border-slate-200/80 font-mono text-[11px]">
                        {/* 1. Stok Sistem */}
                        <div className="p-1.5 bg-white rounded-lg border border-slate-200/70">
                          <span className="text-[9px] text-slate-500 font-sans font-bold uppercase block">
                            Stok Sistem
                          </span>
                          <strong className="text-slate-900 text-xs block">
                            {med.systemStock} {med.unit}
                          </strong>
                          {med.ratio > 1 && (
                            <span className="text-[9px] text-slate-500 block leading-tight">
                              ({Math.floor(med.systemStock / med.ratio)} {med.satuanBesar} + {med.systemStock % med.ratio} {med.satuanKecil})
                            </span>
                          )}
                        </div>

                        {/* 2. Terjual Live */}
                        <div className="p-1.5 bg-white rounded-lg border border-slate-200/70">
                          <span className="text-[9px] text-slate-500 font-sans font-bold uppercase block">
                            Terjual Live
                          </span>
                          {med.liveSales > 0 ? (
                            <div className="flex items-center gap-1 flex-wrap mt-0.5">
                              <strong className="text-indigo-800 text-xs">
                                -{med.liveSales} {med.unit}
                              </strong>
                              <span className="text-[8px] font-sans font-bold px-1 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                POS
                              </span>
                            </div>
                          ) : (
                            <strong className="text-slate-400 text-xs block">-</strong>
                          )}
                          {med.hasPostCountAdjustment && (
                            <span className="inline-block mt-0.5 text-[8px] font-sans font-extrabold px-1 py-0.2 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 leading-tight">
                              Auto-Sinkron {med.postCountDelta > 0 ? '+' : ''}
                              {med.postCountDelta} ({med.rawParsedPhysical}➔{med.physicalStock})
                            </span>
                          )}
                        </div>

                        {/* 3. Selisih */}
                        <div className="p-1.5 bg-white rounded-lg border border-slate-200/70">
                          <span className="text-[9px] text-slate-500 font-sans font-bold uppercase block">
                            Selisih
                          </span>
                          {isCounted ? (
                            diff === 0 ? (
                              <strong className="text-emerald-700 text-xs block">
                                Cocok (0 {med.unit})
                              </strong>
                            ) : diff > 0 ? (
                              <>
                                <strong className="text-blue-700 text-xs block">
                                  +{diff} {med.unit}
                                </strong>
                                {med.ratio > 1 && (
                                  <span className="text-[9px] text-blue-700 block leading-tight">
                                    (+{Math.floor(diff / med.ratio)} {med.satuanBesar} +{diff % med.ratio} {med.satuanKecil})
                                  </span>
                                )}
                              </>
                            ) : (
                              <>
                                <strong className="text-rose-700 text-xs block">
                                  {diff} {med.unit}
                                </strong>
                                {med.ratio > 1 && (
                                  <span className="text-[9px] text-rose-700 block leading-tight">
                                    (-{Math.floor(Math.abs(diff) / med.ratio)} {med.satuanBesar} {Math.abs(diff) % med.ratio} {med.satuanKecil})
                                  </span>
                                )}
                              </>
                            )
                          ) : (
                            <strong className="text-slate-400 text-xs block">-</strong>
                          )}
                          {isCounted && (
                            <span className="text-[9px] text-slate-500 font-sans block leading-tight">
                              {med.hasPostCountAdjustment ? 'Efektif' : 'Fisik'}:{' '}
                              <strong className="font-mono text-slate-700">
                                {med.physicalStock} {med.unit}
                              </strong>
                            </span>
                          )}
                        </div>

                        {/* 4. Nilai Selisih (HPP) */}
                        <div className="p-1.5 bg-white rounded-lg border border-slate-200/70">
                          <span className="text-[9px] text-slate-500 font-sans font-bold uppercase block">
                            Nilai Selisih (HPP)
                          </span>
                          {isCounted ? (
                            med.diffHpp === 0 ? (
                              <strong className="text-slate-500 text-xs block">Rp 0</strong>
                            ) : med.diffHpp > 0 ? (
                              <strong className="text-blue-700 text-xs block">
                                +Rp {Math.round(med.diffHpp).toLocaleString('id-ID')}
                              </strong>
                            ) : (
                              <strong className="text-rose-700 text-xs block">
                                -Rp {Math.round(Math.abs(med.diffHpp)).toLocaleString('id-ID')}
                              </strong>
                            )
                          ) : (
                            <strong className="text-slate-400 text-xs block">-</strong>
                          )}
                          <span className="text-[9px] text-slate-400 font-mono block leading-tight">
                            @Rp {med.effectiveHppKecil.toLocaleString('id-ID')}/{med.satuanKecil}
                          </span>
                        </div>
                      </div>

                      {/* Kolom HPP (Editable 2-Arah: Satuan Besar & Satuan Kecil, sinkron dengan Aplikasi Utama) */}
                      <div className="p-2 bg-slate-50/90 rounded-xl border border-slate-200/80 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[9px] font-extrabold uppercase text-slate-600">
                            HPP (Harga Pokok)
                          </span>
                          <div className="flex items-center gap-2">
                            {med.hasHppModified && !isInputDisabled && (
                              <button
                                type="button"
                                onClick={() => handleMobileResetHpp(med.id)}
                                className="text-[9px] font-bold text-rose-600 hover:text-rose-800"
                                title="Kembalikan HPP ke Master Obat"
                              >
                                Reset HPP
                              </button>
                            )}
                            <span className="text-[9px] font-mono text-slate-400">
                              Awal: Rp {med.currentHppBesar.toLocaleString('id-ID')}/{med.satuanBesar}
                            </span>
                          </div>
                        </div>

                        <div className={med.ratio > 1 ? 'grid grid-cols-2 gap-1.5' : ''}>
                          <div>
                            <label className="block text-[9px] font-bold text-slate-500 uppercase mb-0.5 truncate">
                              HPP / {med.satuanBesar}
                            </label>
                            <div className="relative">
                              <span className="absolute left-2 top-1.5 text-[10px] font-bold text-slate-400">
                                Rp
                              </span>
                              <input
                                type="number"
                                min="0"
                                step="1"
                                disabled={isInputDisabled}
                                value={
                                  med.hppBesarInput !== undefined
                                    ? med.hppBesarInput
                                    : String(med.currentHppBesar)
                                }
                                onFocus={() => setFocusedMedicineId(med.id)}
                                onBlur={() =>
                                  setFocusedMedicineId((prev) => (prev === med.id ? null : prev))
                                }
                                onChange={(e) =>
                                  handleMobileHppChange(med.id, 'besar', e.target.value, med.ratio)
                                }
                                placeholder={String(med.currentHppBesar)}
                                className={`w-full pl-7 pr-2 py-1 text-right font-mono font-extrabold text-[11px] rounded-lg border outline-none transition disabled:bg-slate-100 disabled:text-slate-400 ${
                                  med.hasHppModified
                                    ? 'bg-amber-50 border-amber-400 text-amber-950 focus:ring-2 focus:ring-amber-500'
                                    : 'bg-white border-slate-300 text-slate-900 focus:ring-2 focus:ring-indigo-500'
                                }`}
                              />
                            </div>
                          </div>

                          {med.ratio > 1 && (
                            <div>
                              <label className="block text-[9px] font-bold text-slate-400 uppercase mb-0.5 truncate">
                                HPP / {med.satuanKecil}
                              </label>
                              <div className="relative">
                                <span className="absolute left-2 top-1.5 text-[10px] font-bold text-slate-400">
                                  Rp
                                </span>
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  disabled={isInputDisabled}
                                  value={
                                    med.hppKecilInput !== undefined
                                      ? med.hppKecilInput
                                      : String(med.currentHppKecil)
                                  }
                                  onFocus={() => setFocusedMedicineId(med.id)}
                                  onBlur={() =>
                                    setFocusedMedicineId((prev) => (prev === med.id ? null : prev))
                                  }
                                  onChange={(e) =>
                                    handleMobileHppChange(med.id, 'kecil', e.target.value, med.ratio)
                                  }
                                  placeholder={String(med.currentHppKecil)}
                                  className={`w-full pl-7 pr-2 py-1 text-right font-mono font-bold text-[11px] rounded-lg border outline-none transition disabled:bg-slate-100 disabled:text-slate-400 ${
                                    med.hasHppModified
                                      ? 'bg-amber-50 border-amber-300 text-amber-900 focus:ring-2 focus:ring-amber-500'
                                      : 'bg-white border-slate-200 text-slate-700 focus:ring-2 focus:ring-indigo-500'
                                  }`}
                                />
                              </div>
                            </div>
                          )}
                        </div>

                        {med.hasHppModified && (() => {
                          const mobileAnomalies = detectHppAnomalies({
                            currentHppBesar: med.currentHppBesar,
                            currentHppKecil: med.currentHppKecil,
                            proposedHppBesar: med.effectiveHppBesar,
                            proposedHppKecil: med.effectiveHppKecil,
                            currentSellPrice: med.sellPrice,
                            ratio: med.ratio
                          });
                          return (
                            <div className="space-y-1">
                              <div className="px-2 py-1 rounded-md bg-amber-100/90 border border-amber-300 text-[9px] font-bold text-amber-900 leading-tight">
                                {isOwnerAdmin
                                  ? 'Master HPP & Harga Jual (+%Markup) akan diperbarui saat posting'
                                  : 'Usulan ubah HPP — perlu verifikasi APJ/Owner'}
                              </div>
                              {mobileAnomalies.map((an, aIdx) => (
                                <div
                                  key={aIdx}
                                  className={`px-2 py-1 rounded-md text-[9px] font-bold leading-tight flex items-start gap-1 ${
                                    an.severity === 'error'
                                      ? 'bg-rose-100 border border-rose-300 text-rose-800'
                                      : 'bg-orange-100 border border-orange-300 text-orange-900'
                                  }`}
                                >
                                  <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                                  <span>{an.message}</span>
                                </div>
                              ))}
                            </div>
                          );
                        })()}
                      </div>

                      {/* Multi-Batch & ED Per-Batch Cards */}
                      <div className="space-y-2">
                        {med.batchEntries.map((batch, bIdx) => {
                          const isBatchCounted = batch.physicalStock !== '';
                          const batchExpTime = batch.expDate ? new Date(batch.expDate).getTime() : NaN;
                          const isBatchExpired = !isNaN(batchExpTime) && batchExpTime < Date.now();
                          const isBatchNearExp =
                            !isNaN(batchExpTime) &&
                            !isBatchExpired &&
                            batchExpTime <= Date.now() + 90 * 86400000;

                          return (
                            <div
                              key={batch.id}
                              className="p-2.5 bg-slate-50 rounded-xl border border-slate-200 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-1 flex-wrap">
                                  <span className="text-[10px] font-extrabold text-slate-700 uppercase">
                                    {med.batchEntries.length > 1 ? `Batch #${bIdx + 1}` : 'Batch Utama'}{' '}
                                    <span className="font-mono text-slate-500 font-normal">
                                      (Sis: {batch.systemStock} {med.unit})
                                    </span>
                                  </span>
                                  {isBatchExpired && (
                                    <span className="text-[9px] font-bold bg-rose-100 text-rose-800 px-1 py-0.2 rounded border border-rose-200">
                                      EXPIRED
                                    </span>
                                  )}
                                  {isBatchNearExp && (
                                    <span className="text-[9px] font-bold bg-amber-100 text-amber-800 px-1 py-0.2 rounded border border-amber-200">
                                      ED Dekat
                                    </span>
                                  )}
                                  {isBatchCounted && batch.postCountDelta !== 0 && (
                                    <span className="font-mono text-[9px] bg-emerald-100 text-emerald-800 px-1 py-0.2 rounded">
                                      Saat hitung: {batch.systemStockAtCount} · Efektif: {batch.effectivePhysical}
                                    </span>
                                  )}
                                </div>
                                {med.batchEntries.length > 1 && (
                                  <button
                                    type="button"
                                    disabled={isInputDisabled}
                                    onClick={() => handleRemoveBatchRow(med.id, batch.id)}
                                    className="text-rose-500 hover:text-rose-700 disabled:opacity-40 p-1 rounded"
                                    title="Hapus baris batch"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>

                              {/* Editable Batch No & ED */}
                              <div className="grid grid-cols-2 gap-1.5">
                                <div>
                                  <label className="text-[9px] font-bold text-slate-500 block mb-0.5">
                                    No. Batch
                                  </label>
                                  <input
                                    type="text"
                                    disabled={isInputDisabled}
                                    placeholder="No. Batch..."
                                    value={batch.batchNo}
                                    onFocus={() => setFocusedMedicineId(med.id)}
                                    onBlur={() =>
                                      setFocusedMedicineId((prev) => (prev === med.id ? null : prev))
                                    }
                                    onChange={(e) =>
                                      handleBatchFieldChange(med.id, batch.id, 'batchNo', e.target.value)
                                    }
                                    className="w-full px-2 py-1.5 bg-white disabled:bg-slate-100 disabled:text-slate-400 border border-slate-300 rounded-lg font-mono font-bold text-[11px] text-slate-800 outline-none focus:ring-1 focus:ring-sky-500"
                                  />
                                </div>
                                <div>
                                  <label className="text-[9px] font-bold text-slate-500 flex items-center gap-1 mb-0.5">
                                    <Calendar className="w-2.5 h-2.5 text-slate-400" />
                                    <span>Expired Date</span>
                                  </label>
                                  <input
                                    type="date"
                                    disabled={isInputDisabled}
                                    value={batch.expDate}
                                    onFocus={() => setFocusedMedicineId(med.id)}
                                    onBlur={() =>
                                      setFocusedMedicineId((prev) => (prev === med.id ? null : prev))
                                    }
                                    onChange={(e) =>
                                      handleBatchFieldChange(med.id, batch.id, 'expDate', e.target.value)
                                    }
                                    className="w-full px-2 py-1.5 bg-white disabled:bg-slate-100 disabled:text-slate-400 border border-slate-300 rounded-lg font-mono font-bold text-[11px] text-slate-800 outline-none focus:ring-1 focus:ring-sky-500"
                                  />
                                </div>
                              </div>

                              {/* Physical Count Input Controls for this Batch */}
                              {med.ratio > 1 ? (
                                <div className="space-y-1">
                                  <div className="grid grid-cols-2 gap-1.5">
                                    <div>
                                      <label className="text-[9px] font-bold text-slate-600 block mb-0.5">
                                        {med.satuanBesar} (Utuh)
                                      </label>
                                      <input
                                        type="number"
                                        min="0"
                                        step="1"
                                        disabled={isInputDisabled}
                                        onFocus={() => setFocusedMedicineId(med.id)}
                                        onBlur={() =>
                                          setFocusedMedicineId((prev) => (prev === med.id ? null : prev))
                                        }
                                        placeholder={Math.floor(batch.systemStock / med.ratio).toString()}
                                        value={batch.physicalBesar ?? ''}
                                        onChange={(e) =>
                                          handleBatchDualCountChange(
                                            med.id,
                                            batch.id,
                                            e.target.value,
                                            batch.physicalKecil ?? '',
                                            med.ratio
                                          )
                                        }
                                        className="w-full p-1.5 bg-white disabled:bg-slate-100 disabled:text-slate-400 border border-slate-300 rounded-lg font-mono font-extrabold text-xs text-slate-900 outline-none focus:ring-2 focus:ring-emerald-500 text-center"
                                      />
                                    </div>
                                    <div>
                                      <label className="text-[9px] font-bold text-slate-600 block mb-0.5">
                                        {med.satuanKecil} (Eceran)
                                      </label>
                                      <input
                                        type="number"
                                        min="0"
                                        step="1"
                                        disabled={isInputDisabled}
                                        onFocus={() => setFocusedMedicineId(med.id)}
                                        onBlur={() =>
                                          setFocusedMedicineId((prev) => (prev === med.id ? null : prev))
                                        }
                                        placeholder={(batch.systemStock % med.ratio).toString()}
                                        value={batch.physicalKecil ?? ''}
                                        onChange={(e) =>
                                          handleBatchDualCountChange(
                                            med.id,
                                            batch.id,
                                            batch.physicalBesar ?? '',
                                            e.target.value,
                                            med.ratio
                                          )
                                        }
                                        className="w-full p-1.5 bg-white disabled:bg-slate-100 disabled:text-slate-400 border border-slate-300 rounded-lg font-mono font-extrabold text-xs text-slate-900 outline-none focus:ring-2 focus:ring-emerald-500 text-center"
                                      />
                                    </div>
                                  </div>
                                  <div className="text-[9px] text-slate-500 font-mono text-center">
                                    1 {med.satuanBesar} = {med.ratio} {med.satuanKecil}
                                    {isBatchCounted && ` ➔ ${batch.effectivePhysical} ${med.unit}`}
                                  </div>
                                </div>
                              ) : (
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    disabled={isInputDisabled}
                                    onFocus={() => setFocusedMedicineId(med.id)}
                                    onBlur={() =>
                                      setFocusedMedicineId((prev) => (prev === med.id ? null : prev))
                                    }
                                    placeholder={`Fisik (${batch.systemStock})...`}
                                    value={batch.physicalStock}
                                    onChange={(e) =>
                                      handleBatchCountChange(med.id, batch.id, e.target.value)
                                    }
                                    className="flex-1 p-1.5 bg-white disabled:bg-slate-100 disabled:text-slate-400 border border-slate-300 rounded-lg font-mono font-extrabold text-xs text-slate-900 outline-none focus:ring-2 focus:ring-emerald-500"
                                  />
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={isInputDisabled}
                                      onClick={() =>
                                        handleBatchStepCount(med.id, batch.id, -1, batch.systemStock)
                                      }
                                      className="w-7 h-7 flex items-center justify-center bg-slate-200 hover:bg-slate-300 disabled:opacity-40 text-slate-800 rounded-lg font-bold transition"
                                    >
                                      -1
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isInputDisabled}
                                      onClick={() =>
                                        handleBatchStepCount(med.id, batch.id, 1, batch.systemStock)
                                      }
                                      className="w-7 h-7 flex items-center justify-center bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white rounded-lg font-bold transition"
                                    >
                                      +1
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isInputDisabled}
                                      onClick={() =>
                                        handleBatchStepCount(med.id, batch.id, 5, batch.systemStock)
                                      }
                                      className="px-2 h-7 flex items-center justify-center bg-sky-600 hover:bg-sky-700 disabled:opacity-40 text-white rounded-lg font-bold text-[10px] transition"
                                    >
                                      +5
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}

                        {/* Action Shortcuts: + Batch / ED, Match with system, Reset */}
                        <div className="flex items-center justify-between text-[10px] pt-0.5 flex-wrap gap-2">
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              disabled={isInputDisabled}
                              onClick={() => handleAddBatchRow(med.id)}
                              className="flex items-center gap-1 text-sky-700 bg-sky-50 border border-sky-200 px-2 py-0.5 rounded-md font-bold hover:bg-sky-100 disabled:opacity-40"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Batch / ED</span>
                            </button>
                            <button
                              type="button"
                              disabled={isInputDisabled}
                              onClick={() => handleMatchWithSystem(med)}
                              className="flex items-center gap-1 text-emerald-700 font-bold hover:underline disabled:opacity-40"
                            >
                              <CheckCheck className="w-3 h-3" />
                              <span>Sesuai ({med.systemStock})</span>
                            </button>
                          </div>

                          {isCounted && !isInputDisabled && (
                            <button
                              type="button"
                              onClick={() => handleResetCount(med.id)}
                              className="flex items-center gap-1 text-slate-400 hover:text-rose-600 font-medium"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Reset</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              {totalOpnamePages > 1 && (
                <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl p-2 shadow-xs">
                  <button
                    type="button"
                    disabled={safeOpnamePage <= 1}
                    onClick={() => setOpnamePage((p) => Math.max(1, p - 1))}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-xs font-bold text-slate-700 flex items-center gap-1"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Prev</span>
                  </button>
                  <span className="font-mono text-[11px] font-bold text-slate-700">
                    Hal {safeOpnamePage} / {totalOpnamePages}
                  </span>
                  <button
                    type="button"
                    disabled={safeOpnamePage >= totalOpnamePages}
                    onClick={() => setOpnamePage((p) => Math.min(totalOpnamePages, p + 1))}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-xs font-bold text-white flex items-center gap-1"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>

            {/* Bottom Fixed Action Bar for Mobile Posting / Start Session */}
            <div className="fixed bottom-0 left-0 right-0 max-w-md mx-auto p-3 bg-white border-t border-slate-200 shadow-xl flex items-center justify-between gap-3 z-30">
              <div className="font-mono text-[11px]">
                <div className="text-[10px] text-slate-500 font-sans flex items-center gap-1.5">
                  <span>Kuota Sesi:</span>
                  {effectiveSessionStatus === 'ACTIVE' && (
                    <span
                      className={`font-mono font-black ${
                        remainingMs <= 120000 ? 'text-rose-600' : 'text-emerald-700'
                      }`}
                    >
                      {formatCountdownMMSS(remainingMs)}
                    </span>
                  )}
                </div>
                <strong className="text-slate-900 text-xs">
                  {sessionItemCount} / {OPNAME_MAX_ITEMS_PER_SESSION} Item
                </strong>
                {opnameMetrics.diffCount > 0 && (
                  <span className="text-rose-600 text-[10px] font-bold block">
                    Selisih: {opnameMetrics.diffCount} item
                  </span>
                )}
              </div>

              {effectiveSessionStatus === 'IDLE' ? (
                <button
                  type="button"
                  onClick={handleStartOpnameSession}
                  className="py-2.5 px-4 rounded-xl font-extrabold text-xs flex items-center gap-2 shadow-md transition bg-gradient-to-r from-emerald-600 to-teal-700 text-white hover:from-emerald-700 hover:to-teal-800"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Mulai Opname</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowPostingConfirmModal(true)}
                  disabled={opnameMetrics.readyToApplyCount === 0}
                  className={`py-2.5 px-4 rounded-xl font-extrabold text-xs flex items-center gap-2 shadow-md transition ${
                    opnameMetrics.readyToApplyCount > 0
                      ? isOwnerAdmin
                        ? 'bg-gradient-to-r from-emerald-600 to-teal-700 text-white hover:from-emerald-700 hover:to-teal-800'
                        : 'bg-gradient-to-r from-amber-600 to-orange-600 text-white hover:from-amber-700 hover:to-orange-700'
                      : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  <Save className="w-4 h-4" />
                  <span>{isOwnerAdmin ? 'Posting Hasil Opname' : 'Ajukan Verifikasi APJ'}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* ================= TAB 2: CEK STOK OBAT ================= */}
        {mobileTab === 'cekstok' && mobileAttendanceGate.canAccessMobileCekStok && (
          <div className="space-y-3">
            {mobileScanBanner && (
              <div
                className={`p-2.5 rounded-xl text-[11px] font-bold flex items-center justify-between gap-2 border ${
                  mobileScanBanner.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <span className="truncate">{mobileScanBanner.text}</span>
                <button
                  type="button"
                  onClick={() => setMobileScanBanner(null)}
                  className="shrink-0 p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="flex gap-1.5 items-center">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                <input
                  type="text"
                  placeholder="Cari obat / scan barcode..."
                  value={stockSearch}
                  onChange={(e) => setStockSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && stockSearch.trim()) {
                      e.preventDefault();
                      handleMobileBarcodeScan(stockSearch, 'cekstok');
                    }
                  }}
                  className="w-full pl-9 pr-7 py-2.5 border rounded-xl bg-white font-semibold outline-none"
                />
                {stockSearch && (
                  <button
                    type="button"
                    onClick={() => setStockSearch('')}
                    aria-label="Hapus pencarian stok"
                    className="absolute right-2 top-2.5 text-slate-400 hover:text-slate-600 p-0.5"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setScannerTargetTab('cekstok')}
                className="px-3 py-2.5 bg-sky-600 hover:bg-sky-700 text-white rounded-xl font-extrabold text-[11px] flex items-center gap-1.5 shadow-xs shrink-0 transition active:scale-95"
                title="Scan Barcode Obat dengan Kamera"
              >
                <Camera className="w-4 h-4" />
                <span>Scan</span>
              </button>
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-600 px-1">
              <span>
                Menampilkan <strong className="font-mono text-slate-900">{paginatedMeds.length}</strong> dari{' '}
                <strong className="font-mono text-slate-900">{filteredMeds.length}</strong> obat
              </span>
              {totalStockPages > 1 && (
                <span className="font-mono font-bold text-slate-700">
                  Hal {safeStockPage}/{totalStockPages}
                </span>
              )}
            </div>

            <div className="space-y-2 max-h-[500px] overflow-y-auto custom-scrollbar">
              {paginatedMeds.map((m) => (
                <div key={m.id} className="mobile-card-cv p-3 bg-white rounded-2xl border border-slate-200 shadow-xs space-y-1">
                  <div className="flex justify-between items-start gap-2">
                    <div className="min-w-0">
                      <strong className="text-slate-900 block">{m.name}</strong>
                      {m.barcode && (
                        <span className="text-[10px] font-mono text-slate-400 flex items-center gap-1">
                          <ScanBarcode className="w-3 h-3" />
                          {m.barcode}
                        </span>
                      )}
                    </div>
                    <span
                      className={`font-black font-mono px-2 py-0.5 rounded-full text-[10px] shrink-0 ${
                        m.stock <= m.minStock ? 'bg-rose-100 text-rose-800' : 'bg-emerald-50 text-emerald-800'
                      }`}
                    >
                      {m.stock} {m.unit}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Lokasi: <span className="font-bold text-slate-700">{m.rack}</span> · Batch: {m.batchNo}
                  </div>
                  <div className="flex justify-between items-center pt-1 border-t text-[11px] font-mono">
                    <span className="text-slate-500">Jual Reguler:</span>
                    <strong className="text-sky-800">Rp {m.sellPrice.toLocaleString('id-ID')}</strong>
                  </div>
                </div>
              ))}
            </div>
            {totalStockPages > 1 && (
              <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl p-2 shadow-xs">
                <button
                  type="button"
                  disabled={safeStockPage <= 1}
                  onClick={() => setStockPage((p) => Math.max(1, p - 1))}
                  className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-xs font-bold text-slate-700 flex items-center gap-1"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Prev</span>
                </button>
                <span className="font-mono text-[11px] font-bold text-slate-700">
                  Hal {safeStockPage} / {totalStockPages}
                </span>
                <button
                  type="button"
                  disabled={safeStockPage >= totalStockPages}
                  onClick={() => setStockPage((p) => Math.min(totalStockPages, p + 1))}
                  className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-xs font-bold text-white flex items-center gap-1"
                >
                  <span>Next</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* ================= TAB 3: PANGGIL ANTREAN ================= */}
        {mobileTab === 'antrean' && mobileAttendanceGate.canAccessMobileAntrean && (
          <div className="text-center space-y-6 py-6">
            <div className="p-6 bg-slate-900 text-white rounded-3xl space-y-2">
              <span className="text-[10px] uppercase text-slate-400 font-bold">Antrean Sekarang</span>
              <div className="text-6xl font-black font-mono text-amber-400">
                {currentQueuePatient ? currentQueuePatient.nomor : '---'}
              </div>
              <div className="text-base font-bold text-white">
                {currentQueuePatient ? currentQueuePatient.name : 'Antrean Kosong'}
              </div>
            </div>

            <button
              onClick={() => {
                if (currentQueuePatient) {
                  announceQueueVoice(currentQueuePatient.nomor, currentQueuePatient.name, 'Ruang Periksa');
                }
              }}
              disabled={!currentQueuePatient}
              className="w-full py-4 bg-sky-600 hover:bg-sky-700 text-white font-extrabold rounded-2xl shadow-lg transition text-xs uppercase tracking-wider flex items-center justify-center gap-2"
            >
              <Volume2 className="w-5 h-5" />
              <span>Panggil Suara dari HP</span>
            </button>

            <div className="text-left bg-white p-4 rounded-2xl border space-y-2 text-xs">
              <span className="font-bold text-slate-700 uppercase text-[10px]">Daftar Antrean Hari Ini:</span>
              <div className="space-y-1.5">
                {queue.slice(0, 5).map((q) => (
                  <div key={q.nomor} className="flex justify-between p-2 bg-slate-50 rounded-xl">
                    <span className="font-mono font-bold text-sky-800">{q.nomor} — {q.name}</span>
                    <span className="text-[10px] font-bold text-slate-500">{q.status}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ================= TAB 4: ABSENSI, CUTI & LEMBUR MINGGU ================= */}
        {mobileTab === 'absensi' && resolvedMobileStaff && (
          <div className="space-y-3">
            {/* Notice */}
            {mobileAttendanceNotice && (
              <div
                className={`p-3 rounded-2xl text-[11px] font-bold flex items-center justify-between gap-2 border ${
                  mobileAttendanceNoticeType === 'error'
                    ? 'bg-rose-50 border-rose-300 text-rose-800'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                <span>{mobileAttendanceNotice}</span>
                <button type="button" onClick={() => setMobileAttendanceNotice(null)}>
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Policy Card */}
            <div
              className={`p-3 rounded-2xl border text-[11px] flex items-start gap-2.5 ${
                isTodaySundayMobile
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-sky-50 border-sky-200 text-sky-900'
              }`}
            >
              <Flame className={`w-4 h-4 shrink-0 mt-0.5 ${isTodaySundayMobile ? 'text-amber-600' : 'text-sky-600'}`} />
              <div>
                <p className="font-extrabold">
                  {todayDayNameMobile}, {formatIsoToIdDate(todayIsoMobile)} •{' '}
                  {isTodaySundayMobile ? 'Lembur Hari Minggu Aktif' : 'Hari Kerja Reguler (Non-Lembur)'}
                </p>
                <p className="text-[10px] opacity-85 mt-0.5 leading-relaxed">
                  {isTodaySundayMobile
                    ? 'Check-out melewati akhir shift atau hadir di luar jadwal hari Minggu otomatis tercatat sebagai Lembur Minggu.'
                    : 'Status dan perhitungan lembur hanya berlaku pada hari Minggu. Senin–Sabtu dicatat sebagai Hadir atau Cuti.'}
                </p>
              </div>
            </div>

            {/* Staff Selector (APJ / Owner can switch staff; regular staff locked to own account) */}
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 space-y-2.5 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase text-slate-400">Petugas Aktif</span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                  {resolvedMobileStaff.role}
                </span>
              </div>

              {isOwnerAdmin && staffList.length > 1 ? (
                <select
                  value={resolvedMobileStaff.id}
                  onChange={(e) => setMobileAttendanceStaffId(e.target.value)}
                  className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-teal-500"
                >
                  {staffList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.role})
                    </option>
                  ))}
                </select>
              ) : (
                <div className="text-sm font-black text-slate-900">{resolvedMobileStaff.name}</div>
              )}

              {/* Matched Shift Info */}
              <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between text-[11px]">
                <div className="flex items-center gap-1.5 text-slate-600">
                  <Clock className="w-3.5 h-3.5 text-teal-600" />
                  <span>Shift Hari Ini:</span>
                </div>
                {todayMatchedShiftMobile ? (
                  <span className="font-mono font-bold text-teal-800">
                    {todayMatchedShiftMobile.startTime}–{todayMatchedShiftMobile.endTime} ({todayMatchedShiftMobile.serviceUnit})
                  </span>
                ) : (
                  <span className="font-bold text-amber-700">
                    {isTodaySundayMobile ? 'Di Luar Jadwal (Lembur Minggu)' : 'Tidak Ada Shift Terjadwal'}
                  </span>
                )}
              </div>

              {/* Quick Check-In / Check-Out Action */}
              <div className="pt-1">
                {!todayStaffRecordMobile ? (
                  <button
                    type="button"
                    onClick={handleMobileCheckIn}
                    disabled={isVerifyingMobileLocation}
                    className="w-full py-3 bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white font-extrabold rounded-xl shadow-md flex items-center justify-center gap-2 text-xs transition active:scale-95"
                  >
                    {isVerifyingMobileLocation ? (
                      <MapPin className="w-4 h-4 animate-pulse" />
                    ) : (
                      <LogIn className="w-4 h-4" />
                    )}
                    <span>
                      {isVerifyingMobileLocation
                        ? 'Memverifikasi Lokasi GPS...'
                        : `Check-In Sekarang (${getCurrentTimeHHMM()} WIB • GPS ≤ 50m)`}
                    </span>
                  </button>
                ) : todayStaffRecordMobile.status === 'Cuti' ? (
                  <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl text-center text-indigo-800 font-bold text-[11px]">
                    Status Hari Ini: Cuti ({todayStaffRecordMobile.approvalStatus})
                  </div>
                ) : !isAttendanceRecordCheckedOutNow(todayStaffRecordMobile, new Date(mobileClockTick)) ? (() => {
                  const mobileCheckOutAvailability = evaluateCheckOutAvailability({
                    record: todayStaffRecordMobile,
                    schedules,
                    now: new Date(mobileClockTick)
                  });
                  return (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] px-2.5 py-1.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 font-bold">
                        <span>
                          {todayStaffRecordMobile.checkOutTime
                            ? `Aktif: ${todayStaffRecordMobile.checkInTime} – ${todayStaffRecordMobile.checkOutTime} WIB`
                            : `Masuk: ${todayStaffRecordMobile.checkInTime} WIB`}
                        </span>
                        <span>{todayStaffRecordMobile.status}</span>
                      </div>
                      {!todayStaffRecordMobile.checkOutTime ? (
                        <>
                          <button
                            type="button"
                            onClick={handleMobileCheckOut}
                            disabled={!mobileCheckOutAvailability.canCheckOut}
                            title={
                              mobileCheckOutAvailability.canCheckOut
                                ? 'Check-Out Sekarang'
                                : mobileCheckOutAvailability.reason
                            }
                            className={`w-full py-3 font-extrabold rounded-xl flex items-center justify-center gap-2 text-xs transition ${
                              mobileCheckOutAvailability.canCheckOut
                                ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-md active:scale-95 cursor-pointer'
                                : 'bg-slate-200 text-slate-500 border border-slate-300 cursor-not-allowed'
                            }`}
                          >
                            <LogOut className="w-4 h-4" />
                            <span>
                              {mobileCheckOutAvailability.canCheckOut
                                ? `Check-Out Sekarang (${mobileCheckOutAvailability.currentWibHHMM} WIB)`
                                : `Check-Out Aktif Pkl ${mobileCheckOutAvailability.scheduledEndTime || '--:--'} WIB`}
                            </span>
                          </button>
                          {mobileCheckOutAvailability.isLockedBeforeShiftEnd && (
                            <p className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 leading-snug">
                              Check-Out dikunci selama jam jadwal shift. Aktif tepat pukul{' '}
                              <strong>{mobileCheckOutAvailability.scheduledEndTime} WIB</strong> dan diperpanjang maksimal 1 jam hingga{' '}
                              <strong>{mobileCheckOutAvailability.autoCheckOutDeadlineHHMM || '--:--'} WIB</strong> (otomatis check-out jika belum check-out).
                            </p>
                          )}
                          {mobileCheckOutAvailability.canCheckOut &&
                            mobileCheckOutAvailability.hasShiftEnd &&
                            mobileCheckOutAvailability.autoCheckOutDeadlineHHMM && (
                              <p className="text-[10px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-1.5 leading-snug">
                                Check-Out diperpanjang maksimal 1 jam dari jadwal shift hingga pkl{' '}
                                <strong>{mobileCheckOutAvailability.autoCheckOutDeadlineHHMM} WIB</strong>. Jika belum check-out, sistem akan otomatis check-out.
                              </p>
                            )}
                        </>
                      ) : (
                        <p className="text-[10px] font-semibold text-emerald-800 bg-emerald-50/70 border border-emerald-200 rounded-lg px-2.5 py-1.5 leading-snug">
                          Sesi <strong>{todayStaffRecordMobile.status}</strong> aktif bertugas hingga pukul{' '}
                          <strong>{todayStaffRecordMobile.checkOutTime} WIB</strong>.
                        </p>
                      )}
                    </div>
                  );
                })() : (
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl space-y-1 text-[11px] text-emerald-900">
                    <div className="flex items-center justify-between font-extrabold">
                      <span>Absensi Hari Ini Selesai</span>
                      <span className="font-mono">
                        {todayStaffRecordMobile.checkInTime} – {todayStaffRecordMobile.checkOutTime}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px]">
                      <span>Durasi Kerja: {formatMinutesDuration(todayStaffRecordMobile.workDurationMinutes)}</span>
                      {todayStaffRecordMobile.isSunday && todayStaffRecordMobile.overtimeMinutes > 0 && (
                        <span className="font-bold text-amber-700">
                          Lembur: +{formatMinutesDuration(todayStaffRecordMobile.overtimeMinutes)}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Quick Buttons for Cuti & Sunday Overtime */}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setMobileRequestMode(mobileRequestMode === 'cuti' ? 'none' : 'cuti');
                    setMobileReqDate(todayIsoMobile);
                  }}
                  className={`py-2 px-2.5 rounded-xl font-bold text-[11px] border flex items-center justify-center gap-1.5 transition ${
                    mobileRequestMode === 'cuti'
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                  }`}
                >
                  <CalendarOff className="w-3.5 h-3.5" />
                  <span>Ajukan Cuti</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMobileRequestMode(mobileRequestMode === 'lembur' ? 'none' : 'lembur');
                    // Default to today if Sunday, else next Sunday
                    if (isSundayDate(todayIsoMobile)) {
                      setMobileReqDate(todayIsoMobile);
                    } else {
                      const d = new Date();
                      const daysUntilSun = (7 - d.getDay()) % 7 || 7;
                      d.setDate(d.getDate() + daysUntilSun);
                      setMobileReqDate(getTodayIsoLocal(d));
                    }
                  }}
                  className={`py-2 px-2.5 rounded-xl font-bold text-[11px] border flex items-center justify-center gap-1.5 transition ${
                    mobileRequestMode === 'lembur'
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5" />
                  <span>Lembur Minggu</span>
                </button>
              </div>
            </div>

            {/* Collapsible Request Form (Cuti / Lembur Minggu) */}
            {mobileRequestMode !== 'none' && (
              <form
                onSubmit={handleSubmitMobileRequest}
                className="bg-white p-3.5 rounded-2xl border border-slate-200 space-y-2.5 shadow-sm"
              >
                <div className="flex items-center justify-between border-b pb-2">
                  <span className="font-extrabold text-slate-800 text-xs">
                    {mobileRequestMode === 'cuti' ? 'Form Pengajuan Cuti' : 'Form Lembur Khusus Hari Minggu'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setMobileRequestMode('none')}
                    className="text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-1">
                    Tanggal ({getScheduleDayFromIso(mobileReqDate)})
                  </label>
                  <input
                    type="date"
                    required
                    value={mobileReqDate}
                    onChange={(e) => setMobileReqDate(e.target.value)}
                    className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold"
                  />
                  {mobileRequestMode === 'lembur' && !isSundayDate(mobileReqDate) && (
                    <p className="text-[10px] text-rose-600 font-bold mt-1">
                      Tanggal terpilih bukan hari Minggu. Lembur hanya diizinkan pada hari Minggu.
                    </p>
                  )}
                </div>

                {mobileRequestMode === 'lembur' && (
                  <>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">Kategori Lembur Minggu</label>
                      <select
                        value={mobileReqOvertimeType}
                        onChange={(e) => setMobileReqOvertimeType(e.target.value as SundayOvertimeType)}
                        className="w-full p-2 bg-amber-50 border border-amber-300 rounded-xl text-xs font-bold text-amber-900"
                      >
                        <option value="Lembur Terencana">Lembur Terencana</option>
                        <option value="Lembur di Luar Jadwal">Lembur di Luar Jadwal</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">Jam Mulai</label>
                        <input
                          type="time"
                          required
                          value={mobileReqStart}
                          onChange={(e) => setMobileReqStart(e.target.value)}
                          className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">Jam Selesai</label>
                        <input
                          type="time"
                          required
                          value={mobileReqEnd}
                          onChange={(e) => setMobileReqEnd(e.target.value)}
                          className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono font-bold"
                        />
                      </div>
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-1">
                    {mobileRequestMode === 'cuti' ? 'Alasan Cuti / Izin' : 'Keterangan Tugas Lembur'}
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={
                      mobileRequestMode === 'cuti'
                        ? 'Contoh: Cuti tahunan / urusan keluarga'
                        : 'Contoh: Stok opname / piket pelayanan Minggu'
                    }
                    value={mobileReqReason}
                    onChange={(e) => setMobileReqReason(e.target.value)}
                    className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs"
                  />
                </div>

                <button
                  type="submit"
                  disabled={mobileRequestMode === 'lembur' && !isSundayDate(mobileReqDate)}
                  className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-extrabold rounded-xl text-xs transition"
                >
                  Simpan & Kirim {isOwnerAdmin ? '(Langsung Disetujui)' : 'ke APJ / Owner'}
                </button>
              </form>
            )}

            {/* Recent Mobile Attendance History */}
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-extrabold uppercase text-slate-500">Riwayat Absensi Terakhir</span>
                <span className="text-[10px] font-bold text-slate-400">{recentStaffRecordsMobile.length} catatan</span>
              </div>

              {recentStaffRecordsMobile.length === 0 ? (
                <p className="text-center py-4 text-[11px] text-slate-400">
                  Belum ada riwayat kehadiran tercatat.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {recentStaffRecordsMobile.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-slate-800 text-[11px]">
                            {rec.dayName}, {formatIsoToIdDate(rec.date)}
                          </span>
                          <span
                            className={`text-[9px] font-black px-1.5 py-0.5 rounded-md ${
                              rec.status === 'Lembur'
                                ? 'bg-amber-100 text-amber-800'
                                : rec.status === 'Cuti'
                                ? 'bg-indigo-100 text-indigo-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {rec.status}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5 truncate">
                          {rec.status === 'Cuti'
                            ? rec.leaveReason || 'Cuti / Izin'
                            : `${rec.checkInTime || '--:--'} – ${rec.checkOutTime || 'Aktif'}${
                                rec.isSunday && rec.overtimeMinutes > 0
                                  ? ` • ${rec.overtimeType} (+${formatMinutesDuration(rec.overtimeMinutes)})`
                                  : ''
                              }`}
                        </div>
                      </div>
                      <span
                        className={`text-[9px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                          rec.approvalStatus === 'Disetujui'
                            ? 'bg-emerald-100 text-emerald-700'
                            : rec.approvalStatus === 'Ditolak'
                            ? 'bg-rose-100 text-rose-700'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {rec.approvalStatus === 'Menunggu Persetujuan' ? 'Menunggu' : rec.approvalStatus}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Confirmation Modal for Posting Stock Opname */}
      {showPostingConfirmModal && (
        <div className="absolute inset-0 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl max-w-sm w-full p-4.5 space-y-3.5 shadow-2xl animate-fade-in border border-slate-200">
            <div className={`flex items-center gap-2.5 font-extrabold text-sm border-b pb-2 ${isOwnerAdmin ? 'text-emerald-800' : 'text-amber-800'}`}>
              <ClipboardCheck className={`w-5 h-5 ${isOwnerAdmin ? 'text-emerald-600' : 'text-amber-600'}`} />
              <span>
                {isOwnerAdmin
                  ? 'Konfirmasi Posting Stok Opname'
                  : 'Konfirmasi Ajuan Verifikasi APJ/Owner'}
              </span>
            </div>

            <div className="p-2.5 rounded-2xl bg-indigo-50 border border-indigo-200 space-y-1">
              <label
                htmlFor="mobile-confirm-jenis-opname"
                className="block text-[10px] font-black uppercase text-indigo-900"
              >
                Jenis Stok Opname
              </label>
              <select
                id="mobile-confirm-jenis-opname"
                value={opnameKind}
                onChange={(e) => setOpnameKind(e.target.value as StockOpnameKind)}
                className="w-full px-2.5 py-1.5 border border-indigo-300 rounded-xl text-xs font-extrabold bg-white text-indigo-950 outline-none"
              >
                <option value="STOK_AWAL">Stok Awal</option>
                <option value="PENYESUAIAN_STOK">Penyesuaian Stok</option>
              </select>
            </div>

            <p className="text-slate-600 text-[11px] leading-relaxed">
              {isOwnerAdmin ? (
                <>
                  Anda akan memposting{' '}
                  <strong className="text-indigo-800">
                    {opnameKind === 'STOK_AWAL' ? 'Stok Awal' : 'Penyesuaian Stok'}
                  </strong>{' '}
                  untuk <strong className="text-slate-900">{opnameMetrics.readyToApplyCount} item obat</strong> atas nama{' '}
                  <strong className="text-slate-900">{activeOfficerName}</strong> (mulai{' '}
                  <span className="font-mono font-bold">{formatDeviceTimeHMS(rawOfficerSession.startedAtIso)} WIB</span>).
                  {opnameKind === 'STOK_AWAL'
                    ? ' Sistem akan memperbarui Stok Awal (beserta waktu update terakhir) & Stok Saat Ini (real-time) pada Master Obat.'
                    : ' Sistem akan memperbarui Stok Saat Ini (real-time) pada Master Obat tanpa mengubah kolom Stok Awal.'}
                </>
              ) : (
                <>
                  Anda akan mengajukan{' '}
                  <strong className="text-indigo-800">
                    {opnameKind === 'STOK_AWAL' ? 'Stok Awal' : 'Penyesuaian Stok'}
                  </strong>{' '}
                  untuk <strong className="text-slate-900">{opnameMetrics.readyToApplyCount} item obat</strong> ke{' '}
                  <strong className="text-amber-800">Antrean Verifikasi APJ / Owner</strong>. Stok Master, HPP &amp; Laporan Keuangan belum berubah sampai APJ/Owner menyetujui (penjualan &amp; pembelian tetap tersinkron otomatis).
                </>
              )}
            </p>

            {opnameMetrics.postCountAdjustedCount > 0 && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-2xl text-[10px] text-emerald-900 font-medium">
                <strong className="text-emerald-800">Auto-Sinkron POS Live:</strong>{' '}
                {opnameMetrics.postCountAdjustedCount} item mengalami transaksi kasir pasca-hitung (
                {opnameMetrics.postCountNetDeltaTotal > 0 ? '+' : ''}
                {opnameMetrics.postCountNetDeltaTotal} unit) dan sudah disinkronkan otomatis pada stok final.
              </div>
            )}

            <div className="p-3 bg-slate-50 rounded-2xl border space-y-1 font-mono text-[11px]">
              <div className="flex justify-between">
                <span className="text-slate-500">Kuota Sesi Terpakai:</span>
                <strong className="text-slate-800">
                  {sessionItemCount} / {OPNAME_MAX_ITEMS_PER_SESSION} item
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Item Cocok:</span>
                <strong className="text-emerald-700">{opnameMetrics.matchCount} item</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Item Selisih Kurang:</span>
                <strong className="text-rose-700">{opnameMetrics.deficitCount} item</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Item Selisih Lebih:</span>
                <strong className="text-blue-700">{opnameMetrics.surplusCount} item</strong>
              </div>
              {opnameMetrics.hppModifiedCount > 0 && (
                <div className="flex justify-between">
                  <span className="text-amber-700">Pembaruan HPP &amp; Harga Jual:</span>
                  <strong className="text-amber-800">{opnameMetrics.hppModifiedCount} item</strong>
                </div>
              )}
              <div className="flex justify-between pt-1 border-t text-xs">
                <span className="text-slate-600 font-bold">Nilai Selisih (HPP):</span>
                <strong className={opnameMetrics.totalDiffHpp < 0 ? 'text-rose-700' : opnameMetrics.totalDiffHpp > 0 ? 'text-blue-700' : 'text-emerald-700'}>
                  {opnameMetrics.totalDiffHpp > 0 ? '+' : opnameMetrics.totalDiffHpp < 0 ? '-' : ''}Rp{' '}
                  {Math.round(Math.abs(opnameMetrics.totalDiffHpp)).toLocaleString('id-ID')}
                </strong>
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                onClick={() => setShowPostingConfirmModal(false)}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs"
              >
                Batal
              </button>
              <button
                onClick={handleExecutePostingOpname}
                className={`flex-1 py-2.5 text-white font-extrabold rounded-xl text-xs shadow-md flex items-center justify-center gap-1.5 ${
                  isOwnerAdmin
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                <Check className="w-4 h-4" />
                <span>{isOwnerAdmin ? 'Posting Sekarang' : 'Ajukan ke APJ/Owner'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Camera Barcode Scanner Modal for Mobile Opname / Cek Stok */}
      {scannerTargetTab !== null && (
        <Suspense fallback={null}>
          <CameraBarcodeScannerModal
            isOpen={true}
            onClose={() => setScannerTargetTab(null)}
            title={
              scannerTargetTab === 'opname'
                ? 'Scan Barcode Stok Opname'
                : 'Scan Barcode Cek Stok Obat'
            }
            subtitle="Arahkan kamera ke barcode kemasan obat untuk langsung mencari dan membuka data stoknya."
            scanMode="barcode"
            onScanSuccess={(code) => {
              const target = scannerTargetTab || 'opname';
              handleMobileBarcodeScan(code, target);
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
