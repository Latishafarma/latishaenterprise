import { Staff, getStaffActiveRoles, isOwnerAdminRole } from '../types';

export interface EditWindowEvaluation {
  isOlderThan24h: boolean;
  elapsedHours: number;
  elapsedLabel: string;
  initialInputLabel: string;
  initialTimestampMs: number;
}

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

const stripTitles = (name: string): string => {
  return name
    .replace(/\b(apt|dr|drg|ns|prof|hj|h)\b\.?\s*/gi, '')
    .replace(
      /,\s*(s\.?farm|m\.?farm|sp\.?pd|sp\.?a|sp\.?og|s\.?kep|a\.?md\.?far|a\.?md\.?kep|s\.?ked|m\.?kes|apt)\b.*/gi,
      ''
    )
    .replace(/[^a-zA-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

const normalizeStr = (str: string): string => str.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Parses a record's initial creation timestamp in milliseconds without any network or database overhead.
 */
export function parseRecordInitialTimestampMs(input: {
  date?: string | null;
  time?: string | null;
  createdAt?: string | null;
  id?: string | null;
}): number {
  // 1. Prefer explicit ISO createdAt timestamp when valid
  if (input.createdAt) {
    const parsedCreated = Date.parse(String(input.createdAt).trim());
    if (Number.isFinite(parsedCreated) && parsedCreated > 946684800000) {
      return parsedCreated;
    }
  }

  const rawDate = String(input.date || '').trim();
  const rawTime = String(input.time || '')
    .replace(/\bWIB\b|\bWITA\b|\bWIT\b/gi, '')
    .trim();

  // 2. Try parsing date + time
  if (rawDate) {
    // Check if rawDate is YYYY-MM-DD (optionally with time)
    const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s,]+(.+))?$/.exec(rawDate);
    if (ymdMatch) {
      const year = Number(ymdMatch[1]);
      const month = Number(ymdMatch[2]) - 1;
      const day = Number(ymdMatch[3]);
      const embeddedTime = ymdMatch[4] ? ymdMatch[4].trim() : '';
      const timeSource = rawTime || embeddedTime;
      if (timeSource) {
        const timeMatch = /(\d{1,2})[:.](\d{1,2})(?:[:.](\d{1,2}))?/.exec(timeSource);
        if (timeMatch) {
          const hh = Math.min(23, Math.max(0, Number(timeMatch[1]) || 0));
          const mm = Math.min(59, Math.max(0, Number(timeMatch[2]) || 0));
          const ss = Math.min(59, Math.max(0, Number(timeMatch[3]) || 0));
          return new Date(year, month, day, hh, mm, ss).getTime();
        }
      }
      // Check if ID has an embedded 13-digit epoch timestamp on that same date
      if (input.id) {
        const idEpochMatch = /(1[6-9]\d{11})/.exec(String(input.id));
        if (idEpochMatch) {
          const idMs = Number(idEpochMatch[1]);
          if (Number.isFinite(idMs)) return idMs;
        }
      }
      return new Date(year, month, day, 0, 0, 0).getTime();
    }

    // Check if rawDate is DD/MM/YYYY or DD-MM-YYYY (optionally with time)
    const dmyMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[T\s,]+(.+))?$/.exec(rawDate);
    if (dmyMatch) {
      const day = Number(dmyMatch[1]);
      const month = Number(dmyMatch[2]) - 1;
      const year = Number(dmyMatch[3]);
      const embeddedTime = dmyMatch[4] ? dmyMatch[4].trim() : '';
      const timeSource = rawTime || embeddedTime;
      if (timeSource) {
        const timeMatch = /(\d{1,2})[:.](\d{1,2})(?:[:.](\d{1,2}))?/.exec(timeSource);
        if (timeMatch) {
          const hh = Math.min(23, Math.max(0, Number(timeMatch[1]) || 0));
          const mm = Math.min(59, Math.max(0, Number(timeMatch[2]) || 0));
          const ss = Math.min(59, Math.max(0, Number(timeMatch[3]) || 0));
          return new Date(year, month, day, hh, mm, ss).getTime();
        }
      }
      return new Date(year, month, day, 0, 0, 0).getTime();
    }

    // Fallback Date.parse
    const directMs = Date.parse(rawDate);
    if (Number.isFinite(directMs) && directMs > 946684800000) {
      return directMs;
    }
  }

  // 3. Fallback to embedded 13-digit epoch ms inside record ID
  if (input.id) {
    const idEpochMatch = /(1[6-9]\d{11})/.exec(String(input.id));
    if (idEpochMatch) {
      const idMs = Number(idEpochMatch[1]);
      if (Number.isFinite(idMs)) return idMs;
    }
  }

  return 0;
}

