import { Medicine, MedicineUnitLevel } from '../types';

export interface MedicineUnitOption {
  unit: string;
  factor: number;
  isBase: boolean;
  isLargest: boolean;
  label: string;
}

/**
 * Hitung ulang faktor konversi kumulatif ke satuan dasar (`toBaseFactor`) dari urutan tingkat
 * Terbesar (index 0) -> ... -> Terkecil (index terakhir, basis stok sistem = 1).
 */
export function recalculateUnitLevelsFromSteps(
  rawLevels: Array<{ unit: string; stepRatio?: number; toBaseFactor?: number }>
): MedicineUnitLevel[] {
  const sanitized = rawLevels.map((lvl) => ({
    unit: String(lvl?.unit || '').trim(),
    stepRatio: Math.max(1, Math.round(Number(lvl?.stepRatio) || 1))
  }));

  if (sanitized.length === 0) {
    return [
      { unit: 'Box', stepRatio: 1, toBaseFactor: 1 },
      { unit: 'Pcs', stepRatio: 1, toBaseFactor: 1 }
    ];
  }

  if (sanitized.length === 1) {
    const onlyUnit = sanitized[0].unit || 'Pcs';
    return [
      { unit: onlyUnit, stepRatio: 1, toBaseFactor: 1 },
      { unit: onlyUnit, stepRatio: 1, toBaseFactor: 1 }
    ];
  }

  const result: MedicineUnitLevel[] = new Array(sanitized.length);
  let runningFactor = 1;
  for (let i = sanitized.length - 1; i >= 0; i--) {
    const isBase = i === sanitized.length - 1;
    const step = isBase ? 1 : Math.max(1, sanitized[i].stepRatio || 1);
    if (isBase) {
      runningFactor = 1;
    } else {
      runningFactor = runningFactor * step;
    }
    result[i] = {
      unit: sanitized[i].unit,
      stepRatio: step,
      toBaseFactor: runningFactor
    };
  }
  return result;
}

/**
 * Bangun daftar level konversi yang valid dari objek Medicine (mendukung data 2 tingkat lama
 * maupun multi-level 3+ tingkat pada `unitLevels`).
 */
export function normalizeMedicineUnitLevels(
  med?: Partial<Pick<Medicine, 'unitLevels' | 'satuanBesar' | 'satuanKecil' | 'unit' | 'rasioKonversi'>> | null
): MedicineUnitLevel[] {
  const fallbackBesar = String(med?.satuanBesar || '').trim() || 'Box';
  const fallbackKecil = String(med?.satuanKecil || med?.unit || '').trim() || 'Tablet';
  const fallbackRatio = Math.max(1, Number(med?.rasioKonversi) || 1);

  if (Array.isArray(med?.unitLevels) && med!.unitLevels!.length >= 2) {
    const cleaned = med!.unitLevels!
      .map((l) => ({
        unit: String(l?.unit || '').trim(),
        stepRatio: Math.max(1, Math.round(Number(l?.stepRatio) || 1)),
        toBaseFactor: Math.max(1, Math.round(Number(l?.toBaseFactor) || 1))
      }))
      .filter((l) => l.unit.length > 0);

    if (cleaned.length >= 2) {
      return recalculateUnitLevelsFromSteps(cleaned);
    }
  }

  return recalculateUnitLevelsFromSteps([
    { unit: fallbackBesar, stepRatio: fallbackRatio },
    { unit: fallbackKecil, stepRatio: 1 }
  ]);
}

/**
 * Ambil faktor konversi dari satuan tertentu ke satuan terkecil (stok sistem).
 * Contoh: Box -> 90, Vial -> 9, mL -> 1.
 */
export function resolveMedicineUnitFactor(
  med?: Partial<Pick<Medicine, 'unitLevels' | 'satuanBesar' | 'satuanKecil' | 'unit' | 'rasioKonversi'>> | null,
  targetUnit?: string
): number {
  if (!med) return 1;
  const cleanTarget = String(targetUnit || '').trim().toLowerCase();
  if (!cleanTarget) return 1;

  if (Array.isArray(med.unitLevels) && med.unitLevels.length >= 2) {
    const normalized = normalizeMedicineUnitLevels(med);
    // Cari kecocokan persis; jika nama satuan muncul berulang (mis. Box = Tablet rasio 1), utamakan faktor terbesar yang valid atau terakhir sesuai urutan
    const matched = normalized.find((l) => l.unit.trim().toLowerCase() === cleanTarget);
    if (matched) {
      return Math.max(1, Number(matched.toBaseFactor) || 1);
    }
  }

  const sb = String(med.satuanBesar || '').trim().toLowerCase();
  const sk = String(med.satuanKecil || med.unit || '').trim().toLowerCase();
  if (sb && cleanTarget === sb && sb !== sk) {
    return Math.max(1, Number(med.rasioKonversi) || 1);
  }
  if (sk && cleanTarget === sk) {
    return 1;
  }
  return 1;
}

/**
 * Daftar opsi satuan unik untuk dropdown POS, Faktur Penjualan, dan Pembelian PBF
 * (diurutkan dari Satuan Terkecil / Terbesar sesuai preferensi caller).
 */
