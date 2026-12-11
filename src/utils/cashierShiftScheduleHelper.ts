import { CashierShiftSession, DutySchedule, ScheduleDay, Staff } from '../types';

export const MAX_PHARMACY_END_MINUTES = 20 * 60; // Operasional Apotek maksimal 20:00 WIB

export const PHARMACY_DEFAULT_SHIFT_OPTIONS = [
  'Shift Pagi (08:00 - 14:00)',
  'Shift Siang (14:00 - 20:00)',
  'Full Day (08:00 - 20:00)'
] as const;

const LEGACY_HARDCODED_SHIFT_LABELS = new Set([
  'shift siang (14:00 - 21:00)',
  'shift malam (21:00 - 07:00)',
  'shift pagi (07:00 - 14:00)',
  'shift reguler / full day'
]);

const pad2 = (n: number): string => String(Math.max(0, Math.floor(n))).padStart(2, '0');

export const parseTimeToMinutesSafe = (raw?: string): number | null => {
  if (!raw) return null;
  const match = String(raw).trim().match(/(\d{1,2})[:.](\d{2})/);
  if (!match) return null;
  const hh = Number.parseInt(match[1], 10);
  const mm = Number.parseInt(match[2], 10);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
};

export const normalizeHHMM = (raw?: string): string | null => {
  const mins = parseTimeToMinutesSafe(raw);
  if (mins === null) return null;
  return `${pad2(Math.floor(mins / 60))}:${pad2(mins % 60)}`;
};

export const clampTimeToMaxOperational = (
  raw?: string,
  maxMinutes: number = MAX_PHARMACY_END_MINUTES
): string => {
  const mins = parseTimeToMinutesSafe(raw);
  if (mins === null) return '20:00';
  const clamped = Math.min(mins, maxMinutes);
  return `${pad2(Math.floor(clamped / 60))}:${pad2(clamped % 60)}`;
};

export const getScheduleDayFromYMD = (isoDate: string): ScheduleDay | null => {
  const parts = String(isoDate || '').trim().slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const d = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
  const map: Record<number, ScheduleDay> = {
    0: 'Minggu',
    1: 'Senin',
    2: 'Selasa',
    3: 'Rabu',
    4: 'Kamis',
    5: 'Jumat',
    6: 'Sabtu'
  };
  return map[d.getDay()] || null;
};

