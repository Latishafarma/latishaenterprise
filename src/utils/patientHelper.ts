import { Patient } from '../types';

export const PLACEHOLDER_NIK = '1601000000000000';
export const MAX_VALID_HUMAN_AGE = 120;

export function calculateSafeAgeFromBirthDate(birthDateStr?: string | null): number | null {
  const raw = String(birthDateStr || '').trim();
  if (!raw) return null;

  let year = NaN;
  let month = NaN;
  let day = NaN;

  const isoMatch = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    const parsed = new Date(raw);
    if (!isNaN(parsed.getTime())) {
      year = parsed.getFullYear();
      month = parsed.getMonth() + 1;
      day = parsed.getDate();
    }
  }

  const now = new Date();
  const currentYear = now.getFullYear();
  if (!Number.isFinite(year) || year < 1900 || year > currentYear) {
    return null;
  }

  let age = currentYear - year;
  if (Number.isFinite(month) && Number.isFinite(day)) {
    const currentMonth = now.getMonth() + 1;
    const currentDay = now.getDate();
    if (currentMonth < month || (currentMonth === month && currentDay < day)) {
      age -= 1;
    }
  }

  if (age < 0 || age > MAX_VALID_HUMAN_AGE) {
    return null;
  }
  return age;
}

export function isValidHumanAge(age?: number | string | null): boolean {
  if (age === null || age === undefined || age === '') return false;
  const num = Number(age);
  return Number.isFinite(num) && num >= 0 && num <= MAX_VALID_HUMAN_AGE;
}

export function resolveSafePatientAge(
  patient?: Partial<Patient> | null,
  fallbackAge?: number | null
): number {
  const byBirthDate = calculateSafeAgeFromBirthDate(patient?.birthDate);
  if (byBirthDate !== null) return byBirthDate;

  if (patient?.age !== undefined && isValidHumanAge(patient.age) && Number(patient.age) > 0) {
    return Math.round(Number(patient.age));
  }
  if (isValidHumanAge(fallbackAge) && Number(fallbackAge) > 0) {
    return Math.round(Number(fallbackAge));
  }
  if (patient?.age !== undefined && isValidHumanAge(patient.age)) {
    return Math.round(Number(patient.age));
  }
  return 0;
}

export function isPlaceholderNik(nik?: string | null): boolean {
  const clean = String(nik || '').trim();
  return !clean || clean === '-' || clean === PLACEHOLDER_NIK;
}

export function resolveValidNik(
  preferredNik?: string | null,
  fallbackNik?: string | null
): string {
  const first = String(preferredNik || '').trim();
  if (!isPlaceholderNik(first)) return first;
  const second = String(fallbackNik || '').trim();
  if (!isPlaceholderNik(second)) return second;
  return first === '-' ? '' : first;
}

export function normalizePatientSearchText(raw?: string | null): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function findMatchingPatient(
  patients: Patient[],
  rmId?: string | null,
  patientName?: string | null,
  nik?: string | null
): Patient | null {
  if (!Array.isArray(patients) || patients.length === 0) return null;
  const cleanRm = normalizePatientSearchText(rmId);
  const cleanRmCompact = cleanRm.replace(/^rm[\s-]+/i, 'rm');
  const cleanName = normalizePatientSearchText(patientName);
  const cleanNik = !isPlaceholderNik(nik) ? String(nik || '').trim() : '';

  if (cleanRm) {
    const byRm = patients.find((p) => {
      const pid = normalizePatientSearchText(p.id);
      const pNoRm = normalizePatientSearchText(p.noRm);
      const pDbId = normalizePatientSearchText(p.dbId);
      return (
        pid === cleanRm ||
        pNoRm === cleanRm ||
        pDbId === cleanRm ||
        pid.replace(/^rm[\s-]+/i, 'rm') === cleanRmCompact ||
        pNoRm.replace(/^rm[\s-]+/i, 'rm') === cleanRmCompact
      );
    });
    if (byRm) return byRm;
  }

  if (cleanNik) {
    const byNik = patients.find((p) => String(p.nik || '').trim() === cleanNik);
    if (byNik) return byNik;
  }

  if (cleanName) {
    const byName = patients.find(
      (p) => normalizePatientSearchText(p.name) === cleanName
    );
    if (byName) return byName;
  }

  return null;
}
