import { Patient, RMERecord, LabTestRecord, LabTestItem, PatientQueue } from '../types';
import { isPlaceholderNik } from './patientHelper';
import { evaluateLabResultStatus, findClinicalStandard } from './labStandards';

export type PatientClinicalRiskLevel =
  | 'NONE'
  | 'BERESIKO'
  | 'PERLU_PERHATIAN'
  | 'PEMANTAUAN';

export interface PatientClinicalSummary {
  visitCount: number;
  lastVisitDate: string | null;
  highestSystolic: number | null;
  highestBpText: string | null;
  latestSystolic: number | null;
  latestDiastolic: number | null;
  latestBpText: string | null;
  hasHighBp: boolean; // Tekanan darah tinggi: Sistolik >= 140 mmHg atau Diastolik >= 90 mmHg
  hasLabRecord: boolean; // Memiliki minimal 1 catatan hasil cek lab
  hasHighLab: boolean; // Salah satu atau lebih hasil cek lab tinggi
  highLabFindings: string[]; // Daftar hasil cek lab yang tinggi
  complications: string[]; // Alias untuk highLabFindings
  riskLevel: PatientClinicalRiskLevel;
  riskLabel: string | null;
  criteriaSummary: string[];
}

interface TimestampedBp {
  systolic: number;
  diastolic: number;
  formatted: string;
  sortKey: string;
}

interface TimestampedLabParam {
  parameterLabel: string;
  resultText: string;
  isHigh: boolean;
  sortKey: string;
}

interface PatientEvidenceBucket {
  gender: 'Laki-laki' | 'Perempuan';
  rmeIds: Set<string>;
  lastVisitDate: string | null;
  highestSystolic: number | null;
  highestBpText: string | null;
  latestBp: TimestampedBp | null;
  hasLabRecord: boolean;
  latestLabByParam: Map<string, TimestampedLabParam>;
}

function normalizeIdKey(val?: string | null): string {
  return String(val || '').trim().toUpperCase();
}

function normalizeNikKey(val?: string | null): string {
  if (!val || isPlaceholderNik(val)) return '';
  const digits = String(val).replace(/\D/g, '');
  return digits.length >= 10 ? digits : '';
}

function normalizeNameKey(val?: string | null): string {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function normalizeSortDate(dateRaw?: string | null): string {
  const s = String(dateRaw || '').trim();
  if (!s) return '0000-00-00';
  const ymd = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
  }
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return s.slice(0, 10);
}

function normalizeSortTime(timeRaw?: string | null): string {
  const s = String(timeRaw || '').trim();
  if (!s) return '00:00';
  const m = s.match(/(\d{1,2})[:.](\d{2})/);
  if (m) {
    return `${m[1].padStart(2, '0')}:${m[2]}`;
  }
  return '00:00';
}

function buildRecordSortKey(dateRaw?: string | null, timeRaw?: string | null): string {
  return `${normalizeSortDate(dateRaw)}T${normalizeSortTime(timeRaw)}`;
}

export function parseBloodPressure(
  tdRaw?: string | null
): { systolic: number; diastolic: number; formatted: string } | null {
  if (!tdRaw) return null;
  const raw = String(tdRaw).trim();
  if (!raw || raw === '-') return null;

  const pairMatch = raw.match(/(\d{2,3})\s*[/\\-]\s*(\d{2,3})/);
  if (pairMatch) {
    const sys = parseInt(pairMatch[1], 10);
    const dia = parseInt(pairMatch[2], 10);
    if (sys >= 60 && sys <= 280 && dia >= 30 && dia <= 180) {
      return { systolic: sys, diastolic: dia, formatted: `${sys}/${dia}` };
    }
  }

  const singleMatch = raw.match(/\b(\d{3})\b/);
  if (singleMatch) {
    const sys = parseInt(singleMatch[1], 10);
    if (sys >= 80 && sys <= 280) {
      return { systolic: sys, diastolic: 0, formatted: `${sys}` };
    }
  }
  return null;
}

export function isHighBloodPressure(
  bp: { systolic: number; diastolic: number } | null
): boolean {
  if (!bp) return false;
  return bp.systolic >= 140 || bp.diastolic >= 90;
}

function isBloodPressureLabParameter(paramName?: string | null): boolean {
  const p = String(paramName || '').trim().toLowerCase();
  if (!p) return false;
  return /(tekanan\s*darah|tensi|\btd\b|blood\s*pressure)/i.test(p);
}

