import {
  APJProfile,
  DPJProfile,
  Doctor,
  RMERecord,
  Staff,
  getStaffActiveRoles,
  isOwnerAdminRole,
  isPrimaryOwnerStaffRecord
} from '../types';
import { demoGetItem } from './demoSandbox';

export interface ResolvedExaminerCredentials {
  name: string;
  roleLabel: string;
  isDoctor: boolean;
  regLabel: string;
  regNumber: string;
  orgLabel: string;
}

export interface RmeExaminerOption {
  id: string;
  name: string;
  roleLabel: string;
  license: string;
  licenseLabel: string;
  badge: string;
  isDoctor: boolean;
  isDpj: boolean;
  isApjOwner: boolean;
  priority: number;
}

const hasDoctorTitle = (name: string): boolean => /^drg?\.?\s/i.test(String(name || '').trim());

const hasPharmacistTitle = (name: string): boolean => {
  const clean = String(name || '').trim();
  return /^apt\.?\s/i.test(clean) || /\bs\.?\s*farm\b/i.test(clean);
};

const isApjOwnerIdentity = (
  name: string,
  staff?: Staff | null,
  apjNameLower = ''
): boolean => {
  const clean = String(name || '').trim();
  if (hasDoctorTitle(clean)) return false;
  const key = clean.toLowerCase();
  if (staff && isPrimaryOwnerStaffRecord(staff)) return true;
  if (key.includes('mardin')) return true;
  if (apjNameLower && key === apjNameLower) return true;
  if (staff) {
    const activeRoles = getStaffActiveRoles(staff, staff.role);
    if (isOwnerAdminRole(staff.role) || activeRoles.some((r) => isOwnerAdminRole(r))) {
      return true;
    }
  }
  return false;
};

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

