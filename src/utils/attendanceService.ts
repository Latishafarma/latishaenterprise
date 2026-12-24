import {
  DutySchedule,
  ScheduleDay,
  Staff,
  StaffAttendanceRecord,
  AttendanceStatus,
  SundayOvertimeType,
  AttendanceApprovalStatus,
  normalizeStaffRole
} from '../types';
import {
  deleteAttendanceFromServer,
  fetchAttendanceFromServer,
  pushBulkAttendanceToServer,
  saveAttendanceToServer
} from './portalServerBridge';
import { hasLocalServerBackend } from './serverBridgeHelper';
import { demoGetItem, demoSetItem, isDemoMode } from './demoSandbox';
import { getSupabaseClient, getSupabaseConfig } from './supabaseClient';
import {
  registerPersistentDeltaSource,
  getDeltaSyncState,
  commitFullTableSnapshot,
  mergeDeltaTableRows,
  upsertCachedTableItem,
  deleteCachedTableIds
} from './supabaseSyncCache';

export const ATTENDANCE_STORAGE_KEY = 'latisha_staff_attendance';
export const ATTENDANCE_PENDING_OPS_KEY = 'latisha_staff_attendance_pending_ops';
export const ATTENDANCE_TABLE_STORAGE_KEY = 'latisha_supabase_attendance_table';
export const DEFAULT_ATTENDANCE_TABLE = 'staff_attendance';
export const ATTENDANCE_UPDATED_EVENT = 'latisha_attendance_updated';

const missingAttendanceTables = new Set<string>();
let initialAttendanceCloudSyncCompleted = false;
let inFlightAttendanceSyncPromise: Promise<{
  success: boolean;
  records: StaffAttendanceRecord[];
  needsTableSetup?: boolean;
  isDemo?: boolean;
  error?: string;
}> | null = null;
let inFlightAttendanceSyncForceFull = false;

export const hasCompletedInitialAttendanceCloudSync = (): boolean =>
  initialAttendanceCloudSyncCompleted;

export const markInitialAttendanceCloudSyncCompleted = (): void => {
  initialAttendanceCloudSyncCompleted = true;
};

const getMonotonicIsoTimestamp = (...existingIsos: Array<string | undefined | null>): string => {
  let maxMs = Date.now();
  for (const iso of existingIsos) {
    if (!iso) continue;
    const parsed = Date.parse(iso);
    if (!Number.isNaN(parsed) && parsed >= maxMs) {
      maxMs = parsed + 1000;
    }
  }
  return new Date(maxMs).toISOString();
};

export const isExplicitApjApprovalDecision = (
  rec?: Pick<StaffAttendanceRecord, 'approvalStatus' | 'approvedBy' | 'status'> | null
): boolean => {
  if (!rec) return false;
  if (rec.approvalStatus === 'Ditolak') return true;
  if (rec.approvalStatus !== 'Disetujui') return false;
  if (rec.status === 'Lembur' || rec.status === 'Cuti') return true;
  return Boolean(rec.approvedBy && rec.approvedBy !== 'Otomatis (Shift)');
};

export const mergeAttendanceRecordVersion = (
  currentRec: StaffAttendanceRecord | undefined,
  incomingRec: StaffAttendanceRecord
): StaffAttendanceRecord => {
  if (!currentRec) return incomingRec;

  const currentExplicit = isExplicitApjApprovalDecision(currentRec);
  const incomingExplicit = isExplicitApjApprovalDecision(incomingRec);

  // Explicit APJ/Owner decision ('Disetujui' non-auto-shift / 'Ditolak') MUST NEVER revert to 'Menunggu Persetujuan'
  // even when another device's clock was slightly ahead.
  if (currentExplicit && incomingRec.approvalStatus === 'Menunggu Persetujuan') {
    return {
      ...incomingRec,
      checkOutTime: incomingRec.checkOutTime || currentRec.checkOutTime,
      workDurationMinutes: Math.max(
        Number(incomingRec.workDurationMinutes || 0),
        Number(currentRec.workDurationMinutes || 0)
      ),
      overtimeMinutes: Math.max(
        Number(incomingRec.overtimeMinutes || 0),
        Number(currentRec.overtimeMinutes || 0)
      ),
      approvalStatus: currentRec.approvalStatus,
      approvedBy: currentRec.approvedBy,
      approvedAt: currentRec.approvedAt,
      updatedAt: getMonotonicIsoTimestamp(currentRec.updatedAt, incomingRec.updatedAt)
    };
  }

  if (incomingExplicit && currentRec.approvalStatus === 'Menunggu Persetujuan') {
    return incomingRec;
  }

  const currentTs = Date.parse(currentRec.updatedAt || currentRec.createdAt || '') || 0;
  const incomingTs = Date.parse(incomingRec.updatedAt || incomingRec.createdAt || '') || 0;
  if (currentExplicit && incomingExplicit) {
    const currentApprovedTs = Date.parse(currentRec.approvedAt || '') || currentTs;
    const incomingApprovedTs = Date.parse(incomingRec.approvedAt || '') || incomingTs;
    return incomingApprovedTs >= currentApprovedTs ? incomingRec : currentRec;
  }

  return incomingTs >= currentTs ? incomingRec : currentRec;
};

export const getAttendanceTableName = (): string => {
  if (typeof window === 'undefined') return DEFAULT_ATTENDANCE_TABLE;
  try {
    const saved = localStorage.getItem(ATTENDANCE_TABLE_STORAGE_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch {}
  return DEFAULT_ATTENDANCE_TABLE;
};

export const setAttendanceTableName = (tableName: string): string => {
  const clean = tableName.trim() || DEFAULT_ATTENDANCE_TABLE;
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(ATTENDANCE_TABLE_STORAGE_KEY, clean);
    } catch {}
  }
  missingAttendanceTables.delete(clean);
  return clean;
};

export const SUPABASE_ATTENDANCE_SQL_SCHEMA = `-- SKEMA RINGAN TABEL KEHADIRAN, CUTI & LEMBUR KHUSUS HARI MINGGU
-- Apotek & Klinik Latisha Farma (Terindeks pada tanggal & pegawai agar tetap cepat)
-- Jalankan di SQL Editor Dashboard Supabase Anda:

CREATE TABLE IF NOT EXISTS staff_attendance (
  id VARCHAR(100) PRIMARY KEY,
  staff_id VARCHAR(60) NOT NULL,
  staff_name VARCHAR(200) NOT NULL,
  staff_role VARCHAR(80) NOT NULL,
  attendance_date DATE NOT NULL,
  day_name VARCHAR(20) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'Hadir', -- 'Hadir' | 'Cuti' | 'Lembur'
  schedule_id VARCHAR(100),
  scheduled_start_time VARCHAR(10),
  scheduled_end_time VARCHAR(10),
  service_unit VARCHAR(100),
  check_in_time VARCHAR(10),
  check_out_time VARCHAR(10),
  work_duration_minutes INT NOT NULL DEFAULT 0,
  is_sunday BOOLEAN NOT NULL DEFAULT FALSE,
  overtime_minutes INT NOT NULL DEFAULT 0, -- Khusus hari Minggu (Senin-Sabtu selalu 0)
  overtime_type VARCHAR(40), -- 'Lembur Terencana' | 'Lembur di Luar Jadwal'
  overtime_source VARCHAR(30), -- 'auto-checkout' | 'planned-session' | 'unscheduled-session'
  leave_reason TEXT,
  approval_status VARCHAR(30) NOT NULL DEFAULT 'Disetujui', -- 'Disetujui' | 'Menunggu Persetujuan' | 'Ditolak'
  approved_by VARCHAR(200),
  approved_at TIMESTAMPTZ,
  source_mode VARCHAR(20) DEFAULT 'desktop', -- 'desktop' | 'mobile'
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_sunday_only_overtime CHECK (is_sunday = TRUE OR overtime_minutes = 0)
);

-- Index ringan untuk performa query rekap bulanan, filter tanggal & pegawai
CREATE INDEX IF NOT EXISTS idx_staff_attendance_date ON staff_attendance (attendance_date DESC);
CREATE INDEX IF NOT EXISTS idx_staff_attendance_staff ON staff_attendance (staff_id);
CREATE INDEX IF NOT EXISTS idx_staff_attendance_staff_date ON staff_attendance (staff_id, attendance_date DESC);

-- Aktifkan Realtime secara aman (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'staff_attendance'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE staff_attendance;
  END IF;
END $$;

-- Kebijakan RLS single-tenant internal Latisha Farma
ALTER TABLE staff_attendance ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_all_staff_attendance" ON staff_attendance;
CREATE POLICY "allow_all_staff_attendance"
  ON staff_attendance
  FOR ALL
  USING (true)
  WITH CHECK (true);
`;

// ==================== DATE & TIME HELPERS ====================

export const getTodayIsoLocal = (date: Date = new Date()): string => {
  return getWibDateTimeSnapshot(date).isoDate;
};

export const getCurrentTimeHHMM = (date: Date = new Date()): string => {
  return getWibDateTimeSnapshot(date).hhmm;
};

export const parseLocalIso = (iso: string): Date | null => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return null;
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d, 12, 0, 0, 0);
};

export const getScheduleDayFromIso = (iso: string): ScheduleDay => {
  const parsed = parseLocalIso(iso) || new Date();
  const map: ScheduleDay[] = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  return map[parsed.getDay()] || 'Senin';
};

export const isSundayDate = (iso: string): boolean => {
  const parsed = parseLocalIso(iso);
  return parsed ? parsed.getDay() === 0 : new Date().getDay() === 0;
};

export const formatIsoToIdDate = (iso: string): string => {
  const parsed = parseLocalIso(iso);
  if (!parsed) return iso;
  return parsed.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
};

export const parseTimeToMinutes = (hhmm?: string | null): number | null => {
  if (!hhmm) return null;
  const m = String(hhmm).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return null;
  }
  return h * 60 + min;
};

export const computeDurationMinutes = (startHHMM?: string, endHHMM?: string): number => {
  const start = parseTimeToMinutes(startHHMM);
  const end = parseTimeToMinutes(endHHMM);
  if (start === null || end === null) return 0;
  if (end >= start) return end - start;
  // Cross-midnight safeguard
  return 24 * 60 - start + end;
};

export const formatMinutesDuration = (totalMinutes: number): string => {
  const safe = Math.max(0, Math.round(totalMinutes || 0));
  if (safe === 0) return '0 mnt';
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hrs === 0) return `${mins} mnt`;
  if (mins === 0) return `${hrs} jam`;
  return `${hrs} jam ${mins} mnt`;
};

// ==================== SCHEDULE MATCHING & SUNDAY OVERTIME ENGINE ====================

export const findMatchingShiftForStaffOnDate = (
  staffId: string,
  isoDate: string,
  schedules: DutySchedule[]
): DutySchedule | null => {
  if (!staffId || !isoDate || !Array.isArray(schedules)) return null;
  const dayName = getScheduleDayFromIso(isoDate);

  // 1. Exact dated shift match has highest priority
  const datedMatch = schedules.find(
    (s) =>
      s.staffId === staffId &&
      s.status !== 'Cuti / Libur' &&
      s.scheduleDate &&
      s.scheduleDate.trim().slice(0, 10) === isoDate.slice(0, 10)
  );
  if (datedMatch) return datedMatch;

  // 2. Recurring weekly shift match for that day of week
  const recurringMatch = schedules.find(
    (s) =>
      s.staffId === staffId &&
      s.status !== 'Cuti / Libur' &&
      (!s.scheduleDate || !s.scheduleDate.trim()) &&
      s.day === dayName
  );
  return recurringMatch || null;
};

