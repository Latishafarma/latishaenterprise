import { Mitra } from '../types';

export interface DuplicateMitraMatch {
  match: Mitra;
  reason: 'phone' | 'license' | 'both';
}

export interface DuplicateMitraGroup {
  groupKey: string;
  primary: Mitra;
  mergedPrimary: Mitra;
  duplicates: Mitra[];
  allRecords: Mitra[];
  reasons: Array<'phone' | 'license'>;
}

/**
 * Normalizes phone numbers so formatting variations such as
 * "0813 8877 4911", "0813-8877-4911", and "+6281388774911"
 * all resolve to the exact same canonical digit string "081388774911".
 */
export const normalizeMitraPhone = (raw?: string | null): string => {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('62') && digits.length >= 10) {
    return `0${digits.slice(2)}`;
  }
  return digits;
};

/**
 * Normalizes license numbers (SIP/SIA/SIO/STR) by stripping spaces and punctuation
 * while keeping alphanumeric characters in uppercase.
 */
export const normalizeMitraLicense = (raw?: string | null): string => {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .trim();
};

const getStatusRank = (status?: Mitra['validationStatus']): number => {
  if (status === 'Tervalidasi' || !status) return 3;
  if (status === 'Pending') return 2;
  return 1; // Ditolak
};

/**
 * Scores a Mitra record so deduplication always keeps the most authoritative,
 * validated, and complete record.
 */
export const scoreMitraRecord = (m: Mitra): number => {
  let score = 0;
  const status = m.validationStatus || 'Tervalidasi';
  if (status === 'Tervalidasi') score += 1000;
  else if (status === 'Pending') score += 200;
  else score += 50;

  if (m.licenseFileUrl) score += 300;
  if (m.validatedAt) score += 150;
  if (m.registrationSource === 'PORTAL_MITRA' && m.licenseFileName) score += 80;
  if (m.address && !m.address.includes('MITRA_META')) score += 60;
  if (m.picName && m.picName.trim().length > 0) score += 40;
  if (m.licenseUploadedAt) score += 20;
  score += Math.min(50, String(m.address || '').trim().length);
  return score;
};

/**
 * Checks whether a candidate Mitra (phone and/or licenseNo) already exists in the list.
 * Prefers returning a Tervalidasi match if multiple duplicates already exist.
 */
export const findDuplicateMitra = (
  candidate: { phone?: string; licenseNo?: string; excludeId?: string },
  existingList: Mitra[]
): DuplicateMitraMatch | null => {
  const normPhone = normalizeMitraPhone(candidate.phone);
  const normLicense = normalizeMitraLicense(candidate.licenseNo);
  const excludeId = String(candidate.excludeId || '').trim();

  if (normPhone.length < 8 && normLicense.length < 5) {
    return null;
  }

  const matches: DuplicateMitraMatch[] = [];

  for (const item of existingList) {
    if (!item || !item.id) continue;
    if (excludeId && item.id.trim() === excludeId) continue;

    const itemPhone = normalizeMitraPhone(item.phone);
    const itemLicense = normalizeMitraLicense(item.licenseNo);

    const phoneMatched = normPhone.length >= 8 && itemPhone.length >= 8 && itemPhone === normPhone;
    const licenseMatched =
      normLicense.length >= 5 && itemLicense.length >= 5 && itemLicense === normLicense;

    if (phoneMatched || licenseMatched) {
      matches.push({
        match: item,
        reason: phoneMatched && licenseMatched ? 'both' : phoneMatched ? 'phone' : 'license'
      });
    }
  }

  if (matches.length === 0) return null;

  matches.sort((a, b) => {
    const rankDiff = getStatusRank(b.match.validationStatus) - getStatusRank(a.match.validationStatus);
    if (rankDiff !== 0) return rankDiff;
    return scoreMitraRecord(b.match) - scoreMitraRecord(a.match);
  });

  return matches[0];
};

/**
 * Detects groups of duplicate Mitra records sharing the same normalized phone number
 * or the same normalized license number, and computes the recommended primary record
 * plus a safely merged canonical version preserving any missing fields.
 */
