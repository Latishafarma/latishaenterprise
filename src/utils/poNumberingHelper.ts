import { PurchaseOrder, SPGroupType } from '../types';

export const ALL_SP_GROUP_TYPES: SPGroupType[] = ['REG', 'ALK', 'PRE', 'OOT', 'PSI', 'NAR'];

export const PO_ROMAN_MONTHS = [
  'I',
  'II',
  'III',
  'IV',
  'V',
  'VI',
  'VII',
  'VIII',
  'IX',
  'X',
  'XI',
  'XII'
] as const;

export interface OrderPeriodInfo {
  year: number;
  month: number; // 1-12
  monthIndex: number; // 0-11
  yyyyMm: string; // e.g. '202612'
  romanMonth: string; // e.g. 'XII'
}

/**
 * Parses YYYY-MM-DD (or DD/MM/YYYY or ISO string) into calendar year/month
 * without local/UTC timezone shift bugs (e.g. '2026-12-01' always stays Dec 2026).
 */
export function parseOrderPeriod(dateStr?: string): OrderPeriodInfo {
  const raw = String(dateStr || '').trim();
  const ymdMatch = raw.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Math.min(12, Math.max(1, Number(ymdMatch[2])));
    if (year >= 2000 && year <= 2100) {
      const monthIndex = month - 1;
      return {
        year,
        month,
        monthIndex,
        yyyyMm: `${year}${String(month).padStart(2, '0')}`,
        romanMonth: PO_ROMAN_MONTHS[monthIndex] || 'I'
      };
    }
  }

  const dmyMatch = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (dmyMatch) {
    const year = Number(dmyMatch[3]);
    const month = Math.min(12, Math.max(1, Number(dmyMatch[2])));
    if (year >= 2000 && year <= 2100) {
      const monthIndex = month - 1;
      return {
        year,
        month,
        monthIndex,
        yyyyMm: `${year}${String(month).padStart(2, '0')}`,
        romanMonth: PO_ROMAN_MONTHS[monthIndex] || 'I'
      };
    }
  }

  const fallbackDate = raw ? new Date(raw) : new Date();
  const safeDate = isNaN(fallbackDate.getTime()) ? new Date() : fallbackDate;
  const year = safeDate.getFullYear();
  const monthIndex = safeDate.getMonth();
  const month = monthIndex + 1;
  return {
    year,
    month,
    monthIndex,
    yyyyMm: `${year}${String(month).padStart(2, '0')}`,
    romanMonth: PO_ROMAN_MONTHS[monthIndex] || 'I'
  };
}

export function formatPoNumber(yyyyMm: string, seq: number): string {
  const safeSeq = Math.max(1, Math.floor(seq));
  return `PO-${yyyyMm}-${String(safeSeq).padStart(3, '0')}`;
}

export function formatSpNumber(
  spType: SPGroupType | 'ALL',
  seq: number,
  dateStr?: string
): string {
  const period = parseOrderPeriod(dateStr);
  const safeSeq = Math.max(1, Math.floor(seq));
  return `ALF/${spType}/${period.romanMonth}/${period.year}/${String(safeSeq).padStart(3, '0')}`;
}

/**
 * Extracts a valid sequential PO number strictly after the YYYYMM segment.
 * Ignores corrupted 6-digit sequences (like 202612 / 202613) caused by legacy regex matching YYYYMM.
 */
export function extractPoSequenceForPeriod(
  poNumber: string | undefined,
  targetYyyyMm?: string
): number {
  const clean = String(poNumber || '').trim();
  if (!clean) return 0;

  // Matches:
  //   PO-202612-001
  //   PO-DEMO-202612-001
  //   PO-MKT-202612-013-884
  const match = clean.match(/^PO-(?:(?:MKT|DEMO)-)?(\d{6})-(\d{1,5})(?:-[A-Za-z0-9]+)*$/i);
  if (!match) return 0;

  const ym = match[1];
  if (targetYyyyMm && ym !== targetYyyyMm) return 0;

  const seq = parseInt(match[2], 10);
  if (!Number.isFinite(seq) || seq <= 0 || seq >= 100000) return 0;
  return seq;
}

/**
 * Extracts a valid sequential SP number for a specific SP group & period.
 * Supports both official BPOM format `ALF/{TYPE}/{ROMAN}/{YEAR}/{SEQ}`
 * and legacy Marketing format `SP-{TYPE}-{YYYYMM}-{SEQ}`.
 */