export function buildRmeExaminerOptions(params: {
  staffList?: Staff[];
  doctors?: Doctor[];
  dpjProfile?: DPJProfile;
  apjProfile?: APJProfile;
  rmeRecords?: RMERecord[];
}): RmeExaminerOption[] {
  const { dpjProfile, apjProfile, rmeRecords } = params;
  let sourceStaff: Staff[] =
    Array.isArray(params.staffList) && params.staffList.length > 0
      ? params.staffList
      : loadStoredStaffPool();
  const sourceDoctors: Doctor[] =
    Array.isArray(params.doctors) && params.doctors.length > 0
      ? params.doctors
      : loadStoredDoctorsPool();

  const map = new Map<string, RmeExaminerOption>();
  const dpjNameLower = (dpjProfile?.name || '').trim().toLowerCase();
  const apjNameLower = (apjProfile?.name || '').trim().toLowerCase();

  // 1. From active Staff list (Doctors first, then APJ/Owner & clinical/facility staff)
  sourceStaff
    .filter(
      (st) =>
        st &&
        st.status !== 'Non-Aktif' &&
        st.status !== 'Menunggu Validasi' &&
        String(st.name || '').trim()
    )
    .forEach((st) => {
      const cleanName = String(st.name || '').trim();
      const key = cleanName.toLowerCase();
      const activeRoles = getStaffActiveRoles(st, st.role);
      const isApjOwner = isApjOwnerIdentity(cleanName, st, apjNameLower);
      const isPharmacist =
        !hasDoctorTitle(cleanName) &&
        (isApjOwner || hasPharmacistTitle(cleanName) || activeRoles.includes('Apoteker'));
      const isDoc = !isApjOwner && !isPharmacist && activeRoles.includes('Dokter');
      const isDpjMatch = Boolean((st.isDpj || (dpjNameLower && key === dpjNameLower)) && isDoc);
      const isClinical =
        isDoc ||
        isApjOwner ||
        isPharmacist ||
        activeRoles.includes('Bidan') ||
        activeRoles.includes('Perawat') ||
        activeRoles.includes('Perawat / Nakes Lapangan');

      const license = isApjOwner
        ? apjProfile?.sipa?.trim() ||
          st.sipNumber?.trim() ||
          apjProfile?.stra?.trim() ||
          st.estrNumber?.trim() ||
          ''
        : st.sipNumber?.trim() ||
          st.sipbNumber?.trim() ||
          st.estrNumber?.trim() ||
          (isDpjMatch && isDoc ? dpjProfile?.sip?.trim() || dpjProfile?.idi?.trim() || '' : '') ||
          '';

      const roleLabel = isApjOwner
        ? 'Apoteker'
        : isPharmacist
        ? 'Apoteker'
        : isDoc
        ? isDpjMatch
          ? 'Dokter Penanggung Jawab (DPJ)'
          : 'Dokter Pemeriksa'
        : st.role || 'Tenaga Kesehatan';

      const badge = isApjOwner
        ? 'APJ/Owner'
        : isPharmacist
        ? 'Apoteker'
        : isDoc
        ? isDpjMatch
          ? 'DPJ · Dokter'
          : 'Dokter'
        : st.role || 'Petugas';

      const licenseLabel = isApjOwner || isPharmacist ? 'SIPA/STR' : 'SIP/STR';
      const priority = isDoc ? (isDpjMatch ? 1 : 2) : isApjOwner ? 2 : isClinical ? 3 : 4;

      map.set(key, {
        id: st.id || key,
        name: cleanName,
        roleLabel,
        license,
        licenseLabel,
        badge,
        isDoctor: isDoc,
        isDpj: isDpjMatch,
        isApjOwner,
        priority
      });
    });

  // 2. Ensure DPJ Profile doctor is always present
  if (dpjProfile?.name?.trim()) {
    const cleanDpj = dpjProfile.name.trim();
    const key = cleanDpj.toLowerCase();
    if (!map.has(key)) {
      map.set(key, {
        id: 'DPJ-PROFILE',
        name: cleanDpj,
        roleLabel: dpjProfile.specialization
          ? `Dokter Penanggung Jawab (${dpjProfile.specialization})`
          : 'Dokter Penanggung Jawab (DPJ)',
        license: dpjProfile.sip?.trim() || dpjProfile.idi?.trim() || '',
        licenseLabel: 'SIP/STR',
        badge: 'DPJ · Dokter',
        isDoctor: true,
        isDpj: true,
        isApjOwner: false,
        priority: 1
      });
    }
  }

  // 3. Ensure all doctors from doctors prop (effectiveDoctors) are included
  sourceDoctors.forEach((doc) => {
    const cleanDoc = String(doc?.name || '').trim();
    if (!cleanDoc) return;
    const key = cleanDoc.toLowerCase();
    if (!map.has(key)) {
      const isApjOwner = isApjOwnerIdentity(cleanDoc, null, apjNameLower);
      const isPharmacist = !hasDoctorTitle(cleanDoc) && (isApjOwner || hasPharmacistTitle(cleanDoc));
      const isDpjMatch = Boolean(!isApjOwner && !isPharmacist && dpjNameLower && key === dpjNameLower);
      map.set(key, {
        id: doc.id || `DOC-${key}`,
        name: cleanDoc,
        roleLabel: isApjOwner || isPharmacist ? 'Apoteker' : doc.specialization || 'Dokter Pemeriksa',
        license: isApjOwner
          ? apjProfile?.sipa?.trim() || doc.sip?.trim() || apjProfile?.stra?.trim() || ''
          : doc.sip?.trim() || '',
        licenseLabel: isApjOwner || isPharmacist ? 'SIPA/STR' : 'SIP/STR',
        badge: isApjOwner
          ? 'APJ/Owner'
          : isPharmacist
          ? 'Apoteker'
          : isDpjMatch
          ? 'DPJ · Dokter'
          : 'Dokter',
        isDoctor: !isApjOwner && !isPharmacist,
        isDpj: isDpjMatch,
        isApjOwner,
        priority: isDpjMatch ? 1 : 2
      });
    }
  });

  // 4. Ensure APJ Profile is available if not already in staffList
  if (apjProfile?.name?.trim()) {
    const cleanApj = apjProfile.name.trim();
    const key = cleanApj.toLowerCase();
    if (!map.has(key)) {
      map.set(key, {
        id: 'APJ-PROFILE',
        name: cleanApj,
        roleLabel: 'Apoteker',
        license: apjProfile.sipa?.trim() || apjProfile.stra?.trim() || '',
        licenseLabel: 'SIPA/STR',
        badge: 'APJ/Owner',
        isDoctor: false,
        isDpj: false,
        isApjOwner: true,
        priority: 2
      });
    }
  }

  // 5. Include any historical examiner names recorded in rmeRecords
  (rmeRecords || []).forEach((rec) => {
    const cleanRecDoc = String(rec?.doctorName || '').trim();
    if (!cleanRecDoc || cleanRecDoc === '-') return;
    const key = cleanRecDoc.toLowerCase();
    if (!map.has(key)) {
      const isApjOwner = isApjOwnerIdentity(cleanRecDoc, null, apjNameLower);
      const isPharmacist =
        !hasDoctorTitle(cleanRecDoc) && (isApjOwner || hasPharmacistTitle(cleanRecDoc));
      const looksLikeDoctor = !isApjOwner && !isPharmacist && hasDoctorTitle(cleanRecDoc);
      map.set(key, {
        id: `HIST-${key}`,
        name: cleanRecDoc,
        roleLabel: isApjOwner || isPharmacist
          ? 'Apoteker'
          : looksLikeDoctor
          ? 'Dokter Pemeriksa (Riwayat RME)'
          : 'Pemeriksa Tercatat (Riwayat RME)',
        license: isApjOwner ? apjProfile?.sipa?.trim() || apjProfile?.stra?.trim() || '' : '',
        licenseLabel: isApjOwner || isPharmacist ? 'SIPA/STR' : 'SIP/STR',
        badge: isApjOwner
          ? 'APJ/Owner'
          : isPharmacist
          ? 'Apoteker'
          : looksLikeDoctor
          ? 'Dokter'
          : 'Riwayat RME',
        isDoctor: looksLikeDoctor,
        isDpj: false,
        isApjOwner,
        priority: looksLikeDoctor || isApjOwner ? 2 : 5
      });
    }
  });

  return Array.from(map.values()).sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.name.localeCompare(b.name, 'id');
  });
}