export const detectDuplicateMitraGroups = (mitraList: Mitra[]): DuplicateMitraGroup[] => {
  const validItems = mitraList.filter((m) => Boolean(m && m.id));
  const n = validItems.length;
  if (n < 2) return [];

  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    let curr = i;
    while (parent[curr] !== curr) {
      parent[curr] = parent[parent[curr]];
      curr = parent[curr];
    }
    return curr;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const phoneIndex = new Map<string, number>();
  const licenseIndex = new Map<string, number>();
  const pairReasons = new Map<number, Set<'phone' | 'license'>>();

  const addReason = (idx: number, reason: 'phone' | 'license') => {
    const root = find(idx);
    if (!pairReasons.has(root)) pairReasons.set(root, new Set());
    pairReasons.get(root)!.add(reason);
  };

  for (let i = 0; i < n; i++) {
    const m = validItems[i];
    const p = normalizeMitraPhone(m.phone);
    const l = normalizeMitraLicense(m.licenseNo);

    if (p.length >= 8) {
      const prevIdx = phoneIndex.get(p);
      if (prevIdx !== undefined) {
        union(prevIdx, i);
        addReason(prevIdx, 'phone');
        addReason(i, 'phone');
      } else {
        phoneIndex.set(p, i);
      }
    }

    if (l.length >= 5) {
      const prevIdx = licenseIndex.get(l);
      if (prevIdx !== undefined) {
        union(prevIdx, i);
        addReason(prevIdx, 'license');
        addReason(i, 'license');
      } else {
        licenseIndex.set(l, i);
      }
    }
  }

  const buckets = new Map<number, { items: Mitra[]; reasons: Set<'phone' | 'license'> }>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    if (!buckets.has(root)) {
      buckets.set(root, { items: [], reasons: new Set() });
    }
    const bucket = buckets.get(root)!;
    bucket.items.push(validItems[i]);
    const r = pairReasons.get(i);
    if (r) r.forEach((reason) => bucket.reasons.add(reason));
    const rr = pairReasons.get(root);
    if (rr) rr.forEach((reason) => bucket.reasons.add(reason));
  }

  const groups: DuplicateMitraGroup[] = [];

  buckets.forEach((bucket) => {
    if (bucket.items.length < 2) return;

    const sorted = [...bucket.items].sort((a, b) => {
      const scoreDiff = scoreMitraRecord(b) - scoreMitraRecord(a);
      if (scoreDiff !== 0) return scoreDiff;
      return String(a.id).localeCompare(String(b.id));
    });

    const primary = sorted[0];
    const duplicates = sorted.slice(1);

    // Enrich primary with any missing critical fields from duplicates (e.g. license file or PIC)
    const fallbackWithFile = sorted.find((item) => Boolean(item.licenseFileUrl));
    const fallbackWithPic = sorted.find((item) => Boolean(item.picName && item.picName.trim()));
    const bestAddress = sorted
      .map((item) => String(item.address || '').trim())
      .filter((addr) => addr.length > 0 && !addr.includes('MITRA_META'))
      .sort((a, b) => b.length - a.length)[0];

    const normalizedPrimaryPhone = normalizeMitraPhone(primary.phone);

    const mergedPrimary: Mitra = {
      ...primary,
      phone: normalizedPrimaryPhone || primary.phone.trim(),
      picName: primary.picName?.trim() || fallbackWithPic?.picName?.trim() || '',
      address: primary.address?.trim() || bestAddress || primary.address,
      licenseFileUrl: primary.licenseFileUrl || fallbackWithFile?.licenseFileUrl,
      licenseFileName: primary.licenseFileName || fallbackWithFile?.licenseFileName,
      licenseFileType: primary.licenseFileType || fallbackWithFile?.licenseFileType,
      licenseUploadedAt: primary.licenseUploadedAt || fallbackWithFile?.licenseUploadedAt
    };

    const reasonsArr = Array.from(bucket.reasons);
    groups.push({
      groupKey: primary.id,
      primary,
      mergedPrimary,
      duplicates,
      allRecords: sorted,
      reasons: reasonsArr.length > 0 ? reasonsArr : ['phone']
    });
  });

  return groups;
};