function parseFirstNumericValue(val?: string | null): number | null {
  if (!val) return null;
  const normalized = String(val).replace(',', '.');
  const match = normalized.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const n = parseFloat(match[0]);
  return Number.isFinite(n) ? n : null;
}

function isNumericBelowReferenceMin(
  resultVal: string,
  referenceRange?: string
): boolean {
  const num = parseFirstNumericValue(resultVal);
  if (num === null || !referenceRange) return false;
  const normalizedRange = String(referenceRange).replace(/,/g, '.').trim();
  const rangeMatch = normalizedRange.match(
    /(-?\d+(?:\.\d+)?)\s*(?:-|–|—|s\/d|sd|to)\s*(-?\d+(?:\.\d+)?)/i
  );
  if (rangeMatch) {
    const minVal = parseFloat(rangeMatch[1]);
    if (Number.isFinite(minVal) && num < minVal) return true;
  }
  const greaterMatch = normalizedRange.match(/^(>=|≥|>)\s*(-?\d+(?:\.\d+)?)/);
  if (greaterMatch) {
    const minVal = parseFloat(greaterMatch[2]);
    if (Number.isFinite(minVal) && num < minVal) return true;
  }
  return false;
}

function isLabItemHigh(
  item: LabTestItem,
  gender: 'Laki-laki' | 'Perempuan'
): boolean {
  const rawStatus = String(item.status || '').trim().toLowerCase();
  const rawResult = String(item.result || '').trim();

  // Jika hasil kosong, andalkan status tersimpan
  if (!rawResult) {
    return rawStatus === 'tinggi' || rawStatus === 'kritis';
  }

  // Evaluasi menggunakan standar rujukan lab yang sama dengan modul LabTestView
  const evaluated = evaluateLabResultStatus(
    item.parameter || '',
    rawResult,
    gender,
    item.referenceRange
  );

  if (evaluated === 'Tinggi') return true;
  if (evaluated === 'Kritis') {
    // Pastikan kritis bukan karena nilai terlalu rendah (mis. hipoglikemia / Hb rendah)
    const std = findClinicalStandard(item.parameter || '');
    const activeRange =
      item.referenceRange && item.referenceRange.trim() !== ''
        ? item.referenceRange
        : std
        ? gender === 'Perempuan'
          ? std.rangeFemale
          : std.rangeMale
        : '';
    if (rawStatus === 'rendah' || isNumericBelowReferenceMin(rawResult, activeRange)) {
      return false;
    }
    return true;
  }

  // Jika user menandai status 'Tinggi' secara manual (mis. parameter custom tanpa rujukan standar)
  if (rawStatus === 'tinggi') return true;
  if (rawStatus === 'kritis') {
    if (isNumericBelowReferenceMin(rawResult, item.referenceRange)) return false;
    return true;
  }

  return false;
}