export function getMedicineUnitOptions(
  med?: Partial<Pick<Medicine, 'unitLevels' | 'satuanBesar' | 'satuanKecil' | 'unit' | 'rasioKonversi'>> | null,
  options?: { order?: 'smallest-first' | 'largest-first'; fallbackUnit?: string }
): MedicineUnitOption[] {
  const order = options?.order || 'largest-first';
  const fallbackUnit = String(options?.fallbackUnit || '').trim() || 'Pcs';

  if (!med) {
    return [
      {
        unit: fallbackUnit,
        factor: 1,
        isBase: true,
        isLargest: true,
        label: fallbackUnit
      }
    ];
  }

  const levels = normalizeMedicineUnitLevels(med);
  const baseUnitName = levels[levels.length - 1]?.unit || med.satuanKecil || med.unit || fallbackUnit;
  const totalTopFactor = levels[0]?.toBaseFactor || 1;

  const seen = new Map<string, MedicineUnitOption>();
  levels.forEach((lvl, idx) => {
    const clean = lvl.unit.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    const isBase = idx === levels.length - 1 || lvl.toBaseFactor <= 1;
    const isLargest = idx === 0;
    const label = isBase
      ? totalTopFactor > 1
        ? `${clean} (Terkecil)`
        : clean
      : `${clean} (1:${lvl.toBaseFactor} ${baseUnitName})`;

    if (!seen.has(key)) {
      seen.set(key, {
        unit: clean,
        factor: Math.max(1, lvl.toBaseFactor),
        isBase,
        isLargest,
        label
      });
    }
  });

  if (med.unit && med.unit.trim()) {
    const uClean = med.unit.trim();
    const key = uClean.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, {
        unit: uClean,
        factor: 1,
        isBase: true,
        isLargest: false,
        label: uClean
      });
    }
  }

  const list = Array.from(seen.values());
  if (list.length === 0) {
    return [
      {
        unit: fallbackUnit,
        factor: 1,
        isBase: true,
        isLargest: true,
        label: fallbackUnit
      }
    ];
  }

  return order === 'smallest-first' ? [...list].reverse() : list;
}

/**
 * Hitung HNA untuk satuan tertentu dari data Master Obat.
 */
export function resolveMedicineUnitHna(
  med?: Partial<Pick<Medicine, 'unitLevels' | 'satuanBesar' | 'satuanKecil' | 'unit' | 'rasioKonversi' | 'hnaBesar' | 'hpp'>> | null,
  targetUnit?: string
): number {
  if (!med) return 0;
  const totalRatio = Math.max(1, Number(med.rasioKonversi) || 1);
  const hnaBesar =
    Number(med.hnaBesar) > 0
      ? Number(med.hnaBesar)
      : Number(med.hpp) > 0
      ? Math.round(((Number(med.hpp) * totalRatio) / 1.11) * 100) / 100
      : 0;
  if (hnaBesar <= 0) return 0;
  const factor = resolveMedicineUnitFactor(med, targetUnit || med.satuanBesar);
  return Math.round((hnaBesar * factor) / totalRatio);
}

/**
 * Format ringkasan rantai konversi satuan untuk tabel Master Obat & kartu produk.
 * - 2 tingkat: "Box / Tablet (1:10)"
 * - 3+ tingkat: "Box → 10 Vial → 9 mL (1:90)"
 */
export function formatMedicineConversionChain(levels: MedicineUnitLevel[]): string {
  if (!levels || levels.length === 0) return '-';
  if (levels.length === 2) {
    return `${levels[0].unit || 'Box'} / ${levels[1].unit || 'Unit'} (1:${levels[0].toBaseFactor})`;
  }
  const parts: string[] = [];
  levels.forEach((lvl, idx) => {
    const unitName = lvl.unit || `Satuan ${idx + 1}`;
    if (idx === 0) {
      parts.push(`1 ${unitName}`);
    } else {
      const prevStep = levels[idx - 1].stepRatio;
      parts.push(`${prevStep} ${unitName}`);
    }
  });
  const baseFactor = levels[0]?.toBaseFactor || 1;
  const baseUnit = levels[levels.length - 1]?.unit || 'Unit';
  return `${parts.join(' = ')} (Total 1:${baseFactor} ${baseUnit})`;
}

export function formatMedicineUnitSummary(
  med?: Partial<Pick<Medicine, 'unitLevels' | 'satuanBesar' | 'satuanKecil' | 'unit' | 'rasioKonversi'>> | null
): { primaryText: string; ratioText: string; isMultiLevel: boolean; fullTooltip: string } {
  if (!med) {
    return { primaryText: '-', ratioText: '1 : 1', isMultiLevel: false, fullTooltip: '' };
  }
  const levels = normalizeMedicineUnitLevels(med);
  const isMultiLevel =
    Array.isArray(med.unitLevels) &&
    med.unitLevels.filter((l) => String(l?.unit || '').trim().length > 0).length >= 3;

  if (isMultiLevel) {
    const chainShort = levels.map((l) => l.unit).join(' → ');
    const ratioDesc = levels
      .slice(0, -1)
      .map((l, idx) => `1 ${l.unit} = ${l.stepRatio} ${levels[idx + 1].unit}`)
      .join(' · ');
    return {
      primaryText: chainShort,
      ratioText: `${ratioDesc} (1:${levels[0].toBaseFactor})`,
      isMultiLevel: true,
      fullTooltip: formatMedicineConversionChain(levels)
    };
  }

  const besar = med.satuanBesar || levels[0]?.unit || 'Box';
  const kecil = med.satuanKecil || med.unit || levels[levels.length - 1]?.unit || 'Tablet';
  const ratio = Math.max(1, Number(med.rasioKonversi) || levels[0]?.toBaseFactor || 1);
  return {
    primaryText: `${besar} / ${kecil}`,
    ratioText: `1 : ${ratio}`,
    isMultiLevel: false,
    fullTooltip: `1 ${besar} = ${ratio} ${kecil}`
  };
}