export function resolveExaminerCredentials(
  examinerName?: string,
  options?: {
    staffList?: Staff[];
    doctors?: Doctor[];
    dpjProfile?: DPJProfile;
    apjProfile?: APJProfile;
    examinerRole?: string;
    examinerStaffId?: string;
    fallbackName?: string;
  }
): ResolvedExaminerCredentials {
  const dpjProfile = options?.dpjProfile;
  const apjProfile = options?.apjProfile;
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

  const apjNameLower = (apjProfile?.name || '').trim().toLowerCase();
  const isApjOwner = isApjOwnerIdentity(cleanName, matchedStaff, apjNameLower);
  const isPharmacist =
    !hasDoctorTitle(cleanName) && (isApjOwner || hasPharmacistTitle(cleanName));

  const activeStaffRoles = matchedStaff
    ? getStaffActiveRoles(matchedStaff, matchedStaff.role)
    : [];
  const staffRoleText = isApjOwner
    ? 'Apoteker (APJ/Owner)'
    : isPharmacist
    ? 'Apoteker'
    : activeStaffRoles.join(' / ');

  const roleLabel = isApjOwner
    ? 'Apoteker (APJ/Owner)'
    : isPharmacist
    ? 'Apoteker'
    : String(options?.examinerRole || '').trim() ||
      staffRoleText ||
      String(matchedDoctor?.specialization || '').trim() ||
      (matchesDpj ? String(dpjProfile?.specialization || '').trim() : '') ||
      'Dokter / Tenaga Medis';

  const isDoctor =
    !isApjOwner &&
    !isPharmacist &&
    (roleLabel.toLowerCase().includes('dokter') ||
      Boolean(matchedDoctor) ||
      matchesDpj ||
      hasDoctorTitle(cleanName));

  let regLabel = isApjOwner || isPharmacist ? 'SIPA' : 'SIP';
  let regNumber = '-';

  if (isApjOwner && apjProfile?.sipa?.trim()) {
    regLabel = 'SIPA';
    regNumber = apjProfile.sipa.trim();
  } else if (matchedStaff) {
    const roleLow = roleLabel.toLowerCase();
    if (matchedStaff.sipNumber && matchedStaff.sipNumber.trim()) {
      regLabel = roleLow.includes('apoteker') || isApjOwner ? 'SIPA' : 'SIP';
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
    isApjOwner && apjProfile?.stra?.trim()
      ? `STRA: ${apjProfile.stra.trim()}`
      : matchesDpj || (!rawName && dpjProfile?.idi)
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
