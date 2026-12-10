import { Medicine, PrescriptionItem } from '../types';
import { demoGetItem, demoSetItem } from './demoSandbox';
import { calculateRacikanBud } from './racikanBudHelper';

export type MedicationRouteType = 'dalam' | 'luar';
export type MedicationLabelLayout = 'thermal-80' | 'thermal-58' | 'sheet' | 'sticker';

export function normalizeMedicationLabelLayout(
  layout?: string | null
): 'thermal-80' | 'thermal-58' | 'sheet' {
  if (layout === 'thermal-58') return 'thermal-58';
  if (layout === 'sheet') return 'sheet';
  return 'thermal-80';
}

export interface MedicationLabelItem {
  id: string;
  medicineId?: string;
  name: string;
  qty: number;
  unit: string;
  dosage: string;
  routeType: MedicationRouteType;
  timingNote: string;
  extraWarning: string;
  batchNo?: string;
  expDate?: string;
  budDate?: string;
  isRacikan?: boolean;
  racikanType?: string;
  selected: boolean;
  copies: number;
}

export function isRacikanPrescriptionItem(
  item: Partial<PrescriptionItem> | Partial<MedicationLabelItem>
): boolean {
  const notes = 'notes' in item ? item.notes : undefined;
  const hasIngredients =
    'racikanIngredients' in item &&
    Array.isArray(item.racikanIngredients) &&
    item.racikanIngredients.length > 0;
  return Boolean(
    item.isRacikan ||
      hasIngredients ||
      (item.medicineId && item.medicineId.startsWith('RACIKAN-')) ||
      /\bm\.f\.?\s*(pulv|caps|ungt|potio|crem|sol)/i.test(notes || '') ||
      (/\b(puyer|racikan)\b/i.test(item.name || '') && /\[.+\]/.test(item.name || '')) ||
      (item.name || '').trim().startsWith('•')
  );
}

export function getRacikanIngredientBulletLines(
  item: Partial<PrescriptionItem> | Partial<MedicationLabelItem>
): string[] {
  if (
    'racikanIngredients' in item &&
    Array.isArray(item.racikanIngredients) &&
    item.racikanIngredients.length > 0
  ) {
    return item.racikanIngredients
      .map((ing) => `${ing.name} (${ing.totalQty} ${ing.unit})`.trim())
      .filter(Boolean);
  }
  const rawName = (item.name || '').trim();
  if (!rawName) return [];
  const bracketMatch = /\[(.+)\]/s.exec(rawName);
  if (bracketMatch && bracketMatch[1]) {
    return bracketMatch[1]
      .split(/\s+\+\s+/)
      .map((s) => s.replace(/^[•\-\s]+/, '').trim())
      .filter(Boolean);
  }
  if (rawName.includes('•') || rawName.includes('\n')) {
    return rawName
      .split(/\r?\n|(?=•)/)
      .map((s) => s.replace(/^[•\-\s]+/, '').trim())
      .filter(Boolean);
  }
  return [];
}

export function formatRacikanBulletMultiline(
  item: Partial<PrescriptionItem> | Partial<MedicationLabelItem>
): string {
  const lines = getRacikanIngredientBulletLines(item);
  if (lines.length > 0) {
    return lines.map((line) => `• ${line}`).join('\n');
  }
  return (item.name || '').trim();
}

export interface MedicationLabelPrintPayload {
  rxId: string;
  rmId?: string;
  patientName: string;
  patientAge?: string;
  patientGender?: string;
  patientAddress?: string;
  doctorName?: string;
  date: string;
  screenedBy?: string;
  layout: MedicationLabelLayout;
  labels: MedicationLabelItem[];
  createdAt: string;
}

export const MEDICATION_LABEL_PRINT_KEY = 'latisha_active_print_etiket';

const EXTERNAL_MED_KEYWORDS = [
  'salep',
  'krim',
  'cream',
  'gel',
  'ointment',
  'unguent',
  'lotion',
  'bedak',
  'tetes mata',
  'eye drop',
  'tetes telinga',
  'ear drop',
  'tetes hidung',
  'nasal',
  'suppositoria',
  'suppos',
  'suppo',
  'ovula',
  'inhaler',
  'nebul',
  'plester',
  'koyo',
  'kompres',
  'kumur',
  'gargle',
  'obat luar',
  'oles',
  'topikal',
  'shampoo',
  'antiseptik luar',
  'povidone',
  'betadine'
];