export function extractSpSequenceForPeriod(
  spNumber: string | undefined,
  spType: SPGroupType,
  period: OrderPeriodInfo
): number {
  const clean = String(spNumber || '').trim();
  if (!clean) return 0;

  const alfMatch = clean.match(/^ALF\/([A-Z]+)\/([IVX]+)\/(\d{4})\/(\d{1,5})$/i);
  if (alfMatch) {
    const grp = alfMatch[1].toUpperCase();
    const roman = alfMatch[2].toUpperCase();
    const year = Number(alfMatch[3]);
    const seq = parseInt(alfMatch[4], 10);
    if (
      grp === spType &&
      roman === period.romanMonth &&
      year === period.year &&
      Number.isFinite(seq) &&
      seq > 0 &&
      seq < 100000
    ) {
      return seq;
    }
    return 0;
  }

  const legacySpMatch = clean.match(/^SP-([A-Z]+)-(\d{6})-(\d{1,5})$/i);
  if (legacySpMatch) {
    const grp = legacySpMatch[1].toUpperCase();
    const ym = legacySpMatch[2];
    const seq = parseInt(legacySpMatch[3], 10);
    if (
      grp === spType &&
      ym === period.yyyyMm &&
      Number.isFinite(seq) &&
      seq > 0 &&
      seq < 100000
    ) {
      return seq;
    }
  }

  return 0;
}

export function isCorruptedLegacyPoOrSpNumber(value?: string): boolean {
  const clean = String(value || '').trim();
  if (!clean) return false;
  return /(?:^PO-\d{6}-20\d{4}$|\/20\d{4}$|-20\d{4}$)/i.test(clean);
}

/**
 * Computes the next strictly sequential, guaranteed-unique PO number for the order date's YYYYMM period.
 */
export function getNextPoNumber(
  existingOrders: PurchaseOrder[],
  dateStr?: string,
  options?: { excludePoId?: string; extraUsedPoNumbers?: Set<string> }
): { poNumber: string; seq: number; yyyyMm: string } {
  const period = parseOrderPeriod(dateStr);
  const excludeId = options?.excludePoId;

  const usedPoNumbers = new Set<string>();
  if (options?.extraUsedPoNumbers) {
    options.extraUsedPoNumbers.forEach((n) => {
      const k = String(n || '').trim().toUpperCase();
      if (k) usedPoNumbers.add(k);
    });
  }

  let maxSeq = 0;
  for (const po of existingOrders) {
    if (!po) continue;
    if (excludeId && po.id === excludeId) continue;

    const cleanPoNum = String(po.poNumber || '').trim();
    if (cleanPoNum) {
      usedPoNumbers.add(cleanPoNum.toUpperCase());
    }

    const seq = extractPoSequenceForPeriod(cleanPoNum, period.yyyyMm);
    if (seq > maxSeq) {
      maxSeq = seq;
    }
  }

  let nextSeq = maxSeq + 1;
  let candidate = formatPoNumber(period.yyyyMm, nextSeq);
  while (usedPoNumbers.has(candidate.toUpperCase())) {
    nextSeq += 1;
    candidate = formatPoNumber(period.yyyyMm, nextSeq);
  }

  return { poNumber: candidate, seq: nextSeq, yyyyMm: period.yyyyMm };
}

/**
 * Computes the next strictly sequential, guaranteed-unique SP number for a specific SP group & period.
 */
export function getNextSpNumberForType(
  existingOrders: PurchaseOrder[],
  spType: SPGroupType,
  dateStr?: string,
  options?: { excludePoId?: string; extraUsedSpNumbers?: Set<string> }
): { spNumber: string; seq: number } {
  const period = parseOrderPeriod(dateStr);
  const excludeId = options?.excludePoId;

  const usedSpNumbers = new Set<string>();
  if (options?.extraUsedSpNumbers) {
    options.extraUsedSpNumbers.forEach((n) => {
      const k = String(n || '').trim().toUpperCase();
      if (k) usedSpNumbers.add(k);
    });
  }

  let maxSeq = 0;
  for (const po of existingOrders) {
    if (!po || !po.spNumbers) continue;
    if (excludeId && po.id === excludeId) continue;

    for (const grp of ALL_SP_GROUP_TYPES) {
      const rawSp = String(po.spNumbers[grp] || '').trim();
      if (!rawSp) continue;
      usedSpNumbers.add(rawSp.toUpperCase());
      if (grp === spType) {
        const seq = extractSpSequenceForPeriod(rawSp, spType, period);
        if (seq > maxSeq) {
          maxSeq = seq;
        }
      }
    }
  }

  let nextSeq = maxSeq + 1;
  let candidate = formatSpNumber(spType, nextSeq, dateStr);
  while (usedSpNumbers.has(candidate.toUpperCase())) {
    nextSeq += 1;
    candidate = formatSpNumber(spType, nextSeq, dateStr);
  }

  return { spNumber: candidate, seq: nextSeq };
}

/**
 * Allocates unique, sequential SP numbers ONLY for active SP groups present in the PO's items.
 * When editing an existing PO, preserves existing valid non-duplicate SP numbers and allocates
 * new sequential numbers for any newly added SP groups.
 */