export interface EvaluatedAttendanceMetrics {
  isSunday: boolean;
  dayName: ScheduleDay;
  status: AttendanceStatus;
  workDurationMinutes: number;
  overtimeMinutes: number;
  overtimeType?: SundayOvertimeType;
  overtimeSource?: 'auto-checkout' | 'planned-session' | 'unscheduled-session';
}

/**
 * Evaluates attendance status and overtime strictly adhering to the Sunday-Only Overtime rule:
 * - Monday-Saturday: overtime is ALWAYS 0 and status can never be 'Lembur'.
 * - Sunday:
 *   - Auto-detects overtime when checkOutTime > scheduledEndTime.
 *   - Distinguishes clearly between 'Lembur Terencana' vs 'Lembur di Luar Jadwal'.
 */
export const evaluateAttendanceMetrics = (params: {
  date: string;
  requestedStatus: AttendanceStatus;
  checkInTime?: string;
  checkOutTime?: string;
  scheduledStartTime?: string;
  scheduledEndTime?: string;
  hasScheduledShift: boolean;
  requestedOvertimeType?: SundayOvertimeType;
}): EvaluatedAttendanceMetrics => {
  const sunday = isSundayDate(params.date);
  const dayName = getScheduleDayFromIso(params.date);

  // Leave ('Cuti') has 0 work/overtime duration
  if (params.requestedStatus === 'Cuti') {
    return {
      isSunday: sunday,
      dayName,
      status: 'Cuti',
      workDurationMinutes: 0,
      overtimeMinutes: 0,
      overtimeType: undefined,
      overtimeSource: undefined
    };
  }

  const workDurationMinutes = computeDurationMinutes(params.checkInTime, params.checkOutTime);

  // Monday - Saturday: STRICTLY NO OVERTIME
  if (!sunday) {
    return {
      isSunday: false,
      dayName,
      status: 'Hadir',
      workDurationMinutes,
      overtimeMinutes: 0,
      overtimeType: undefined,
      overtimeSource: undefined
    };
  }

  // Sunday (Minggu) rules:
  const outMin = parseTimeToMinutes(params.checkOutTime);
  const schedEndMin = parseTimeToMinutes(params.scheduledEndTime);
  const overrunMinutes =
    params.hasScheduledShift && outMin !== null && schedEndMin !== null && outMin > schedEndMin
      ? outMin - schedEndMin
      : 0;

  // Case A: Explicit 'Lembur' session on Sunday
  if (params.requestedStatus === 'Lembur') {
    const resolvedType: SundayOvertimeType =
      params.requestedOvertimeType ||
      (params.hasScheduledShift ? 'Lembur Terencana' : 'Lembur di Luar Jadwal');

    // If working an unscheduled Sunday shift or planned overtime session:
    // - If there is a scheduled shift and check-out exceeds scheduled end, overtime = overrun (or full session if check-in >= scheduled end)
    // - If there is NO scheduled shift (Lembur di Luar Jadwal) or explicit planned Sunday overtime session, overtime = full worked duration
    const inMin = parseTimeToMinutes(params.checkInTime);
    let overtimeMinutes = workDurationMinutes;
    if (
      params.hasScheduledShift &&
      schedEndMin !== null &&
      outMin !== null &&
      inMin !== null &&
      inMin < schedEndMin &&
      overrunMinutes > 0
    ) {
      overtimeMinutes = overrunMinutes;
    }

    return {
      isSunday: true,
      dayName,
      status: 'Lembur',
      workDurationMinutes,
      overtimeMinutes,
      overtimeType: resolvedType,
      overtimeSource:
        resolvedType === 'Lembur Terencana' ? 'planned-session' : 'unscheduled-session'
    };
  }

  // Case B: Normal check-in/check-out on Sunday -> Auto-detect overtime!
  // B1: Staff has a scheduled Sunday shift AND check-out passes scheduledEndTime
  if (params.hasScheduledShift && overrunMinutes > 0) {
    return {
      isSunday: true,
      dayName,
      status: 'Lembur',
      workDurationMinutes,
      overtimeMinutes: overrunMinutes,
      overtimeType: params.requestedOvertimeType || 'Lembur di Luar Jadwal',
      overtimeSource: 'auto-checkout'
    };
  }

  // B2: Staff checks in/out on Sunday WITHOUT any scheduled shift -> Unscheduled Sunday Overtime
  if (!params.hasScheduledShift && (params.checkInTime || params.checkOutTime)) {
    return {
      isSunday: true,
      dayName,
      status: 'Lembur',
      workDurationMinutes,
      overtimeMinutes: workDurationMinutes,
      overtimeType: params.requestedOvertimeType || 'Lembur di Luar Jadwal',
      overtimeSource: 'unscheduled-session'
    };
  }

  // B3: Normal Sunday scheduled shift within scheduled hours
  return {
    isSunday: true,
    dayName,
    status: 'Hadir',
    workDurationMinutes,
    overtimeMinutes: 0,
    overtimeType: undefined,
    overtimeSource: undefined
  };
};

// ==================== LOCAL STORAGE & PENDING OPS ====================

interface PendingAttendanceOps {
  upserts: string[];
  deletes: string[];
}

const dispatchAttendanceUpdated = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ATTENDANCE_UPDATED_EVENT));
  }
};

const readPendingAttendanceOps = (): PendingAttendanceOps => {
  if (typeof window === 'undefined' || isDemoMode()) return { upserts: [], deletes: [] };
  try {
    const raw = demoGetItem(ATTENDANCE_PENDING_OPS_KEY);
    if (!raw) return { upserts: [], deletes: [] };
    const parsed = JSON.parse(raw);
    return {
      upserts: Array.isArray(parsed?.upserts) ? parsed.upserts.filter(Boolean) : [],
      deletes: Array.isArray(parsed?.deletes) ? parsed.deletes.filter(Boolean) : []
    };
  } catch {
    return { upserts: [], deletes: [] };
  }
};

const writePendingAttendanceOps = (ops: PendingAttendanceOps) => {
  if (typeof window === 'undefined' || isDemoMode()) return;
  try {
    demoSetItem(
      ATTENDANCE_PENDING_OPS_KEY,
      JSON.stringify({
        upserts: Array.from(new Set(ops.upserts.filter(Boolean))),
        deletes: Array.from(new Set(ops.deletes.filter(Boolean)))
      })
    );
  } catch {}
};

const enqueueAttendanceUpsert = (id: string) => {
  if (!id || isDemoMode()) return;
  const ops = readPendingAttendanceOps();
  ops.deletes = ops.deletes.filter((d) => d !== id);
  if (!ops.upserts.includes(id)) ops.upserts.push(id);
  writePendingAttendanceOps(ops);
};

const dequeueAttendanceUpsert = (id: string) => {
  if (!id || isDemoMode()) return;
  const ops = readPendingAttendanceOps();
  const next = ops.upserts.filter((u) => u !== id);
  if (next.length !== ops.upserts.length) {
    writePendingAttendanceOps({ ...ops, upserts: next });
  }
};

const enqueueAttendanceDelete = (id: string) => {
  if (!id || isDemoMode()) return;
  const ops = readPendingAttendanceOps();
  ops.upserts = ops.upserts.filter((u) => u !== id);
  if (!ops.deletes.includes(id)) ops.deletes.push(id);
  writePendingAttendanceOps(ops);
};

const dequeueAttendanceDelete = (id: string) => {
  if (!id || isDemoMode()) return;
  const ops = readPendingAttendanceOps();
  const next = ops.deletes.filter((d) => d !== id);
  if (next.length !== ops.deletes.length) {
    writePendingAttendanceOps({ ...ops, deletes: next });
  }
};

export const normalizeAttendanceRecord = (raw: StaffAttendanceRecord): StaffAttendanceRecord => {
  const sunday = isSundayDate(raw.date);
  const dayName = getScheduleDayFromIso(raw.date);
  const status: AttendanceStatus =
    raw.status === 'Lembur' && !sunday ? 'Hadir' : raw.status || 'Hadir';
  return {
    ...raw,
    staffRole: normalizeStaffRole(raw.staffRole, 'Apoteker'),
    dayName,
    isSunday: sunday,
    status,
    workDurationMinutes: Math.max(0, Number(raw.workDurationMinutes || 0)),
    overtimeMinutes: sunday ? Math.max(0, Number(raw.overtimeMinutes || 0)) : 0,
    overtimeType: sunday ? raw.overtimeType : undefined,
    overtimeSource: sunday ? raw.overtimeSource : undefined,
    approvalStatus: raw.approvalStatus || 'Disetujui'
  };
};

export const loadLocalAttendanceRecords = (): StaffAttendanceRecord[] => {
  try {
    const raw = demoGetItem(ATTENDANCE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.id === 'string' && typeof item.date === 'string')
      .map(normalizeAttendanceRecord)
      .sort((a, b) => {
        const cmp = b.date.localeCompare(a.date);
        if (cmp !== 0) return cmp;
        return (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '');
      });
  } catch {
    return [];
  }
};

export const saveLocalAttendanceRecords = (records: StaffAttendanceRecord[]): void => {
  try {
    const sorted = [...records]
      .map(normalizeAttendanceRecord)
      .sort((a, b) => {
        const cmp = b.date.localeCompare(a.date);
        if (cmp !== 0) return cmp;
        return (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '');
      });
    demoSetItem(ATTENDANCE_STORAGE_KEY, JSON.stringify(sorted));
    dispatchAttendanceUpdated();
  } catch {}
};

// ==================== SUPABASE CONVERTERS & TWO-WAY SYNC ====================

const isMissingTableError = (message?: string, code?: string): boolean => {
  const msg = String(message || '').toLowerCase();
  const c = String(code || '').toUpperCase();
  return (
    c === '42P01' ||
    c === 'PGRST205' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist') ||
    msg.includes('relation') && msg.includes('not exist')
  );
};

export const attendanceToSupabaseRow = (rec: StaffAttendanceRecord): Record<string, any> => {
  const clean = normalizeAttendanceRecord(rec);
  return {
    id: clean.id,
    staff_id: clean.staffId,
    staff_name: clean.staffName,
    staff_role: clean.staffRole,
    attendance_date: clean.date,
    day_name: clean.dayName,
    status: clean.status,
    schedule_id: clean.scheduleId || null,
    scheduled_start_time: clean.scheduledStartTime || null,
    scheduled_end_time: clean.scheduledEndTime || null,
    service_unit: clean.serviceUnit || null,
    check_in_time: clean.checkInTime || null,
    check_out_time: clean.checkOutTime || null,
    work_duration_minutes: Math.max(0, Math.round(Number(clean.workDurationMinutes || 0))),
    is_sunday: clean.isSunday,
    overtime_minutes: clean.isSunday ? Math.max(0, Math.round(Number(clean.overtimeMinutes || 0))) : 0,
    overtime_type: clean.isSunday ? clean.overtimeType || null : null,
    overtime_source: clean.isSunday ? clean.overtimeSource || null : null,
    leave_reason: clean.leaveReason || null,
    approval_status: clean.approvalStatus || 'Disetujui',
    approved_by: clean.approvedBy || null,
    approved_at: clean.approvedAt || null,
    source_mode: clean.sourceMode || 'desktop',
    notes: clean.notes || '',
    created_at: clean.createdAt || new Date().toISOString(),
    updated_at: clean.updatedAt || new Date().toISOString()
  };
};