const ANTIBIOTIC_KEYWORDS = [
  'amoxicillin',
  'amoksisilin',
  'azithromycin',
  'azitromisin',
  'cefixime',
  'sefiksim',
  'cefadroxil',
  'sefadroksil',
  'ciprofloxacin',
  'siprofloksasin',
  'levofloxacin',
  'metronidazole',
  'metronidazol',
  'clindamycin',
  'klindamisin',
  'doxycycline',
  'doksisiklin',
  'erythromycin',
  'eritromisin',
  'cotrimoxazole',
  'kotrimoksazol',
  'ampicillin',
  'ampisilin',
  'ceftriaxone',
  'clarithromycin',
  'tetracycline',
  'tetrasiklin',
  'ofloxacin',
  'chloramphenicol',
  'kloramfenikol'
];

export function detectLabelRouteType(
  name: string,
  unit?: string,
  dosage?: string,
  form?: string,
  kelas?: string
): MedicationRouteType {
  const combined = `${name || ''} ${unit || ''} ${dosage || ''} ${form || ''} ${kelas || ''}`.toLowerCase();
  if (
    unit?.toLowerCase().includes('tube') ||
    unit?.toLowerCase().includes('pot') ||
    form?.toLowerCase().includes('salep') ||
    form?.toLowerCase().includes('krim') ||
    form?.toLowerCase().includes('gel') ||
    form?.toLowerCase().includes('topikal') ||
    EXTERNAL_MED_KEYWORDS.some((kw) => combined.includes(kw))
  ) {
    return 'luar';
  }
  return 'dalam';
}

export function extractLabelTimingAndWarning(
  name: string,
  unit?: string,
  dosage?: string,
  notes?: string,
  routeType: MedicationRouteType = 'dalam',
  form?: string,
  kelas?: string,
  isRacikan: boolean = false
): { timingNote: string; extraWarning: string } {
  const rawDosage = (dosage || '').trim();
  const rawNotes = (notes || '').trim();
  const lowerCombined = `${rawDosage} ${rawNotes}`.toLowerCase();
  const medCombined = `${name || ''} ${unit || ''} ${form || ''} ${kelas || ''}`.toLowerCase();

  let timingNote = '';
  if (lowerCombined.includes('sebelum makan') || lowerCombined.includes('a.c')) {
    timingNote = 'Sebelum makan';
  } else if (
    lowerCombined.includes('sesudah makan') ||
    lowerCombined.includes('setelah makan') ||
    lowerCombined.includes('p.c')
  ) {
    timingNote = 'Sesudah makan';
  } else if (
    lowerCombined.includes('bersama makan') ||
    lowerCombined.includes('saat makan') ||
    lowerCombined.includes('d.c')
  ) {
    timingNote = 'Bersama makan';
  } else if (lowerCombined.includes('bila perlu') || lowerCombined.includes('prn')) {
    timingNote = 'Bila perlu / saat gejala';
  } else if (lowerCombined.includes('malam') || lowerCombined.includes('sebelum tidur')) {
    timingNote = 'Malam sebelum tidur';
  } else if (lowerCombined.includes('pagi')) {
    timingNote = 'Pagi hari';
  }

  const warnings: string[] = [];
  if (routeType === 'luar') {
    warnings.push('OBAT LUAR — Tidak untuk ditelan');
  }
  if (
    kelas?.toLowerCase().includes('antibiotik') ||
    ANTIBIOTIC_KEYWORDS.some((kw) => medCombined.includes(kw)) ||
    lowerCombined.includes('habiskan')
  ) {
    warnings.push('HABISKAN (Antibiotik)');
  }
  if (
    medCombined.includes('sirup') ||
    medCombined.includes('syrup') ||
    medCombined.includes('suspensi') ||
    medCombined.includes('emulsi') ||
    medCombined.includes('tetes') ||
    medCombined.includes('botol') ||
    lowerCombined.includes('kocok')
  ) {
    warnings.push('Kocok dahulu sebelum dipakai');
  }
  if (
    !isRacikan &&
    rawNotes &&
    !warnings.some((w) => w.toLowerCase() === rawNotes.toLowerCase())
  ) {
    warnings.push(rawNotes);
  }

  return {
    timingNote,
    extraWarning: warnings.join(' · ')
  };
}

