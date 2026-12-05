import {
  Staff,
  StaffRole,
  isOwnerAdminRole,
  isPrimaryOwnerStaffRecord
} from '../types';

export const NON_APJ_ACCESS_START_HOUR = 7;
export const NON_APJ_ACCESS_START_MINUTE = 0;
export const NON_APJ_ACCESS_END_HOUR = 20;
export const NON_APJ_ACCESS_END_MINUTE = 30;

export const NON_APJ_ACCESS_START_MINUTES =
  NON_APJ_ACCESS_START_HOUR * 60 + NON_APJ_ACCESS_START_MINUTE; // 07:00 WIB = 420
export const NON_APJ_ACCESS_END_MINUTES =
  NON_APJ_ACCESS_END_HOUR * 60 + NON_APJ_ACCESS_END_MINUTE; // 20:30 WIB = 1230

export const NON_APJ_ACCESS_WINDOW_LABEL = '07.00 – 20.30 WIB';
export const NON_APJ_NEXT_OPEN_LABEL = '07.00 WIB';

export interface WibTimeInfo {
  hour: number;
  minute: number;
  second: number;
  totalMinutes: number;
  formattedTime: string; // e.g. "21.15 WIB"
  formattedTimeColon: string; // e.g. "21:15 WIB"
  formattedTimeWithSeconds: string; // e.g. "21:15:08 WIB"
}

export interface OperationalHoursAccessResult {
  allowed: boolean;
  isLocked: boolean;
  isApjExempt: boolean;
  isWithinHours: boolean;
  wibTime: WibTimeInfo;
  windowLabel: string;
  nextOpenLabel: string;
  lockReason: string;
}

const pad2 = (n: number): string => String(Math.max(0, Math.floor(n))).padStart(2, '0');

/**
 * Mengambil komponen waktu saat ini secara ketat pada zona waktu WIB (Asia/Jakarta, UTC+7),
 * terlepas dari pengaturan zona waktu browser atau perangkat pengguna.
 */
export const getWibTimeInfo = (now: Date = new Date()): WibTimeInfo => {
  let hour: number | null = null;
  let minute: number | null = null;
  let second: number | null = null;

  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    const parts = formatter.formatToParts(now);
    const hPart = parts.find((p) => p.type === 'hour')?.value;
    const mPart = parts.find((p) => p.type === 'minute')?.value;
    const sPart = parts.find((p) => p.type === 'second')?.value;
    if (hPart !== undefined && mPart !== undefined && sPart !== undefined) {
      const parsedH = Number.parseInt(hPart, 10);
      const parsedM = Number.parseInt(mPart, 10);
      const parsedS = Number.parseInt(sPart, 10);
      if (Number.isFinite(parsedH) && Number.isFinite(parsedM) && Number.isFinite(parsedS)) {
        hour = parsedH === 24 ? 0 : parsedH;
        minute = parsedM;
        second = parsedS;
      }
    }
  } catch {
    // Fallback ke perhitungan matematis UTC+7 di bawah
  }

  if (hour === null || minute === null || second === null) {
    const wibMs = now.getTime() + 7 * 60 * 60 * 1000;
    const wibDate = new Date(wibMs);
    hour = wibDate.getUTCHours();
    minute = wibDate.getUTCMinutes();
    second = wibDate.getUTCSeconds();
  }

  const totalMinutes = hour * 60 + minute;
  const hh = pad2(hour);
  const mm = pad2(minute);
  const ss = pad2(second);

  return {
    hour,
    minute,
    second,
    totalMinutes,
    formattedTime: `${hh}.${mm} WIB`,
    formattedTimeColon: `${hh}:${mm} WIB`,
    formattedTimeWithSeconds: `${hh}:${mm}:${ss} WIB`
  };
};

/**
 * Mengembalikan true jika waktu WIB saat ini berada dalam rentang jam operasional non-APJ:
 * 07.00 WIB (inklusif) hingga sebelum 20.30 WIB (terkunci mulai tepat pukul 20.30 WIB).
 */
export const isWithinNonApjOperationalHours = (now: Date = new Date()): boolean => {
  const { totalMinutes } = getWibTimeInfo(now);
  return (
    totalMinutes >= NON_APJ_ACCESS_START_MINUTES &&
    totalMinutes < NON_APJ_ACCESS_END_MINUTES
  );
};

/**
 * Hanya akun APJ / Owner yang dikecualikan (bebas akses 24 jam).
 * Seluruh petugas non-APJ (Apoteker pendamping, Dokter, Perawat, Bidan, Kasir/FO, dll.)
 * tunduk pada pembatasan jam operasional 07.00 – 20.30 WIB.
 */
export const isApjOperationalHoursExempt = (params: {
  role?: string | null;
  roles?: Array<StaffRole | string> | null;
  staff?: Pick<Staff, 'id' | 'name' | 'role' | 'roles'> | null;
}): boolean => {
  const { role, roles, staff } = params;
  if (role && isOwnerAdminRole(role)) return true;
  if (Array.isArray(roles) && roles.some((r) => isOwnerAdminRole(r))) return true;
  if (staff) {
    if (isOwnerAdminRole(staff.role)) return true;
    if (Array.isArray(staff.roles) && staff.roles.some((r) => isOwnerAdminRole(r))) return true;
    if (isPrimaryOwnerStaffRecord(staff)) return true;
  }
  return false;
};

/**
 * Evaluasi aturan akses operasional petugas non-APJ (07.00 – 20.30 WIB).
 * - Akun APJ / Owner: selalu diizinkan (24 jam).
 * - Mode Demo Sandbox: selalu diizinkan agar pratinjau tidak terblokir.
 * - Petugas non-APJ: hanya diizinkan pada pukul 07.00 – 20.30 WIB.
 */
export const evaluateOperationalHoursAccess = (params: {
  role?: string | null;
  roles?: Array<StaffRole | string> | null;
  staff?: Pick<Staff, 'id' | 'name' | 'role' | 'roles'> | null;
  isDemo?: boolean;
  now?: Date;
}): OperationalHoursAccessResult => {
  const wibTime = getWibTimeInfo(params.now);
  const isWithinHours =
    wibTime.totalMinutes >= NON_APJ_ACCESS_START_MINUTES &&
    wibTime.totalMinutes < NON_APJ_ACCESS_END_MINUTES;
  const isApjExempt = isApjOperationalHoursExempt({
    role: params.role,
    roles: params.roles,
    staff: params.staff
  });
  const allowed = Boolean(params.isDemo) || isApjExempt || isWithinHours;

  const lockReason = allowed
    ? ''
    : `Akses petugas non-APJ dibatasi pada jam operasional ${NON_APJ_ACCESS_WINDOW_LABEL} (saat ini ${wibTime.formattedTime}). Silakan akses kembali mulai pukul ${NON_APJ_NEXT_OPEN_LABEL} atau masuk menggunakan akun APJ / Owner.`;

  return {
    allowed,
    isLocked: !allowed,
    isApjExempt,
    isWithinHours,
    wibTime,
    windowLabel: NON_APJ_ACCESS_WINDOW_LABEL,
    nextOpenLabel: NON_APJ_NEXT_OPEN_LABEL,
    lockReason
  };
};