export const supabaseRowToAttendance = (row: Record<string, any>): StaffAttendanceRecord => {
  const dateStr = String(row.attendance_date || row.date || getTodayIsoLocal()).slice(0, 10);
  return normalizeAttendanceRecord({
    id: String(row.id || `ATT-${Date.now()}`),
    staffId: String(row.staff_id || row.staffId || ''),
    staffName: String(row.staff_name || row.staffName || ''),
    staffRole: normalizeStaffRole(row.staff_role || row.staffRole, 'Apoteker'),
    date: dateStr,
    dayName: (row.day_name || getScheduleDayFromIso(dateStr)) as ScheduleDay,
    status: (row.status || 'Hadir') as AttendanceStatus,
    scheduleId: row.schedule_id || undefined,
    scheduledStartTime: row.scheduled_start_time || undefined,
    scheduledEndTime: row.scheduled_end_time || undefined,
    serviceUnit: row.service_unit || undefined,
    checkInTime: row.check_in_time || undefined,
    checkOutTime: row.check_out_time || undefined,
    workDurationMinutes: Number(row.work_duration_minutes || 0),
    isSunday: isSundayDate(dateStr),
    overtimeMinutes: Number(row.overtime_minutes || 0),
    overtimeType: row.overtime_type || undefined,
    overtimeSource: row.overtime_source || undefined,
    leaveReason: row.leave_reason || undefined,
    approvalStatus: (row.approval_status || 'Disetujui') as AttendanceApprovalStatus,
    approvedBy: row.approved_by || undefined,
    approvedAt: row.approved_at || undefined,
    sourceMode: row.source_mode === 'mobile' ? 'mobile' : 'desktop',
    notes: row.notes || '',
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || new Date().toISOString()
  });
};

