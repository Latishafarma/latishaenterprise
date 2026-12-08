import { Patient, RMERecord, LabTestRecord, PatientQueue } from '../types';
import { isPlaceholderNik } from './patientHelper';

export type PatientClinicalRiskLevel = 'NONE' | 'BERESIKO' | 'BERESIKO_SEDANG' | 'BERESIKO_TINGGI';

export interface PatientClinicalSummary {
  visitCount: number;
  lastVisitDate: string | null;
  highestSystolic: number | null;
  highestBpText: string | null;
  hasHighBp: boolean; // TD sistolik > 140 mmHg
  complications: string[]; // Label komplikasi penyakit unik (mis. Kolesterol Tinggi, Gula Darah Tinggi, dll.)
  riskLevel: PatientClinicalRiskLevel;
  riskLabel: string | null;
  criteriaSummary: string[];
}

interface PatientEvidenceBucket {
  rmeIds: Set<string>;
  lastVisitDate: string | null;
  highestSystolic: number | null;
  highestBpText: string | null;
  complicationMap: Map<string, string>; // key -> human-readable label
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

export function parseBloodPressure(tdRaw?: string | null): { systolic: number; diastolic: number; formatted: string } | null {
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
      return { systolic: sys, diastolic: 0, formatted: `${sys} mmHg` };
    }
  }
  return null;
}

function parseFirstNumericValue(val?: string | null): number | null {
  if (!val) return null;
  const normalized = String(val).replace(',', '.');
  const match = normalized.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const n = parseFloat(match[0]);
  return Number.isFinite(n) ? n : null;
}

function isAbnormalLabStatus(status?: string | null): boolean {
  const s = String(status || '').trim().toLowerCase();
  return s === 'tinggi' || s === 'kritis' || s === 'abnormal';
}

function isAnyOutOfRangeLabStatus(status?: string | null): boolean {
  const s = String(status || '').trim().toLowerCase();
  return s === 'tinggi' || s === 'rendah' || s === 'kritis' || s === 'abnormal';
}

function detectComplicationsFromLab(lab: LabTestRecord, target: Map<string, string>): void {
  const items = Array.isArray(lab.items) ? lab.items : [];
  for (const item of items) {
    const paramRaw = String(item.parameter || '').trim();
    const param = paramRaw.toLowerCase();
    const numVal = parseFirstNumericValue(item.result);
    const highOrAbnormal = isAbnormalLabStatus(item.status);
    const anyAbnormal = isAnyOutOfRangeLabStatus(item.status);

    // 1. Kolesterol / Dislipidemia (Kolesterol Total, LDL, Trigliserida)
    if (/(kolesterol|cholesterol|\bldl\b|trigliserid|triglycerid|lipid)/i.test(param)) {
      const numericHigh =
        numVal !== null &&
        ((/trigliserid|triglycerid/i.test(param) && numVal >= 150) ||
          (/\bldl\b/i.test(param) && numVal >= 130) ||
          (/(kolesterol|cholesterol)/i.test(param) && !/\bhdl\b/i.test(param) && numVal >= 200));
      if (highOrAbnormal || numericHigh) {
        if (!target.has('kolesterol')) {
          target.set('kolesterol', `Kolesterol Tinggi${item.result ? ` (${item.result})` : ''}`);
        }
      }
      continue;
    }

    // 2. Gula Darah / Diabetes Melitus (GDS, GDP, GD2PP, HbA1c)
    if (/(gula|glukosa|glucose|\bgds\b|\bgdp\b|gd2pp|hba1c|diabetes)/i.test(param)) {
      const numericHigh =
        numVal !== null &&
        ((/hba1c/i.test(param) && numVal >= 6.5) ||
          (/\bgdp\b|puasa/i.test(param) && numVal >= 126) ||
          (numVal >= 200));
      if (highOrAbnormal || numericHigh) {
        if (!target.has('gula_darah')) {
          target.set('gula_darah', `Gula Darah Tinggi${item.result ? ` (${item.result})` : ''}`);
        }
      }
      continue;
    }

    // 3. Asam Urat / Hiperurisemia
    if (/(asam\s*urat|uric\s*acid|\bau\b)/i.test(param)) {
      const threshold = lab.gender === 'Perempuan' ? 6.0 : 7.0;
      const numericHigh = numVal !== null && numVal > threshold;
      if (highOrAbnormal || numericHigh) {
        if (!target.has('asam_urat')) {
          target.set('asam_urat', `Asam Urat Tinggi${item.result ? ` (${item.result})` : ''}`);
        }
      }
      continue;
    }

    // 4. Fungsi Ginjal (Kreatinin, Ureum, Protein Urin)
    if (/(kreatinin|creatinin|ureum|urea|\bbun\b|egfr|protein\s*urin|albuminuria)/i.test(param)) {
      if (highOrAbnormal || (/\bpositif\b|\+\d*/i.test(String(item.result || '')) && /protein/i.test(param))) {
        if (!target.has('ginjal')) {
          target.set('ginjal', `Gangguan Ginjal (${paramRaw})`);
        }
      }
      continue;
    }

    // 5. Fungsi Hati (SGOT, SGPT, Bilirubin)
    if (/(sgot|sgpt|\bast\b|\balt\b|bilirubin)/i.test(param)) {
      if (highOrAbnormal) {
        if (!target.has('hati')) {
          target.set('hati', `Gangguan Hati (${paramRaw})`);
        }
      }
      continue;
    }

    // 6. Hasil Lab Kritis / Tinggi / Abnormal Lainnya
    if (anyAbnormal && paramRaw && (item.status === 'Tinggi' || item.status === 'Kritis' || item.status === 'Abnormal')) {
      const customKey = `lab_${param.replace(/[^a-z0-9]+/g, '_').slice(0, 32)}`;
      if (!target.has(customKey)) {
        target.set(customKey, `${paramRaw} (${item.status})`);
      }
    }
  }
}

