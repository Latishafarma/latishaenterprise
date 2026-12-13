import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  Pill,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X
} from 'lucide-react';
import {
  CompoundIngredientItem,
  FeeConfig,
  Medicine,
  PrescriptionItem
} from '../types';
import { MedicineCategorySymbol } from './MedicineCategorySymbol';
import {
  calculateRacikanBud,
  formatDateDDMMYYYY,
  resolveMedicineEarliestExpDate
} from '../utils/racikanBudHelper';
import { getDefaultFeesForRxType, resolvePrescriptionItemFees } from '../utils/rxFeeHelper';
import { useFacilityProfiles } from '../utils/facilityProfileHelper';
import { resolveMedicineUnitFactor } from '../utils/unitConversionHelper';

type RacikanType = 'Puyer' | 'Kapsul Racikan' | 'Salep Racikan' | 'Sirup Racikan';
type CalcTabMode = 'puyer' | 'sirup';
type PuyerCalcMethod = 'mg' | 'fraction';
type SirupCalcMethod = 'compound-to-syrup' | 'liquid-bottles';

interface DraftIngredientItem extends CompoundIngredientItem {
  qtyPerDoseInput: string;
  totalQtyInput: string;
  autoFilledFromCalc?: boolean;
}

interface RacikanBuilderModalProps {
  isOpen: boolean;
  onClose: () => void;
  medicines: Medicine[];
  patientAllergy?: string;
  initialItem?: PrescriptionItem | null;
  feeConfig?: FeeConfig;
  onSaveRacikan: (item: PrescriptionItem) => void;
}

const RACIKAN_TYPE_OPTIONS: {
  value: RacikanType;
  label: string;
  defaultUnit: string;
  defaultDosage: string;
  latinNote: string;
}[] = [
  {
    value: 'Puyer',
    label: 'Puyer (Serbuk Bagi)',
    defaultUnit: 'Bungkus',
    defaultDosage: '3x1 Bungkus Sesudah Makan',
    latinNote: 'm.f. pulv. d.t.d.'
  },
  {
    value: 'Kapsul Racikan',
    label: 'Kapsul Racikan',
    defaultUnit: 'Kapsul',
    defaultDosage: '3x1 Kapsul Sesudah Makan',
    latinNote: 'm.f. caps. d.t.d.'
  },
  {
    value: 'Salep Racikan',
    label: 'Salep / Krim Racikan',
    defaultUnit: 'Pot',
    defaultDosage: '2x1 Oles Tipis (Obat Luar)',
    latinNote: 'm.f. ungt. u.e.'
  },
  {
    value: 'Sirup Racikan',
    label: 'Sirup / Larutan Racikan',
    defaultUnit: 'Botol',
    defaultDosage: '3x1 Sendok Takar (5 ml) Sesudah Makan',
    latinNote: 'm.f. potio'
  }
];

const QUICK_DOSAGE_BY_TYPE: Record<RacikanType, string[]> = {
  Puyer: [
    '3x1 Bungkus Sesudah Makan',
    '2x1 Bungkus Sesudah Makan',
    '3x1 Bungkus Sebelum Makan',
    'Bila Demam 1 Bungkus'
  ],
  'Kapsul Racikan': [
    '3x1 Kapsul Sesudah Makan',
    '2x1 Kapsul Sesudah Makan',
    '1x1 Kapsul Malam Hari'
  ],
  'Salep Racikan': [
    '2x1 Oles Tipis Pada Area Sakit',
    '3x1 Oles Tipis (Obat Luar)',
    'Oleskan Malam Sebelum Tidur'
  ],
  'Sirup Racikan': [
    '3x1 Sendok Takar (5 ml) Sesudah Makan',
    '2x1 Sendok Takar (5 ml) Sesudah Makan',
    '3x1/2 Sendok Takar (2,5 ml)'
  ]
};

const FRACTION_PRESETS: { label: string; value: number }[] = [
  { label: '1/4', value: 0.25 },
  { label: '1/3', value: 0.3333 },
  { label: '1/2', value: 0.5 },
  { label: '2/3', value: 0.6667 },
  { label: '3/4', value: 0.75 },
  { label: '1', value: 1 },
  { label: '1,5', value: 1.5 },
  { label: '2', value: 2 }
];

function parsePositiveNum(raw: string): number {
  if (!raw || !raw.trim()) return 0;
  const normalized = raw.trim().replace(',', '.');
  const val = parseFloat(normalized);
  return Number.isFinite(val) && val > 0 ? val : 0;
}

function formatCleanDecimal(val: number, maxDecimals = 2): string {
  if (!Number.isFinite(val)) return '0';
  return Number(val.toFixed(maxDecimals)).toString();
}

function extractStrengthMgFromMedicine(med?: Medicine | null): string {
  if (!med) return '';
  const text = `${med.kekuatan || ''} ${med.name || ''}`;
  const mgMatch = text.match(/(\d+(?:[.,]\d+)?)\s*mg/i);
  if (mgMatch) return mgMatch[1].replace(',', '.');
  const gMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:gram|gr|g)\b/i);
  if (gMatch) {
    const val = parseFloat(gMatch[1].replace(',', '.'));
    if (!Number.isNaN(val) && val > 0) return formatCleanDecimal(val * 1000, 3);
  }
  const mcgMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:mcg|µg|ug)\b/i);
  if (mcgMatch) {
    const val = parseFloat(mcgMatch[1].replace(',', '.'));
    if (!Number.isNaN(val) && val > 0) return formatCleanDecimal(val / 1000, 4);
  }
  const bareStrength = (med.kekuatan || '').trim();
  if (/^\d+(?:[.,]\d+)?$/.test(bareStrength)) {
    const val = parseFloat(bareStrength.replace(',', '.'));
    if (!Number.isNaN(val) && val > 0) return bareStrength.replace(',', '.');
  }
  return '';
}

function computeDefaultDosePerKgFromStrength(strengthMgRaw: string): string {
  const strengthMg = parsePositiveNum(strengthMgRaw);
  if (strengthMg <= 0) return '';
  return formatCleanDecimal(strengthMg / 50, 5);
}

function extractVolumeMlFromMedicine(med?: Medicine | null): string {
  if (!med) return '';
  const text = `${med.name || ''} ${med.kekuatan || ''}`;
  const cleaned = text.replace(/\/\s*\d+(?:[.,]\d+)?\s*ml/gi, '');
  const mlMatch = cleaned.match(/(\d+(?:[.,]\d+)?)\s*ml\b/i);
  if (mlMatch) return mlMatch[1].replace(',', '.');
  return '';
}

function extractSyrupConcentrationFromMedicine(med?: Medicine | null): {
  mg: string;
  perMl: string;
} {
  if (!med) return { mg: '', perMl: '5' };
  const text = `${med.kekuatan || ''} ${med.name || ''}`;
  const concMatch = text.match(/(\d+(?:[.,]\d+)?)\s*mg\s*\/\s*(\d+(?:[.,]\d+)?)\s*ml/i);
  if (concMatch) {
    return {
      mg: concMatch[1].replace(',', '.'),
      perMl: concMatch[2].replace(',', '.')
    };
  }
  return { mg: extractStrengthMgFromMedicine(med), perMl: '5' };
}