export const syncAttendanceRecordToSupabase = async (
  rec: StaffAttendanceRecord
): Promise<{ success: boolean; needsTableSetup?: boolean; isDemo?: boolean; error?: string }> => {
  if (isDemoMode()) return { success: false, isDemo: true };
  if (hasLocalServerBackend()) {
    void saveAttendanceToServer(rec).catch(() => {});
  }
  const cfg = getSupabaseConfig();
  if (!cfg.url || !cfg.key) return { success: false, error: 'Supabase belum dikonfigurasi' };
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Klien Supabase belum siap' };

  const tableName = getAttendanceTableName();
  if (missingAttendanceTables.has(tableName)) {
    return {
      success: false,
      needsTableSetup: true,
      error: `Tabel "${tableName}" belum tersedia di Supabase.`
    };
  }

  try {
    const { error } = await client
      .from(tableName)
      .upsert(attendanceToSupabaseRow(rec), { onConflict: 'id' });
    if (error) {
      const needsTableSetup = isMissingTableError(error.message, error.code);
      if (needsTableSetup) missingAttendanceTables.add(tableName);
      return { success: false, needsTableSetup, error: error.message };
    }
    upsertCachedTableItem<StaffAttendanceRecord>(tableName, rec.id, rec);
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
};

export const deleteAttendanceRecordFromSupabase = async (
  id: string
): Promise<{ success: boolean; needsTableSetup?: boolean; isDemo?: boolean; error?: string }> => {
  if (isDemoMode()) return { success: false, isDemo: true };
  if (hasLocalServerBackend()) {
    void deleteAttendanceFromServer(id).catch(() => {});
  }
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Klien Supabase belum siap' };

  const tableName = getAttendanceTableName();
  if (missingAttendanceTables.has(tableName)) {
    return {
      success: false,
      needsTableSetup: true,
      error: `Tabel "${tableName}" belum tersedia di Supabase.`
    };
  }

  try {
    const { error } = await client.from(tableName).delete().eq('id', id);
    if (error) {
      const needsTableSetup = isMissingTableError(error.message, error.code);
      if (needsTableSetup) missingAttendanceTables.add(tableName);
      return { success: false, needsTableSetup, error: error.message };
    }
    deleteCachedTableIds(tableName, [id]);
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
};

const runSyncAllAttendanceWithSupabaseInternal = async (options?: {
  forceRefresh?: boolean;
  forceFull?: boolean;
}): Promise<{
  success: boolean;
  records: StaffAttendanceRecord[];
  needsTableSetup?: boolean;
  isDemo?: boolean;
  error?: string;
}> => {
  const localRecords = loadLocalAttendanceRecords();
  if (isDemoMode()) {
    return {
      success: false,
      records: localRecords,
      isDemo: true,
      error: 'Mode Demo aktif. Kehadiran disimpan aman secara lokal di sandbox.'
    };
  }

  const syncWithLocalServerFallback = async (
    currentLocal: StaffAttendanceRecord[]
  ): Promise<StaffAttendanceRecord[] | null> => {
    if (!hasLocalServerBackend()) return null;
    const srvRes = await fetchAttendanceFromServer();
    if (!srvRes.data) return null;
    const mergedMap = new Map<string, StaffAttendanceRecord>();
    for (const r of currentLocal) mergedMap.set(r.id, r);
    for (const rawRemote of srvRes.data) {
      const rec = normalizeAttendanceRecord(rawRemote);
      if (!rec.id) continue;
      mergedMap.set(rec.id, mergeAttendanceRecordVersion(mergedMap.get(rec.id), rec));
    }
    const finalList = Array.from(mergedMap.values());
    saveLocalAttendanceRecords(finalList);
    return finalList;
  };

  // Jika Supabase belum siap, fallback ke server internal jika tersedia
  const cfg = getSupabaseConfig();
  const client = cfg.url && cfg.key ? getSupabaseClient() : null;
  if (!client) {
    const serverMerged = await syncWithLocalServerFallback(localRecords);
    if (serverMerged) {
      markInitialAttendanceCloudSyncCompleted();
      return { success: true, records: serverMerged };
    }
    return {
      success: false,
      records: localRecords,
      error: !cfg.url || !cfg.key
        ? 'Supabase belum dikonfigurasi — data kehadiran tersimpan lokal.'
        : 'Klien Supabase belum tersedia.'
    };
  }

  const tableName = getAttendanceTableName();
  if (options?.forceRefresh) {
    missingAttendanceTables.delete(tableName);
  }
  if (missingAttendanceTables.has(tableName)) {
    const serverMerged = await syncWithLocalServerFallback(localRecords);
    return {
      success: false,
      records: serverMerged || localRecords,
      needsTableSetup: true,
      error: `Tabel "${tableName}" belum dibuat di Supabase.`
    };
  }

  const pendingOps = readPendingAttendanceOps();
  const localById = new Map<string, StaffAttendanceRecord>(localRecords.map((r) => [r.id, r]));

  // 1. Flush pending deletes first
  const remainingDeletes: string[] = [];
  let hitTableSetup = false;
  for (const delId of pendingOps.deletes) {
    const res = await deleteAttendanceRecordFromSupabase(delId);
    if (res.needsTableSetup) {
      hitTableSetup = true;
      remainingDeletes.push(delId);
      break;
    } else if (!res.success) {
      remainingDeletes.push(delId);
    }
  }

  // 2. Flush pending upserts (never overwrite a newer remote record or explicit APJ decision)
  const remainingUpserts: string[] = [];
  if (!hitTableSetup) {
    const validPendingUpsertIds = pendingOps.upserts.filter((upId) => localById.has(upId));
    const remoteExistingMap = new Map<string, StaffAttendanceRecord>();

    if (validPendingUpsertIds.length > 0) {
      try {
        const { data: remoteCheckRows, error: remoteCheckErr } = await client
          .from(tableName)
          .select('*')
          .in('id', validPendingUpsertIds);
        if (!remoteCheckErr && Array.isArray(remoteCheckRows)) {
          for (const raw of remoteCheckRows) {
            const mapped = supabaseRowToAttendance(raw);
            if (mapped.id) remoteExistingMap.set(mapped.id, mapped);
          }
        }
      } catch {
        // Non-fatal; proceed normally
      }
    }

    for (const upId of validPendingUpsertIds) {
      const rec = localById.get(upId);
      if (!rec) continue;

      const remoteRec = remoteExistingMap.get(upId);
      if (remoteRec) {
        const resolved = mergeAttendanceRecordVersion(rec, remoteRec);
        const recExplicit = isExplicitApjApprovalDecision(rec);
        const remoteExplicit = isExplicitApjApprovalDecision(remoteRec);

        // If remote had an explicit APJ decision while local was still pending, adopt remote and stop pushing pending.
        if (remoteExplicit && !recExplicit) {
          localById.set(upId, resolved);
          upsertCachedTableItem<StaffAttendanceRecord>(tableName, upId, resolved);
          continue;
        }

        // If local lost (remote won on equal tier and same approval status), adopt remote without overwriting Supabase.
        if (resolved === remoteRec && resolved.approvalStatus === remoteRec.approvalStatus) {
          localById.set(upId, remoteRec);
          upsertCachedTableItem<StaffAttendanceRecord>(tableName, upId, remoteRec);
          continue;
        }

        localById.set(upId, resolved);
      }

      const toUpload = localById.get(upId) || rec;
      const res = await syncAttendanceRecordToSupabase(toUpload);
      if (res.needsTableSetup) {
        hitTableSetup = true;
        remainingUpserts.push(upId);
        break;
      } else if (!res.success) {
        remainingUpserts.push(upId);
      }
    }
  } else {
    remainingUpserts.push(...pendingOps.upserts);
  }

  // Re-read pending ops in case user mutated local records while Step 1/2 were in flight
  const latestOpsAfterFlush = readPendingAttendanceOps();
  const mergedRemainingUpserts = Array.from(
    new Set([
      ...remainingUpserts,
      ...latestOpsAfterFlush.upserts.filter((id) => !pendingOps.upserts.includes(id))
    ])
  );
  const mergedRemainingDeletes = Array.from(
    new Set([
      ...remainingDeletes,
      ...latestOpsAfterFlush.deletes.filter((id) => !pendingOps.deletes.includes(id))
    ])
  );
  writePendingAttendanceOps({ upserts: mergedRemainingUpserts, deletes: mergedRemainingDeletes });

  if (hitTableSetup) {
    const serverMerged = await syncWithLocalServerFallback(loadLocalAttendanceRecords());
    return {
      success: false,
      records: serverMerged || loadLocalAttendanceRecords(),
      needsTableSetup: true,
      error: `Tabel "${tableName}" belum dibuat di Supabase.`
    };
  }

  const reconcileWithFreshLocalState = (
    incomingMerged: StaffAttendanceRecord[]
  ): StaffAttendanceRecord[] => {
    const freshLocal = loadLocalAttendanceRecords();
    const freshOps = readPendingAttendanceOps();
    const freshDeleteSet = new Set(freshOps.deletes);
    const freshPendingUpsertSet = new Set(freshOps.upserts);
    const freshLocalMap = new Map<string, StaffAttendanceRecord>(
      freshLocal.map((r) => [r.id, r])
    );

    const mergedMap = new Map<string, StaffAttendanceRecord>();
    for (const remoteRec of incomingMerged) {
      if (!remoteRec?.id || freshDeleteSet.has(remoteRec.id)) continue;
      const localMatch = freshLocalMap.get(remoteRec.id);
      if (localMatch) {
        // Protect explicit local APJ/Owner decisions and in-flight local pending writes
        const resolved = mergeAttendanceRecordVersion(localMatch, remoteRec);
        mergedMap.set(remoteRec.id, resolved);
      } else {
        mergedMap.set(remoteRec.id, remoteRec);
      }
    }

    for (const upId of freshPendingUpsertSet) {
      if (freshDeleteSet.has(upId)) continue;
      const localItem = freshLocalMap.get(upId);
      if (localItem) {
        const existing = mergedMap.get(upId);
        mergedMap.set(
          upId,
          existing ? mergeAttendanceRecordVersion(localItem, existing) : localItem
        );
      }
    }

    const finalList = Array.from(mergedMap.values());
    for (const item of finalList) {
      upsertCachedTableItem<StaffAttendanceRecord>(tableName, item.id, item);
    }
    return finalList;
  };

  // 3. Pull via incremental delta-sync cursor (rehydrates from localStorage; avoids full-table egress on routine polls)
  try {
    registerPersistentDeltaSource<StaffAttendanceRecord>(
      tableName,
      ATTENDANCE_STORAGE_KEY,
      (r) => String(r?.id || '').trim()
    );

    const chunkSize = 1000;
    const pendingDeleteSet = new Set(mergedRemainingDeletes);
    const pendingUpsertSet = new Set(mergedRemainingUpserts);

    const deltaState = getDeltaSyncState<StaffAttendanceRecord>(tableName, {
      forceFull: options?.forceFull
    });

    if (deltaState.canUseDelta && deltaState.sinceIso) {
      let deltaFailed = false;
      const deltaRawRows: Record<string, any>[] = [];
      const deltaMapped: StaffAttendanceRecord[] = [];
      let offset = 0;

      while (offset < 20000) {
        const { data, error } = await client
          .from(tableName)
          .select('*')
          .gte(deltaState.cursorColumn, deltaState.sinceIso)
          .order(deltaState.cursorColumn, { ascending: false })
          .range(offset, offset + chunkSize - 1);

        if (error) {
          deltaFailed = true;
          break;
        }
        const rows = data || [];
        for (const r of rows) {
          deltaRawRows.push(r);
          const mapped = supabaseRowToAttendance(r);
          if (mapped.id) deltaMapped.push(mapped);
        }
        if (rows.length < chunkSize) break;
        offset += rows.length;
      }

      if (!deltaFailed) {
        let merged = mergeDeltaTableRows<StaffAttendanceRecord>(
          tableName,
          deltaMapped,
          (r) => r.id,
          deltaRawRows,
          deltaState.cursorColumn
        );

        // Reconcile any local 'Menunggu Persetujuan' records missed by delta cursor (0 egress when none pending)
        try {
          const deltaSeenIds = new Set(deltaMapped.map((r) => r.id));
          const stalePendingIds = merged
            .filter(
              (r) =>
                r.approvalStatus === 'Menunggu Persetujuan' &&
                !deltaSeenIds.has(r.id) &&
                !pendingUpsertSet.has(r.id) &&
                !pendingDeleteSet.has(r.id)
            )
            .map((r) => r.id)
            .slice(0, 100);

          if (stalePendingIds.length > 0) {
            const { data: reconciledRows, error: reconcileErr } = await client
              .from(tableName)
              .select('*')
              .in('id', stalePendingIds);
            if (!reconcileErr && Array.isArray(reconciledRows) && reconciledRows.length > 0) {
              const reconciledMapped = reconciledRows
                .map((r) => supabaseRowToAttendance(r))
                .filter((r) => Boolean(r.id));
              if (reconciledMapped.length > 0) {
                merged = mergeDeltaTableRows<StaffAttendanceRecord>(
                  tableName,
                  reconciledMapped,
                  (r) => r.id,
                  reconciledRows,
                  deltaState.cursorColumn
                );
              }
            }
          }
        } catch {
          // Non-fatal
        }

        // Zero-egress HEAD count reconciliation only when cloud count dropped below cached length
        try {
          const { count: remoteCount, error: countErr } = await client
            .from(tableName)
            .select('id', { count: 'exact', head: true });
          if (!countErr && typeof remoteCount === 'number' && remoteCount < merged.length) {
            const remoteIdSet = new Set<string>();
            let idOffset = 0;
            let idFetchOk = true;
            while (idOffset < 20000) {
              const { data: idRows, error: idErr } = await client
                .from(tableName)
                .select('id')
                .range(idOffset, idOffset + chunkSize - 1);
              if (idErr) {
                idFetchOk = false;
                break;
              }
              const batch = idRows || [];
              for (const row of batch) {
                const rid = String((row as any)?.id || '').trim();
                if (rid) remoteIdSet.add(rid);
              }
              if (batch.length < chunkSize) break;
              idOffset += batch.length;
            }
            if (idFetchOk) {
              const currentOps = readPendingAttendanceOps();
              const activePendingUpsertSet = new Set(currentOps.upserts);
              const removedIds = merged
                .map((r) => r.id)
                .filter((rid) => rid && !remoteIdSet.has(rid) && !activePendingUpsertSet.has(rid));
              if (removedIds.length > 0) {
                deleteCachedTableIds(tableName, removedIds);
                const removedSet = new Set(removedIds);
                merged = merged.filter((r) => !removedSet.has(r.id));
              }
            }
          }
        } catch {
          // Non-fatal
        }

        const finalList = reconcileWithFreshLocalState(merged);
        saveLocalAttendanceRecords(finalList);
        markInitialAttendanceCloudSyncCompleted();
        if (hasLocalServerBackend() && finalList.length > 0) {
          void pushBulkAttendanceToServer(finalList).catch(() => {});
        }
        return { success: true, records: finalList };
      }
    }

    let offset = 0;
    const remoteRecords: StaffAttendanceRecord[] = [];
    const rawRowsAll: Record<string, any>[] = [];
    const seenIds = new Set<string>();

    while (offset < 20000) {
      const { data, error } = await client
        .from(tableName)
        .select('*')
        .order('attendance_date', { ascending: false })
        .range(offset, offset + chunkSize - 1);

      if (error) {
        const needsTableSetup = isMissingTableError(error.message, error.code);
        if (needsTableSetup) missingAttendanceTables.add(tableName);
        if (remoteRecords.length > 0) break;
        const fallbackRecords = needsTableSetup
          ? (await syncWithLocalServerFallback(loadLocalAttendanceRecords())) || loadLocalAttendanceRecords()
          : loadLocalAttendanceRecords();
        return {
          success: false,
          records: fallbackRecords,
          needsTableSetup,
          error: error.message
        };
      }

      const rows = data || [];
      for (const r of rows) {
        rawRowsAll.push(r);
        const mapped = supabaseRowToAttendance(r);
        if (mapped.id && !seenIds.has(mapped.id)) {
          seenIds.add(mapped.id);
          remoteRecords.push(mapped);
        }
      }
      if (rows.length < chunkSize) break;
      offset += rows.length;
    }

    if (remoteRecords.length > 0) {
      const preferredCursor = rawRowsAll.some((r) => Boolean(r?.updated_at)) ? 'updated_at' : 'created_at';
      commitFullTableSnapshot<StaffAttendanceRecord>(
        tableName,
        remoteRecords,
        (r) => r.id,
        rawRowsAll,
        preferredCursor
      );
    }

    const finalList = reconcileWithFreshLocalState(remoteRecords);
    saveLocalAttendanceRecords(finalList);
    markInitialAttendanceCloudSyncCompleted();
    if (hasLocalServerBackend() && finalList.length > 0) {
      void pushBulkAttendanceToServer(finalList).catch(() => {});
    }
    return { success: true, records: finalList };
  } catch (err: any) {
    return {
      success: false,
      records: loadLocalAttendanceRecords(),
      error: err?.message || String(err)
    };
  }
};

export const syncAllAttendanceWithSupabase = async (options?: {
  forceRefresh?: boolean;
  forceFull?: boolean;
}): Promise<{
  success: boolean;
  records: StaffAttendanceRecord[];
  needsTableSetup?: boolean;
  isDemo?: boolean;
  error?: string;
}> => {
  const wantsForce = Boolean(options?.forceRefresh || options?.forceFull);
  if (inFlightAttendanceSyncPromise) {
    if (wantsForce && !inFlightAttendanceSyncForceFull) {
      await inFlightAttendanceSyncPromise.catch(() => null);
    } else {
      return inFlightAttendanceSyncPromise;
    }
  }

  inFlightAttendanceSyncForceFull = wantsForce;
  const currentPromise = runSyncAllAttendanceWithSupabaseInternal(options).finally(() => {
    if (inFlightAttendanceSyncPromise === currentPromise) {
      inFlightAttendanceSyncPromise = null;
      inFlightAttendanceSyncForceFull = false;
    }
  });
  inFlightAttendanceSyncPromise = currentPromise;
  return currentPromise;
};

// ==================== HIGH-LEVEL MUTATION HELPERS ====================

export const upsertAttendanceRecord = (record: StaffAttendanceRecord): StaffAttendanceRecord[] => {
  const prev = loadLocalAttendanceRecords();
  const prevMatch = prev.find((r) => r.id === record.id);
  const clean = normalizeAttendanceRecord({
    ...record,
    updatedAt: getMonotonicIsoTimestamp(record.updatedAt, prevMatch?.updatedAt)
  });
  const exists = Boolean(prevMatch);
  const next = exists ? prev.map((r) => (r.id === clean.id ? clean : r)) : [clean, ...prev];
  saveLocalAttendanceRecords(next);
  upsertCachedTableItem<StaffAttendanceRecord>(getAttendanceTableName(), clean.id, clean);

  if (!isDemoMode()) {
    enqueueAttendanceUpsert(clean.id);
    syncAttendanceRecordToSupabase(clean)
      .then((res) => {
        if (res.success) dequeueAttendanceUpsert(clean.id);
      })
      .catch(() => {});
  }
  return next;
};

export const approveAttendanceRecordDecision = async (params: {
  record: StaffAttendanceRecord;
  decision: 'Disetujui' | 'Ditolak';
  approverName: string;
}): Promise<{
  records: StaffAttendanceRecord[];
  updatedRecord: StaffAttendanceRecord;
  syncedToCloud: boolean;
  error?: string;
}> => {
  const { record, decision, approverName } = params;
  const prev = loadLocalAttendanceRecords();
  const prevMatch = prev.find((r) => r.id === record.id);
  const nowIso = getMonotonicIsoTimestamp(record.updatedAt, prevMatch?.updatedAt);
  const updatedRecord = normalizeAttendanceRecord({
    ...(prevMatch || record),
    ...record,
    approvalStatus: decision,
    approvedBy: approverName,
    approvedAt: nowIso,
    updatedAt: nowIso
  });

  const next = prevMatch
    ? prev.map((r) => (r.id === updatedRecord.id ? updatedRecord : r))
    : [updatedRecord, ...prev];
  saveLocalAttendanceRecords(next);
  upsertCachedTableItem<StaffAttendanceRecord>(getAttendanceTableName(), updatedRecord.id, updatedRecord);

  if (isDemoMode()) {
    return { records: next, updatedRecord, syncedToCloud: true };
  }

  enqueueAttendanceUpsert(updatedRecord.id);
  const res = await syncAttendanceRecordToSupabase(updatedRecord);
  if (res.success) {
    dequeueAttendanceUpsert(updatedRecord.id);
    return { records: loadLocalAttendanceRecords(), updatedRecord, syncedToCloud: true };
  }

  // If Supabase is not configured or table isn't created yet, local server / localStorage still succeeded cleanly
  const cfg = getSupabaseConfig();
  const hasSupabaseConfigured = Boolean(cfg.url && cfg.key);
  if (!hasSupabaseConfigured || res.needsTableSetup) {
    return {
      records: loadLocalAttendanceRecords(),
      updatedRecord,
      syncedToCloud: true
    };
  }

  return {
    records: loadLocalAttendanceRecords(),
    updatedRecord,
    syncedToCloud: false,
    error: res.error || 'Gagal menyimpan persetujuan ke Supabase.'
  };
};

export const approveAllPendingAttendanceDecisions = async (params: {
  pendingRecords: StaffAttendanceRecord[];
  approverName: string;
}): Promise<{
  records: StaffAttendanceRecord[];
  approvedCount: number;
  failedCount: number;
  lastError?: string;
}> => {
  let approvedCount = 0;
  let failedCount = 0;
  let lastError: string | undefined;

  for (const rec of params.pendingRecords) {
    const res = await approveAttendanceRecordDecision({
      record: rec,
      decision: 'Disetujui',
      approverName: params.approverName
    });
    approvedCount++;
    if (!res.syncedToCloud) {
      failedCount++;
      if (res.error) lastError = res.error;
    }
  }

  return {
    records: loadLocalAttendanceRecords(),
    approvedCount,
    failedCount,
    lastError
  };
};

export const mergeIncomingAttendanceRecord = (
  incoming: StaffAttendanceRecord
): StaffAttendanceRecord[] => {
  if (!incoming?.id) return loadLocalAttendanceRecords();
  const normalizedIncoming = normalizeAttendanceRecord(incoming);
  const prev = loadLocalAttendanceRecords();
  const existing = prev.find((r) => r.id === normalizedIncoming.id);
  const merged = existing
    ? mergeAttendanceRecordVersion(existing, normalizedIncoming)
    : normalizedIncoming;
  const next = existing
    ? prev.map((r) => (r.id === merged.id ? merged : r))
    : [merged, ...prev];
  saveLocalAttendanceRecords(next);
  upsertCachedTableItem<StaffAttendanceRecord>(getAttendanceTableName(), merged.id, merged);
  return next;
};

export const removeAttendanceRecord = (id: string): StaffAttendanceRecord[] => {
  const prev = loadLocalAttendanceRecords();
  const next = prev.filter((r) => r.id !== id);
  saveLocalAttendanceRecords(next);
  deleteCachedTableIds(getAttendanceTableName(), [id]);

  if (!isDemoMode()) {
    enqueueAttendanceDelete(id);
    deleteAttendanceRecordFromSupabase(id)
      .then((res) => {
        if (res.success) dequeueAttendanceDelete(id);
      })
      .catch(() => {});
  }
  return next;
};

export const createQuickCheckInRecord = (params: {
  staff: Staff;
  date?: string;
  checkInTime?: string;
  schedules: DutySchedule[];
  sourceMode: 'desktop' | 'mobile';
  isOwnerAdmin: boolean;
  notes?: string;
}): StaffAttendanceRecord => {
  const wibNow = getWibDateTimeSnapshot();
  const date = params.date || wibNow.isoDate;
  const checkInTime = params.checkInTime || wibNow.hhmm;
  const shift = findMatchingShiftForStaffOnDate(params.staff.id, date, params.schedules);
  const sunday = isSundayDate(date);
  const hasShift = Boolean(shift);

  const metrics = evaluateAttendanceMetrics({
    date,
    requestedStatus: sunday && !hasShift ? 'Lembur' : 'Hadir',
    checkInTime,
    checkOutTime: undefined,
    scheduledStartTime: shift?.startTime,
    scheduledEndTime: shift?.endTime,
    hasScheduledShift: hasShift,
    requestedOvertimeType: sunday && !hasShift ? 'Lembur di Luar Jadwal' : undefined
  });

  const nowIso = new Date().toISOString();
  const needsApproval = metrics.status === 'Lembur' && !params.isOwnerAdmin;

  return {
    id: `ATT-${date.replace(/-/g, '')}-${params.staff.id}-${Date.now().toString().slice(-4)}`,
    staffId: params.staff.id,
    staffName: params.staff.name,
    staffRole: normalizeStaffRole(params.staff.role, 'Apoteker'),
    date,
    dayName: metrics.dayName,
    status: metrics.status,
    scheduleId: shift?.id,
    scheduledStartTime: shift?.startTime,
    scheduledEndTime: shift?.endTime,
    serviceUnit: shift?.serviceUnit,
    checkInTime,
    checkOutTime: undefined,
    workDurationMinutes: 0,
    isSunday: metrics.isSunday,
    overtimeMinutes: 0,
    overtimeType: metrics.overtimeType,
    overtimeSource: metrics.overtimeSource,
    approvalStatus: needsApproval ? 'Menunggu Persetujuan' : 'Disetujui',
    approvedBy: needsApproval ? undefined : params.isOwnerAdmin ? params.staff.name : 'Otomatis (Shift)',
    approvedAt: needsApproval ? undefined : nowIso,
    sourceMode: params.sourceMode,
    notes: params.notes || '',
    createdAt: nowIso,
    updatedAt: nowIso
  };
};

export const applyCheckOutOnRecord = (params: {
  record: StaffAttendanceRecord;
  checkOutTime?: string;
  isOwnerAdmin: boolean;
  approverName?: string;
}): StaffAttendanceRecord => {
  const checkOutTime = params.checkOutTime || getCurrentTimeHHMM();
  const hasShift = Boolean(params.record.scheduleId || params.record.scheduledEndTime);
  const metrics = evaluateAttendanceMetrics({
    date: params.record.date,
    requestedStatus: params.record.status === 'Lembur' ? 'Lembur' : 'Hadir',
    checkInTime: params.record.checkInTime,
    checkOutTime,
    scheduledStartTime: params.record.scheduledStartTime,
    scheduledEndTime: params.record.scheduledEndTime,
    hasScheduledShift: hasShift,
    requestedOvertimeType: params.record.overtimeType
  });

  const nowIso = new Date().toISOString();
  const becameSundayOvertime = metrics.isSunday && metrics.status === 'Lembur' && metrics.overtimeMinutes > 0;
  const preserveExistingDecision = isExplicitApjApprovalDecision(params.record);
  const approvalStatus: AttendanceApprovalStatus = preserveExistingDecision
    ? params.record.approvalStatus
    : becameSundayOvertime && !params.isOwnerAdmin
    ? 'Menunggu Persetujuan'
    : params.record.approvalStatus || 'Disetujui';

  return {
    ...params.record,
    status: metrics.status,
    checkOutTime,
    workDurationMinutes: metrics.workDurationMinutes,
    isSunday: metrics.isSunday,
    overtimeMinutes: metrics.overtimeMinutes,
    overtimeType: metrics.overtimeType,
    overtimeSource: metrics.overtimeSource,
    approvalStatus,
    approvedBy:
      approvalStatus === 'Disetujui' || approvalStatus === 'Ditolak'
        ? params.record.approvedBy || params.approverName || 'APJ / Owner'
        : undefined,
    approvedAt:
      approvalStatus === 'Disetujui' || approvalStatus === 'Ditolak'
        ? params.record.approvedAt || nowIso
        : undefined,
    updatedAt: nowIso
  };
};

// ==================== SHIFT-END CHECK-OUT GUARD & AUTO CHECK-OUT ====================

export interface WibDateTimeSnapshot {
  isoDate: string; // YYYY-MM-DD (WIB / Asia/Jakarta)
  hour: number;
  minute: number;
  totalMinutes: number;
  hhmm: string; // HH:mm
}

/**
 * Mengambil tanggal dan jam saat ini dalam WIB (Asia/Jakarta, UTC+7) secara konsisten.
 */
export const getWibDateTimeSnapshot = (now: Date = new Date()): WibDateTimeSnapshot => {
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
    const parts = formatter.formatToParts(now);
    const getPart = (type: string) => parts.find((p) => p.type === type)?.value;
    const year = getPart('year');
    const month = getPart('month');
    const day = getPart('day');
    const hourRaw = getPart('hour');
    const minuteRaw = getPart('minute');
    if (year && month && day && hourRaw !== undefined && minuteRaw !== undefined) {
      const parsedH = Number.parseInt(hourRaw, 10);
      const parsedM = Number.parseInt(minuteRaw, 10);
      if (Number.isFinite(parsedH) && Number.isFinite(parsedM)) {
        const hour = parsedH === 24 ? 0 : parsedH;
        const minute = parsedM;
        const hh = String(hour).padStart(2, '0');
        const mm = String(minute).padStart(2, '0');
        return {
          isoDate: `${year}-${month}-${day}`,
          hour,
          minute,
          totalMinutes: hour * 60 + minute,
          hhmm: `${hh}:${mm}`
        };
      }
    }
  } catch {
    // Fallback ke offset UTC+7 manual
  }

  const wibDate = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const year = wibDate.getUTCFullYear();
  const month = String(wibDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(wibDate.getUTCDate()).padStart(2, '0');
  const hour = wibDate.getUTCHours();
  const minute = wibDate.getUTCMinutes();
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  return {
    isoDate: `${year}-${month}-${day}`,
    hour,
    minute,
    totalMinutes: hour * 60 + minute,
    hhmm: `${hh}:${mm}`
  };
};

const findShiftForAttendanceRecord = (
  record: StaffAttendanceRecord,
  schedules: DutySchedule[]
): DutySchedule | null => {
  if (!Array.isArray(schedules) || schedules.length === 0) return null;
  if (record.scheduleId) {
    const byId = schedules.find((s) => s.id === record.scheduleId && s.status !== 'Cuti / Libur');
    if (byId) return byId;
  }
  const byStaffId = findMatchingShiftForStaffOnDate(record.staffId, record.date, schedules);
  if (byStaffId) return byStaffId;

  const targetName = (record.staffName || '').trim().toLowerCase();
  if (!targetName) return null;
  const dayName = getScheduleDayFromIso(record.date);
  const datedNameMatch = schedules.find(
    (s) =>
      s.status !== 'Cuti / Libur' &&
      (s.staffName || '').trim().toLowerCase() === targetName &&
      s.scheduleDate &&
      s.scheduleDate.trim().slice(0, 10) === record.date.slice(0, 10)
  );
  if (datedNameMatch) return datedNameMatch;

  return (
    schedules.find(
      (s) =>
        s.status !== 'Cuti / Libur' &&
        (s.staffName || '').trim().toLowerCase() === targetName &&
        (!s.scheduleDate || !s.scheduleDate.trim()) &&
        s.day === dayName
    ) || null
  );
};

export const resolveAttendanceScheduledTimes = (
  record: StaffAttendanceRecord,
  schedules: DutySchedule[]
): { startTime?: string; endTime?: string } => {
  const matchedShift = findShiftForAttendanceRecord(record, schedules);
  return {
    startTime: record.scheduledStartTime || matchedShift?.startTime,
    endTime: record.scheduledEndTime || matchedShift?.endTime
  };
};

export const AUTO_CHECKOUT_GRACE_MINUTES = 60;

const formatMinutesAsHHMM = (totalMinutes: number): string => {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(normalized / 60)).padStart(2, '0');
  const mm = String(normalized % 60).padStart(2, '0');
  return `${hh}:${mm}`;
};

const computeIsoDayDiff = (fromIso: string, toIso: string): number | null => {
  const m1 = String(fromIso || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const m2 = String(toIso || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m1 || !m2) return null;
  const utc1 = Date.UTC(Number(m1[1]), Number(m1[2]) - 1, Number(m1[3]));
  const utc2 = Date.UTC(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3]));
  if (!Number.isFinite(utc1) || !Number.isFinite(utc2)) return null;
  return Math.round((utc2 - utc1) / 86400000);
};