function detectComplicationsFromRme(rec: RMERecord, target: Map<string, string>): void {
  const icdCodes: string[] = [];
  if (Array.isArray(rec.icdList)) {
    rec.icdList.forEach((it) => {
      if (it?.code) icdCodes.push(String(it.code).trim().toUpperCase());
    });
  }
  if (rec.icdCode) {
    rec.icdCode
      .split(/[,;]+/)
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean)
      .forEach((c) => icdCodes.push(c));
  }

  const textBlob = [
    rec.icdName || '',
    rec.soapA || '',
    ...(Array.isArray(rec.icdList) ? rec.icdList.map((i) => `${i.code} ${i.name}`) : [])
  ]
    .join(' ')
    .toLowerCase();

  const hasCodePrefix = (prefixes: string[]) =>
    icdCodes.some((code) => prefixes.some((p) => code.startsWith(p)));

  // 1. Diabetes Melitus / Gula Darah Tinggi
  if (
    hasCodePrefix(['E10', 'E11', 'E12', 'E13', 'E14', 'R73']) ||
    /(diabetes|dm\s*tipe|hiperglikemia|gula\s*darah\s*tinggi)/i.test(textBlob)
  ) {
    if (!target.has('gula_darah')) target.set('gula_darah', 'Diabetes / Gula Darah Tinggi');
  }

  // 2. Dislipidemia / Kolesterol Tinggi
  if (
    hasCodePrefix(['E78']) ||
    /(hiperkolesterol|kolesterol\s*tinggi|dislipidemia|hiperlipidemia|trigliserida\s*tinggi)/i.test(textBlob)
  ) {
    if (!target.has('kolesterol')) target.set('kolesterol', 'Dislipidemia / Kolesterol Tinggi');
  }

  // 3. Asam Urat / Gout
  if (
    hasCodePrefix(['E79.0', 'M10']) ||
    /(hiperurisemia|asam\s*urat|gout\s*arthritis|\bgout\b)/i.test(textBlob)
  ) {
    if (!target.has('asam_urat')) target.set('asam_urat', 'Asam Urat / Gout');
  }

  // 4. Penyakit Jantung / Kardiovaskular
  if (
    hasCodePrefix(['I20', 'I21', 'I22', 'I23', 'I24', 'I25', 'I48', 'I50']) ||
    /(jantung\s*koroner|gagal\s*jantung|angina|infark\s*miokard|aritmia|kardiomegali|\bpjk\b|\bchf\b|heart\s*failure)/i.test(
      textBlob
    )
  ) {
    if (!target.has('jantung')) target.set('jantung', 'Komplikasi Jantung');
  }

  // 5. Penyakit Ginjal
  if (
    hasCodePrefix(['N17', 'N18', 'N19']) ||
    /(gagal\s*ginjal|penyakit\s*ginjal|\bckd\b|\bpgk\b|nefropati)/i.test(textBlob)
  ) {
    if (!target.has('ginjal')) target.set('ginjal', 'Penyakit Ginjal');
  }

  // 6. Stroke / Serebrovaskular
  if (
    hasCodePrefix(['I60', 'I61', 'I62', 'I63', 'I64', 'I69', 'G45']) ||
    /(stroke|\bcva\b|serebrovaskular|hemiparesis)/i.test(textBlob)
  ) {
    if (!target.has('stroke')) target.set('stroke', 'Riwayat Stroke');
  }

  // 7. Gangguan Hati
  if (
    hasCodePrefix(['K70', 'K71', 'K72', 'K73', 'K74', 'K75', 'K76']) ||
    /(sirosis|fatty\s*liver|hepatitis\s*kronis|gangguan\s*hati)/i.test(textBlob)
  ) {
    if (!target.has('hati')) target.set('hati', 'Gangguan Fungsi Hati');
  }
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
        rmeIds: new Set<string>(),
        lastVisitDate: null,
        highestSystolic: null,
        highestBpText: null,
        complicationMap: new Map<string, string>()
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

  const applyBp = (bucket: PatientEvidenceBucket, tdRaw?: string | null) => {
    const parsed = parseBloodPressure(tdRaw);
    if (!parsed) return;
    if (bucket.highestSystolic === null || parsed.systolic > bucket.highestSystolic) {
      bucket.highestSystolic = parsed.systolic;
      bucket.highestBpText = parsed.formatted;
    }
  };

  // 1. Aggregate Arsip e-RME (visit count, TD, ICD-10 complications)
  for (const rec of rmeRecords || []) {
    const bucket = resolveBucket(rec.rmId, rec.nik, rec.patientName);
    if (!bucket) continue;

    const visitKey = String(rec.id || `${rec.date}_${rec.time}_${rec.rmId}`).trim();
    if (visitKey) bucket.rmeIds.add(visitKey);

    if (rec.date && (!bucket.lastVisitDate || rec.date > bucket.lastVisitDate)) {
      bucket.lastVisitDate = rec.date;
    }

    applyBp(bucket, rec.vitalSign?.td);
    detectComplicationsFromRme(rec, bucket.complicationMap);
  }

  // 2. Aggregate Lab Test Records (kolesterol, gula darah, asam urat, ginjal, hati, abnormal lainnya)
  for (const lab of labRecords || []) {
    const bucket = resolveBucket(lab.rmId, lab.nik, lab.patientName);
    if (!bucket) continue;
    detectComplicationsFromLab(lab, bucket.complicationMap);
  }

  // 3. Also include latest live check-in TD if present in active queue
  for (const q of queue || []) {
    const bucket = resolveBucket(q.rmId, q.nik, q.name);
    if (!bucket) continue;
    applyBp(bucket, q.vital?.td);
  }

  // 4. Compute final risk level per patient
  const result = new Map<string, PatientClinicalSummary>();
  for (const [canonical, bucket] of bucketByCanonicalKey.entries()) {
    const hasHighBp = bucket.highestSystolic !== null && bucket.highestSystolic > 140;
    const complications = Array.from(bucket.complicationMap.values());
    const complicationCount = complications.length;

    let riskLevel: PatientClinicalRiskLevel = 'NONE';
    let riskLabel: string | null = null;

    if (complicationCount > 1) {
      // Komplikasi lebih dari satu penyakit -> Beresiko Tinggi
      riskLevel = 'BERESIKO_TINGGI';
      riskLabel = 'Beresiko Tinggi';
    } else if (hasHighBp && complicationCount === 1) {
      // TD > 140 disertai komplikasi satu penyakit -> Beresiko Sedang
      riskLevel = 'BERESIKO_SEDANG';
      riskLabel = 'Beresiko Sedang';
    } else if (hasHighBp || complicationCount === 1) {
      // Terdapat minimal satu kriteria (TD > 140 atau 1 komplikasi penyakit/lab) -> Beresiko
      riskLevel = 'BERESIKO';
      riskLabel = 'Beresiko';
    }

    const criteriaSummary: string[] = [];
    if (hasHighBp && bucket.highestBpText) {
      criteriaSummary.push(`TD ${bucket.highestBpText} mmHg`);
    }
    criteriaSummary.push(...complications);

    const summary: PatientClinicalSummary = {
      visitCount: bucket.rmeIds.size,
      lastVisitDate: bucket.lastVisitDate,
      highestSystolic: bucket.highestSystolic,
      highestBpText: bucket.highestBpText,
      hasHighBp,
      complications,
      riskLevel,
      riskLabel,
      criteriaSummary
    };

    result.set(canonical, summary);
  }

  // Also allow safe lookup via p.id / p.noRm if canonical used p.dbId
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