function buildLabParamKey(paramName: string): string {
  const std = findClinicalStandard(paramName);
  if (std?.id) return std.id;
  return paramName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function formatLabFindingLabel(item: LabTestItem): string {
  const param = String(item.parameter || '').trim() || 'Parameter Lab';
  const res = String(item.result || '').trim();
  const unit = String(item.unit || '').trim();
  if (!res) return `${param} Tinggi`;
  return `${param}: ${res}${unit ? ` ${unit}` : ''} (Tinggi)`;
}

export function buildPatientClinicalSummaryIndex(params: {
  patients: Patient[];
  rmeRecords: RMERecord[];
  labRecords: LabTestRecord[];
  queue?: PatientQueue[];
}): Map<string, PatientClinicalSummary> {
  const { patients, rmeRecords, labRecords, queue = [] } = params;

  const bucketByCanonicalKey = new Map<string, PatientEvidenceBucket>();
  const idToCanonical = new Map<string, string>();
  const nikToCanonical = new Map<string, string>();
  const nameToCanonical = new Map<string, string>();

  const getCanonicalPatientKey = (p: Patient): string =>
    String(p.dbId || p.id || p.noRm || '').trim();

  for (const p of patients) {
    const canonical = getCanonicalPatientKey(p);
    if (!canonical) continue;
    if (!bucketByCanonicalKey.has(canonical)) {
      bucketByCanonicalKey.set(canonical, {
        gender: p.gender === 'Perempuan' ? 'Perempuan' : 'Laki-laki',
        rmeIds: new Set<string>(),
        lastVisitDate: null,
        highestSystolic: null,
        highestBpText: null,
        latestBp: null,
        hasLabRecord: false,
        latestLabByParam: new Map<string, TimestampedLabParam>()
      });
    }
    [p.dbId, p.id, p.noRm].forEach((idVal) => {
      const norm = normalizeIdKey(idVal);
      if (norm) idToCanonical.set(norm, canonical);
    });
    const nikKey = normalizeNikKey(p.nik);
    if (nikKey) nikToCanonical.set(nikKey, canonical);
    const nameKey = normalizeNameKey(p.name);
    if (nameKey && !nameToCanonical.has(nameKey)) {
      nameToCanonical.set(nameKey, canonical);
    }
  }

  const resolveBucket = (
    rmId?: string,
    nik?: string,
    patientName?: string
  ): PatientEvidenceBucket | null => {
    const idNorm = normalizeIdKey(rmId);
    const nikNorm = normalizeNikKey(nik);
    const nameNorm = normalizeNameKey(patientName);
    const canonical =
      (idNorm && idToCanonical.get(idNorm)) ||
      (nikNorm && nikToCanonical.get(nikNorm)) ||
      (nameNorm && nameToCanonical.get(nameNorm)) ||
      null;
    return canonical ? bucketByCanonicalKey.get(canonical) || null : null;
  };

  const applyBp = (
    bucket: PatientEvidenceBucket,
    tdRaw?: string | null,
    sortKey?: string
  ) => {
    const parsed = parseBloodPressure(tdRaw);
    if (!parsed) return;
    if (bucket.highestSystolic === null || parsed.systolic > bucket.highestSystolic) {
      bucket.highestSystolic = parsed.systolic;
      bucket.highestBpText = parsed.formatted;
    }
    const candidateKey = sortKey || '0000-00-00T00:00';
    if (
      !bucket.latestBp ||
      candidateKey > bucket.latestBp.sortKey ||
      (candidateKey === bucket.latestBp.sortKey &&
        (parsed.systolic > bucket.latestBp.systolic ||
          parsed.diastolic > bucket.latestBp.diastolic))
    ) {
      bucket.latestBp = {
        systolic: parsed.systolic,
        diastolic: parsed.diastolic,
        formatted: parsed.formatted,
        sortKey: candidateKey
      };
    }
  };

  // 1. Aggregate Arsip e-RME (jumlah kunjungan & tekanan darah terbaru)
  for (const rec of rmeRecords || []) {
    const bucket = resolveBucket(rec.rmId, rec.nik, rec.patientName);
    if (!bucket) continue;

    const visitKey = String(rec.id || `${rec.date}_${rec.time}_${rec.rmId}`).trim();
    if (visitKey) bucket.rmeIds.add(visitKey);

    if (rec.date && (!bucket.lastVisitDate || rec.date > bucket.lastVisitDate)) {
      bucket.lastVisitDate = rec.date;
    }

    applyBp(bucket, rec.vitalSign?.td, buildRecordSortKey(rec.date, rec.time));
  }

  // 2. Aggregate Lab Test Records (hasil cek lab terbaru per parameter)
  for (const lab of labRecords || []) {
    const bucket = resolveBucket(lab.rmId, lab.nik, lab.patientName);
    if (!bucket) continue;

    const sortKey = buildRecordSortKey(lab.date, lab.time);
    if (lab.bloodPressure) {
      applyBp(bucket, lab.bloodPressure, sortKey);
    }
    const effectiveGender: 'Laki-laki' | 'Perempuan' =
      lab.gender === 'Perempuan'
        ? 'Perempuan'
        : lab.gender === 'Laki-laki'
        ? 'Laki-laki'
        : bucket.gender;

    const items = Array.isArray(lab.items) ? lab.items : [];
    for (const item of items) {
      const paramRaw = String(item.parameter || '').trim();
      if (!paramRaw) continue;

      // Jika Tekanan Darah dicatat sebagai item lab, perlakukan sebagai data Tekanan Darah
      if (isBloodPressureLabParameter(paramRaw)) {
        applyBp(bucket, item.result, sortKey);
        continue;
      }

      bucket.hasLabRecord = true;
      const paramKey = buildLabParamKey(paramRaw);
      if (!paramKey) continue;

      const isHigh = isLabItemHigh(item, effectiveGender);
      const existing = bucket.latestLabByParam.get(paramKey);

      if (
        !existing ||
        sortKey > existing.sortKey ||
        (sortKey === existing.sortKey && isHigh && !existing.isHigh)
      ) {
        bucket.latestLabByParam.set(paramKey, {
          parameterLabel: formatLabFindingLabel(item),
          resultText: String(item.result || '').trim(),
          isHigh,
          sortKey
        });
      }
    }
  }

  // 3. Sertakan tekanan darah check-in aktif dari antrian hari ini (prioritas paling baru)
  const todayIso = new Date().toISOString().slice(0, 10);
  for (const q of queue || []) {
    const bucket = resolveBucket(q.rmId, q.nik, q.name);
    if (!bucket) continue;
    applyBp(bucket, q.vital?.td, buildRecordSortKey(todayIso, q.checkinTime || '23:59'));
  }

  // 4. Klasifikasi status risiko klinis sesuai aturan baku:
  //    - Beresiko        : >= 1 hasil cek lab tinggi + tekanan darah tinggi
  //    - Perlu Perhatian : hasil cek lab normal (tidak ada yang tinggi) + tekanan darah tinggi
  //    - Pemantauan      : >= 1 hasil cek lab tinggi + tekanan darah normal
  const result = new Map<string, PatientClinicalSummary>();
  for (const [canonical, bucket] of bucketByCanonicalKey.entries()) {
    const latestBp = bucket.latestBp;
    const hasHighBp = isHighBloodPressure(latestBp);

    const highLabFindings: string[] = [];
    for (const entry of bucket.latestLabByParam.values()) {
      if (entry.isHigh) {
        highLabFindings.push(entry.parameterLabel);
      }
    }
    const hasHighLab = highLabFindings.length > 0;

    let riskLevel: PatientClinicalRiskLevel = 'NONE';
    let riskLabel: string | null = null;

    if (hasHighLab && hasHighBp) {
      riskLevel = 'BERESIKO';
      riskLabel = 'Beresiko';
    } else if (!hasHighLab && hasHighBp) {
      riskLevel = 'PERLU_PERHATIAN';
      riskLabel = 'Perlu Perhatian';
    } else if (hasHighLab && !hasHighBp) {
      riskLevel = 'PEMANTAUAN';
      riskLabel = 'Pemantauan';
    }

    const criteriaSummary: string[] = [];
    if (riskLevel === 'BERESIKO') {
      if (latestBp?.formatted) {
        criteriaSummary.push(`TD ${latestBp.formatted} mmHg (Tinggi)`);
      }
      criteriaSummary.push(...highLabFindings);
    } else if (riskLevel === 'PERLU_PERHATIAN') {
      if (latestBp?.formatted) {
        criteriaSummary.push(`TD ${latestBp.formatted} mmHg (Tinggi)`);
      }
      if (bucket.hasLabRecord) {
        criteriaSummary.push('Hasil Lab Normal');
      }
    } else if (riskLevel === 'PEMANTAUAN') {
      criteriaSummary.push(...highLabFindings);
      if (latestBp?.formatted) {
        criteriaSummary.push(`TD ${latestBp.formatted} mmHg (Normal)`);
      }
    }

    const summary: PatientClinicalSummary = {
      visitCount: bucket.rmeIds.size,
      lastVisitDate: bucket.lastVisitDate,
      highestSystolic: bucket.highestSystolic,
      highestBpText: bucket.highestBpText,
      latestSystolic: latestBp?.systolic ?? null,
      latestDiastolic: latestBp?.diastolic ?? null,
      latestBpText: latestBp?.formatted ?? null,
      hasHighBp,
      hasLabRecord: bucket.hasLabRecord,
      hasHighLab,
      highLabFindings,
      complications: highLabFindings,
      riskLevel,
      riskLabel,
      criteriaSummary
    };

    result.set(canonical, summary);
  }

  // Izinkan lookup aman melalui p.id / p.noRm jika canonical menggunakan p.dbId
  for (const p of patients) {
    const canonical = getCanonicalPatientKey(p);
    const summary = result.get(canonical);
    if (!summary) continue;
    const altKeys = [p.id, p.noRm].map((v) => String(v || '').trim()).filter(Boolean);
    for (const k of altKeys) {
      if (!result.has(k)) {
        result.set(k, summary);
      }
    }
  }

  return result;
}