export interface CheckOutAvailabilityResult {
  canCheckOut: boolean;
  isLockedBeforeShiftEnd: boolean;
  hasShiftEnd: boolean;
  scheduledEndTime?: string;
  autoCheckOutDeadlineHHMM?: string;
  currentWibHHMM: string;
  reason: string;
}

/**
 * Mengevaluasi apakah tombol Check-Out boleh aktif saat ini.
 * Aturan:
 * - Jika pegawai memiliki jam akhir shift (misal 08.00–14.00), selama waktu masih < 14:00 WIB
 *   tombol Check-Out NON-AKTIF (`canCheckOut = false`) dan baru aktif mulai tepat pukul 14:00 WIB.
 * - Setelah jam akhir shift berakhir, batas Check-Out mandiri diperpanjang maksimal 1 jam
 *   (misal 14:00 -> maks 15:00 WIB) sebelum sistem melakukan Auto Check-Out.
 * - Sesi dari tanggal sebelumnya atau sesi tanpa jam akhir shift terjadwal tetap diizinkan.
 */
export const evaluateCheckOutAvailability = (params: {
  record: StaffAttendanceRecord | null | undefined;
  schedules: DutySchedule[];
  now?: Date;
}): CheckOutAvailabilityResult => {
  const wibNow = getWibDateTimeSnapshot(params.now);
  const rec = params.record;
  if (!rec || rec.status === 'Cuti' || rec.checkOutTime) {
    return {
      canCheckOut: false,
      isLockedBeforeShiftEnd: false,
      hasShiftEnd: false,
      currentWibHHMM: wibNow.hhmm,
      reason: ''
    };
  }

  // Sesi explicit Lembur di luar jadwal shift reguler tidak dikunci
  if (rec.status === 'Lembur' && rec.isSunday && rec.overtimeType === 'Lembur di Luar Jadwal') {
    return {
      canCheckOut: true,
      isLockedBeforeShiftEnd: false,
      hasShiftEnd: false,
      currentWibHHMM: wibNow.hhmm,
      reason: ''
    };
  }

  const { startTime, endTime } = resolveAttendanceScheduledTimes(rec, params.schedules);
  const endMins = parseTimeToMinutes(endTime);
  if (endMins === null || !endTime) {
    return {
      canCheckOut: true,
      isLockedBeforeShiftEnd: false,
      hasShiftEnd: false,
      currentWibHHMM: wibNow.hhmm,
      reason: ''
    };
  }

  const autoCheckOutDeadlineHHMM = formatMinutesAsHHMM(endMins + AUTO_CHECKOUT_GRACE_MINUTES);

  // Jika tanggal catatan sudah lewat (< hari ini WIB), check-out diperbolehkan
  if (rec.date < wibNow.isoDate) {
    return {
      canCheckOut: true,
      isLockedBeforeShiftEnd: false,
      hasShiftEnd: true,
      scheduledEndTime: endTime,
      autoCheckOutDeadlineHHMM,
      currentWibHHMM: wibNow.hhmm,
      reason: ''
    };
  }

  // Jika tanggal catatan di masa depan, kunci sampai jam berakhir shift tiba
  if (rec.date > wibNow.isoDate) {
    return {
      canCheckOut: false,
      isLockedBeforeShiftEnd: true,
      hasShiftEnd: true,
      scheduledEndTime: endTime,
      autoCheckOutDeadlineHHMM,
      currentWibHHMM: wibNow.hhmm,
      reason: `Check-Out dinonaktifkan selama jam jadwal shift. Tombol Check-Out aktif pukul ${endTime} WIB (toleransi maks. 1 jam hingga ${autoCheckOutDeadlineHHMM} WIB).`
    };
  }

  // Tangani shift normal di hari yang sama (endMins > startMins) vs lintas tengah malam
  const startMins = parseTimeToMinutes(startTime || rec.checkInTime);
  const isCrossMidnightShift = startMins !== null && endMins <= startMins;

  if (!isCrossMidnightShift && wibNow.totalMinutes < endMins) {
    return {
      canCheckOut: false,
      isLockedBeforeShiftEnd: true,
      hasShiftEnd: true,
      scheduledEndTime: endTime,
      autoCheckOutDeadlineHHMM,
      currentWibHHMM: wibNow.hhmm,
      reason: `Selama jam shift berlangsung, Check-Out dinonaktifkan dan baru aktif pada pukul ${endTime} WIB (batas maks. 1 jam hingga ${autoCheckOutDeadlineHHMM} WIB).`
    };
  }

  // Jika shift lintas tengah malam di tanggal yang sama saat baru masuk setelah startMins
  if (isCrossMidnightShift && startMins !== null && wibNow.totalMinutes >= startMins) {
    return {
      canCheckOut: false,
      isLockedBeforeShiftEnd: true,
      hasShiftEnd: true,
      scheduledEndTime: endTime,
      autoCheckOutDeadlineHHMM,
      currentWibHHMM: wibNow.hhmm,
      reason: `Selama jam shift berlangsung, Check-Out dinonaktifkan dan baru aktif pada pukul ${endTime} WIB (batas maks. 1 jam hingga ${autoCheckOutDeadlineHHMM} WIB).`
    };
  }

  return {
    canCheckOut: true,
    isLockedBeforeShiftEnd: false,
    hasShiftEnd: true,
    scheduledEndTime: endTime,
    autoCheckOutDeadlineHHMM,
    currentWibHHMM: wibNow.hhmm,
    reason: ''
  };
};