export function normalizePrescriptionItemForRx(item: PrescriptionItem): PrescriptionItem {
  const rawDosage = (item.dosage || '').trim();
  if (item.waktuMinum !== undefined) {
    return {
      ...item,
      dosage: rawDosage,
      waktuMinum: (item.waktuMinum || '').trim()
    };
  }

  let cleanedDosage = rawDosage;
  let detectedWaktu = '';

  const timingPatterns: Array<{ regex: RegExp; label: string }> = [
    { regex: /\b(sesudah\s+makan|setelah\s+makan|p\.?\s*c\.?)\b/i, label: 'Sesudah makan' },
    { regex: /\b(sebelum\s+makan|a\.?\s*c\.?)\b/i, label: 'Sebelum makan' },
    { regex: /\b(bersama\s+makan|saat\s+makan|d\.?\s*c\.?)\b/i, label: 'Bersama makan' },
    { regex: /\b(malam\s+sebelum\s+tidur|sebelum\s+tidur|malam\s+hari)\b/i, label: 'Malam sebelum tidur' },
    { regex: /\b(pagi\s+hari)\b/i, label: 'Pagi hari' },
    { regex: /\b(bila\s+perlu|jika\s+perlu|k\/p|p\.?\s*r\.?\s*n\.?)\b/i, label: 'Bila perlu' }
  ];

  for (const pat of timingPatterns) {
    if (pat.regex.test(cleanedDosage)) {
      detectedWaktu = pat.label;
      cleanedDosage = cleanedDosage
        .replace(pat.regex, '')
        .replace(/^[\s,.\-·/]+|[\s,.\-·/]+$/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      break;
    }
  }

  return {
    ...item,
    dosage: cleanedDosage || rawDosage,
    waktuMinum: detectedWaktu
  };
}

export function formatPrescriptionSignaAndWaktu(item: Partial<PrescriptionItem>): string {
  const dosage = (item.dosage || '').trim();
  const waktu = (item.waktuMinum || '').trim();
  if (dosage && waktu) {
    if (dosage.toLowerCase().includes(waktu.toLowerCase())) {
      return dosage;
    }
    return `${dosage} (${waktu})`;
  }
  return dosage || waktu || '-';
}

export function buildMedicationLabelItems(
  items: PrescriptionItem[],
  medicines: Medicine[] = []
): MedicationLabelItem[] {
  return (items || []).map((rawItem, idx) => {
    const item = normalizePrescriptionItemForRx(rawItem);
    const isRacikan = isRacikanPrescriptionItem(item);
    const matchedMed = isRacikan
      ? undefined
      : medicines.find(
          (m) =>
            (item.medicineId && m.id === item.medicineId) ||
            m.name.toLowerCase().trim() === (item.name || '').toLowerCase().trim()
        );

    const routeType = detectLabelRouteType(
      item.name,
      item.unit,
      `${item.dosage || ''} ${item.waktuMinum || ''}`,
      item.racikanType || matchedMed?.form,
      matchedMed?.kelas
    );

    const { extraWarning } = extractLabelTimingAndWarning(
      item.name,
      item.unit,
      `${item.dosage || ''} ${item.waktuMinum || ''}`,
      item.notes,
      routeType,
      item.racikanType || matchedMed?.form,
      matchedMed?.kelas,
      isRacikan
    );
    const timingNote = (item.waktuMinum || '').trim();

    // Resolve batch/ED (prefer first active batch sorted FEFO, fallback to medicine batchNo/expDate)
    let resolvedBatch = matchedMed?.batchNo || '';
    let resolvedExp = matchedMed?.expDate || '';
    if (matchedMed?.batches && matchedMed.batches.length > 0) {
      const availableBatches = matchedMed.batches
        .filter((b) => Number(b.stock) > 0 && b.expDate)
        .sort((a, b) => a.expDate.localeCompare(b.expDate));
      const primaryBatch = availableBatches[0] || matchedMed.batches[0];
      if (primaryBatch) {
        resolvedBatch = primaryBatch.batchNo || resolvedBatch;
        resolvedExp = primaryBatch.expDate || resolvedExp;
      }
    }

    // Resolve BUD for racikan items (prefer saved budDate, otherwise auto-calculate for non-Sirup)
    let resolvedBud = item.budDate || '';
    if (isRacikan && !resolvedBud && item.racikanType !== 'Sirup Racikan' && item.racikanIngredients?.length) {
      resolvedBud = calculateRacikanBud(
        item.racikanType,
        item.racikanIngredients,
        medicines
      ).budDate;
    }

    return {
      id: `LBL-${idx + 1}-${item.medicineId || idx}`,
      medicineId: item.medicineId,
      name: isRacikan ? formatRacikanBulletMultiline(item) || item.name || 'Obat' : item.name || 'Obat',
      qty: Number(item.qty) > 0 ? Number(item.qty) : 1,
      unit: item.unit || matchedMed?.unit || 'Tablet',
      dosage: (item.dosage || '').trim(),
      routeType,
      timingNote,
      extraWarning,
      batchNo: resolvedBatch || undefined,
      expDate: isRacikan ? undefined : resolvedExp || undefined,
      budDate: isRacikan ? resolvedBud || undefined : undefined,
      isRacikan,
      racikanType: item.racikanType,
      selected: !rawItem.isAlkesBmhp,
      copies: 1
    };
  });
}

export function saveMedicationLabelPrintPayload(payload: MedicationLabelPrintPayload): void {
  try {
    const jsonStr = JSON.stringify(payload);
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(MEDICATION_LABEL_PRINT_KEY, jsonStr);
    }
    demoSetItem(MEDICATION_LABEL_PRINT_KEY, jsonStr);
  } catch (err) {
    console.warn('Error saving medication label print payload:', err);
  }
}