export const RacikanBuilderModal: React.FC<RacikanBuilderModalProps> = ({
  isOpen,
  onClose,
  medicines,
  patientAllergy = '',
  initialItem = null,
  feeConfig,
  onSaveRacikan
}) => {
  const { pharmacyProfile } = useFacilityProfiles();
  const allowZeroOrNegativeStock = Boolean(pharmacyProfile.allowPosZeroOrNegativeStock);
  const [racikanType, setRacikanType] = useState<RacikanType>('Puyer');
  const [racikanName, setRacikanName] = useState('');
  const [qty, setQty] = useState<number>(10);
  const [unit, setUnit] = useState('Bungkus');
  const [method, setMethod] = useState<'dtd' | 'non-dtd'>('dtd');
  const [dosage, setDosage] = useState('');
  const [notes, setNotes] = useState('');
  const [tuslah, setTuslah] = useState<number>(() => getDefaultFeesForRxType(true, feeConfig).tuslah);
  const [embalase, setEmbalase] = useState<number>(
    () => getDefaultFeesForRxType(true, feeConfig).embalase
  );
  const [ingredients, setIngredients] = useState<DraftIngredientItem[]>([]);
  const [ingredientSearch, setIngredientSearch] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const ingredientSearchBoxRef = useRef<HTMLDivElement | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);
  const pointerEnteredZoneRef = useRef<boolean>(false);

  const clearHoverCloseTimer = () => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  };

  const scheduleHoverClose = () => {
    if (!pointerEnteredZoneRef.current) return;
    clearHoverCloseTimer();
    hoverCloseTimerRef.current = window.setTimeout(() => {
      hoverCloseTimerRef.current = null;
      pointerEnteredZoneRef.current = false;
      setShowDropdown(false);
    }, 180);
  };
  const [allergyWarningMed, setAllergyWarningMed] = useState<Medicine | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [budEnabled, setBudEnabled] = useState<boolean>(true);
  const [manualBudDate, setManualBudDate] = useState<string>('');
  const [budPanelExpanded, setBudPanelExpanded] = useState<boolean>(false);
  const manualBudInputRef = useRef<HTMLInputElement | null>(null);

  // Kalkulator Puyer & Sirup Racikan states
  const [calcExpanded, setCalcExpanded] = useState<boolean>(true);
  const [calcTab, setCalcTab] = useState<CalcTabMode>('puyer');
  const [calcTargetIdx, setCalcTargetIdx] = useState<number>(0);
  const [calcRoundUp, setCalcRoundUp] = useState<boolean>(true);
  const [calcPatientWeightKg, setCalcPatientWeightKg] = useState<string>('');
  const [calcDosePerKgMg, setCalcDosePerKgMg] = useState<string>('');
  const [calcLastAppliedMsg, setCalcLastAppliedMsg] = useState<string>('');
  const calcSectionRef = useRef<HTMLDivElement | null>(null);
  const calcUserEditedRef = useRef<boolean>(false);

  // Mode 1: Kalkulator Puyer / Kapsul
  const [puyerCalcMethod, setPuyerCalcMethod] = useState<PuyerCalcMethod>('mg');
  const [puyerRequestedDoseMg, setPuyerRequestedDoseMg] = useState<string>('');
  const [puyerStrengthMg, setPuyerStrengthMg] = useState<string>('');
  const [puyerFractionPerDose, setPuyerFractionPerDose] = useState<string>('');
  const [puyerCountInput, setPuyerCountInput] = useState<string>('10');

  // Mode 2: Kalkulator Sirup Racikan
  const [sirupCalcMethod, setSirupCalcMethod] = useState<SirupCalcMethod>('compound-to-syrup');
  const [sirupTotalVolumeMl, setSirupTotalVolumeMl] = useState<string>('60');
  const [sirupTakeVolumeMl, setSirupTakeVolumeMl] = useState<string>('5');
  const [sirupRequestedDosePerTakeMg, setSirupRequestedDosePerTakeMg] = useState<string>('');
  const [sirupIngredientStrengthMg, setSirupIngredientStrengthMg] = useState<string>('');
  const [sirupBottleCountInput, setSirupBottleCountInput] = useState<string>('1');
  // Sub-mode 2B: Kebutuhan Botol Sirup Cair
  const [sirupLiquidDoseMl, setSirupLiquidDoseMl] = useState<string>('');
  const [sirupLiquidDoseMg, setSirupLiquidDoseMg] = useState<string>('');
  const [sirupConcMg, setSirupConcMg] = useState<string>('');
  const [sirupConcPerMl, setSirupConcPerMl] = useState<string>('5');
  const [sirupFreqPerDay, setSirupFreqPerDay] = useState<string>('3');
  const [sirupDurationDays, setSirupDurationDays] = useState<string>('5');
  const [sirupStockBottleMl, setSirupStockBottleMl] = useState<string>('60');

  const syncCalculatorMetadataForIngredient = (
    ing: DraftIngredientItem | undefined,
    resetDoseInputs = true
  ) => {
    calcUserEditedRef.current = false;
    setCalcLastAppliedMsg('');
    if (resetDoseInputs) {
      setPuyerRequestedDoseMg('');
      setPuyerFractionPerDose('');
      setSirupRequestedDosePerTakeMg('');
      setSirupLiquidDoseMl('');
      setSirupLiquidDoseMg('');
    }
    if (!ing) {
      setPuyerStrengthMg('');
      setSirupIngredientStrengthMg('');
      setSirupConcMg('');
      setSirupConcPerMl('5');
      setCalcDosePerKgMg('');
      return;
    }
    const matchedMed = medicines.find((m) => m.id === ing.medicineId) || null;
    const detectedMg = extractStrengthMgFromMedicine(matchedMed);
    const detectedVol = extractVolumeMlFromMedicine(matchedMed);
    const detectedConc = extractSyrupConcentrationFromMedicine(matchedMed);
    const effectiveStrengthMg = detectedMg || detectedConc.mg;

    setPuyerStrengthMg(detectedMg);
    setSirupIngredientStrengthMg(detectedMg);
    setSirupConcMg(detectedConc.mg);
    setSirupConcPerMl(detectedConc.perMl || '5');
    // Otomatis isi kolom mg/kgBB dengan rumus: dosis/kekuatan obat ÷ 50
    setCalcDosePerKgMg(computeDefaultDosePerKgFromStrength(effectiveStrengthMg));
    if (detectedVol) {
      setSirupStockBottleMl(detectedVol);
      setSirupTotalVolumeMl(detectedVol);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setFormError(null);
    setAllergyWarningMed(null);
    setIngredientSearch('');
    setShowDropdown(false);
    setCalcExpanded(true);
    setCalcPatientWeightKg('');
    setCalcDosePerKgMg('');
    setCalcLastAppliedMsg('');
    calcUserEditedRef.current = false;

    if (initialItem && initialItem.isRacikan) {
      const rType = initialItem.racikanType || 'Puyer';
      const initialQty = initialItem.qty > 0 ? initialItem.qty : 10;
      const mappedIngredients: DraftIngredientItem[] = (initialItem.racikanIngredients || []).map(
        (ing) => ({
          ...ing,
          qtyPerDoseInput:
            ing.qtyPerDose !== undefined && ing.qtyPerDose > 0 ? String(ing.qtyPerDose) : '',
          totalQtyInput: ing.totalQty > 0 ? String(ing.totalQty) : ''
        })
      );
      setRacikanType(rType);
      setRacikanName(initialItem.racikanName || '');
      setQty(initialQty);
      setUnit(initialItem.unit || 'Bungkus');
      setMethod(initialItem.racikanMethod || 'dtd');
      setDosage(initialItem.dosage || '');
      setNotes(initialItem.notes || '');
      const resolvedInitFees = resolvePrescriptionItemFees(initialItem, feeConfig);
      setTuslah(resolvedInitFees.tuslah);
      setEmbalase(resolvedInitFees.embalase);
      setIngredients(mappedIngredients);
      setManualBudDate(rType === 'Sirup Racikan' ? initialItem.budDate || '' : '');
      setBudEnabled(rType === 'Sirup Racikan' ? Boolean(initialItem.budDate) : true);
      setBudPanelExpanded(Boolean(initialItem.budDate));
      setCalcTab(rType === 'Sirup Racikan' ? 'sirup' : 'puyer');
      setCalcTargetIdx(0);
      setPuyerCountInput(String(initialQty));
      setSirupBottleCountInput(rType === 'Sirup Racikan' ? String(initialQty) : '1');
      syncCalculatorMetadataForIngredient(mappedIngredients[0], true);
    } else {
      const defFees = getDefaultFeesForRxType(true, feeConfig);
      setRacikanType('Puyer');
      setRacikanName('');
      setQty(10);
      setUnit('Bungkus');
      setMethod('dtd');
      setDosage('');
      setNotes('');
      setTuslah(defFees.tuslah);
      setEmbalase(defFees.embalase);
      setIngredients([]);
      setManualBudDate('');
      setBudEnabled(true);
      setBudPanelExpanded(false);
      setCalcTab('puyer');
      setCalcTargetIdx(0);
      setPuyerCalcMethod('mg');
      setSirupCalcMethod('compound-to-syrup');
      setPuyerCountInput('10');
      setSirupBottleCountInput('1');
      setSirupTotalVolumeMl('60');
      setSirupTakeVolumeMl('5');
      setSirupFreqPerDay('3');
      setSirupDurationDays('5');
      setSirupStockBottleMl('60');
      syncCalculatorMetadataForIngredient(undefined, true);
    }
    clearHoverCloseTimer();
    pointerEnteredZoneRef.current = false;
  }, [isOpen, initialItem, feeConfig]);

  // Auto-hide dropdown when clicking outside the ingredient search column
  useEffect(() => {
    if (!isOpen) {
      clearHoverCloseTimer();
      pointerEnteredZoneRef.current = false;
      return;
    }
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (ingredientSearchBoxRef.current && target && !ingredientSearchBoxRef.current.contains(target)) {
        clearHoverCloseTimer();
        pointerEnteredZoneRef.current = false;
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      clearHoverCloseTimer();
    };
  }, [isOpen]);

  // Keep calcTargetIdx in bounds when ingredients are removed
  useEffect(() => {
    if (ingredients.length === 0) {
      setCalcTargetIdx(0);
    } else if (calcTargetIdx >= ingredients.length) {
      const nextIdx = Math.max(0, ingredients.length - 1);
      setCalcTargetIdx(nextIdx);
      syncCalculatorMetadataForIngredient(ingredients[nextIdx], true);
    }
  }, [ingredients.length]);

  const filteredIngredients = useMemo(() => {
    const q = ingredientSearch.trim().toLowerCase();
    const list = q
      ? medicines.filter(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            (m.kekuatan || '').toLowerCase().includes(q) ||
            m.id.toLowerCase().includes(q)
        )
      : medicines.slice(0, 8);
    return list.slice(0, 40);
  }, [medicines, ingredientSearch]);

  const handleSelectRacikanType = (newType: RacikanType) => {
    const meta = RACIKAN_TYPE_OPTIONS.find((o) => o.value === newType) || RACIKAN_TYPE_OPTIONS[0];
    setRacikanType(newType);
    setUnit(meta.defaultUnit);
    setCalcTab(newType === 'Sirup Racikan' ? 'sirup' : 'puyer');
    if (newType === 'Sirup Racikan') {
      if (qty > 5) {
        setQty(1);
        setSirupBottleCountInput('1');
      } else {
        setSirupBottleCountInput(String(Math.max(1, qty)));
      }
    } else {
      setBudEnabled(true);
      setPuyerCountInput(String(Math.max(1, qty)));
    }
  };

  const handleQtyChange = (rawValue: string) => {
    const parsed = parseInt(rawValue, 10);
    const nextQty = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
    setQty(nextQty);
    setPuyerCountInput(String(nextQty));
    if (racikanType === 'Sirup Racikan') {
      setSirupBottleCountInput(String(nextQty));
    }
    if (method === 'dtd') {
      setIngredients((prev) =>
        prev.map((ing) => {
          // Hanya hitung ulang baris yang dosis/bungkusnya sudah diisi (jangan isi baris kosong)
          if (ing.qtyPerDose === undefined || ing.qtyPerDose <= 0) {
            return ing;
          }
          const computed = calcRoundUp
            ? Math.max(1, Math.ceil(ing.qtyPerDose * nextQty))
            : Number((ing.qtyPerDose * nextQty).toFixed(2));
          return {
            ...ing,
            totalQty: computed,
            totalQtyInput: formatCleanDecimal(computed)
          };
        })
      );
    }
  };

  const handleMethodChange = (nextMethod: 'dtd' | 'non-dtd') => {
    setMethod(nextMethod);
    if (nextMethod === 'dtd') {
      setIngredients((prev) =>
        prev.map((ing) => {
          if (ing.qtyPerDose && ing.qtyPerDose > 0) {
            const computed = calcRoundUp
              ? Math.max(1, Math.ceil(ing.qtyPerDose * Math.max(1, qty)))
              : Number((ing.qtyPerDose * Math.max(1, qty)).toFixed(2));
            return {
              ...ing,
              totalQty: computed,
              totalQtyInput: formatCleanDecimal(computed)
            };
          }
          if (ing.totalQty > 0) {
            const derivedPerDose = Number((ing.totalQty / Math.max(1, qty)).toFixed(3));
            return {
              ...ing,
              qtyPerDose: derivedPerDose,
              qtyPerDoseInput: formatCleanDecimal(derivedPerDose, 3)
            };
          }
          // Baris kosong tetap bersih
          return {
            ...ing,
            qtyPerDose: undefined,
            qtyPerDoseInput: '',
            totalQty: 0,
            totalQtyInput: ''
          };
        })
      );
    }
  };

  const addMedicineIngredient = (med: Medicine, bypassAllergyCheck = false) => {
    if (!allowZeroOrNegativeStock) {
      const liveMed = medicines.find((m) => m.id === med.id) || med;
      const avail = Number(liveMed.stock) || 0;
      const unitLabel = liveMed.satuanKecil || liveMed.unit || 'Tablet';
      if (avail <= 0) {
        setFormError(
          `Bahan obat "${liveMed.name}" diblokir: stok saat ini ${avail} ${unitLabel}. Pengaturan Transaksi Stok 0 / Minus sedang OFF.`
        );
        return;
      }
    }
    if (
      !bypassAllergyCheck &&
      patientAllergy &&
      patientAllergy !== 'Tidak Ada' &&
      !patientAllergy.toLowerCase().includes('tidak ada') &&
      med.name.toLowerCase().includes(patientAllergy.toLowerCase())
    ) {
      setAllergyWarningMed(med);
      setShowDropdown(false);
      return;
    }

    setAllergyWarningMed(null);
    setFormError(null);

    const existingIdx = ingredients.findIndex((i) => i.medicineId === med.id);
    if (existingIdx >= 0) {
      // Pilih baris yang sudah ada di kalkulator tanpa mengubah nilai yang sudah diinput
      setCalcTargetIdx(existingIdx);
      syncCalculatorMetadataForIngredient(ingredients[existingIdx], true);
      setIngredientSearch('');
      setShowDropdown(false);
      return;
    }

    // Pastikan kolom Dosis/Bungkus dan Total Ambil Stok BERSIH (kosong) saat input awal nama obat dipilih
    const newItem: DraftIngredientItem = {
      medicineId: med.id,
      name: med.name,
      qtyPerDose: undefined,
      qtyPerDoseInput: '',
      totalQty: 0,
      totalQtyInput: '',
      unit: med.satuanKecil || med.unit || 'Tablet',
      price: med.sellPriceKlinik || med.sellPrice || 0,
      hpp: med.hpp || 0,
      expDate: resolveMedicineEarliestExpDate(med),
      autoFilledFromCalc: false
    };

    const nextIdx = ingredients.length;
    setIngredients((prev) => [...prev, newItem]);
    setCalcTargetIdx(nextIdx);
    syncCalculatorMetadataForIngredient(newItem, true);

    setIngredientSearch('');
    setShowDropdown(false);
  };

  const updateIngredientPerDose = (idx: number, rawVal: string) => {
    const trimmed = rawVal.trim();
    if (!trimmed) {
      setIngredients((prev) =>
        prev.map((ing, i) =>
          i === idx
            ? {
                ...ing,
                qtyPerDose: undefined,
                qtyPerDoseInput: '',
                totalQty: 0,
                totalQtyInput: '',
                autoFilledFromCalc: false
              }
            : ing
        )
      );
      return;
    }

    const val = parsePositiveNum(rawVal);
    setIngredients((prev) =>
      prev.map((ing, i) => {
        if (i !== idx) return ing;
        if (val <= 0) {
          return {
            ...ing,
            qtyPerDose: undefined,
            qtyPerDoseInput: rawVal,
            autoFilledFromCalc: false
          };
        }
        const computed = calcRoundUp
          ? Math.max(1, Math.ceil(val * Math.max(1, qty)))
          : Number((val * Math.max(1, qty)).toFixed(2));
        return {
          ...ing,
          qtyPerDose: val,
          qtyPerDoseInput: rawVal,
          totalQty: computed,
          totalQtyInput: formatCleanDecimal(computed),
          autoFilledFromCalc: false
        };
      })
    );
  };

  const updateIngredientTotalQty = (idx: number, rawVal: string) => {
    const trimmed = rawVal.trim();
    if (!trimmed) {
      setIngredients((prev) =>
        prev.map((ing, i) =>
          i === idx
            ? { ...ing, totalQty: 0, totalQtyInput: '', autoFilledFromCalc: false }
            : ing
        )
      );
      return;
    }

    const val = parsePositiveNum(rawVal);
    setIngredients((prev) =>
      prev.map((ing, i) =>
        i === idx
          ? {
              ...ing,
              totalQty: val,
              totalQtyInput: rawVal,
              autoFilledFromCalc: false
            }
          : ing
      )
    );
  };

  const removeIngredient = (idx: number) => {
    setIngredients((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSelectIngredientForCalc = (idx: number) => {
    setCalcTargetIdx(idx);
    setCalcExpanded(true);
    syncCalculatorMetadataForIngredient(ingredients[idx], true);
    setTimeout(() => {
      calcSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 40);
  };

  const handleApplyWeightHelper = (weightStr: string, dosePerKgStr: string) => {
    setCalcPatientWeightKg(weightStr);
    setCalcDosePerKgMg(dosePerKgStr);
    const w = parsePositiveNum(weightStr);
    const d = parsePositiveNum(dosePerKgStr);
    if (w > 0 && d > 0) {
      const calculatedMg = formatCleanDecimal(w * d, 3);
      calcUserEditedRef.current = true;
      if (calcTab === 'puyer') {
        setPuyerCalcMethod('mg');
        setPuyerRequestedDoseMg(calculatedMg);
      } else if (sirupCalcMethod === 'compound-to-syrup') {
        setSirupRequestedDosePerTakeMg(calculatedMg);
      } else {
        setSirupLiquidDoseMl('');
        setSirupLiquidDoseMg(calculatedMg);
      }
    }
  };

  const handleStrengthInputChange = (
    nextStrength: string,
    target: 'puyer' | 'sirup-compound' | 'sirup-conc'
  ) => {
    calcUserEditedRef.current = true;
    if (target === 'puyer') {
      setPuyerStrengthMg(nextStrength);
    } else if (target === 'sirup-compound') {
      setSirupIngredientStrengthMg(nextStrength);
    } else {
      setSirupConcMg(nextStrength);
    }
    const autoDosePerKg = computeDefaultDosePerKgFromStrength(nextStrength);
    setCalcDosePerKgMg(autoDosePerKg);
    const w = parsePositiveNum(calcPatientWeightKg);
    const d = parsePositiveNum(autoDosePerKg);
    if (w > 0 && d > 0) {
      const calculatedMg = formatCleanDecimal(w * d, 3);
      if (target === 'puyer') {
        setPuyerRequestedDoseMg(calculatedMg);
      } else if (target === 'sirup-compound') {
        setSirupRequestedDosePerTakeMg(calculatedMg);
      } else {
        setSirupLiquidDoseMl('');
        setSirupLiquidDoseMg(calculatedMg);
      }
    }
  };

  const activeCalcIngredient = ingredients[calcTargetIdx] || null;

  // Perhitungan Live Kalkulator Puyer & Sirup Racikan
  const calcPreview = useMemo(() => {
    if (calcTab === 'puyer') {
      const packCount = Math.max(1, Math.round(parsePositiveNum(puyerCountInput) || qty || 1));
      if (puyerCalcMethod === 'mg') {
        const reqMg = parsePositiveNum(puyerRequestedDoseMg);
        const strengthMg = parsePositiveNum(puyerStrengthMg);
        if (reqMg <= 0 || strengthMg <= 0) {
          return {
            isComplete: false,
            perDoseQty: undefined as number | undefined,
            exactTotal: 0,
            finalTotal: 0,
            formulaText: 'Masukkan dosis per bungkus (mg) dan kekuatan 1 sediaan stok (mg).'
          };
        }
        const perDose = reqMg / strengthMg;
        const exactTotal = (reqMg * packCount) / strengthMg;
        const finalTotal = calcRoundUp
          ? Math.max(1, Math.ceil(exactTotal))
          : Number(exactTotal.toFixed(2));
        return {
          isComplete: true,
          perDoseQty: Number(perDose.toFixed(3)),
          exactTotal: Number(exactTotal.toFixed(3)),
          finalTotal,
          formulaText: `(${formatCleanDecimal(reqMg, 3)} mg × ${packCount} ${unit || 'bks'}) ÷ ${formatCleanDecimal(strengthMg, 3)} mg = ${formatCleanDecimal(exactTotal, 2)} ${activeCalcIngredient?.unit || 'tab'} → Ambil Stok: ${formatCleanDecimal(finalTotal)} ${activeCalcIngredient?.unit || 'tab'}`
        };
      } else {
        const frac = parsePositiveNum(puyerFractionPerDose);
        if (frac <= 0) {
          return {
            isComplete: false,
            perDoseQty: undefined as number | undefined,
            exactTotal: 0,
            finalTotal: 0,
            formulaText: 'Pilih atau masukkan pecahan sediaan per bungkus (misal 1/2 atau 0.5).'
          };
        }
        const exactTotal = frac * packCount;
        const finalTotal = calcRoundUp
          ? Math.max(1, Math.ceil(exactTotal))
          : Number(exactTotal.toFixed(2));
        return {
          isComplete: true,
          perDoseQty: Number(frac.toFixed(3)),
          exactTotal: Number(exactTotal.toFixed(3)),
          finalTotal,
          formulaText: `${formatCleanDecimal(frac, 3)} × ${packCount} ${unit || 'bks'} = ${formatCleanDecimal(exactTotal, 2)} ${activeCalcIngredient?.unit || 'tab'} → Ambil Stok: ${formatCleanDecimal(finalTotal)} ${activeCalcIngredient?.unit || 'tab'}`
        };
      }
    }

    // Tab: Sirup Racikan
    if (sirupCalcMethod === 'compound-to-syrup') {
      const totalVol = parsePositiveNum(sirupTotalVolumeMl);
      const takeVol = parsePositiveNum(sirupTakeVolumeMl);
      const reqDoseMg = parsePositiveNum(sirupRequestedDosePerTakeMg);
      const strengthMg = parsePositiveNum(sirupIngredientStrengthMg);
      const bottles = Math.max(1, Math.round(parsePositiveNum(sirupBottleCountInput) || 1));

      if (totalVol <= 0 || takeVol <= 0 || reqDoseMg <= 0 || strengthMg <= 0) {
        return {
          isComplete: false,
          perDoseQty: undefined as number | undefined,
          exactTotal: 0,
          finalTotal: 0,
          dosesPerBottle: totalVol > 0 && takeVol > 0 ? totalVol / takeVol : 0,
          formulaText:
            'Isi volume total sirup (ml), takaran/minum (ml), dosis bahan/takaran (mg), dan kekuatan stok (mg).'
        };
      }

      const dosesPerBottle = totalVol / takeVol;
      const totalMgNeeded = reqDoseMg * dosesPerBottle * bottles;
      const exactTotal = totalMgNeeded / strengthMg;
      const finalTotal = calcRoundUp
        ? Math.max(1, Math.ceil(exactTotal))
        : Number(exactTotal.toFixed(2));
      const perBottleUnits = exactTotal / bottles;

      return {
        isComplete: true,
        perDoseQty: Number(perBottleUnits.toFixed(3)),
        exactTotal: Number(exactTotal.toFixed(3)),
        finalTotal,
        dosesPerBottle: Number(dosesPerBottle.toFixed(2)),
        formulaText: `${formatCleanDecimal(dosesPerBottle, 1)} takaran/btl × ${formatCleanDecimal(reqDoseMg, 3)} mg × ${bottles} btl = ${formatCleanDecimal(totalMgNeeded, 2)} mg ÷ ${formatCleanDecimal(strengthMg, 3)} mg = ${formatCleanDecimal(exactTotal, 2)} → Ambil Stok: ${formatCleanDecimal(finalTotal)} ${activeCalcIngredient?.unit || 'tab'}`
      };
    }

    // Sub-mode 2B: Kebutuhan Botol Sirup Cair
    const directMl = parsePositiveNum(sirupLiquidDoseMl);
    const doseMg = parsePositiveNum(sirupLiquidDoseMg);
    const concMg = parsePositiveNum(sirupConcMg);
    const concPerMl = parsePositiveNum(sirupConcPerMl) || 5;
    const freq = parsePositiveNum(sirupFreqPerDay);
    const days = parsePositiveNum(sirupDurationDays);
    const stockBottleMl = parsePositiveNum(sirupStockBottleMl);

    const effectiveDoseMl =
      directMl > 0
        ? directMl
        : doseMg > 0 && concMg > 0
        ? (doseMg / concMg) * concPerMl
        : 0;

    if (effectiveDoseMl <= 0 || freq <= 0 || days <= 0 || stockBottleMl <= 0) {
      return {
        isComplete: false,
        perDoseQty: undefined as number | undefined,
        exactTotal: 0,
        finalTotal: 0,
        effectiveDoseMl: Number(effectiveDoseMl.toFixed(2)),
        totalVolumeMl: 0,
        formulaText:
          'Isi dosis per minum (ml atau mg + konsentrasi sirup), frekuensi/hari, lama hari, dan volume 1 botol (ml).'
      };
    }

    const totalVolumeNeeded = effectiveDoseMl * freq * days;
    const exactBottles = totalVolumeNeeded / stockBottleMl;
    const finalTotal = calcRoundUp
      ? Math.max(1, Math.ceil(exactBottles))
      : Number(exactBottles.toFixed(2));

    return {
      isComplete: true,
      perDoseQty: undefined as number | undefined,
      exactTotal: Number(exactBottles.toFixed(3)),
      finalTotal,
      effectiveDoseMl: Number(effectiveDoseMl.toFixed(2)),
      totalVolumeMl: Number(totalVolumeNeeded.toFixed(2)),
      formulaText: `${formatCleanDecimal(effectiveDoseMl, 2)} ml × ${formatCleanDecimal(freq)}x/hari × ${formatCleanDecimal(days)} hari = ${formatCleanDecimal(totalVolumeNeeded, 1)} ml ÷ ${formatCleanDecimal(stockBottleMl)} ml/btl = ${formatCleanDecimal(exactBottles, 2)} → Ambil Stok: ${formatCleanDecimal(finalTotal)} ${activeCalcIngredient?.unit || 'Botol'}`
    };
  }, [
    calcTab,
    puyerCalcMethod,
    puyerRequestedDoseMg,
    puyerStrengthMg,
    puyerFractionPerDose,
    puyerCountInput,
    qty,
    unit,
    calcRoundUp,
    sirupCalcMethod,
    sirupTotalVolumeMl,
    sirupTakeVolumeMl,
    sirupRequestedDosePerTakeMg,
    sirupIngredientStrengthMg,
    sirupBottleCountInput,
    sirupLiquidDoseMl,
    sirupLiquidDoseMg,
    sirupConcMg,
    sirupConcPerMl,
    sirupFreqPerDay,
    sirupDurationDays,
    sirupStockBottleMl,
    activeCalcIngredient?.unit
  ]);

  // Otomatis mengisi kolom Total Ambil Stok (dan Dosis/Bungkus jika d.t.d.) saat perhitungan kalkulator selesai
  useEffect(() => {
    if (!calcUserEditedRef.current) return;
    if (!calcPreview.isComplete || calcPreview.finalTotal <= 0) return;
    if (calcTargetIdx < 0 || calcTargetIdx >= ingredients.length) return;

    const targetIng = ingredients[calcTargetIdx];
    if (!targetIng) return;

    const nextTotal = calcPreview.finalTotal;
    const nextTotalStr = formatCleanDecimal(nextTotal);
    const shouldUpdatePerDose =
      method === 'dtd' &&
      calcPreview.perDoseQty !== undefined &&
      calcPreview.perDoseQty > 0;
    const nextPerDose = shouldUpdatePerDose ? calcPreview.perDoseQty : targetIng.qtyPerDose;
    const nextPerDoseStr = shouldUpdatePerDose
      ? formatCleanDecimal(calcPreview.perDoseQty!, 3)
      : targetIng.qtyPerDoseInput;

    if (
      targetIng.totalQty === nextTotal &&
      targetIng.totalQtyInput === nextTotalStr &&
      targetIng.qtyPerDose === nextPerDose &&
      targetIng.qtyPerDoseInput === nextPerDoseStr &&
      targetIng.autoFilledFromCalc
    ) {
      return;
    }

    setIngredients((prev) =>
      prev.map((ing, idx) =>
        idx === calcTargetIdx
          ? {
              ...ing,
              qtyPerDose: nextPerDose,
              qtyPerDoseInput: nextPerDoseStr,
              totalQty: nextTotal,
              totalQtyInput: nextTotalStr,
              autoFilledFromCalc: true
            }
          : ing
      )
    );
    setCalcLastAppliedMsg(
      `Otomatis mengisi Total Ambil Stok "${targetIng.name}": ${nextTotalStr} ${targetIng.unit}`
    );
  }, [calcPreview, calcTargetIdx, method, ingredients.length]);

  const handleManualApplyCalc = () => {
    if (!calcPreview.isComplete || calcPreview.finalTotal <= 0 || !activeCalcIngredient) return;
    calcUserEditedRef.current = true;
    const nextTotal = calcPreview.finalTotal;
    const nextTotalStr = formatCleanDecimal(nextTotal);
    const shouldUpdatePerDose =
      method === 'dtd' &&
      calcPreview.perDoseQty !== undefined &&
      calcPreview.perDoseQty > 0;

    setIngredients((prev) =>
      prev.map((ing, idx) =>
        idx === calcTargetIdx
          ? {
              ...ing,
              qtyPerDose: shouldUpdatePerDose ? calcPreview.perDoseQty : ing.qtyPerDose,
              qtyPerDoseInput: shouldUpdatePerDose
                ? formatCleanDecimal(calcPreview.perDoseQty!, 3)
                : ing.qtyPerDoseInput,
              totalQty: nextTotal,
              totalQtyInput: nextTotalStr,
              autoFilledFromCalc: true
            }
          : ing
      )
    );
    setCalcLastAppliedMsg(
      `Berhasil mengisi Total Ambil Stok "${activeCalcIngredient.name}": ${nextTotalStr} ${activeCalcIngredient.unit}`
    );
  };

  const activeStrengthMgForFormula =
    calcTab === 'puyer'
      ? puyerStrengthMg
      : sirupCalcMethod === 'compound-to-syrup'
      ? sirupIngredientStrengthMg
      : sirupConcMg;

  const activeRequestedDoseIsEmpty =
    calcTab === 'puyer'
      ? !puyerRequestedDoseMg.trim()
      : sirupCalcMethod === 'compound-to-syrup'
      ? !sirupRequestedDosePerTakeMg.trim()
      : !sirupLiquidDoseMg.trim() && !sirupLiquidDoseMl.trim();

  const handleResetCalculator = () => {
    calcUserEditedRef.current = false;
    setCalcPatientWeightKg('');
    setCalcDosePerKgMg(computeDefaultDosePerKgFromStrength(activeStrengthMgForFormula));
    setPuyerRequestedDoseMg('');
    setPuyerFractionPerDose('');
    setSirupRequestedDosePerTakeMg('');
    setSirupLiquidDoseMl('');
    setSirupLiquidDoseMg('');
    setCalcLastAppliedMsg('');
  };

  const totalIngredientCost = useMemo(
    () => ingredients.reduce((sum, ing) => sum + (ing.price || 0) * (ing.totalQty || 0), 0),
    [ingredients]
  );

  const unitPriceEquivalent = useMemo(() => {
    const safeQty = Math.max(1, qty || 1);
    return Math.round(totalIngredientCost / safeQty);
  }, [totalIngredientCost, qty]);

  const autoBudResult = useMemo(
    () => calculateRacikanBud(racikanType, ingredients, medicines),
    [racikanType, ingredients, medicines]
  );

  const effectiveBudDate = useMemo(() => {
    if (!budEnabled) return '';
    if (racikanType === 'Sirup Racikan') {
      return manualBudDate.trim();
    }
    return autoBudResult.budDate;
  }, [budEnabled, racikanType, manualBudDate, autoBudResult.budDate]);

  const handleBudButtonClick = () => {
    setBudEnabled(true);
    setBudPanelExpanded(true);
    if (racikanType === 'Sirup Racikan') {
      setTimeout(() => {
        manualBudInputRef.current?.focus();
      }, 60);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (ingredients.length === 0) {
      setFormError('Tambahkan minimal 1 bahan obat ke dalam komposisi puyer/racikan.');
      return;
    }
    const emptyStockItems = ingredients.filter((ing) => !ing.totalQty || ing.totalQty <= 0);
    if (emptyStockItems.length > 0) {
      setFormError(
        `Isi kolom Total Ambil Stok (> 0) untuk bahan: ${emptyStockItems
          .map((i) => i.name)
          .join(', ')} atau gunakan Kalkulator Puyer & Sirup Racikan.`
      );
      return;
    }
    if (!qty || qty <= 0) {
      setFormError('Jumlah sediaan racikan minimal 1.');
      return;
    }
    if (!dosage.trim()) {
      setFormError('Isi aturan pakai (signa) racikan terlebih dahulu.');
      return;
    }

    if (!allowZeroOrNegativeStock) {
      const requestedByMed = new Map<string, { med: Medicine; requested: number }>();
      ingredients.forEach((ing) => {
        const matchedMed = medicines.find(
          (m) =>
            (ing.medicineId && m.id === ing.medicineId) ||
            m.name.toLowerCase().trim() === (ing.name || '').toLowerCase().trim()
        );
        if (!matchedMed) return;
        const factor = Math.max(1, resolveMedicineUnitFactor(matchedMed, ing.unit));
        const addSmall = Math.max(0, Number(ing.totalQty) || 0) * factor;
        const prev = requestedByMed.get(matchedMed.id);
        requestedByMed.set(matchedMed.id, {
          med: matchedMed,
          requested: (prev?.requested || 0) + addSmall
        });
      });
      const insufficient: string[] = [];
      requestedByMed.forEach(({ med, requested }) => {
        const avail = Number(med.stock) || 0;
        const unitLabel = med.satuanKecil || med.unit || 'Tablet';
        if (avail <= 0 || requested > avail) {
          insufficient.push(`${med.name} (stok: ${avail}, diminta: ${requested} ${unitLabel})`);
        }
      });
      if (insufficient.length > 0) {
        setFormError(
          `Simpan Puyer / Racikan diblokir (Stok 0/Minus OFF): ${insufficient.join('; ')}.`
        );
        return;
      }
    }

    const cleanIngredients: CompoundIngredientItem[] = ingredients.map(
      ({ qtyPerDoseInput: _a, totalQtyInput: _b, autoFilledFromCalc: _c, ...rest }) => rest
    );

    const cleanTitle = racikanName.trim() || `${racikanType} Kombinasi`;
    const fullName = cleanIngredients
      .map((ing) => `• ${ing.name} (${ing.totalQty} ${ing.unit})`)
      .join('\n');

    const builtItem: PrescriptionItem = {
      medicineId:
        initialItem?.medicineId && initialItem.medicineId.startsWith('RACIKAN-')
          ? initialItem.medicineId
          : `RACIKAN-${Date.now()}`,
      name: fullName,
      qty: Math.max(1, Math.round(qty)),
      unit: unit.trim() || 'Bungkus',
      price: unitPriceEquivalent,
      dosage: dosage.trim(),
      notes: notes.trim(),
      isRacikan: true,
      racikanType,
      racikanMethod: method,
      racikanName: cleanTitle,
      racikanIngredients: cleanIngredients,
      budDate: effectiveBudDate || undefined,
      tuslah: Math.max(0, Math.round(Number(tuslah) || 0)),
      embalase: Math.max(0, Math.round(Number(embalase) || 0))
    };

    onSaveRacikan(builtItem);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-start sm:items-center justify-center p-2 sm:p-3 overflow-y-auto">
      <div className="bg-white rounded-3xl w-fit min-w-[min(97vw,960px)] max-w-[97vw] shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[94vh] my-auto animate-fade-in">
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-indigo-700 to-sky-700 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-white/15 rounded-2xl">
              <FlaskConical className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="font-black text-sm uppercase tracking-wide">
                {initialItem ? 'Edit Resep Puyer / Racikan' : 'Form Buat Puyer / Racikan Obat'}
              </h3>
              <p className="text-[11px] text-sky-100">
                Susun komposisi bahan obat, hitung dosis puyer/sirup otomatis, &amp; atur signa pakai
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-white/80 hover:text-white hover:bg-white/15 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {formError && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{formError}</span>
            </div>
          )}

          {allergyWarningMed && (
            <div className="p-3.5 bg-rose-50 border-2 border-rose-300 rounded-2xl space-y-2">
              <div className="flex items-start gap-2 text-rose-900">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <strong className="block font-black">
                    PERINGATAN ALERGI OBAT: Pasien tercatat alergi terhadap "{patientAllergy}"!
                  </strong>
                  <span className="text-[11px]">
                    Yakin tetap ingin menambahkan <strong>{allergyWarningMed.name}</strong> ke dalam racikan?
                  </span>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAllergyWarningMed(null)}
                  className="px-3 py-1 bg-white border border-slate-300 rounded-lg font-bold text-slate-700 cursor-pointer"
                >
                  Batalkan
                </button>
                <button
                  type="button"
                  onClick={() => addMedicineIngredient(allergyWarningMed, true)}
                  className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-bold cursor-pointer"
                >
                  Tetap Tambahkan
                </button>
              </div>
            </div>
          )}

          {/* 1. Jenis Sediaan & Identitas Racikan */}
          <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-black uppercase tracking-wider text-slate-700">
                1. Bentuk Sediaan &amp; Jumlah Racikan
              </span>
              <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => handleMethodChange('dtd')}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold transition cursor-pointer ${
                    method === 'dtd'
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  d.t.d. (Dosis per Bungkus)
                </button>
                <button
                  type="button"
                  onClick={() => handleMethodChange('non-dtd')}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold transition cursor-pointer ${
                    method === 'non-dtd'
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Non-d.t.d. (Total Bahan)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {RACIKAN_TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleSelectRacikanType(opt.value)}
                  className={`p-2 rounded-xl border text-left transition cursor-pointer ${
                    racikanType === opt.value
                      ? 'bg-indigo-50 border-indigo-500 text-indigo-950 ring-1 ring-indigo-500'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                  }`}
                >
                  <span className="font-extrabold text-[11px] block">{opt.label}</span>
                  <span className="text-[10px] font-mono text-slate-500">{opt.latinNote}</span>
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-6">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Nama / Label Racikan
                </label>
                <input
                  type="text"
                  value={racikanName}
                  onChange={(e) => setRacikanName(e.target.value)}
                  placeholder="Contoh: Puyer Batuk Pilek Anak"
                  className="w-full p-2.5 border border-slate-300 rounded-xl bg-white font-bold text-slate-900 focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Jumlah Jadi (No.)
                </label>
                <input
                  type="number"
                  min={1}
                  value={qty}
                  onChange={(e) => handleQtyChange(e.target.value)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl bg-white font-mono font-black text-center text-slate-900 focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Satuan</label>
                <input
                  type="text"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder="Bungkus / Kapsul / Botol"
                  className="w-full p-2.5 border border-slate-300 rounded-xl bg-white font-bold text-slate-900 focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>
            </div>
          </div>

          {/* 2. Pencarian & Komposisi Bahan Obat */}
          <div className="bg-sky-50/50 p-4 rounded-2xl border border-sky-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-black uppercase tracking-wider text-sky-950 flex items-center gap-1.5">
                <Pill className="w-3.5 h-3.5 text-sky-700" />
                <span>2. Komposisi Bahan Obat (Dari Stok Apotek)</span>
              </span>
              <span className="text-[10px] font-semibold text-sky-800">
                {method === 'dtd'
                  ? 'Isi dosis/bungkus manual atau gunakan Kalkulator Puyer & Sirup di bawah'
                  : 'Isi langsung total ambil stok atau hitung via Kalkulator di bawah'}
              </span>
            </div>

            <div
              ref={ingredientSearchBoxRef}
              onMouseEnter={() => {
                if (showDropdown) {
                  pointerEnteredZoneRef.current = true;
                  clearHoverCloseTimer();
                }
              }}
              onMouseLeave={() => {
                if (showDropdown) {
                  scheduleHoverClose();
                }
              }}
              className="relative"
            >
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={ingredientSearch}
                  onChange={(e) => {
                    clearHoverCloseTimer();
                    pointerEnteredZoneRef.current = false;
                    setIngredientSearch(e.target.value);
                    setShowDropdown(true);
                  }}
                  onFocus={() => {
                    clearHoverCloseTimer();
                    setShowDropdown(true);
                  }}
                  onBlur={(e) => {
                    const related = e.relatedTarget as Node | null;
                    if (related && ingredientSearchBoxRef.current?.contains(related)) {
                      return;
                    }
                    window.setTimeout(() => {
                      const activeEl = document.activeElement;
                      if (!activeEl || !ingredientSearchBoxRef.current?.contains(activeEl)) {
                        clearHoverCloseTimer();
                        pointerEnteredZoneRef.current = false;
                        setShowDropdown(false);
                      }
                    }, 80);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      clearHoverCloseTimer();
                      pointerEnteredZoneRef.current = false;
                      setShowDropdown(false);
                    }
                  }}
                  placeholder="Cari bahan obat dari stok (misal: Paracetamol, CTM, Ambroxol)..."
                  className="w-full pl-9 pr-3 py-2.5 border border-sky-300 rounded-xl bg-white font-bold text-slate-900 focus:ring-2 focus:ring-sky-500 outline-none"
                />
              </div>

              {showDropdown && filteredIngredients.length > 0 && (
                <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-52 overflow-y-auto divide-y">
                  {filteredIngredients.map((med) => {
                    const medEarliestEd = resolveMedicineEarliestExpDate(med);
                    const isBlockedOutOfStock =
                      !allowZeroOrNegativeStock && (Number(med.stock) || 0) <= 0;
                    return (
                      <button
                        key={med.id}
                        type="button"
                        onMouseDown={(ev) => ev.preventDefault()}
                        onClick={() => addMedicineIngredient(med)}
                        className={`w-full text-left p-2.5 flex items-center justify-between gap-2 transition ${
                          isBlockedOutOfStock
                            ? 'bg-rose-50/50 opacity-70 cursor-not-allowed hover:bg-rose-50'
                            : 'hover:bg-sky-50 cursor-pointer'
                        }`}
                      >
                        <div>
                          <strong className="text-slate-900 flex items-center gap-1.5">
                            <span>{med.name}</span>
                            {isBlockedOutOfStock && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-100 border border-rose-200 text-rose-700 text-[9px] font-extrabold">
                                Terkunci
                              </span>
                            )}
                          </strong>
                          <span className="text-[10px] text-slate-500 inline-flex items-center gap-1.5 mt-0.5 flex-wrap">
                            <MedicineCategorySymbol category={med.category} size="xs" />
                            <span>
                              Stok:{' '}
                              <strong className={med.stock <= 0 ? 'text-rose-600' : 'text-emerald-700'}>
                                {med.stock} {med.satuanKecil || med.unit}
                              </strong>
                            </span>
                            {med.kekuatan && med.kekuatan !== '-' && (
                              <span className="font-mono text-indigo-700 font-semibold">
                                · {med.kekuatan}
                              </span>
                            )}
                            {medEarliestEd && (
                              <span className="font-mono text-slate-600">
                                · ED: <strong>{formatDateDDMMYYYY(medEarliestEd)}</strong>
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono font-bold text-sky-700">
                            Rp {(med.sellPriceKlinik || med.sellPrice).toLocaleString('id-ID')}
                          </span>
                          {isBlockedOutOfStock ? (
                            <span className="px-2 py-1 rounded-lg bg-rose-100 text-rose-700 font-bold text-[10px] inline-flex items-center gap-1">
                              <span>Stok Habis</span>
                            </span>
                          ) : (
                            <span className="px-2 py-1 rounded-lg bg-indigo-600 text-white font-bold text-[10px] inline-flex items-center gap-1">
                              <Plus className="w-3 h-3" />
                              <span>Pilih</span>
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="border border-sky-200 rounded-xl overflow-hidden bg-white">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-100 text-slate-600 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="p-2.5">Nama Bahan Obat</th>
                    {method === 'dtd' && (
                      <th className="p-2.5 w-32 text-center">Dosis / {unit || 'Bks'}</th>
                    )}
                    <th className="p-2.5 w-40 text-center">Total Ambil Stok</th>
                    <th className="p-2.5 w-28 text-right">Subtotal</th>
                    <th className="p-2.5 w-20 text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ingredients.length === 0 ? (
                    <tr>
                      <td
                        colSpan={method === 'dtd' ? 5 : 4}
                        className="p-5 text-center text-slate-400 italic"
                      >
                        Cari dan pilih minimal 1 bahan obat di atas untuk menyusun komposisi racikan.
                      </td>
                    </tr>
                  ) : (
                    ingredients.map((ing, idx) => {
                      const matchedMed = medicines.find((m) => m.id === ing.medicineId);
                      const ingExp = resolveMedicineEarliestExpDate(matchedMed, ing.expDate);
                      const isEarliestEd =
                        Boolean(ingExp) &&
                        Boolean(autoBudResult.earliestExpDate) &&
                        ingExp === autoBudResult.earliestExpDate;
                      const isCalcActiveRow = calcExpanded && calcTargetIdx === idx;
                      return (
                        <tr
                          key={`${ing.medicineId}-${idx}`}
                          className={`transition-colors ${
                            ing.autoFilledFromCalc
                              ? 'bg-emerald-50/60 hover:bg-emerald-50'
                              : isCalcActiveRow
                              ? 'bg-indigo-50/40 hover:bg-indigo-50/70'
                              : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="p-2.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <strong className="text-slate-900">{ing.name}</strong>
                              {ing.autoFilledFromCalc && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200 text-[9px] font-extrabold inline-flex items-center gap-0.5">
                                  <Check className="w-2.5 h-2.5" />
                                  Kalkulator
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-slate-500 mt-0.5">
                              <span>
                                @ Rp {ing.price.toLocaleString('id-ID')} / {ing.unit}
                              </span>
                              {ingExp && (
                                <span
                                  className={
                                    isEarliestEd
                                      ? 'px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 font-bold border border-amber-300'
                                      : 'text-slate-500'
                                  }
                                >
                                  ED: {formatDateDDMMYYYY(ingExp)}
                                  {isEarliestEd ? ' (ED Terdekat)' : ''}
                                </span>
                              )}
                            </div>
                          </td>
                          {method === 'dtd' && (
                            <td className="p-2.5 text-center">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="Isi dosis"
                                value={ing.qtyPerDoseInput}
                                onChange={(e) => updateIngredientPerDose(idx, e.target.value)}
                                className="w-24 p-1.5 border border-slate-300 rounded-lg text-center font-mono font-bold bg-white placeholder:text-slate-300 placeholder:font-sans placeholder:font-normal focus:ring-2 focus:ring-indigo-500 outline-none"
                              />
                            </td>
                          )}
                          <td className="p-2.5 text-center">
                            <div className="inline-flex items-center gap-1">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="0"
                                value={ing.totalQtyInput}
                                onChange={(e) => updateIngredientTotalQty(idx, e.target.value)}
                                className={`w-16 p-1.5 border rounded-lg text-center font-mono font-black bg-white placeholder:text-slate-300 focus:ring-2 focus:ring-indigo-500 outline-none ${
                                  ing.autoFilledFromCalc
                                    ? 'border-emerald-400 text-emerald-700'
                                    : 'border-slate-300 text-indigo-700'
                                }`}
                              />
                              <span className="text-[10px] text-slate-600 font-semibold">
                                {ing.unit}
                              </span>
                            </div>
                          </td>
                          <td className="p-2.5 text-right font-mono font-bold text-slate-800">
                            Rp {((ing.price || 0) * (ing.totalQty || 0)).toLocaleString('id-ID')}
                          </td>
                          <td className="p-2.5 text-center">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleSelectIngredientForCalc(idx)}
                                title="Hitung kebutuhan stok bahan ini dengan Kalkulator Racikan"
                                className={`px-1.5 py-1 rounded-lg border text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer transition ${
                                  isCalcActiveRow
                                    ? 'bg-indigo-600 text-white border-indigo-600'
                                    : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                                }`}
                              >
                                <Calculator className="w-3 h-3" />
                                <span>Hitung</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => removeIngredient(idx)}
                                title="Hapus bahan obat"
                                className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer transition"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* KALKULATOR PERHITUNGAN OBAT PUYER & SIRUP RACIKAN */}
            <div
              ref={calcSectionRef}
              className="rounded-2xl border border-indigo-200 bg-white shadow-2xs overflow-hidden"
            >
              <div className="px-3.5 py-2.5 bg-gradient-to-r from-indigo-50 to-sky-50 border-b border-indigo-200 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setCalcExpanded((prev) => !prev)}
                  className="flex items-center gap-2 text-left cursor-pointer"
                >
                  <div className="p-1.5 rounded-lg bg-indigo-600 text-white">
                    <Calculator className="w-3.5 h-3.5" />
                  </div>
                  <div>
                    <span className="text-[11px] font-black uppercase tracking-wider text-indigo-950 block">
                      Kalkulator Perhitungan Obat Puyer &amp; Sirup Racikan
                    </span>
                    <span className="text-[10px] text-indigo-700 font-medium">
                      Hasil perhitungan otomatis mengisi kolom Total Ambil Stok bahan obat terpilih
                    </span>
                  </div>
                </button>

                <div className="flex items-center gap-1.5">
                  <div className="flex items-center bg-white p-0.5 rounded-xl border border-indigo-200">
                    <button
                      type="button"
                      onClick={() => {
                        setCalcTab('puyer');
                        setCalcExpanded(true);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold transition cursor-pointer ${
                        calcTab === 'puyer'
                          ? 'bg-indigo-600 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Puyer / Kapsul
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCalcTab('sirup');
                        setCalcExpanded(true);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold transition cursor-pointer ${
                        calcTab === 'sirup'
                          ? 'bg-sky-600 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Sirup Racikan
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCalcExpanded((prev) => !prev)}
                    className="p-1.5 rounded-lg bg-white border border-indigo-200 text-indigo-700 hover:bg-indigo-100 cursor-pointer transition"
                    title={calcExpanded ? 'Sembunyikan kalkulator' : 'Buka kalkulator'}
                  >
                    {calcExpanded ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {calcExpanded && (
                <div className="p-3.5 space-y-3 text-xs">
                  {/* Baris 1: Target Bahan Obat & Pembulatan & Helper Berat Badan */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-5">
                      <label className="block text-[10px] font-extrabold text-slate-600 uppercase mb-1">
                        Bahan Obat yang Dihitung
                      </label>
                      {ingredients.length === 0 ? (
                        <div className="p-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-[11px] text-slate-500 italic">
                          Pilih bahan obat di atas terlebih dahulu...
                        </div>
                      ) : (
                        <select
                          value={calcTargetIdx}
                          onChange={(e) => {
                            const nextIdx = parseInt(e.target.value, 10) || 0;
                            setCalcTargetIdx(nextIdx);
                            syncCalculatorMetadataForIngredient(ingredients[nextIdx], true);
                          }}
                          className="w-full p-2 border border-indigo-300 rounded-xl bg-white font-bold text-slate-900 text-xs focus:ring-2 focus:ring-indigo-500 outline-none"
                        >
                          {ingredients.map((ing, i) => (
                            <option key={`${ing.medicineId}-${i}`} value={i}>
                              #{i + 1} · {ing.name} ({ing.unit})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div className="sm:col-span-4">
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label className="block text-[10px] font-extrabold text-slate-600 uppercase">
                          Bantu Hitung Dosis BB
                        </label>
                        <span
                          className="text-[9px] font-bold text-indigo-700"
                          title="Kolom mg/kgBB otomatis terisi dari rumus: Dosis / Kekuatan Obat ÷ 50"
                        >
                          Auto: Dosis ÷ 50
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          placeholder="BB (kg)"
                          value={calcPatientWeightKg}
                          onChange={(e) => handleApplyWeightHelper(e.target.value, calcDosePerKgMg)}
                          className="w-full p-2 border border-slate-300 rounded-xl bg-slate-50 focus:bg-white font-mono font-bold text-xs outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                        <input
                          type="number"
                          step="any"
                          min="0"
                          placeholder="mg/kgBB"
                          title="Otomatis terisi dari Kekuatan Obat ÷ 50 (tetap dapat diubah manual)"
                          value={calcDosePerKgMg}
                          onChange={(e) =>
                            handleApplyWeightHelper(calcPatientWeightKg, e.target.value)
                          }
                          className={`w-full p-2 border rounded-xl font-mono font-bold text-xs outline-none focus:ring-2 focus:ring-indigo-500 ${
                            calcDosePerKgMg
                              ? 'border-indigo-300 bg-indigo-50/70 text-indigo-950 focus:bg-white'
                              : 'border-slate-300 bg-slate-50 focus:bg-white'
                          }`}
                        />
                      </div>
                      {(parsePositiveNum(activeStrengthMgForFormula) > 0 ||
                        (parsePositiveNum(calcPatientWeightKg) > 0 &&
                          parsePositiveNum(calcDosePerKgMg) > 0 &&
                          activeRequestedDoseIsEmpty)) && (
                        <div className="mt-1 flex items-center justify-between gap-1.5 text-[9px]">
                          {parsePositiveNum(activeStrengthMgForFormula) > 0 ? (
                            <span className="font-mono text-slate-500 truncate">
                              {formatCleanDecimal(parsePositiveNum(activeStrengthMgForFormula), 3)} mg ÷ 50 ={' '}
                              <strong className="text-indigo-700">
                                {computeDefaultDosePerKgFromStrength(activeStrengthMgForFormula)}
                              </strong>{' '}
                              mg/kgBB
                            </span>
                          ) : (
                            <span />
                          )}
                          {parsePositiveNum(calcPatientWeightKg) > 0 &&
                            parsePositiveNum(calcDosePerKgMg) > 0 &&
                            activeRequestedDoseIsEmpty && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleApplyWeightHelper(calcPatientWeightKg, calcDosePerKgMg)
                                }
                                className="shrink-0 px-1.5 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer transition"
                              >
                                Pakai ({formatCleanDecimal(parsePositiveNum(calcPatientWeightKg) * parsePositiveNum(calcDosePerKgMg), 3)} mg)
                              </button>
                            )}
                        </div>
                      )}
                    </div>

                    <div className="sm:col-span-3 flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2">
                      <label className="flex items-center gap-1.5 text-[10px] font-bold text-slate-700 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={calcRoundUp}
                          onChange={(e) => {
                            calcUserEditedRef.current = true;
                            setCalcRoundUp(e.target.checked);
                          }}
                          className="w-3.5 h-3.5 accent-indigo-600 rounded cursor-pointer"
                        />
                        <span>Bulatkan ke atas</span>
                      </label>
                      <button
                        type="button"
                        onClick={handleResetCalculator}
                        title="Bersihkan input kalkulator"
                        className="p-1 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* MODE A: KALKULATOR PUYER / KAPSUL */}
                  {calcTab === 'puyer' ? (
                    <div className="space-y-2.5 bg-indigo-50/40 p-3 rounded-xl border border-indigo-100">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] font-black uppercase text-indigo-900">
                          Metode Hitung Puyer / Kapsul
                        </span>
                        <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-indigo-200">
                          <button
                            type="button"
                            onClick={() => setPuyerCalcMethod('mg')}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition ${
                              puyerCalcMethod === 'mg'
                                ? 'bg-indigo-600 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Berdasarkan Dosis (mg)
                          </button>
                          <button
                            type="button"
                            onClick={() => setPuyerCalcMethod('fraction')}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition ${
                              puyerCalcMethod === 'fraction'
                                ? 'bg-indigo-600 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Berdasarkan Pecahan Tablet
                          </button>
                        </div>
                      </div>

                      {puyerCalcMethod === 'mg' ? (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 mb-1">
                              Dosis Diminta / {unit || 'Bungkus'} (mg)
                            </label>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              placeholder="Misal: 125"
                              value={puyerRequestedDoseMg}
                              onChange={(e) => {
                                calcUserEditedRef.current = true;
                                setPuyerRequestedDoseMg(e.target.value);
                              }}
                              className="w-full p-2 border border-indigo-300 rounded-xl bg-white font-mono font-bold text-slate-900 focus:ring-2 focus:ring-indigo-500 outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 mb-1">
                              Kekuatan 1 Sediaan Stok (mg)
                            </label>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              placeholder="Misal: 500"
                              value={puyerStrengthMg}
                              onChange={(e) =>
                                handleStrengthInputChange(e.target.value, 'puyer')
                              }
                              className="w-full p-2 border border-indigo-300 rounded-xl bg-white font-mono font-bold text-slate-900 focus:ring-2 focus:ring-indigo-500 outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 mb-1">
                              Jumlah {unit || 'Bungkus'} (No.)
                            </label>
                            <input
                              type="number"
                              min="1"
                              value={puyerCountInput}
                              onChange={(e) => {
                                calcUserEditedRef.current = true;
                                setPuyerCountInput(e.target.value);
                                const parsed = parseInt(e.target.value, 10);
                                if (Number.isFinite(parsed) && parsed > 0) {
                                  setQty(parsed);
                                }
                              }}
                              className="w-full p-2 border border-indigo-300 rounded-xl bg-white font-mono font-black text-center text-slate-900 focus:ring-2 focus:ring-indigo-500 outline-none"
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex flex-wrap gap-1.5">
                            {FRACTION_PRESETS.map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() => {
                                  calcUserEditedRef.current = true;
                                  setPuyerFractionPerDose(String(preset.value));
                                }}
                                className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono font-bold cursor-pointer transition ${
                                  parsePositiveNum(puyerFractionPerDose) === preset.value
                                    ? 'bg-indigo-600 text-white border-indigo-600'
                                    : 'bg-white text-slate-700 border-indigo-200 hover:border-indigo-400'
                                }`}
                              >
                                {preset.label} tab/bks
                              </button>
                            ))}
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                Pecahan / Jumlah Sediaan per {unit || 'Bungkus'}
                              </label>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="Misal: 0.5 atau 0.25"
                                value={puyerFractionPerDose}
                                onChange={(e) => {
                                  calcUserEditedRef.current = true;
                                  setPuyerFractionPerDose(e.target.value);
                                }}
                                className="w-full p-2 border border-indigo-300 rounded-xl bg-white font-mono font-bold text-slate-900 focus:ring-2 focus:ring-indigo-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                Jumlah {unit || 'Bungkus'} (No.)
                              </label>
                              <input
                                type="number"
                                min="1"
                                value={puyerCountInput}
                                onChange={(e) => {
                                  calcUserEditedRef.current = true;
                                  setPuyerCountInput(e.target.value);
                                  const parsed = parseInt(e.target.value, 10);
                                  if (Number.isFinite(parsed) && parsed > 0) {
                                    setQty(parsed);
                                  }
                                }}
                                className="w-full p-2 border border-indigo-300 rounded-xl bg-white font-mono font-black text-center text-slate-900 focus:ring-2 focus:ring-indigo-500 outline-none"
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    /* MODE B: KALKULATOR SIRUP RACIKAN */
                    <div className="space-y-2.5 bg-sky-50/50 p-3 rounded-xl border border-sky-200">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] font-black uppercase text-sky-900">
                          Metode Hitung Sirup Racikan
                        </span>
                        <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-sky-200">
                          <button
                            type="button"
                            onClick={() => setSirupCalcMethod('compound-to-syrup')}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition ${
                              sirupCalcMethod === 'compound-to-syrup'
                                ? 'bg-sky-600 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Racik Bahan ke Sirup
                          </button>
                          <button
                            type="button"
                            onClick={() => setSirupCalcMethod('liquid-bottles')}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition ${
                              sirupCalcMethod === 'liquid-bottles'
                                ? 'bg-sky-600 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Hitung Kebutuhan Botol Sirup
                          </button>
                        </div>
                      </div>

                      {sirupCalcMethod === 'compound-to-syrup' ? (
                        <div className="space-y-2">
                          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                Vol. Total Sirup (ml)
                              </label>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="60"
                                value={sirupTotalVolumeMl}
                                onChange={(e) => {
                                  calcUserEditedRef.current = true;
                                  setSirupTotalVolumeMl(e.target.value);
                                }}
                                className="w-full p-2 border border-sky-300 rounded-xl bg-white font-mono font-bold text-slate-900 focus:ring-2 focus:ring-sky-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                Takaran / Minum (ml)
                              </label>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="5"
                                value={sirupTakeVolumeMl}
                                onChange={(e) => {
                                  calcUserEditedRef.current = true;
                                  setSirupTakeVolumeMl(e.target.value);
                                }}
                                className="w-full p-2 border border-sky-300 rounded-xl bg-white font-mono font-bold text-slate-900 focus:ring-2 focus:ring-sky-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                Dosis Bahan / Takar (mg)
                              </label>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="Misal: 100"
                                value={sirupRequestedDosePerTakeMg}
                                onChange={(e) => {
                                  calcUserEditedRef.current = true;
                                  setSirupRequestedDosePerTakeMg(e.target.value);
                                }}
                                className="w-full p-2 border border-sky-300 rounded-xl bg-white font-mono font-bold text-slate-900 focus:ring-2 focus:ring-sky-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                Kekuatan Stok (mg)
                              </label>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="Misal: 500"
                                value={sirupIngredientStrengthMg}
                                onChange={(e) =>
                                  handleStrengthInputChange(e.target.value, 'sirup-compound')
                                }
                                className="w-full p-2 border border-sky-300 rounded-xl bg-white font-mono font-bold text-slate-900 focus:ring-2 focus:ring-sky-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                Jml Botol Racikan
                              </label>
                              <input
                                type="number"
                                min="1"
                                value={sirupBottleCountInput}
                                onChange={(e) => {
                                  calcUserEditedRef.current = true;
                                  setSirupBottleCountInput(e.target.value);
                                }}
                                className="w-full p-2 border border-sky-300 rounded-xl bg-white font-mono font-black text-center text-slate-900 focus:ring-2 focus:ring-sky-500 outline-none"
                              />
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span className="text-slate-500 font-semibold">Preset Volume:</span>
                            {['30', '60', '100', '120'].map((v) => (
                              <button
                                key={v}
                                type="button"
                                onClick={() => {
                                  calcUserEditedRef.current = true;
                                  setSirupTotalVolumeMl(v);
                                }}
                                className={`px-2 py-0.5 rounded border font-mono font-bold cursor-pointer ${
                                  sirupTotalVolumeMl === v
                                    ? 'bg-sky-600 text-white border-sky-600'
                                    : 'bg-white text-slate-600 border-sky-200 hover:border-sky-400'
                                }`}
                              >
                                {v} ml
                              </button>
                            ))}
                            <span className="text-slate-500 font-semibold ml-2">Takaran:</span>
                            {['2.5', '5', '7.5', '10'].map((t) => (
                              <button
                                key={t}
                                type="button"
                                onClick={() => {
                                  calcUserEditedRef.current = true;
                                  setSirupTakeVolumeMl(t);
                                }}
                                className={`px-2 py-0.5 rounded border font-mono font-bold cursor-pointer ${
                                  sirupTakeVolumeMl === t
                                    ? 'bg-sky-600 text-white border-sky-600'
                                    : 'bg-white text-slate-600 border-sky-200 hover:border-sky-400'
                                }`}
                              >
                                {t} ml
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                Dosis / Minum (ml)
                              </label>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="Misal: 5"
                                value={sirupLiquidDoseMl}
                                onChange={(e) => {
                                  calcUserEditedRef.current = true;
                                  setSirupLiquidDoseMl(e.target.value);
                                }}
                                className="w-full p-2 border border-sky-300 rounded-xl bg-white font-mono font-bold text-slate-900 focus:ring-2 focus:ring-sky-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                Atau Dosis (mg)
                              </label>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="Misal: 180"
                                value={sirupLiquidDoseMg}
                                onChange={(e) => {
                                  calcUserEditedRef.current = true;
                                  setSirupLiquidDoseMg(e.target.value);
                                  if (e.target.value) setSirupLiquidDoseMl('');
                                }}
                                className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-bold text-slate-900 focus:ring-2 focus:ring-sky-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                Kadar (mg/{sirupConcPerMl || '5'}ml)
                              </label>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="120"
                                value={sirupConcMg}
                                onChange={(e) =>
                                  handleStrengthInputChange(e.target.value, 'sirup-conc')
                                }
                                className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-bold text-slate-900 focus:ring-2 focus:ring-sky-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                Frek / Hari (x)
                              </label>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="3"
                                value={sirupFreqPerDay}
                                onChange={(e) => {
                                  calcUserEditedRef.current = true;
                                  setSirupFreqPerDay(e.target.value);
                                }}
                                className="w-full p-2 border border-sky-300 rounded-xl bg-white font-mono font-bold text-center text-slate-900 focus:ring-2 focus:ring-sky-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                Lama (Hari)
                              </label>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="5"
                                value={sirupDurationDays}
                                onChange={(e) => {
                                  calcUserEditedRef.current = true;
                                  setSirupDurationDays(e.target.value);
                                }}
                                className="w-full p-2 border border-sky-300 rounded-xl bg-white font-mono font-bold text-center text-slate-900 focus:ring-2 focus:ring-sky-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                Isi 1 Botol (ml)
                              </label>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="60"
                                value={sirupStockBottleMl}
                                onChange={(e) => {
                                  calcUserEditedRef.current = true;
                                  setSirupStockBottleMl(e.target.value);
                                }}
                                className="w-full p-2 border border-sky-300 rounded-xl bg-white font-mono font-bold text-center text-slate-900 focus:ring-2 focus:ring-sky-500 outline-none"
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Hasil Perhitungan Live & Status Pengisian Otomatis */}
                  <div
                    className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                      calcPreview.isComplete
                        ? 'bg-emerald-50 border-emerald-200'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="space-y-0.5 flex-1 min-w-0">
                      <div
                        className={`text-[11px] font-mono font-bold ${
                          calcPreview.isComplete ? 'text-emerald-950' : 'text-slate-500'
                        }`}
                      >
                        {calcPreview.formulaText}
                      </div>
                      {calcLastAppliedMsg && calcPreview.isComplete && (
                        <div className="text-[10px] font-extrabold text-emerald-700 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{calcLastAppliedMsg}</span>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {calcPreview.isComplete && (
                        <div className="px-3 py-1.5 rounded-xl bg-white border border-emerald-300 text-emerald-900 font-mono font-black text-xs">
                          Hasil: {formatCleanDecimal(calcPreview.finalTotal)}{' '}
                          {activeCalcIngredient?.unit || 'Satuan'}
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={!calcPreview.isComplete || !activeCalcIngredient}
                        onClick={handleManualApplyCalc}
                        className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white font-extrabold text-[11px] inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed transition"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Isi Total Ambil Stok</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 3. Signa / Aturan Pakai & Catatan Racikan */}
          <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-700 block">
              3. Aturan Pakai (Signa) &amp; Instruksi Peracikan
            </span>

            <div className="space-y-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Aturan Pakai (Signa)
                </label>
                <input
                  type="text"
                  value={dosage}
                  onChange={(e) => setDosage(e.target.value)}
                  placeholder="Contoh: 3x1 Bungkus Sesudah Makan"
                  className="w-full p-2.5 border border-slate-300 rounded-xl bg-white font-bold text-slate-900 focus:ring-2 focus:ring-indigo-500 outline-none"
                />
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {QUICK_DOSAGE_BY_TYPE[racikanType].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDosage(preset)}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold border cursor-pointer transition ${
                        dosage === preset
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-600 border-slate-300 hover:border-indigo-400'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Instruksi Peracikan Apoteker / Catatan
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Misal: m.f. pulv. d.t.d. — gerus halus dan bagi rata"
                  className="w-full p-2.5 border border-slate-300 rounded-xl bg-white font-medium text-slate-800 focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>
            </div>

            {/* Jasa Tuslah & Embalase Racikan (Pendapatan Non-Modal) */}
            <div className="pt-2 border-t border-slate-200/80 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-teal-800 mb-1">
                  Tuslah Racikan (Rp / Item)
                </label>
                <input
                  type="number"
                  min={0}
                  step={100}
                  value={tuslah}
                  onChange={(e) => setTuslah(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                  className="w-full p-2.5 border border-teal-300 rounded-xl bg-white font-mono font-black text-teal-900 focus:ring-2 focus:ring-teal-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-teal-800 mb-1">
                  Embalase Racikan (Rp / Item)
                </label>
                <input
                  type="number"
                  min={0}
                  step={100}
                  value={embalase}
                  onChange={(e) => setEmbalase(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                  className="w-full p-2.5 border border-teal-300 rounded-xl bg-white font-mono font-black text-teal-900 focus:ring-2 focus:ring-teal-500 outline-none"
                />
              </div>
            </div>
          </div>

          {/* 4. Beyond Use Date (BUD) Racikan */}
          <div className="bg-amber-50/70 p-4 rounded-2xl border border-amber-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-amber-700" />
                <span className="text-[11px] font-black uppercase tracking-wider text-amber-950">
                  4. Beyond Use Date (BUD) — Pengganti ED di Etiket
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleBudButtonClick}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-black flex items-center gap-1.5 transition cursor-pointer shadow-2xs ${
                    budEnabled && (effectiveBudDate || racikanType === 'Sirup Racikan')
                      ? 'bg-amber-600 hover:bg-amber-700 text-white'
                      : 'bg-white border border-amber-400 text-amber-900 hover:bg-amber-100'
                  }`}
                >
                  <CalendarClock className="w-3.5 h-3.5" />
                  <span>
                    {racikanType === 'Sirup Racikan'
                      ? 'BUD (Input Manual)'
                      : 'BUD (Hitung Otomatis)'}
                  </span>
                </button>
                {budEnabled && (
                  <button
                    type="button"
                    onClick={() => setBudEnabled(false)}
                    className="px-2.5 py-1.5 rounded-xl text-[10px] font-bold bg-white border border-slate-300 text-slate-600 hover:text-rose-700 hover:border-rose-300 cursor-pointer transition"
                  >
                    Nonaktifkan
                  </button>
                )}
              </div>
            </div>

            {budEnabled ? (
              <div className="bg-white rounded-xl border border-amber-200 p-3 space-y-2.5">
                {racikanType === 'Sirup Racikan' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                    <div className="sm:col-span-5">
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        Tanggal BUD Manual (Sirup / Larutan)
                      </label>
                      <input
                        ref={manualBudInputRef}
                        type="date"
                        value={manualBudDate}
                        onChange={(e) => setManualBudDate(e.target.value)}
                        className="w-full p-2 border border-amber-300 rounded-xl font-mono font-bold text-xs text-slate-900 focus:ring-2 focus:ring-amber-500 outline-none"
                      />
                    </div>
                    <div className="sm:col-span-7 text-[11px] text-slate-700 space-y-0.5">
                      <p className="font-bold text-amber-900">{autoBudResult.ruleDescription}</p>
                      {manualBudDate && (
                        <p className="font-mono text-emerald-700 font-black flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>BUD Etiket: {formatDateDDMMYYYY(manualBudDate)}</span>
                        </p>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5 flex-1 min-w-0">
                      <div className="text-[11px] font-bold text-slate-800">
                        {autoBudResult.ruleDescription}
                      </div>
                      {autoBudResult.earliestMedName && (
                        <div className="text-[10px] text-slate-500">
                          Acuan ED Terdekat: <strong>{autoBudResult.earliestMedName}</strong> (ED:{' '}
                          <span className="font-mono font-bold">
                            {formatDateDDMMYYYY(autoBudResult.earliestExpDate)}
                          </span>
                          )
                        </div>
                      )}
                    </div>
                    <div className="shrink-0 px-3 py-1.5 rounded-xl bg-amber-100 border border-amber-300 text-amber-950 font-mono font-black text-xs flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                      <span>
                        BUD: {effectiveBudDate ? formatDateDDMMYYYY(effectiveBudDate) : '-'}
                      </span>
                    </div>
                  </div>
                )}

                {budPanelExpanded && racikanType !== 'Sirup Racikan' && effectiveBudDate && (
                  <p className="text-[10px] text-emerald-700 font-semibold border-t border-amber-100 pt-1.5">
                    ✓ Tanggal BUD otomatis aktif dan akan menggantikan keterangan ED pada etiket kemasan racikan.
                  </p>
                )}
              </div>
            ) : (
              <div className="text-[11px] text-amber-900/80 italic">
                BUD sedang dinonaktifkan. Klik tombol <strong>BUD</strong> di atas untuk mengaktifkan tanggal BUD pada etiket racikan.
              </div>
            )}
          </div>
        </form>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-100 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-700 space-y-0.5">
            <div>
              <span className="font-semibold">{ingredients.length} bahan obat</span> · Total Bahan:{' '}
              <strong className="font-mono text-indigo-800">
                Rp {totalIngredientCost.toLocaleString('id-ID')}
              </strong>{' '}
              <span className="text-[11px] text-slate-500">
                (± Rp {unitPriceEquivalent.toLocaleString('id-ID')}/{unit || 'sediaan'})
              </span>
            </div>
            <div className="text-[11px] text-teal-800 font-semibold">
              Tuslah: <strong className="font-mono">Rp {tuslah.toLocaleString('id-ID')}</strong> · Embalase:{' '}
              <strong className="font-mono">Rp {embalase.toLocaleString('id-ID')}</strong> · Total + Jasa:{' '}
              <strong className="font-mono text-teal-950">
                Rp {(totalIngredientCost + tuslah + embalase).toLocaleString('id-ID')}
              </strong>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-xl text-xs cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black rounded-xl text-xs flex items-center gap-2 cursor-pointer shadow-md"
            >
              <FlaskConical className="w-4 h-4" />
              <span>
                {initialItem ? 'Simpan Perubahan Racikan' : 'Tambahkan Racikan ke Resep'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