const isAttendanceRecordExpiredForAutoCheckOut = (
  record: StaffAttendanceRecord,
  schedules: DutySchedule[],
  wibNow: WibDateTimeSnapshot
): { expired: boolean; scheduledStartTime?: string; scheduledEndTime?: string } => {
  if (!record || record.status === 'Cuti') return { expired: false };
  const hasCheckIn = Boolean(record.checkInTime && record.checkInTime.trim() !== '');
  const hasCheckOut = Boolean(record.checkOutTime && record.checkOutTime.trim() !== '');
  if (!hasCheckIn || hasCheckOut) return { expired: false };

  // Jangan memotong otomatis sesi Lembur Minggu eksplisit yang sedang aktif di hari yang sama
  if (record.status === 'Lembur' && record.isSunday && record.date === wibNow.isoDate) {
    return { expired: false };
  }

  const { startTime, endTime } = resolveAttendanceScheduledTimes(record, schedules);
  const endMins = parseTimeToMinutes(endTime);
  if (endMins === null || !endTime) {
    return { expired: false };
  }

  const dayDiff = computeIsoDayDiff(record.date, wibNow.isoDate);
  if (dayDiff === null || dayDiff < 0) {
    return { expired: false };
  }

  const startMins = parseTimeToMinutes(startTime || record.checkInTime);
  const isCrossMidnightShift = startMins !== null && endMins <= startMins;

  // Jangan auto check-out mundur pada hari yang sama jika petugas baru check-in pada/setelah jam akhir jadwal lama (misal shift pengganti/sore)
  if (dayDiff === 0 && !isCrossMidnightShift) {
    const checkInMins = parseTimeToMinutes(record.checkInTime);
    if (checkInMins !== null && checkInMins >= endMins) {
      return { expired: false };
    }
  }

  // Batas maksimal Check-Out diperpanjang 1 jam (60 menit) dari jam akhir jadwal shift
  // Contoh: shift 08.00–14.00 -> Check-Out mandiri dibuka 14.00–14.59 WIB, otomatis check-out tepat 15.00 WIB
  const shiftEndAbsMins = isCrossMidnightShift ? 1440 + endMins : endMins;
  const deadlineAbsMins = shiftEndAbsMins + AUTO_CHECKOUT_GRACE_MINUTES;
  const elapsedAbsMins = dayDiff * 1440 + wibNow.totalMinutes;

  if (elapsedAbsMins >= deadlineAbsMins) {
    return { expired: true, scheduledStartTime: startTime, scheduledEndTime: endTime };
  }

  return { expired: false };
};

export interface AutoCheckOutBatchResult {
  records: StaffAttendanceRecord[];
  autoCheckedOutRecords: StaffAttendanceRecord[];
}

/**
 * Menutup otomatis catatan kehadiran yang belum Check-Out ketika waktu WIB telah
 * melewati batas maksimal 1 jam (60 menit) setelah jam akhir shift
 * (misal shift 08.00–14.00 -> Check-Out diperpanjang hingga 15.00 WIB, lalu otomatis check-out pkl 15.00 WIB
 * dengan jam pulang tercatat sesuai jam akhir shift 14.00 WIB).
 */
export const autoCheckOutExpiredAttendanceRecords = (params: {
  records: StaffAttendanceRecord[];
  schedules: DutySchedule[];
  now?: Date;
  skipRemoteSync?: boolean;
}): AutoCheckOutBatchResult => {
  const wibNow = getWibDateTimeSnapshot(params.now);
  const autoCheckedOutRecords: StaffAttendanceRecord[] = [];
  let changed = false;

  const updatedList = params.records.map((rec) => {
    if (rec.approvalStatus === 'Ditolak') return rec;
    const check = isAttendanceRecordExpiredForAutoCheckOut(rec, params.schedules, wibNow);
    if (!check.expired || !check.scheduledEndTime) return rec;

    changed = true;
    const baseRecord: StaffAttendanceRecord = {
      ...rec,
      scheduledStartTime: rec.scheduledStartTime || check.scheduledStartTime,
      scheduledEndTime: rec.scheduledEndTime || check.scheduledEndTime
    };
    const autoNoteTag = `[Auto Check-Out pkl ${wibNow.hhmm} WIB · Akhir shift ${check.scheduledEndTime} (+1 jam)]`;
    const mergedNotes = baseRecord.notes?.includes('[Auto Check-Out')
      ? baseRecord.notes
      : baseRecord.notes?.trim()
      ? `${baseRecord.notes.trim()} • ${autoNoteTag}`
      : autoNoteTag;

    const checkedOut = applyCheckOutOnRecord({
      record: {
        ...baseRecord,
        notes: mergedNotes
      },
      checkOutTime: check.scheduledEndTime,
      isOwnerAdmin: false,
      approverName: 'Otomatis (Akhir Shift)'
    });
    const finalCheckedOut: StaffAttendanceRecord = {
      ...checkedOut,
      updatedAt: getMonotonicIsoTimestamp(rec.updatedAt, checkedOut.updatedAt)
    };
    autoCheckedOutRecords.push(finalCheckedOut);
    return finalCheckedOut;
  });

  if (!changed) {
    return { records: params.records, autoCheckedOutRecords: [] };
  }

  saveLocalAttendanceRecords(updatedList);
  const tableName = getAttendanceTableName();
  for (const closedRec of autoCheckedOutRecords) {
    upsertCachedTableItem<StaffAttendanceRecord>(tableName, closedRec.id, closedRec);
  }

  if (!isDemoMode()) {
    for (const closedRec of autoCheckedOutRecords) {
      enqueueAttendanceUpsert(closedRec.id);
      if (!params.skipRemoteSync) {
        (async () => {
          try {
            const client = getSupabaseClient();
            if (client && !missingAttendanceTables.has(tableName)) {
              const { data: remoteRow } = await client
                .from(tableName)
                .select('*')
                .eq('id', closedRec.id)
                .maybeSingle();
              if (remoteRow) {
                const remoteRec = supabaseRowToAttendance(remoteRow);
                if (remoteRec.checkOutTime || isExplicitApjApprovalDecision(remoteRec)) {
                  const reconciled = mergeAttendanceRecordVersion(closedRec, remoteRec);
                  const latestList = loadLocalAttendanceRecords().map((r) =>
                    r.id === reconciled.id ? reconciled : r
                  );
                  saveLocalAttendanceRecords(latestList);
                  upsertCachedTableItem<StaffAttendanceRecord>(tableName, reconciled.id, reconciled);
                  if (remoteRec.checkOutTime && reconciled.approvalStatus === remoteRec.approvalStatus) {
                    dequeueAttendanceUpsert(closedRec.id);
                    return;
                  }
                }
              }
            }
            const res = await syncAttendanceRecordToSupabase(closedRec);
            if (res.success) dequeueAttendanceUpsert(closedRec.id);
          } catch {
            // keep pending upsert for next sync
          }
        })();
      }
    }
  }

  return {
    records: loadLocalAttendanceRecords(),
    autoCheckedOutRecords
  };
};

// ==================== GPS RADIUS VALIDATION (MAX 50 METER) ====================

export const DEFAULT_CHECKIN_RADIUS_METERS = 50;

export interface AttendanceTargetLocation {
  latitude: number;
  longitude: number;
  radiusMeters: number;
  sourceLabel: string;
}

export interface LocationVerificationResult {
  allowed: boolean;
  distanceMeters?: number;
  maxRadiusMeters: number;
  userLatitude?: number;
  userLongitude?: number;
  accuracyMeters?: number;
  targetSourceLabel?: string;
  reason?: string;
  errorCode?:
    | 'NO_CONFIG'
    | 'UNSUPPORTED'
    | 'PERMISSION_DENIED'
    | 'UNAVAILABLE'
    | 'TIMEOUT'
    | 'OUT_OF_RANGE';
}