export const normalizeStaffNameCore = (rawName?: string): string => {
  return String(rawName || '')
    .toLowerCase()
    .replace(
      /\b(apt|dr|drs|drg|ns|s\.farm|sfarm|a\.md\.far|amdfar|a\.md\.kep|amdkep|s\.kep|skep|s\.si|ssi|m\.farm|mfarm|m\.kes|mkes|a\.md|amd|kep|farm|keb|str)\b\.?/gi,
      ' '
    )
    .replace(/[,.\-_/()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

export const isSameStaffOrCashierName = (a?: string, b?: string): boolean => {
  const lowA = String(a || '').trim().toLowerCase();
  const lowB = String(b || '').trim().toLowerCase();
  if (!lowA || !lowB) return false;
  if (lowA === lowB) return true;
  const coreA = normalizeStaffNameCore(lowA);
  const coreB = normalizeStaffNameCore(lowB);
  if (!coreA || !coreB) return false;
  if (coreA === coreB) return true;
  if (coreA.length >= 4 && coreB.length >= 4) {
    return coreA.includes(coreB) || coreB.includes(coreA);
  }
  return false;
};

export const findStaffByCashierName = (
  cashierName: string,
  staffList: Staff[] = []
): Staff | null => {
  const clean = String(cashierName || '').trim();
  if (!clean || !Array.isArray(staffList) || staffList.length === 0) return null;
  const low = clean.toLowerCase();
  const exact = staffList.find((s) => String(s.name || '').trim().toLowerCase() === low);
  if (exact) return exact;

  const core = normalizeStaffNameCore(clean);
  if (core) {
    const coreMatch = staffList.find((s) => normalizeStaffNameCore(s.name) === core);
    if (coreMatch) return coreMatch;
  }

  return staffList.find((s) => isSameStaffOrCashierName(s.name, clean)) || null;
};

export const formatDutyScheduleShiftLabel = (sch: DutySchedule): string => {
  const start = normalizeHHMM(sch.startTime) || '08:00';
  const end = clampTimeToMaxOperational(sch.endTime || '20:00');
  const rawLabel = String(sch.sessionLabel || '').trim() || 'Jadwal Dinas';
  const clampedEmbedded = rawLabel.replace(
    /(\d{1,2}[:.]\d{2})\s*(?:-|–|—)\s*(\d{1,2}[:.]\d{2})/g,
    (_full, sPart: string, ePart: string) => {
      const sNorm = normalizeHHMM(sPart) || start;
      const eNorm = clampTimeToMaxOperational(ePart);
      return `${sNorm} - ${eNorm}`;
    }
  );
  if (/\d{1,2}[:.]\d{2}\s*(?:-|–|—)\s*\d{1,2}[:.]\d{2}/.test(clampedEmbedded)) {
    return clampedEmbedded;
  }
  return `${clampedEmbedded} (${start} - ${end})`;
};

export const findMatchingSchedulesForCashierOnDate = (params: {
  cashierName: string;
  isoDate: string;
  staffList?: Staff[];
  schedules?: DutySchedule[];
  openTime?: string;
  hintShiftName?: string;
}): DutySchedule[] => {
  const { cashierName, isoDate, staffList = [], schedules = [], openTime, hintShiftName } = params;
  if (!cashierName || !isoDate || !Array.isArray(schedules) || schedules.length === 0) {
    return [];
  }

  const matchedStaff = findStaffByCashierName(cashierName, staffList);
  const belongsToCashier = (sch: DutySchedule): boolean => {
    if (matchedStaff && sch.staffId && sch.staffId === matchedStaff.id) return true;
    return isSameStaffOrCashierName(sch.staffName, cashierName);
  };

  const activeForStaff = schedules.filter(
    (s) => s.status !== 'Cuti / Libur' && belongsToCashier(s)
  );
  if (activeForStaff.length === 0) return [];

  const targetYMD = isoDate.trim().slice(0, 10);
  const datedMatches = activeForStaff.filter(
    (s) => s.scheduleDate && s.scheduleDate.trim().slice(0, 10) === targetYMD
  );

  const dayName = getScheduleDayFromYMD(targetYMD);
  const recurringMatches = dayName
    ? activeForStaff.filter(
        (s) => (!s.scheduleDate || !s.scheduleDate.trim()) && s.day === dayName
      )
    : [];

  const pool = datedMatches.length > 0 ? datedMatches : recurringMatches;
  if (pool.length <= 1) return pool;

  const openMins = parseTimeToMinutesSafe(openTime);
  const hintLow = String(hintShiftName || '').toLowerCase();

  const scoreCandidate = (sch: DutySchedule): number => {
    let score = 0;
    const sMin = parseTimeToMinutesSafe(sch.startTime) ?? 8 * 60;
    const eMin = parseTimeToMinutesSafe(sch.endTime) ?? MAX_PHARMACY_END_MINUTES;

    if (sch.serviceUnit === 'Kasir & Front Office') score += 20;
    else if (sch.serviceUnit === 'Konseling Farmasi') score += 10;

    if (openMins !== null) {
      if (openMins >= sMin - 90 && openMins <= eMin) {
        score += 100;
      }
      score -= Math.abs(openMins - sMin) / 60;
    }

    if (hintLow.includes('siang') || hintLow.includes('sore') || hintLow.includes('14:00')) {
      if (sMin >= 12 * 60) score += 45;
    } else if (hintLow.includes('pagi') || hintLow.includes('07:00') || hintLow.includes('08:00')) {
      if (sMin < 12 * 60) score += 45;
    }

    return score;
  };

  return [...pool].sort((a, b) => scoreCandidate(b) - scoreCandidate(a));
};

export const isLegacyOrOvertimeShiftName = (rawShiftName?: string): boolean => {
  const clean = String(rawShiftName || '').trim();
  if (!clean) return true;
  if (LEGACY_HARDCODED_SHIFT_LABELS.has(clean.toLowerCase())) return true;
  const rangeMatch = clean.match(/(\d{1,2})[:.](\d{2})\s*(?:-|–|—)\s*(\d{1,2})[:.](\d{2})/);
  if (rangeMatch) {
    const endMins = Number(rangeMatch[3]) * 60 + Number(rangeMatch[4]);
    if (endMins > MAX_PHARMACY_END_MINUTES) return true;
  }
  return clean.includes('21:00') || clean.includes('21.00');
};

export const sanitizeLegacyShiftNameWithoutSchedule = (rawShiftName?: string): string => {
  const clean = String(rawShiftName || '').trim();
  if (!clean) return PHARMACY_DEFAULT_SHIFT_OPTIONS[0];
  if (clean.toLowerCase() === 'shift malam (21:00 - 07:00)') {
    return 'Shift Siang (14:00 - 20:00)';
  }
  const replaced = clean.replace(
    /(\d{1,2}[:.]\d{2})\s*(?:-|–|—)\s*(\d{1,2}[:.]\d{2})/g,
    (_full, startPart: string, endPart: string) => {
      const startNorm = normalizeHHMM(startPart) || '08:00';
      const endNorm = clampTimeToMaxOperational(endPart);
      return `${startNorm} - ${endNorm}`;
    }
  );
  return replaced.replace(/21[:.]00/g, '20:00');
};

export const resolveCashierShiftScheduleMeta = (
  shift: Pick<CashierShiftSession, 'cashierName' | 'openDate' | 'openTime' | 'shiftName'>,
  staffList: Staff[] = [],
  schedules: DutySchedule[] = []
): { resolvedShiftName: string; matchedSchedule: DutySchedule | null } => {
  const matches = findMatchingSchedulesForCashierOnDate({
    cashierName: shift.cashierName,
    isoDate: shift.openDate,
    staffList,
    schedules,
    openTime: shift.openTime,
    hintShiftName: shift.shiftName
  });
  if (matches.length > 0) {
    const best = matches[0];
    return {
      resolvedShiftName: formatDutyScheduleShiftLabel(best),
      matchedSchedule: best
    };
  }
  return {
    resolvedShiftName: sanitizeLegacyShiftNameWithoutSchedule(shift.shiftName),
    matchedSchedule: null
  };
};

export const getDefaultOpenShiftOption = (params: {
  cashierName: string;
  isoDate: string;
  staffList?: Staff[];
  schedules?: DutySchedule[];
  now?: Date;
}): string => {
  const now = params.now || new Date();
  const nowTime = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  const matches = findMatchingSchedulesForCashierOnDate({
    cashierName: params.cashierName,
    isoDate: params.isoDate,
    staffList: params.staffList,
    schedules: params.schedules,
    openTime: nowTime
  });
  if (matches.length > 0) {
    return formatDutyScheduleShiftLabel(matches[0]);
  }
  return now.getHours() >= 13
    ? PHARMACY_DEFAULT_SHIFT_OPTIONS[1]
    : PHARMACY_DEFAULT_SHIFT_OPTIONS[0];
};

export interface ShiftDropdownOption {
  value: string;
  label: string;
  isFromDutySchedule: boolean;
}

export const buildOpenShiftDropdownOptions = (params: {
  cashierName: string;
  isoDate: string;
  staffList?: Staff[];
  schedules?: DutySchedule[];
}): ShiftDropdownOption[] => {
  const { cashierName, isoDate, staffList = [], schedules = [] } = params;
  const options: ShiftDropdownOption[] = [];
  const seenValues = new Set<string>();

  const todayMatches = findMatchingSchedulesForCashierOnDate({
    cashierName,
    isoDate,
    staffList,
    schedules
  });
  todayMatches.forEach((sch) => {
    const value = formatDutyScheduleShiftLabel(sch);
    if (seenValues.has(value)) return;
    seenValues.add(value);
    options.push({
      value,
      label: `${value} — Jadwal Petugas Hari Ini`,
      isFromDutySchedule: true
    });
  });

  // Also include other active schedules belonging to the selected cashier (e.g. if opening shift on a replacement day)
  const matchedStaff = findStaffByCashierName(cashierName, staffList);
  schedules
    .filter((s) => {
      if (s.status === 'Cuti / Libur') return false;
      if (matchedStaff && s.staffId && s.staffId === matchedStaff.id) return true;
      return isSameStaffOrCashierName(s.staffName, cashierName);
    })
    .forEach((sch) => {
      const value = formatDutyScheduleShiftLabel(sch);
      if (seenValues.has(value)) return;
      seenValues.add(value);
      options.push({
        value,
        label: `${value} — Jadwal Petugas (${sch.day})`,
        isFromDutySchedule: true
      });
    });

  PHARMACY_DEFAULT_SHIFT_OPTIONS.forEach((preset) => {
    if (seenValues.has(preset)) return;
    seenValues.add(preset);
    options.push({
      value: preset,
      label: preset,
      isFromDutySchedule: false
    });
  });

  return options;
};