export function syncStoredMedicationLabelWithPrescription(params: {
  rxIds: string[];
  rmId?: string;
  patientName?: string;
  patientAge?: string;
  patientGender?: string;
  doctorName?: string;
  date?: string;
  prescription: PrescriptionItem[];
  medicines: Medicine[];
}): void {
  try {
    const existing = loadMedicationLabelPrintPayload();
    const updatedLabels = buildMedicationLabelItems(params.prescription || [], params.medicines || []);
    const normalizedIds = (params.rxIds || [])
      .map((id) => (id || '').trim().toLowerCase())
      .filter(Boolean);

    if (existing) {
      const existingRxId = (existing.rxId || '').trim().toLowerCase();
      const matchesId =
        normalizedIds.includes(existingRxId) ||
        normalizedIds.some((id) => existingRxId === `crx/${id}` || `crx/${existingRxId}` === id);

      if (matchesId) {
        const refreshedPayload: MedicationLabelPrintPayload = {
          ...existing,
          rmId: params.rmId ?? existing.rmId,
          patientName: params.patientName || existing.patientName,
          patientAge: params.patientAge ?? existing.patientAge,
          patientGender: params.patientGender ?? existing.patientGender,
          doctorName: params.doctorName || existing.doctorName,
          date: params.date || existing.date,
          labels: updatedLabels,
          createdAt: new Date().toISOString()
        };
        saveMedicationLabelPrintPayload(refreshedPayload);
      }
    }
  } catch (err) {
    console.warn('Error syncing medication label payload with updated prescription:', err);
  }
}

export function loadMedicationLabelPrintPayload(
  searchParams?: URLSearchParams
): MedicationLabelPrintPayload | null {
  try {
    const urlPayload = searchParams?.get('_payload');
    const raw =
      urlPayload ||
      (typeof sessionStorage !== 'undefined'
        ? sessionStorage.getItem(MEDICATION_LABEL_PRINT_KEY)
        : null) ||
      demoGetItem(MEDICATION_LABEL_PRINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.labels)) {
      return parsed as MedicationLabelPrintPayload;
    }
    return null;
  } catch (err) {
    console.warn('Error reading medication label print payload:', err);
    return null;
  }
}