export const haversineDistanceMeters = (
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number => {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

const isValidCoord = (val: unknown, min: number, max: number): val is number => {
  return (
    typeof val === 'number' &&
    Number.isFinite(val) &&
    val >= min &&
    val <= max
  );
};

const hasValidCoords = (lat: unknown, lng: unknown): boolean => {
  return isValidCoord(lat, -90, 90) && isValidCoord(lng, -180, 180) && !(lat === 0 && lng === 0);
};

export const resolveAttendanceTargetLocation = (
  branchId?: string
): AttendanceTargetLocation | null => {
  try {
    const rawProfile = demoGetItem('latisha_pharmacy_profile');
    if (rawProfile) {
      const parsed = JSON.parse(rawProfile) as {
        name?: string;
        latitude?: number;
        longitude?: number;
        checkInRadiusMeters?: number;
        branchLocations?: Record<
          string,
          { latitude: number; longitude: number; radiusMeters?: number }
        >;
      };

      const branchLoc = branchId ? parsed?.branchLocations?.[branchId] : undefined;
      const branchLat = branchLoc?.latitude;
      const branchLng = branchLoc?.longitude;
      if (
        branchLoc &&
        isValidCoord(branchLat, -90, 90) &&
        isValidCoord(branchLng, -180, 180) &&
        hasValidCoords(branchLat, branchLng)
      ) {
        const radius =
          typeof branchLoc.radiusMeters === 'number' && branchLoc.radiusMeters > 0
            ? Math.min(branchLoc.radiusMeters, DEFAULT_CHECKIN_RADIUS_METERS)
            : DEFAULT_CHECKIN_RADIUS_METERS;
        return {
          latitude: branchLat,
          longitude: branchLng,
          radiusMeters: radius,
          sourceLabel: parsed?.name ? `${parsed.name} (${branchId})` : `Cabang ${branchId}`
        };
      }

      const mainLat = parsed?.latitude;
      const mainLng = parsed?.longitude;
      if (
        isValidCoord(mainLat, -90, 90) &&
        isValidCoord(mainLng, -180, 180) &&
        hasValidCoords(mainLat, mainLng)
      ) {
        const radius =
          typeof parsed.checkInRadiusMeters === 'number' && parsed.checkInRadiusMeters > 0
            ? Math.min(parsed.checkInRadiusMeters, DEFAULT_CHECKIN_RADIUS_METERS)
            : DEFAULT_CHECKIN_RADIUS_METERS;
        return {
          latitude: mainLat,
          longitude: mainLng,
          radiusMeters: radius,
          sourceLabel: parsed?.name?.trim() || 'Apotek / Cabang Aktif'
        };
      }
    }

    if (branchId) {
      const rawBranches = demoGetItem('latisha_branches');
      if (rawBranches) {
        const branches = JSON.parse(rawBranches) as Array<{
          id?: string;
          name?: string;
          latitude?: number;
          longitude?: number;
        }>;
        const match = Array.isArray(branches) ? branches.find((b) => b.id === branchId) : undefined;
        const matchLat = match?.latitude;
        const matchLng = match?.longitude;
        if (
          match &&
          isValidCoord(matchLat, -90, 90) &&
          isValidCoord(matchLng, -180, 180) &&
          hasValidCoords(matchLat, matchLng)
        ) {
          return {
            latitude: matchLat,
            longitude: matchLng,
            radiusMeters: DEFAULT_CHECKIN_RADIUS_METERS,
            sourceLabel: match.name || 'Cabang Aktif'
          };
        }
      }
    }
  } catch {
    // ignore parse failure
  }
  return null;
};

export const verifyAttendanceLocationWithinRadius = async (options?: {
  branchId?: string;
  timeoutMs?: number;
}): Promise<LocationVerificationResult> => {
  const target = resolveAttendanceTargetLocation(options?.branchId);
  if (!target) {
    return {
      allowed: false,
      maxRadiusMeters: DEFAULT_CHECKIN_RADIUS_METERS,
      errorCode: 'NO_CONFIG',
      reason:
        'Check-In ditolak: Titik koordinat GPS lokasi Apotek/Cabang belum diatur. Silakan atur Latitude & Longitude pada Pengaturan Apotek -> Profil Apotek terlebih dahulu.'
    };
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return {
      allowed: false,
      maxRadiusMeters: target.radiusMeters,
      targetSourceLabel: target.sourceLabel,
      errorCode: 'UNSUPPORTED',
      reason:
        'Check-In ditolak: Perangkat atau browser tidak mendukung verifikasi lokasi GPS (Geolocation).'
    };
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const userLat = position.coords.latitude;
        const userLng = position.coords.longitude;
        const accuracyMeters = Math.round(position.coords.accuracy || 0);
        const distance = haversineDistanceMeters(
          userLat,
          userLng,
          target.latitude,
          target.longitude
        );
        const roundedDistance = Math.round(distance);

        if (distance > target.radiusMeters) {
          resolve({
            allowed: false,
            distanceMeters: roundedDistance,
            maxRadiusMeters: target.radiusMeters,
            userLatitude: userLat,
            userLongitude: userLng,
            accuracyMeters,
            targetSourceLabel: target.sourceLabel,
            errorCode: 'OUT_OF_RANGE',
            reason: `Check-In ditolak: Lokasi Anda berjarak ${roundedDistance} meter dari ${target.sourceLabel} (batas maksimal radius ${target.radiusMeters} meter).`
          });
          return;
        }

        resolve({
          allowed: true,
          distanceMeters: roundedDistance,
          maxRadiusMeters: target.radiusMeters,
          userLatitude: userLat,
          userLongitude: userLng,
          accuracyMeters,
          targetSourceLabel: target.sourceLabel
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          resolve({
            allowed: false,
            maxRadiusMeters: target.radiusMeters,
            targetSourceLabel: target.sourceLabel,
            errorCode: 'PERMISSION_DENIED',
            reason:
              'Check-In ditolak: Izin akses lokasi GPS ditolak oleh browser/perangkat. Mohon aktifkan izin lokasi lalu coba kembali.'
          });
          return;
        }
        if (err.code === err.TIMEOUT) {
          resolve({
            allowed: false,
            maxRadiusMeters: target.radiusMeters,
            targetSourceLabel: target.sourceLabel,
            errorCode: 'TIMEOUT',
            reason:
              'Check-In ditolak: Waktu verifikasi lokasi GPS habis (timeout). Pastikan GPS aktif lalu coba kembali.'
          });
          return;
        }
        resolve({
          allowed: false,
          maxRadiusMeters: target.radiusMeters,
          targetSourceLabel: target.sourceLabel,
          errorCode: 'UNAVAILABLE',
          reason:
            'Check-In ditolak: Titik lokasi GPS perangkat tidak dapat diverifikasi saat ini. Pastikan GPS aktif lalu coba lagi.'
        });
      },
      {
        enableHighAccuracy: true,
        timeout: options?.timeoutMs ?? 10000,
        maximumAge: 0
      }
    );
  });
};

// ==================== SCHEDULE-ATTENDANCE INTEGRATION & OVERDUE ALERT ====================

export const formatCheckInTimeDot = (hhmm?: string | null): string => {
  if (!hhmm) return '';
  const clean = String(hhmm).trim();
  const match = clean.match(/^(\d{1,2})[:.](\d{2})/);
  if (!match) return clean.replace(':', '.');
  return `${String(Number(match[1])).padStart(2, '0')}.${match[2]}`;
};

export const doesScheduleApplyToDate = (schedule: DutySchedule, isoDate: string): boolean => {
  const dated = (schedule.scheduleDate || '').trim().slice(0, 10);
  if (dated) {
    return dated === isoDate.slice(0, 10);
  }
  return schedule.day === getScheduleDayFromIso(isoDate);
};

export type ScheduleAttendanceBadgeState =
  | { kind: 'hadir'; label: string; record: StaffAttendanceRecord }
  | { kind: 'belum_masuk'; label: 'Belum Masuk' }
  | { kind: 'none' };

export const resolveScheduleAttendanceBadge = (params: {
  schedule: DutySchedule;
  dayIso: string;
  isToday: boolean;
  records: StaffAttendanceRecord[];
  now?: Date;
}): ScheduleAttendanceBadgeState => {
  const { schedule, dayIso, isToday, records } = params;
  const now = params.now || new Date();
  const cleanIso = dayIso.slice(0, 10);
  const targetName = (schedule.staffName || '').trim().toLowerCase();

  const exactMatch = records.find(
    (r) => r.date === cleanIso && r.scheduleId && r.scheduleId === schedule.id
  );
  const staffMatch =
    exactMatch ||
    records.find(
      (r) =>
        r.date === cleanIso &&
        (r.staffId === schedule.staffId ||
          (targetName !== '' && (r.staffName || '').trim().toLowerCase() === targetName))
    );

  if (staffMatch) {
    if (staffMatch.status === 'Cuti') {
      return { kind: 'none' };
    }
    if (staffMatch.checkInTime && staffMatch.checkInTime.trim() !== '') {
      return {
        kind: 'hadir',
        label: `Hadir pkl ${formatCheckInTimeDot(staffMatch.checkInTime)}`,
        record: staffMatch
      };
    }
  }

  if (schedule.status === 'Cuti / Libur') {
    return { kind: 'none' };
  }

  if (isToday && schedule.status === 'Aktif') {
    const startMins = parseTimeToMinutes(schedule.startTime);
    const nowMins = now.getHours() * 60 + now.getMinutes();
    if (startMins !== null && nowMins >= startMins) {
      return {
        kind: 'belum_masuk',
        label: 'Belum Masuk'
      };
    }
  }

  return { kind: 'none' };
};

export const findOverdueUncheckedSchedules = (params: {
  schedules: DutySchedule[];
  records: StaffAttendanceRecord[];
  now?: Date;
  graceMinutes?: number;
  targetStaffId?: string;
  targetStaffName?: string;
}): DutySchedule[] => {
  const now = params.now || new Date();
  const graceMinutes = params.graceMinutes ?? 5;
  const todayIso = getTodayIsoLocal(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const filterNameLower = (params.targetStaffName || '').trim().toLowerCase();

  return params.schedules.filter((sch) => {
    if (sch.status !== 'Aktif') return false;
    if (!doesScheduleApplyToDate(sch, todayIso)) return false;

    if (params.targetStaffId || filterNameLower) {
      const idMatch = params.targetStaffId ? sch.staffId === params.targetStaffId : false;
      const nameMatch = filterNameLower
        ? (sch.staffName || '').trim().toLowerCase() === filterNameLower
        : false;
      if (!idMatch && !nameMatch) return false;
    }

    const startMins = parseTimeToMinutes(sch.startTime);
    if (startMins === null) return false;
    if (nowMinutes < startMins + graceMinutes) return false;

    const endMins = parseTimeToMinutes(sch.endTime);
    if (endMins !== null && endMins > startMins && nowMinutes > endMins) {
      return false;
    }

    const badge = resolveScheduleAttendanceBadge({
      schedule: sch,
      dayIso: todayIso,
      isToday: true,
      records: params.records,
      now
    });
    return badge.kind === 'belum_masuk';
  });
};

const inMemoryOverdueAlertedKeys = new Set<string>();

export const hasTriggeredCheckInOverdueAlert = (isoDate: string, scheduleId: string): boolean => {
  const key = `${isoDate}::${scheduleId}`;
  if (inMemoryOverdueAlertedKeys.has(key)) return true;
  if (typeof window === 'undefined' || !window.sessionStorage) return false;
  try {
    const raw = window.sessionStorage.getItem(`latisha_checkin_overdue_alerted_${isoDate}`);
    if (!raw) return false;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) && arr.includes(scheduleId);
  } catch {
    return false;
  }
};