/**
 * Evaluates whether a record's initial creation time has exceeded 24 hours.
 * Pure in-memory calculation — 0 impact on application or Supabase performance.
 */
export function evaluate24HourEditWindow(input: {
  date?: string | null;
  time?: string | null;
  createdAt?: string | null;
  id?: string | null;
}): EditWindowEvaluation {
  const initialMs = parseRecordInitialTimestampMs(input);
  const rawDate = String(input.date || '').trim();
  const rawTime = String(input.time || '').trim();
  const initialInputLabel =
    rawDate && rawTime
      ? `${rawDate} (${rawTime})`
      : rawDate || (input.createdAt ? new Date(input.createdAt).toLocaleString('id-ID') : '-');

  if (!initialMs || initialMs <= 0) {
    return {
      isOlderThan24h: false,
      elapsedHours: 0,
      elapsedLabel: '< 24 jam',
      initialInputLabel,
      initialTimestampMs: 0
    };
  }

  const nowMs = Date.now();
  const elapsedMs = Math.max(0, nowMs - initialMs);
  const elapsedHours = Math.floor(elapsedMs / (60 * 60 * 1000));
  const isOlderThan24h = elapsedMs > TWENTY_FOUR_HOURS_MS;

  const days = Math.floor(elapsedHours / 24);
  const remHours = elapsedHours % 24;
  const elapsedLabel =
    days > 0
      ? `${elapsedHours} jam (${days} hari${remHours > 0 ? ` ${remHours} jam` : ''})`
      : `${elapsedHours} jam`;

  return {
    isOlderThan24h,
    elapsedHours,
    elapsedLabel,
    initialInputLabel,
    initialTimestampMs: initialMs
  };
}

/**
 * Verifies APJ / Owner credentials purely in-memory against the active staff list.
 * Zero network or Supabase queries.
 */
export function verifyApjOwnerCredentials(
  inputName: string,
  inputId: string,
  staffList: Staff[]
): { valid: boolean; approver?: Staff; error?: string } {
  const cleanId = inputId.trim().toLowerCase();
  const cleanName = inputName.trim();
  if (!cleanName || !cleanId) {
    return {
      valid: false,
      error: 'Harap isi Nama APJ / Owner dan ID Pegawai APJ / Owner terlebih dahulu.'
    };
  }

  const staffById = (staffList || []).find((s) => (s.id || '').trim().toLowerCase() === cleanId);
  if (!staffById) {
    return {
      valid: false,
      error: 'ID Pegawai tidak ditemukan di daftar pegawai terdaftar.'
    };
  }

  const normInput = normalizeStr(cleanName);
  const normFull = normalizeStr(staffById.name);
  const normStripped = normalizeStr(stripTitles(staffById.name));
  const normInputStripped = normalizeStr(stripTitles(cleanName));

  let nameMatched =
    normInput === normFull ||
    normInput === normStripped ||
    normInputStripped === normStripped ||
    (normStripped.length >= 3 &&
      normInputStripped.length >= 3 &&
      (normStripped.includes(normInputStripped) || normInputStripped.includes(normStripped)));

  if (!nameMatched) {
    const skipWords = new Set([
      'apt',
      'dr',
      'drg',
      'ns',
      'prof',
      'sfarm',
      'skep',
      'amdfar',
      'amdkep'
    ]);
    const inputWords = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]/g, ' ')
      .split(' ')
      .filter((w) => w.length >= 3 && !skipWords.has(w));
    const staffWords = staffById.name
      .toLowerCase()
      .replace(/[^a-z0-9]/g, ' ')
      .split(' ')
      .filter((w) => w.length >= 3 && !skipWords.has(w));
    if (inputWords.length > 0 && inputWords.some((w) => staffWords.includes(w))) {
      nameMatched = true;
    }
  }

  if (!nameMatched) {
    return {
      valid: false,
      error: 'Nama petugas tidak cocok dengan ID Pegawai yang dimasukkan.'
    };
  }

  if (staffById.status && staffById.status !== 'Aktif') {
    return {
      valid: false,
      error: `Akun ${staffById.name} berstatus ${staffById.status} dan tidak dapat memberikan otorisasi.`
    };
  }

  const activeRoles = getStaffActiveRoles(staffById, staffById.role);
  const isApjOwner = activeRoles.some((r) => isOwnerAdminRole(r));
  if (!isApjOwner) {
    return {
      valid: false,
      error: `Akun ${staffById.name} (${activeRoles.join(', ')}) bukan APJ / Owner. Persetujuan perubahan data > 24 jam hanya dapat diotorisasi oleh akun APJ / Owner.`
    };
  }

  return {
    valid: true,
    approver: staffById
  };
}