export function allocateSpNumbersForOrder(
  existingOrders: PurchaseOrder[],
  activeSpTypes: SPGroupType[],
  dateStr?: string,
  options?: {
    existingSpNumbers?: Partial<Record<SPGroupType, string>>;
    excludePoId?: string;
  }
): Record<SPGroupType, string> {
  const result: Record<SPGroupType, string> = {
    REG: '',
    ALK: '',
    PRE: '',
    OOT: '',
    PSI: '',
    NAR: ''
  };

  const excludeId = options?.excludePoId;
  const otherUsedSpNumbers = new Set<string>();
  for (const po of existingOrders) {
    if (!po || !po.spNumbers) continue;
    if (excludeId && po.id === excludeId) continue;
    for (const grp of ALL_SP_GROUP_TYPES) {
      const raw = String(po.spNumbers[grp] || '').trim();
      if (raw) otherUsedSpNumbers.add(raw.toUpperCase());
    }
  }

  const allocatedUsed = new Set<string>(otherUsedSpNumbers);
  const distinctActive = Array.from(new Set(activeSpTypes));

  for (const spType of distinctActive) {
    const existingVal = String(options?.existingSpNumbers?.[spType] || '').trim();
    const canKeepExisting =
      Boolean(existingVal) &&
      !isCorruptedLegacyPoOrSpNumber(existingVal) &&
      !allocatedUsed.has(existingVal.toUpperCase());

    if (canKeepExisting) {
      result[spType] = existingVal;
      allocatedUsed.add(existingVal.toUpperCase());
    } else {
      const { spNumber } = getNextSpNumberForType(existingOrders, spType, dateStr, {
        excludePoId: excludeId,
        extraUsedSpNumbers: allocatedUsed
      });
      result[spType] = spNumber;
      allocatedUsed.add(spNumber.toUpperCase());
    }
  }

  return result;
}

/**
 * Resolves a unique combined 'ALL' SP number based on the PO's own sequence number.
 */
export function resolveCombinedAllSpNumber(
  po: Pick<PurchaseOrder, 'poNumber' | 'date' | 'spNumbers'>
): string {
  const period = parseOrderPeriod(po.date);
  const poSeq = extractPoSequenceForPeriod(po.poNumber);
  if (poSeq > 0) {
    return formatSpNumber('ALL', poSeq, po.date);
  }
  const existingReg = String(po.spNumbers?.REG || '').trim();
  if (existingReg && existingReg.includes('/REG/')) {
    return existingReg.replace('/REG/', '/ALL/');
  }
  for (const grp of ALL_SP_GROUP_TYPES) {
    const raw = String(po.spNumbers?.[grp] || '').trim();
    const seq = extractSpSequenceForPeriod(raw, grp, period);
    if (seq > 0) {
      return formatSpNumber('ALL', seq, po.date);
    }
  }
  return formatSpNumber('ALL', 1, po.date);
}

/**
 * Final collision guard executed right before persisting a newly created PO in App state & Supabase.
 * Ensures concurrent/realtime updates can never create duplicate PO or SP numbers.
 */
export function ensureUniquePoAndSpNumbersOnCreate(
  po: PurchaseOrder,
  existingOrders: PurchaseOrder[]
): PurchaseOrder {
  const existingPoNums = new Set(
    existingOrders
      .filter((o) => o && o.id !== po.id)
      .map((o) => String(o.poNumber || '').trim().toUpperCase())
      .filter(Boolean)
  );

  const existingSpNums = new Set<string>();
  existingOrders.forEach((o) => {
    if (!o || o.id === po.id || !o.spNumbers) return;
    ALL_SP_GROUP_TYPES.forEach((grp) => {
      const v = String(o.spNumbers[grp] || '').trim().toUpperCase();
      if (v) existingSpNums.add(v);
    });
  });

  const cleanPoNum = String(po.poNumber || '').trim();
  const needsNewPoNum =
    !cleanPoNum ||
    isCorruptedLegacyPoOrSpNumber(cleanPoNum) ||
    existingPoNums.has(cleanPoNum.toUpperCase());

  const finalPoNumber = needsNewPoNum
    ? getNextPoNumber(existingOrders, po.date, { excludePoId: po.id }).poNumber
    : cleanPoNum;

  const activeSpTypes = Array.from(
    new Set((po.items || []).map((it) => it.spType).filter(Boolean))
  ) as SPGroupType[];
  const groupsToCheck: SPGroupType[] = activeSpTypes.length > 0 ? activeSpTypes : ['REG'];

  const hasSpCollisionOrMissing = groupsToCheck.some((grp) => {
    const val = String(po.spNumbers?.[grp] || '').trim();
    return (
      !val ||
      isCorruptedLegacyPoOrSpNumber(val) ||
      existingSpNums.has(val.toUpperCase())
    );
  });

  const finalSpNumbers = hasSpCollisionOrMissing
    ? allocateSpNumbersForOrder(existingOrders, groupsToCheck, po.date, {
        existingSpNumbers: po.spNumbers,
        excludePoId: po.id
      })
    : po.spNumbers;

  if (finalPoNumber === po.poNumber && finalSpNumbers === po.spNumbers) {
    return po;
  }

  return {
    ...po,
    poNumber: finalPoNumber,
    spNumbers: finalSpNumbers
  };
}