export const markTriggeredCheckInOverdueAlert = (isoDate: string, scheduleId: string): void => {
  const key = `${isoDate}::${scheduleId}`;
  inMemoryOverdueAlertedKeys.add(key);
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    const storageKey = `latisha_checkin_overdue_alerted_${isoDate}`;
    const raw = window.sessionStorage.getItem(storageKey);
    const arr: string[] = raw ? JSON.parse(raw) : [];
    if (!arr.includes(scheduleId)) {
      arr.push(scheduleId);
      window.sessionStorage.setItem(storageKey, JSON.stringify(arr));
    }
  } catch {
    // ignore sessionStorage failure
  }
};

// ================= MANDATORY CHECK-IN ACCESS GATE (EFFECTIVE 2026-12-01) =================

export const ATTENDANCE_GATE_EFFECTIVE_DATE = '2026-12-01';

export type AttendanceAccessState =
  | 'EXEMPT_DEMO'
  | 'EXEMPT_OWNER'
  | 'PRE_ENFORCEMENT'
  | 'ACTIVE_SHIFT'
  | 'NEEDS_CHECKIN'
  | 'ON_LEAVE'
  | 'CHECKED_OUT';

export interface AttendanceAccessGateResult {
  state: AttendanceAccessState;
  effectiveDate: string;
  todayIso: string;
  isEnforcedDate: boolean;
  canAccessDesktop: boolean;
  canAccessMobileOpname: boolean;
  canAccessMobileCekStok: boolean;
  canAccessMobileAntrean: boolean;
  canAccessMobileAbsensi: boolean;
  todayRecord: StaffAttendanceRecord | null;
}

/**
 * Menentukan apakah catatan kehadiran sudah benar-benar Check-Out saat ini (WIB).
 * - Jika `checkOutTime` kosong -> belum Check-Out (`false`).
 * - Jika tanggal catatan adalah hari ini (WIB) dan `checkOutTime` masih berada di waktu mendatang
 *   (misal pengajuan Lembur Terencana 08:00–17:00 saat baru pukul 10:45 WIB, atau jam pulang terencana
 *   yang belum tercapai) -> dianggap MASIH AKTIF (`false`) hingga jam tersebut tiba.
 * - Jika `checkOutTime` sudah tercapai/terlewati atau merupakan tanggal lampau -> sudah Check-Out (`true`).
 */
export const isAttendanceRecordCheckedOutNow = (
  record: StaffAttendanceRecord | null | undefined,
  now?: Date
): boolean => {
  if (!record || record.status === 'Cuti') return false;
  const checkOut = (record.checkOutTime || '').trim();
  if (!checkOut) return false;

  const wibNow = getWibDateTimeSnapshot(now);
  if (record.date === wibNow.isoDate) {
    const inMins = parseTimeToMinutes(record.checkInTime);
    const outMins = parseTimeToMinutes(checkOut);
    if (outMins !== null) {
      const isCrossMidnight = inMins !== null && outMins <= inMins;
      if (!isCrossMidnight && wibNow.totalMinutes < outMins) {
        return false;
      }
    }
  }
  return true;
};

/**
 * Resolves the best matching attendance record for a given staff member on a specific ISO date.
 * Prioritizes active checked-in shifts (without checkout, then with future planned checkout),
 * then completed shifts, then leave records, tie-breaking by latest updatedAt.
 */
export const findTodayAttendanceRecordForStaff = (params: {
  records: StaffAttendanceRecord[];
  todayIso: string;
  staffId?: string;
  staffName?: string;
  now?: Date;
}): StaffAttendanceRecord | null => {
  const { records, todayIso, staffId, staffName, now } = params;
  const cleanName = (staffName || '').trim().toLowerCase();
  if (!staffId && !cleanName) return null;

  const matches = records.filter((r) => {
    if (r.date !== todayIso) return false;
    const idMatch = Boolean(staffId && r.staffId && r.staffId === staffId);
    const nameMatch = Boolean(
      cleanName && r.staffName && r.staffName.trim().toLowerCase() === cleanName
    );
    return idMatch || nameMatch;
  });

  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0];

  const rankRecord = (r: StaffAttendanceRecord): number => {
    const hasCheckIn = Boolean(r.checkInTime && r.checkInTime.trim() !== '');
    const hasCheckOut = Boolean(r.checkOutTime && r.checkOutTime.trim() !== '');
    const isCheckedOutNow = isAttendanceRecordCheckedOutNow(r, now);
    if (r.status !== 'Cuti' && hasCheckIn && !hasCheckOut) return 4;
    if (r.status !== 'Cuti' && hasCheckIn && !isCheckedOutNow) return 3;
    if (r.status !== 'Cuti' && hasCheckIn && isCheckedOutNow) return 2;
    if (r.status === 'Cuti') return 1;
    return 0;
  };

  return [...matches].sort((a, b) => {
    const rankDiff = rankRecord(b) - rankRecord(a);
    if (rankDiff !== 0) return rankDiff;
    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  })[0];
};

/**
 * Evaluates mandatory Check-In access gate policy effective 1 Desember 2026:
 * - Demo Mode is exempt.
 * - APJ / Owner accounts are exempt.
 * - All non-APJ/Owner accounts require Check-In starting 2026-12-01.
 * - After Check-Out (when checkOutTime has actually been reached/passed), non-APJ/Owner staff
 *   can ONLY access Cek Stok (and Absensi summary) in Mode Mobile.
 */
export const evaluateAttendanceAccessGate = (params: {
  records: StaffAttendanceRecord[];
  staffId?: string;
  staffName?: string;
  isOwnerAdmin: boolean;
  isDemo: boolean;
  todayIso?: string;
  now?: Date;
}): AttendanceAccessGateResult => {
  const todayIso = params.todayIso || getWibDateTimeSnapshot(params.now).isoDate;
  const isEnforcedDate = todayIso >= ATTENDANCE_GATE_EFFECTIVE_DATE;

  const todayRecord = findTodayAttendanceRecordForStaff({
    records: params.records,
    todayIso,
    staffId: params.staffId,
    staffName: params.staffName,
    now: params.now
  });

  if (params.isDemo) {
    return {
      state: 'EXEMPT_DEMO',
      effectiveDate: ATTENDANCE_GATE_EFFECTIVE_DATE,
      todayIso,
      isEnforcedDate,
      canAccessDesktop: true,
      canAccessMobileOpname: true,
      canAccessMobileCekStok: true,
      canAccessMobileAntrean: true,
      canAccessMobileAbsensi: true,
      todayRecord
    };
  }

  if (params.isOwnerAdmin) {
    return {
      state: 'EXEMPT_OWNER',
      effectiveDate: ATTENDANCE_GATE_EFFECTIVE_DATE,
      todayIso,
      isEnforcedDate,
      canAccessDesktop: true,
      canAccessMobileOpname: true,
      canAccessMobileCekStok: true,
      canAccessMobileAntrean: true,
      canAccessMobileAbsensi: true,
      todayRecord
    };
  }

  if (!isEnforcedDate) {
    return {
      state: 'PRE_ENFORCEMENT',
      effectiveDate: ATTENDANCE_GATE_EFFECTIVE_DATE,
      todayIso,
      isEnforcedDate: false,
      canAccessDesktop: true,
      canAccessMobileOpname: true,
      canAccessMobileCekStok: true,
      canAccessMobileAntrean: true,
      canAccessMobileAbsensi: true,
      todayRecord
    };
  }

  // Enforced (>= 2026-12-01) for all non-APJ/Owner accounts
  if (todayRecord) {
    if (todayRecord.status === 'Cuti') {
      return {
        state: 'ON_LEAVE',
        effectiveDate: ATTENDANCE_GATE_EFFECTIVE_DATE,
        todayIso,
        isEnforcedDate: true,
        canAccessDesktop: false,
        canAccessMobileOpname: false,
        canAccessMobileCekStok: false,
        canAccessMobileAntrean: false,
        canAccessMobileAbsensi: true,
        todayRecord
      };
    }

    const hasCheckIn = Boolean(todayRecord.checkInTime && todayRecord.checkInTime.trim() !== '');
    const isCheckedOutNow = isAttendanceRecordCheckedOutNow(todayRecord, params.now);

    if (hasCheckIn && !isCheckedOutNow) {
      return {
        state: 'ACTIVE_SHIFT',
        effectiveDate: ATTENDANCE_GATE_EFFECTIVE_DATE,
        todayIso,
        isEnforcedDate: true,
        canAccessDesktop: true,
        canAccessMobileOpname: true,
        canAccessMobileCekStok: true,
        canAccessMobileAntrean: true,
        canAccessMobileAbsensi: true,
        todayRecord
      };
    }

    if (hasCheckIn && isCheckedOutNow) {
      return {
        state: 'CHECKED_OUT',
        effectiveDate: ATTENDANCE_GATE_EFFECTIVE_DATE,
        todayIso,
        isEnforcedDate: true,
        canAccessDesktop: false,
        canAccessMobileOpname: false,
        canAccessMobileCekStok: true,
        canAccessMobileAntrean: false,
        canAccessMobileAbsensi: true,
        todayRecord
      };
    }
  }

  return {
    state: 'NEEDS_CHECKIN',
    effectiveDate: ATTENDANCE_GATE_EFFECTIVE_DATE,
    todayIso,
    isEnforcedDate: true,
    canAccessDesktop: false,
    canAccessMobileOpname: false,
    canAccessMobileCekStok: false,
    canAccessMobileAntrean: false,
    canAccessMobileAbsensi: true,
    todayRecord
  };
};

export const renameStaffIdInAttendanceRecords = async (
  oldStaffId: string,
  newStaffId: string,
  newStaffName?: string
): Promise<{ updatedLocalCount: number; syncedToCloud: boolean }> => {
  const cleanOldId = String(oldStaffId || '').trim();
  const cleanNewId = String(newStaffId || '').trim();
  const cleanNewName = String(newStaffName || '').trim();
  if (!cleanOldId || !cleanNewId || cleanOldId === cleanNewId) {
    return { updatedLocalCount: 0, syncedToCloud: false };
  }

  const nowIso = new Date().toISOString();
  const tableName = getAttendanceTableName();
  const current = loadLocalAttendanceRecords();
  const changedRecords: StaffAttendanceRecord[] = [];
  const nextList = current.map((rec) => {
    if (String(rec.staffId || '').trim() !== cleanOldId) return rec;
    const updated: StaffAttendanceRecord = {
      ...rec,
      staffId: cleanNewId,
      ...(cleanNewName ? { staffName: cleanNewName } : {}),
      updatedAt: nowIso
    };
    changedRecords.push(updated);
    return updated;
  });

  if (changedRecords.length > 0) {
    saveLocalAttendanceRecords(nextList);
    for (const rec of changedRecords) {
      upsertCachedTableItem<StaffAttendanceRecord>(tableName, rec.id, rec);
    }
  }

  let syncedToCloud = false;
  if (!isDemoMode()) {
    try {
      const client = getSupabaseClient();
      if (client && !missingAttendanceTables.has(tableName)) {
        const updatePayload: Record<string, any> = {
          staff_id: cleanNewId,
          updated_at: nowIso
        };
        if (cleanNewName) updatePayload.staff_name = cleanNewName;
        const { error } = await client
          .from(tableName)
          .update(updatePayload)
          .eq('staff_id', cleanOldId);
        if (!error) {
          syncedToCloud = true;
        }
      }
    } catch {
      // ignore cloud error; local fallback already updated
    }

    if (changedRecords.length > 0) {
      try {
        await pushBulkAttendanceToServer(nextList);
      } catch {
        // ignore server bridge fallback error
      }
    }
  }

  return { updatedLocalCount: changedRecords.length, syncedToCloud };
};



