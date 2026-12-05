import { DPJProfile, Doctor, Staff, getStaffActiveRoles } from '../types';
import { demoGetItem } from './demoSandbox';

export interface ResolvedExaminerCredentials {
  name: string;
  roleLabel: string;
  isDoctor: boolean;
  regLabel: string;
  regNumber: string;
  orgLabel: string;
}

export function loadStoredStaffPool(): Staff[] {
  try {
    const raw = demoGetItem('latisha_staff');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

export function loadStoredDoctorsPool(): Doctor[] {
  try {
    const raw = demoGetItem('latisha_doctors');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

export function resolveExaminerCredentials(
  examinerName?: string,
  options?: {
    staffList?: Staff[];
    doctors?: Doctor[];
    dpjProfile?: DPJProfile;
    examinerRole?: string;
    examinerStaffId?: string;
    fallbackName?: string;
  }
): ResolvedExaminerCredentials {
  const dpjProfile = options?.dpjProfile;
  const staffPool =
    options?.staffList && options.staffList.length > 0
      ? options.staffList
      : loadStoredStaffPool();
  const doctorPool =
    options?.doctors && options.doctors.length > 0
      ? options.doctors
      : loadStoredDoctorsPool();

  const rawName = String(examinerName || '').trim();
  const cleanName =
    rawName && rawName.toLowerCase() !== 'internal'
      ? rawName
      : String(options?.fallbackName || dpjProfile?.name || 'Dokter/Petugas Pemeriksa').trim();
  const cleanLower = cleanName.toLowerCase();

  const matchedStaff = staffPool.find((s) => {
    if (options?.examinerStaffId && s.id === options.examinerStaffId) return true;
    return String(s.name || '').trim().toLowerCase() === cleanLower;
  });

  const matchedDoctor = doctorPool.find(
    (d) => String(d.name || '').trim().toLowerCase() === cleanLower
  );

  const matchesDpj = Boolean(
    dpjProfile?.name && dpjProfile.name.trim().toLowerCase() === cleanLower
  );

  const activeStaffRoles = matchedStaff
    ? getStaffActiveRoles(matchedStaff, matchedStaff.role)
    : [];
  const staffRoleText = activeStaffRoles.join(' / ');

  const roleLabel =
    String(options?.examinerRole || '').trim() ||
    staffRoleText ||
    String(matchedDoctor?.specialization || '').trim() ||
    (matchesDpj ? String(dpjProfile?.specialization || '').trim() : '') ||
    'Dokter / Tenaga Medis';

  const isDoctor =
    roleLabel.toLowerCase().includes('dokter') ||
    Boolean(matchedDoctor) ||
    matchesDpj ||
    /^drg?\.?\s/i.test(cleanName);

  let regLabel = 'SIP';
  let regNumber = '-';

  if (matchedStaff) {
    const roleLow = roleLabel.toLowerCase();
    if (matchedStaff.sipNumber && matchedStaff.sipNumber.trim()) {
      regLabel = roleLow.includes('apoteker') ? 'SIPA' : 'SIP';
      regNumber = matchedStaff.sipNumber.trim();
    } else if (matchedStaff.sipbNumber && matchedStaff.sipbNumber.trim()) {
      regLabel = roleLow.includes('perawat') ? 'SIPP' : 'SIPB';
      regNumber = matchedStaff.sipbNumber.trim();
    } else if (matchedStaff.estrNumber && matchedStaff.estrNumber.trim()) {
      regLabel = 'STR';
      regNumber = matchedStaff.estrNumber.trim();
    } else if (matchesDpj && dpjProfile?.sip) {
      regLabel = 'SIP';
      regNumber = dpjProfile.sip;
    }
  } else if (matchesDpj && dpjProfile?.sip) {
    regLabel = 'SIP';
    regNumber = dpjProfile.sip;
  } else if (!rawName && dpjProfile?.sip) {
    regLabel = 'SIP';
    regNumber = dpjProfile.sip;
  }

  const orgLabel =
    matchesDpj || (!rawName && dpjProfile?.idi)
      ? String(dpjProfile?.idi || '').trim()
      : matchedStaff?.estrNumber?.trim() && regLabel !== 'STR'
      ? `E-STR: ${matchedStaff.estrNumber.trim()}`
      : '';

  return {
    name: cleanName,
    roleLabel,
    isDoctor,
    regLabel,
    regNumber,
    orgLabel
  };
}
