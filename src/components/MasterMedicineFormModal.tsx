import React, { useState, useMemo, useRef, useEffect, useCallback, lazy, Suspense } from 'react';
import {
  Plus,
  Search,
  Edit2,
  Trash2,
  X,
  ShieldAlert,
  CheckCircle2,
  Lock,
  AlertCircle,
  Check,
  ChevronDown,
  RotateCcw,
  Palette,
  Camera,
  ScanBarcode,
  AlertTriangle
} from 'lucide-react';
import {
  ConsignorPartyType,
  Medicine,
  MedicineBatch,
  MedicineOwnershipType,
  MedicineUnitLevel,
  Mitra,
  Supplier
} from '../types';
import { ConsignorSearchInput } from './ConsignorSearchInput';
import {
  ActiveIngredientHistoryInput,
  recordActiveIngredientHistory
} from './MedicineFormSmartFields';
import { MultiUnitConversionEditor } from './MultiUnitConversionEditor';
import { recalculateUnitLevelsFromSteps } from '../utils/unitConversionHelper';
import { getMitraSmallerUnitOptions, resolvePrimaryBatchAndStock } from '../utils/batchHelper';
import { demoGetItem, demoSetItem } from '../utils/demoSandbox';
import {
  PRESCRIPTION_STATUS_COLOR_PALETTE,
  PRESCRIPTION_STATUS_UPDATED_EVENT,
  PrescriptionStatusColorKey,
  PrescriptionStatusConfig,
  getPrescriptionStatusConfigs,
  upsertPrescriptionStatusConfig,
  deletePrescriptionStatusConfig,
  resetPrescriptionStatusConfigs,
  getPrescriptionStatusColorTheme,
  getDefaultPrescriptionStatusSuggestion,
  classifyPrescriptionStatusLabel
} from '../utils/medicineRegulation';
import {
  DEFAULT_MEDICINE_TABLE,
  getSupabaseConfig,
  isMedicineFormColumnMissingInSupabase
} from '../utils/supabaseClient';
import { MedicineCategorySymbol } from './MedicineCategorySymbol';
import { detectMasterMedicineRatioIssue } from '../utils/hppConversionGuard';

const CameraBarcodeScannerModal = lazy(() =>
  import('./CameraBarcodeScannerModal').then((m) => ({ default: m.CameraBarcodeScannerModal }))
);

const DEFAULT_MEDICINE_CATEGORIES = [
  'Obat Bebas',
  'Obat Bebas Terbatas',
  'Obat Keras',
  'Psikotropika',
  'Narkotika',
  'Prekursor',
  'OOT',
  'Alat Kesehatan',
  'Vitamin/Suplemen',
  'Makanan/Minuman',
  'Kosmetic',
  'Skincare',
  'Jamu/Herbal'
] as const;

const CATEGORY_DISPLAY_LABELS: Record<string, string> = {
  'Obat Bebas': 'Obat Bebas',
  'Obat Bebas Terbatas': 'Obat Bebas Terbatas',
  'Obat Keras': 'Obat Keras',
  Psikotropika: 'Psikotropika',
  Narkotika: 'Narkotika',
  Prekursor: 'Prekursor',
  OOT: 'OOT (Obat-Obat Tertentu)',
  'Vitamin/Suplemen': 'Vitamin / Suplemen',
  'Makanan/Minuman': 'Makanan / Minuman',
  'Jamu/Herbal': 'Jamu / Herbal'
};

const COMMON_BENTUK_SEDIAAN_OPTIONS = [
  'Tablet',
  'Kaplet',
  'Kapsul',
  'Sirup',
  'Suspensi',
  'Drop / Tetes',
  'Salep',
  'Krim',
  'Gel',
  'Injeksi',
  'Infus',
  'Suppositoria',
  'Inhaler',
  'Spray',
  'Serbuk / Sachet',
  'Plester / Patch',
  'Alat Kesehatan'
] as const;

export interface MasterMedicineFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  medicines: Medicine[];
  suppliers?: Supplier[];
  mitraList?: Mitra[];
  activeRole?: string;
  branchId?: string;
  initialName?: string;
  initialSupplier?: string;
  initialOwnershipType?: MedicineOwnershipType;
  initialConsignorId?: string;
  initialConsignorName?: string;
  initialConsignorType?: ConsignorPartyType;
  isDemoSandbox?: boolean;
  onAddMedicine: (med: Medicine, options?: { recordInitialStock?: boolean }) => Promise<any> | void;
  onSaved?: (savedMedicine: Medicine, notice?: { type: 'success' | 'warning'; message: string }) => void;
}

export const MasterMedicineFormModal: React.FC<MasterMedicineFormModalProps> = ({
  isOpen,
  onClose,
  medicines,
  suppliers = [],
  mitraList = [],
  activeRole: _activeRole = 'APJ / Owner',
  branchId = 'cabang-pusat',
  initialName = '',
  initialSupplier = '',
  initialOwnershipType = 'MILIK_SENDIRI',
  initialConsignorId = '',
  initialConsignorName = '',
  initialConsignorType = 'SUPPLIER',
  isDemoSandbox = false,
  onAddMedicine,
  onSaved
}) => {
  void _activeRole;

  const [customCategories, setCustomCategories] = useState<string[]>(() => {
    try {
      const saved = demoGetItem('latisha_custom_medicine_categories');
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed)
        ? parsed.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
        : [];
    } catch {
      return [];
    }
  });

  const [hiddenCategories, setHiddenCategories] = useState<string[]>(() => {
    try {
      const saved = demoGetItem('latisha_hidden_medicine_categories');
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed)
        ? parsed.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
        : [];
    } catch {
      return [];
    }
  });

  const [isCategoryDropdownOpen, setIsCategoryDropdownOpen] = useState(false);
  const [categorySearchQuery, setCategorySearchQuery] = useState('');
  const [categoryValidationError, setCategoryValidationError] = useState('');
  const categoryDropdownRef = useRef<HTMLDivElement>(null);
  const [isAddingCategory, setIsAddingCategory] = useState(false);
  const [newCategoryInput, setNewCategoryInput] = useState('');

  const [statusResepConfigs, setStatusResepConfigs] = useState<PrescriptionStatusConfig[]>(() =>
    getPrescriptionStatusConfigs()
  );
  const [isStatusResepDropdownOpen, setIsStatusResepDropdownOpen] = useState(false);
  const [statusResepSearchQuery, setStatusResepSearchQuery] = useState('');
  const statusResepDropdownRef = useRef<HTMLDivElement>(null);
  const statusResepManuallyEditedRef = useRef<boolean>(false);
  const [isStatusResepModalOpen, setIsStatusResepModalOpen] = useState(false);
  const [statusResepForm, setStatusResepForm] = useState<{
    id?: string;
    previousName?: string;
    name: string;
    requiresRx: boolean;
    requiresOriginalRx: boolean;
    color: PrescriptionStatusColorKey;
  }>({
    name: '',
    requiresRx: false,
    requiresOriginalRx: false,
    color: 'emerald'
  });
  const [statusResepFormError, setStatusResepFormError] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: 'success' | 'error' | 'warning';
    message: string;
  } | null>(null);

  const showBanner = (type: 'success' | 'error' | 'warning', message: string) => {
    setFeedbackBanner({ type, message });
    setTimeout(() => {
      setFeedbackBanner((prev) => (prev?.message === message ? null : prev));
    }, 5500);
  };

  const [form, setForm] = useState({
    name: '',
    barcode: '',
    category: '' as Medicine['category'],
    kelas: '',
    nappza: 'Non-NAPPZA',
    statusResep: 'Tanpa Resep',
    kekuatan: '',
    form: '',
    satuanBesar: '',
    satuanKecil: '',
    rasioKonversi: 1,
    unitLevels: undefined as MedicineUnitLevel[] | undefined,
    hnaBesar: 0,
    hppBesar: 0,
    hppKecil: 0,
    markupReguler: 100,
    sellPriceReguler: 0,
    markupKlinik: 100,
    sellPriceKlinik: 0,
    markupMitra: 25,
    sellPriceMitra: 0,
    mitraSmallUnit: '',
    markupMitraBesar: 25,
    sellPriceMitraBesar: 0,
    minStock: 0,
    maxStock: 0,
    batchNo: '',
    stock: 0,
    expDate: '',
    batches: [{ id: `B-${Date.now()}-1`, batchNo: '', expDate: '', stock: 0 }] as MedicineBatch[],
    rack: '',
    supplier: '',
    ownershipType: 'MILIK_SENDIRI' as MedicineOwnershipType,
    consignorId: '',
    consignorName: '',
    consignorType: 'SUPPLIER' as ConsignorPartyType,
    consignmentCostPerUnit: 0,
    consignmentCommissionPercent: 0
  });

  // Reset & sync settings whenever modal opens
  useEffect(() => {
    if (!isOpen) return;

    try {
      const savedCustom = demoGetItem('latisha_custom_medicine_categories');
      if (savedCustom) {
        const parsed = JSON.parse(savedCustom);
        if (Array.isArray(parsed)) {
          setCustomCategories(
            parsed.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
          );
        }
      }
    } catch {}

    try {
      const savedHidden = demoGetItem('latisha_hidden_medicine_categories');
      if (savedHidden) {
        const parsed = JSON.parse(savedHidden);
        if (Array.isArray(parsed)) {
          setHiddenCategories(
            parsed.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
          );
        }
      }
    } catch {}

    const latestConfigs = getPrescriptionStatusConfigs();
    setStatusResepConfigs(latestConfigs);
    setIsCategoryDropdownOpen(false);
    setCategorySearchQuery('');
    setCategoryValidationError('');
    setIsAddingCategory(false);
    setNewCategoryInput('');
    setIsStatusResepDropdownOpen(false);
    setStatusResepSearchQuery('');
    setIsStatusResepModalOpen(false);
    setStatusResepFormError('');
    setFeedbackBanner(null);
    setIsScannerOpen(false);
    statusResepManuallyEditedRef.current = false;

    setForm({
      name: initialName.trim(),
      barcode: '',
      category: '' as Medicine['category'],
      kelas: '',
      nappza: 'Non-NAPPZA',
      statusResep:
        latestConfigs.find((c) => !c.requiresRx)?.name ||
        latestConfigs[0]?.name ||
        'Tanpa Resep',
      kekuatan: '',
      form: '',
      satuanBesar: '',
      satuanKecil: '',
      rasioKonversi: 1,
      unitLevels: undefined as MedicineUnitLevel[] | undefined,
      hnaBesar: 0,
      hppBesar: 0,
      hppKecil: 0,
      markupReguler: 100,
      sellPriceReguler: 0,
      markupKlinik: 100,
      sellPriceKlinik: 0,
      markupMitra: 25,
      sellPriceMitra: 0,
      mitraSmallUnit: '',
      markupMitraBesar: 25,
      sellPriceMitraBesar: 0,
      minStock: 0,
      maxStock: 0,
      batchNo: '',
      stock: 0,
      expDate: '',
      batches: [{ id: `B-${Date.now()}-1`, batchNo: '', expDate: '', stock: 0 }],
      rack: '',
      supplier: initialSupplier.trim(),
      ownershipType: initialOwnershipType || 'MILIK_SENDIRI',
      consignorId: initialConsignorId || '',
      consignorName: (initialConsignorName || initialSupplier || '').trim(),
      consignorType: initialConsignorType || 'SUPPLIER',
      consignmentCostPerUnit: 0,
      consignmentCommissionPercent: 0
    });
  }, [
    isOpen,
    initialName,
    initialSupplier,
    initialOwnershipType,
    initialConsignorId,
    initialConsignorName,
    initialConsignorType
  ]);

  useEffect(() => {
    if (!isCategoryDropdownOpen) {
      setCategorySearchQuery('');
      return;
    }
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        categoryDropdownRef.current &&
        !categoryDropdownRef.current.contains(event.target as Node)
      ) {
        setIsCategoryDropdownOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsCategoryDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isCategoryDropdownOpen]);

  useEffect(() => {
    if (!isStatusResepDropdownOpen) {
      setStatusResepSearchQuery('');
      return;
    }
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        statusResepDropdownRef.current &&
        !statusResepDropdownRef.current.contains(event.target as Node)
      ) {
        setIsStatusResepDropdownOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsStatusResepDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isStatusResepDropdownOpen]);

  useEffect(() => {
    const refreshConfigs = () => {
      setStatusResepConfigs(getPrescriptionStatusConfigs());
    };
    window.addEventListener(PRESCRIPTION_STATUS_UPDATED_EVENT, refreshConfigs);
    window.addEventListener('storage', refreshConfigs);
    return () => {
      window.removeEventListener(PRESCRIPTION_STATUS_UPDATED_EVENT, refreshConfigs);
      window.removeEventListener('storage', refreshConfigs);
    };
  }, []);

  const hiddenCategorySet = useMemo(
    () => new Set(hiddenCategories.map((c) => c.trim().toLowerCase()).filter(Boolean)),
    [hiddenCategories]
  );

  const extraConsignorNames = useMemo(() => {
    const names: string[] = [];
    medicines.forEach((m) => {
      if (m.consignorName) names.push(m.consignorName);
      if (m.supplier) names.push(m.supplier);
    });
    return names;
  }, [medicines]);

  const allCategoryOptions = useMemo(() => {
    const seen = new Map<string, string>();
    const addOpt = (raw?: string) => {
      const val = String(raw || '').trim();
      if (!val) return;
      const key = val.toLowerCase();
      if (hiddenCategorySet.has(key)) return;
      if (!seen.has(key)) seen.set(key, val);
    };
    DEFAULT_MEDICINE_CATEGORIES.forEach(addOpt);
    customCategories.forEach(addOpt);
    medicines.forEach((m) => addOpt(m.category));
    return Array.from(seen.values());
  }, [customCategories, hiddenCategorySet, medicines]);

  const filteredCategoryOptions = useMemo(() => {
    const q = categorySearchQuery.trim().toLowerCase();
    if (!q) return allCategoryOptions;
    return allCategoryOptions.filter((cat) => {
      const displayLabel = CATEGORY_DISPLAY_LABELS[cat] || cat;
      return cat.toLowerCase().includes(q) || displayLabel.toLowerCase().includes(q);
    });
  }, [allCategoryOptions, categorySearchQuery]);

  const handleConfirmAddCategory = useCallback(
    (overrideName?: string) => {
      const cleaned = (typeof overrideName === 'string' ? overrideName : newCategoryInput).trim();
      if (!cleaned) return;
      const lower = cleaned.toLowerCase();
      if (hiddenCategorySet.has(lower)) {
        setHiddenCategories((prev) => {
          const next = prev.filter((c) => c.trim().toLowerCase() !== lower);
          demoSetItem('latisha_hidden_medicine_categories', JSON.stringify(next));
          return next;
        });
      }
      const existingDefault = DEFAULT_MEDICINE_CATEGORIES.find(
        (d) => d.toLowerCase() === lower
      );
      const existingOpt = allCategoryOptions.find((opt) => opt.toLowerCase() === lower);
      const finalCat = existingDefault || existingOpt || cleaned;
      if (!existingDefault && !existingOpt) {
        setCustomCategories((prev) => {
          if (prev.some((c) => c.trim().toLowerCase() === lower)) return prev;
          const next = [...prev, finalCat];
          demoSetItem('latisha_custom_medicine_categories', JSON.stringify(next));
          return next;
        });
      }
      setForm((prev) => ({ ...prev, category: finalCat as Medicine['category'] }));
      setCategoryValidationError('');
      setCategorySearchQuery('');
      setNewCategoryInput('');
      setIsAddingCategory(false);
      setIsCategoryDropdownOpen(false);
    },
    [newCategoryInput, allCategoryOptions, hiddenCategorySet]
  );

  const handleDeleteCategoryOption = useCallback(
    (catToDelete: string) => {
      const lower = catToDelete.trim().toLowerCase();
      if (!lower) return;

      const remaining = allCategoryOptions.filter((opt) => opt.toLowerCase() !== lower);

      setCustomCategories((prev) => {
        const next = prev.filter((c) => c.trim().toLowerCase() !== lower);
        demoSetItem('latisha_custom_medicine_categories', JSON.stringify(next));
        return next;
      });

      setHiddenCategories((prev) => {
        if (prev.some((c) => c.trim().toLowerCase() === lower)) return prev;
        const next = [...prev, catToDelete.trim()];
        demoSetItem('latisha_hidden_medicine_categories', JSON.stringify(next));
        return next;
      });

      setForm((prev) => {
        if (String(prev.category || '').trim().toLowerCase() === lower) {
          return {
            ...prev,
            category: (remaining[0] || '') as Medicine['category']
          };
        }
        return prev;
      });
    },
    [allCategoryOptions]
  );

  const allStatusResepOptions = useMemo(() => {
    const seen = new Map<string, string>();
    const addOpt = (raw?: string) => {
      const val = String(raw || '').trim();
      if (!val) return;
      const key = val.toLowerCase();
      if (!seen.has(key)) seen.set(key, val);
    };
    statusResepConfigs.forEach((cfg) => addOpt(cfg.name));
    medicines.forEach((m) => addOpt(m.statusResep));
    return Array.from(seen.values());
  }, [statusResepConfigs, medicines]);

  const filteredStatusResepOptions = useMemo(() => {
    const q = statusResepSearchQuery.trim().toLowerCase();
    if (!q) return allStatusResepOptions;
    return allStatusResepOptions.filter((opt) => opt.toLowerCase().includes(q));
  }, [allStatusResepOptions, statusResepSearchQuery]);

  const openAddStatusResepModal = useCallback((prefillName?: string) => {
    setIsStatusResepDropdownOpen(false);
    setStatusResepSearchQuery('');
    setStatusResepFormError('');
    setStatusResepForm({
      name: typeof prefillName === 'string' ? prefillName.trim() : '',
      requiresRx: false,
      requiresOriginalRx: false,
      color: 'emerald'
    });
    setIsStatusResepModalOpen(true);
  }, []);

  const openEditStatusResepModal = useCallback(
    (target: PrescriptionStatusConfig | string) => {
      setIsStatusResepDropdownOpen(false);
      setStatusResepSearchQuery('');
      setStatusResepFormError('');
      if (typeof target === 'string') {
        const matched = statusResepConfigs.find(
          (c) => c.name.trim().toLowerCase() === target.trim().toLowerCase()
        );
        if (matched) {
          setStatusResepForm({
            id: matched.id,
            previousName: matched.name,
            name: matched.name,
            requiresRx: Boolean(matched.requiresRx),
            requiresOriginalRx: Boolean(matched.requiresRx && matched.requiresOriginalRx),
            color: matched.color
          });
        } else {
          const inferred = classifyPrescriptionStatusLabel(target, statusResepConfigs);
          setStatusResepForm({
            previousName: target,
            name: target,
            requiresRx: inferred.requiresRx,
            requiresOriginalRx: inferred.requiresOriginalRx,
            color: inferred.color
          });
        }
      } else {
        setStatusResepForm({
          id: target.id,
          previousName: target.name,
          name: target.name,
          requiresRx: Boolean(target.requiresRx),
          requiresOriginalRx: Boolean(target.requiresRx && target.requiresOriginalRx),
          color: target.color
        });
      }
      setIsStatusResepModalOpen(true);
    },
    [statusResepConfigs]
  );

  const handleSaveStatusResepConfig = useCallback(() => {
    const cleanedName = statusResepForm.name.trim();
    if (!cleanedName) {
      setStatusResepFormError('Nama jenis status resep wajib diisi.');
      return;
    }

    const { configs, saved } = upsertPrescriptionStatusConfig({
      id: statusResepForm.id,
      previousName: statusResepForm.previousName,
      name: cleanedName,
      requiresRx: statusResepForm.requiresRx,
      requiresOriginalRx: statusResepForm.requiresRx && statusResepForm.requiresOriginalRx,
      color: statusResepForm.color
    });

    setStatusResepConfigs(configs);
    statusResepManuallyEditedRef.current = true;
    setForm((prev) => ({ ...prev, statusResep: saved.name }));
    setStatusResepFormError('');
    setIsStatusResepModalOpen(false);
  }, [statusResepForm]);

  const handleDeleteStatusResepOption = useCallback(
    (optToDelete: string) => {
      const lower = optToDelete.trim().toLowerCase();
      if (!lower) return;
      const nextConfigs = deletePrescriptionStatusConfig(optToDelete);
      setStatusResepConfigs(nextConfigs);

      if (statusResepForm.id && statusResepForm.name.trim().toLowerCase() === lower) {
        setStatusResepForm({
          name: '',
          requiresRx: false,
          requiresOriginalRx: false,
          color: 'emerald'
        });
      }

      setForm((prev) => {
        if (String(prev.statusResep || '').trim().toLowerCase() === lower) {
          return {
            ...prev,
            statusResep: nextConfigs[0]?.name || 'Tanpa Resep'
          };
        }
        return prev;
      });
    },
    [statusResepForm.id, statusResepForm.name]
  );

  const handleResetStatusResepConfigs = useCallback(() => {
    const defaults = resetPrescriptionStatusConfigs();
    setStatusResepConfigs(defaults);
    setStatusResepFormError('');
  }, []);

  // Live HNA & HPP (+11% PPN)
  const hna = Number(form.hnaBesar) || 0;
  const ratio = Math.max(1, Number(form.rasioKonversi) || 1);
  const hppBesar = Number(form.hppBesar) || 0;
  const hppKecil = Number(form.hppKecil) || 0;

  const deriveHnaFromHppBesar = (safeHppBesar: number): number => {
    if (safeHppBesar <= 0) return 0;
    const intHna = Math.round(safeHppBesar / 1.11);
    return Math.round(intHna * 1.11) === safeHppBesar
      ? intHna
      : Math.round((safeHppBesar / 1.11) * 100) / 100;
  };

  const mitraSmallUnitOptions = useMemo(
    () =>
      getMitraSmallerUnitOptions({
        unitLevels: form.unitLevels,
        satuanBesar: form.satuanBesar,
        satuanKecil: form.satuanKecil,
        rasioKonversi: ratio
      }),
    [form.unitLevels, form.satuanBesar, form.satuanKecil, ratio]
  );

  const activeMitraSmallOption = useMemo(() => {
    const selectedName = String(form.mitraSmallUnit || '').trim().toLowerCase();
    if (selectedName) {
      const matched = mitraSmallUnitOptions.find(
        (opt) => opt.unit.trim().toLowerCase() === selectedName
      );
      if (matched) return matched;
    }
    return mitraSmallUnitOptions.find((opt) => opt.isBase) || mitraSmallUnitOptions[0];
  }, [form.mitraSmallUnit, mitraSmallUnitOptions]);

  const mitraSmallUnitFactor = Math.max(1, activeMitraSmallOption?.factor || 1);
  const hppMitraSmallUnit =
    mitraSmallUnitFactor > 1
      ? Math.round((hppBesar * mitraSmallUnitFactor) / ratio)
      : hppKecil;

  const resolveMitraSmallForState = (
    state: {
      unitLevels?: MedicineUnitLevel[];
      satuanBesar: string;
      satuanKecil: string;
      mitraSmallUnit: string;
    },
    safeRatio: number
  ) => {
    const opts = getMitraSmallerUnitOptions({
      unitLevels: state.unitLevels,
      satuanBesar: state.satuanBesar,
      satuanKecil: state.satuanKecil,
      rasioKonversi: safeRatio
    });
    const target = String(state.mitraSmallUnit || '').trim().toLowerCase();
    const matched = target
      ? opts.find((o) => o.unit.trim().toLowerCase() === target)
      : undefined;
    const active = matched || opts.find((o) => o.isBase) || opts[0];
    return {
      unit: active?.unit || state.satuanKecil || 'Satuan',
      factor: Math.max(1, active?.factor || 1),
      isBase: active ? active.isBase : true
    };
  };

  const recalcIndependentMitraPrices = (
    prev: {
      unitLevels?: MedicineUnitLevel[];
      satuanBesar: string;
      satuanKecil: string;
      mitraSmallUnit: string;
      markupMitra: number;
      markupMitraBesar: number;
    },
    newHppBesar: number,
    newHppKecil: number,
    safeRatio: number,
    unitOverride?: {
      unitLevels?: MedicineUnitLevel[];
      satuanBesar: string;
      satuanKecil: string;
    }
  ) => {
    const activeSmall = resolveMitraSmallForState(
      {
        unitLevels: unitOverride ? unitOverride.unitLevels : prev.unitLevels,
        satuanBesar: unitOverride ? unitOverride.satuanBesar : prev.satuanBesar,
        satuanKecil: unitOverride ? unitOverride.satuanKecil : prev.satuanKecil,
        mitraSmallUnit: prev.mitraSmallUnit
      },
      safeRatio
    );
    const smallUnitHpp =
      activeSmall.factor > 1
        ? Math.round((newHppBesar * activeSmall.factor) / safeRatio)
        : newHppKecil;
    const nextSellMitraSmall = Math.round(
      smallUnitHpp * (1 + (Number(prev.markupMitra) || 0) / 100)
    );
    const nextSellMitraBesar = Math.round(
      newHppBesar * (1 + (Number(prev.markupMitraBesar) || 0) / 100)
    );
    return {
      mitraSmallUnit: activeSmall.isBase ? '' : activeSmall.unit,
      sellPriceMitra: nextSellMitraSmall,
      sellPriceMitraBesar: nextSellMitraBesar
    };
  };

  const updateHna = (newHna: number) => {
    const safeHna = Math.max(0, newHna);
    const safeRatio = Math.max(1, Number(form.rasioKonversi) || 1);
    const newHppBesar = Math.round(safeHna * 1.11);
    const newHppKecil = Math.round(newHppBesar / safeRatio);
    setForm((prev) => ({
      ...prev,
      hnaBesar: safeHna,
      hppBesar: newHppBesar,
      hppKecil: newHppKecil,
      sellPriceReguler: Math.round(newHppKecil * (1 + (Number(prev.markupReguler) || 0) / 100)),
      sellPriceKlinik: Math.round(newHppKecil * (1 + (Number(prev.markupKlinik) || 0) / 100)),
      ...recalcIndependentMitraPrices(prev, newHppBesar, newHppKecil, safeRatio)
    }));
  };

  const updateHppBesar = (newHppBesar: number) => {
    const safeHppBesar = Math.max(0, newHppBesar);
    const safeRatio = Math.max(1, Number(form.rasioKonversi) || 1);
    const derivedHna = deriveHnaFromHppBesar(safeHppBesar);
    const newHppKecil = Math.round(safeHppBesar / safeRatio);
    setForm((prev) => ({
      ...prev,
      hnaBesar: derivedHna,
      hppBesar: safeHppBesar,
      hppKecil: newHppKecil,
      sellPriceReguler: Math.round(newHppKecil * (1 + (Number(prev.markupReguler) || 0) / 100)),
      sellPriceKlinik: Math.round(newHppKecil * (1 + (Number(prev.markupKlinik) || 0) / 100)),
      ...recalcIndependentMitraPrices(prev, safeHppBesar, newHppKecil, safeRatio)
    }));
  };

  const updateHppKecil = (newHppKecil: number) => {
    const safeHppKecil = Math.max(0, newHppKecil);
    const safeRatio = Math.max(1, Number(form.rasioKonversi) || 1);
    const derivedHppBesar = Math.round(safeHppKecil * safeRatio);
    const derivedHna = deriveHnaFromHppBesar(derivedHppBesar);
    setForm((prev) => ({
      ...prev,
      hnaBesar: derivedHna,
      hppBesar: derivedHppBesar,
      hppKecil: safeHppKecil,
      sellPriceReguler: Math.round(safeHppKecil * (1 + (Number(prev.markupReguler) || 0) / 100)),
      sellPriceKlinik: Math.round(safeHppKecil * (1 + (Number(prev.markupKlinik) || 0) / 100)),
      ...recalcIndependentMitraPrices(prev, derivedHppBesar, safeHppKecil, safeRatio)
    }));
  };

  const updateRasio = (newRatio: number) => {
    const safeRatio = Math.max(1, newRatio);
    const currentHppBesar = Math.max(
      0,
      Number(form.hppBesar) || Math.round((Number(form.hnaBesar) || 0) * 1.11)
    );
    const newHppKecil = Math.round(currentHppBesar / safeRatio);
    setForm((prev) => {
      const nextUnitLevels =
        prev.unitLevels && prev.unitLevels.length === 2
          ? recalculateUnitLevelsFromSteps([
              { unit: prev.satuanBesar, stepRatio: safeRatio },
              { unit: prev.satuanKecil, stepRatio: 1 }
            ])
          : prev.unitLevels;
      return {
        ...prev,
        rasioKonversi: safeRatio,
        unitLevels: nextUnitLevels,
        hppBesar: currentHppBesar,
        hppKecil: newHppKecil,
        sellPriceReguler: Math.round(newHppKecil * (1 + (Number(prev.markupReguler) || 0) / 100)),
        sellPriceKlinik: Math.round(newHppKecil * (1 + (Number(prev.markupKlinik) || 0) / 100)),
        ...recalcIndependentMitraPrices(prev, currentHppBesar, newHppKecil, safeRatio, {
          unitLevels: nextUnitLevels,
          satuanBesar: prev.satuanBesar,
          satuanKecil: prev.satuanKecil
        })
      };
    });
  };

  const handleUnitsChange = (patch: {
    satuanBesar: string;
    satuanKecil: string;
    rasioKonversi: number;
    unitLevels: MedicineUnitLevel[];
  }) => {
    const safeRatio = Math.max(1, Number(patch.rasioKonversi) || 1);
    setForm((prev) => {
      const prevRatio = Math.max(1, Number(prev.rasioKonversi) || 1);
      const prevActive = resolveMitraSmallForState(prev, prevRatio);
      const nextActive = resolveMitraSmallForState(
        {
          unitLevels: patch.unitLevels,
          satuanBesar: patch.satuanBesar,
          satuanKecil: patch.satuanKecil,
          mitraSmallUnit: prev.mitraSmallUnit
        },
        safeRatio
      );
      const ratioChanged = safeRatio !== prevRatio;
      const smallFactorChanged = nextActive.factor !== prevActive.factor;

      if (!ratioChanged && !smallFactorChanged) {
        return {
          ...prev,
          satuanBesar: patch.satuanBesar,
          satuanKecil: patch.satuanKecil,
          rasioKonversi: safeRatio,
          unitLevels: patch.unitLevels,
          mitraSmallUnit: nextActive.isBase ? '' : nextActive.unit
        };
      }
      const currentHppBesar = Math.max(
        0,
        Number(prev.hppBesar) || Math.round((Number(prev.hnaBesar) || 0) * 1.11)
      );
      const newHppKecil = Math.round(currentHppBesar / safeRatio);
      return {
        ...prev,
        satuanBesar: patch.satuanBesar,
        satuanKecil: patch.satuanKecil,
        rasioKonversi: safeRatio,
        unitLevels: patch.unitLevels,
        hppBesar: currentHppBesar,
        hppKecil: newHppKecil,
        sellPriceReguler: Math.round(newHppKecil * (1 + (Number(prev.markupReguler) || 0) / 100)),
        sellPriceKlinik: Math.round(newHppKecil * (1 + (Number(prev.markupKlinik) || 0) / 100)),
        ...recalcIndependentMitraPrices(prev, currentHppBesar, newHppKecil, safeRatio, {
          unitLevels: patch.unitLevels,
          satuanBesar: patch.satuanBesar,
          satuanKecil: patch.satuanKecil
        })
      };
    });
  };

  const handleMarkupChange = (tier: 'reguler' | 'klinik' | 'mitra', markupVal: number) => {
    if (tier === 'mitra') {
      const newPriceSmall = Math.round(hppMitraSmallUnit * (1 + markupVal / 100));
      setForm((prev) => ({
        ...prev,
        markupMitra: markupVal,
        sellPriceMitra: newPriceSmall
      }));
      return;
    }

    const currentHppKecil = hppKecil;
    const newPrice = Math.round(currentHppKecil * (1 + markupVal / 100));

    if (tier === 'reguler') {
      setForm((prev) => ({ ...prev, markupReguler: markupVal, sellPriceReguler: newPrice }));
    } else {
      setForm((prev) => ({ ...prev, markupKlinik: markupVal, sellPriceKlinik: newPrice }));
    }
  };

  const handlePriceChange = (tier: 'reguler' | 'klinik' | 'mitra', priceVal: number) => {
    if (tier === 'mitra') {
      const safePrice = Math.max(0, priceVal);
      const newMarkupSmall =
        hppMitraSmallUnit > 0
          ? Math.round(((safePrice - hppMitraSmallUnit) / hppMitraSmallUnit) * 1000) / 10
          : 0;
      setForm((prev) => ({
        ...prev,
        sellPriceMitra: safePrice,
        markupMitra: newMarkupSmall
      }));
      return;
    }

    const currentHppKecil = hppKecil;
    let newMarkup = 0;
    if (currentHppKecil > 0) {
      newMarkup = Math.round(((priceVal - currentHppKecil) / currentHppKecil) * 1000) / 10;
    }

    if (tier === 'reguler') {
      setForm((prev) => ({ ...prev, sellPriceReguler: priceVal, markupReguler: newMarkup }));
    } else {
      setForm((prev) => ({ ...prev, sellPriceKlinik: priceVal, markupKlinik: newMarkup }));
    }
  };

  const handleMitraSmallUnitChange = (nextUnitName: string) => {
    const matched = mitraSmallUnitOptions.find(
      (opt) => opt.unit.trim().toLowerCase() === String(nextUnitName || '').trim().toLowerCase()
    );
    const nextOpt = matched || mitraSmallUnitOptions.find((opt) => opt.isBase) || mitraSmallUnitOptions[0];
    const nextFactor = Math.max(1, nextOpt?.factor || 1);
    const nextHppUnit =
      nextFactor > 1 ? Math.round((hppBesar * nextFactor) / ratio) : hppKecil;

    setForm((prev) => {
      const nextPrice =
        nextHppUnit > 0
          ? Math.round(nextHppUnit * (1 + (Number(prev.markupMitra) || 0) / 100))
          : Math.round(((Number(prev.sellPriceMitra) || 0) / Math.max(1, mitraSmallUnitFactor)) * nextFactor);
      return {
        ...prev,
        mitraSmallUnit: nextOpt?.isBase ? '' : nextOpt.unit,
        sellPriceMitra: nextPrice
      };
    });
  };

  const handleMitraBesarMarkupChange = (markupVal: number) => {
    const newPriceBesar = Math.round(hppBesar * (1 + markupVal / 100));
    setForm((prev) => ({
      ...prev,
      markupMitraBesar: markupVal,
      sellPriceMitraBesar: newPriceBesar
    }));
  };

  const handleMitraBesarPriceChange = (priceVal: number) => {
    const safePrice = Math.max(0, priceVal);
    const newMarkup =
      hppBesar > 0 ? Math.round(((safePrice - hppBesar) / hppBesar) * 1000) / 10 : 0;
    setForm((prev) => ({
      ...prev,
      sellPriceMitraBesar: safePrice,
      markupMitraBesar: newMarkup
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    if (!form.name.trim()) {
      showBanner('error', 'Nama produk obat wajib diisi!');
      return;
    }
    if (!String(form.category || '').trim()) {
      const msg = 'Kategori / Golongan obat wajib dipilih atau ditambahkan!';
      setCategoryValidationError(msg);
      setIsCategoryDropdownOpen(true);
      showBanner('error', msg);
      return;
    }
    setCategoryValidationError('');

    const ratioVal = Math.max(1, Number(form.rasioKonversi) || 1);
    const hnaVal = Number(form.hnaBesar) || 0;
    const hppBesarVal = Math.max(0, Number(form.hppBesar) || Math.round(hnaVal * 1.11));
    const hppKecilVal = Math.max(0, Number(form.hppKecil) || Math.round(hppBesarVal / ratioVal));

    const ratioGuard = detectMasterMedicineRatioIssue({
      name: form.name,
      satuanBesar: form.satuanBesar,
      satuanKecil: form.satuanKecil,
      rasioKonversi: ratioVal,
      hppBesar: hppBesarVal,
      hppKecil: hppKecilVal,
      sellPriceReguler: Number(form.sellPriceReguler) || 0
    });
    if (ratioGuard.isBlockingError) {
      showBanner('error', ratioGuard.message);
      return;
    }

    const rawBatches =
      form.batches && form.batches.length > 0
        ? form.batches
        : [
            {
              id: `B-${Date.now()}-1`,
              batchNo: form.batchNo || '-',
              expDate: form.expDate || '',
              stock: Number(form.stock) || 0
            }
          ];

    const activeBatches = rawBatches.map((b) => ({
      ...b,
      stock: 0
    }));

    const resolvedFEFO = resolvePrimaryBatchAndStock(
      activeBatches,
      form.batchNo || '-',
      form.expDate || '',
      true
    );

    const existingIds = new Set(medicines.map((m) => m.id));
    let maxSeq = medicines.reduce((max, m) => {
      const match = /^OBT-(\d+)$/i.exec((m.id || '').trim());
      if (match) {
        const num = parseInt(match[1], 10);
        return num > max ? num : max;
      }
      return max;
    }, medicines.length);

    let nextSeq = maxSeq + 1;
    let candidateId = `OBT-${String(nextSeq).padStart(3, '0')}`;
    while (existingIds.has(candidateId)) {
      nextSeq++;
      candidateId = `OBT-${String(nextSeq).padStart(3, '0')}`;
    }

    recordActiveIngredientHistory(form.kekuatan);

    const payload: Medicine = {
      id: candidateId,
      barcode: form.barcode.trim() || `899123456${String(nextSeq).padStart(3, '0')}`,
      name: form.name.trim(),
      category: form.category,
      kelas: form.kelas || 'Umum',
      nappza: form.nappza || 'Non-NAPPZA',
      statusResep:
        String(form.statusResep || '').trim() ||
        getDefaultPrescriptionStatusSuggestion({
          category: form.category,
          kelas: form.kelas,
          nappza: form.nappza
        }),
      kekuatan: form.kekuatan || '-',
      form: String(form.form || '').trim() || 'Tablet',
      unit: form.satuanKecil,
      satuanKecil: form.satuanKecil,
      satuanBesar: form.satuanBesar,
      rasioKonversi: ratioVal,
      ...(form.unitLevels && form.unitLevels.length >= 3
        ? { unitLevels: recalculateUnitLevelsFromSteps(form.unitLevels) }
        : {}),
      hnaBesar: hnaVal,
      hpp: hppKecilVal,
      sellPrice: Number(form.sellPriceReguler) || 0,
      sellPriceKlinik: Number(form.sellPriceKlinik) || 0,
      ...(() => {
        const activeSmall = resolveMitraSmallForState(form, ratioVal);
        const inputSmallPrice = Math.max(0, Math.round(Number(form.sellPriceMitra) || 0));
        const baseSmallPrice =
          activeSmall.factor > 1
            ? Math.round(inputSmallPrice / activeSmall.factor)
            : inputSmallPrice;
        const inputBesar = Math.max(0, Math.round(Number(form.sellPriceMitraBesar) || 0));
        const autoBesar = Math.round(baseSmallPrice * ratioVal);
        const hasDistinctBesar =
          inputBesar > 0 &&
          (inputBesar !== autoBesar ||
            Math.abs((Number(form.markupMitraBesar) || 0) - (Number(form.markupMitra) || 0)) >= 0.05);
        return {
          sellPriceMitra: baseSmallPrice,
          ...(!activeSmall.isBase && activeSmall.factor > 1 && inputSmallPrice > 0
            ? {
                sellPriceMitraUnit: activeSmall.unit,
                sellPriceMitraUnitPrice: inputSmallPrice
              }
            : {}),
          ...(hasDistinctBesar
            ? {
                sellPriceMitraBesar: inputBesar,
                markupMitraBesar: Number(form.markupMitraBesar) || 0
              }
            : {})
        };
      })(),
      markupReguler: Number(form.markupReguler) || 0,
      markupKlinik: Number(form.markupKlinik) || 0,
      markupMitra: Number(form.markupMitra) || 0,
      stock: resolvedFEFO.stock,
      minStock: Math.max(
        0,
        Number.isFinite(Number(form.minStock)) ? Math.round(Number(form.minStock)) : 0
      ),
      maxStock: Number(form.maxStock) || 100,
      batchNo: resolvedFEFO.batchNo,
      expDate: resolvedFEFO.expDate,
      batches: resolvedFEFO.batches,
      rack: (form.rack || '').trim(),
      supplier: form.supplier,
      branchId: branchId || 'cabang-pusat',
      ownershipType: form.ownershipType || 'MILIK_SENDIRI',
      ...(form.ownershipType === 'KONSINYASI'
        ? {
            consignorId: form.consignorId || '',
            consignorName: (form.consignorName || form.supplier || '').trim(),
            consignorType: form.consignorType || 'SUPPLIER',
            consignmentCostPerUnit: Math.max(
              0,
              Math.round(Number(form.consignmentCostPerUnit) || hppKecilVal)
            ),
            consignmentCommissionPercent: Math.max(
              0,
              Math.min(100, Number(form.consignmentCommissionPercent) || 0)
            )
          }
        : {})
    };

    setIsSaving(true);
    try {
      const res = await Promise.resolve(onAddMedicine(payload));
      if (res && typeof res === 'object' && res.success === false && res.error) {
        showBanner('error', `Gagal menyimpan obat baru ke Supabase: ${res.error}`);
        return;
      }
      const medicineTable = getSupabaseConfig().medicineTable || DEFAULT_MEDICINE_TABLE;
      const notice =
        !isDemoSandbox && isMedicineFormColumnMissingInSupabase(medicineTable)
          ? {
              type: 'warning' as const,
              message: `Obat "${payload.name}" ditambahkan ke Master Obat, namun kolom "form" (Bentuk Sediaan) belum ada di tabel Supabase "${medicineTable}".`
            }
          : {
              type: 'success' as const,
              message: `Produk baru "${payload.name}" (${payload.id}) berhasil ditambahkan ke Master Data Obat & siap dipilih.`
            };

      onSaved?.(payload, notice);
      onClose();
    } catch (err: any) {
      showBanner('error', err?.message || 'Gagal menyimpan produk baru ke Master Data Obat.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <>
      <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs flex items-start sm:items-center justify-center z-[60] p-2 sm:p-3 overflow-y-auto">
        <div className="bg-white rounded-2xl sm:rounded-3xl w-fit min-w-[min(96vw,840px)] max-w-[min(97vw,1180px)] shadow-2xl overflow-hidden border border-slate-200 my-auto max-h-[94vh] flex flex-col">
          <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-900 text-white flex justify-between items-center shrink-0">
            <h3 className="font-extrabold text-xs sm:text-sm uppercase tracking-wide">
              Tambah Obat Baru ke Master List
            </h3>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
              aria-label="Tutup form master obat"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form
            onSubmit={handleSave}
            className="p-4 sm:p-6 space-y-4 text-xs overflow-y-auto custom-scrollbar flex-1"
          >
            {feedbackBanner && (
              <div
                className={`p-3 rounded-xl border font-bold flex items-center gap-2 ${
                  feedbackBanner.type === 'error'
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : feedbackBanner.type === 'warning'
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{feedbackBanner.message}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Nama Produk Obat *</label>
                <input
                  type="text"
                  required
                  placeholder="Contoh: Paracetamol 500mg"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full p-2.5 border rounded-xl font-bold bg-white focus:ring-2 focus:ring-sky-500 outline-none"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Barcode / Kode EAN</label>
                <div className="flex gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <ScanBarcode className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-3 pointer-events-none" />
                    <input
                      type="text"
                      placeholder="Scan / otomatis jika kosong"
                      value={form.barcode}
                      onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                      className="w-full pl-8 pr-2 py-2.5 border rounded-xl font-mono font-bold bg-white focus:ring-2 focus:ring-sky-500 outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsScannerOpen(true)}
                    title="Scan Barcode dari Kemasan Obat"
                    className="px-2.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold flex items-center gap-1 cursor-pointer shrink-0 transition"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Scan</span>
                  </button>
                </div>
              </div>
              <div ref={categoryDropdownRef} className="relative">
                <label className="block font-bold text-slate-700 mb-1">Kategori / Golongan *</label>
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddingCategory(false);
                        setIsCategoryDropdownOpen((prev) => !prev);
                      }}
                      aria-haspopup="listbox"
                      aria-expanded={isCategoryDropdownOpen}
                      className={`w-full p-2.5 border rounded-xl font-bold bg-white hover:bg-slate-50 focus:ring-2 outline-none flex items-center justify-between gap-2 text-left cursor-pointer transition ${
                        categoryValidationError
                          ? 'border-rose-400 focus:ring-rose-500'
                          : 'focus:ring-sky-500'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        {form.category && (
                          <MedicineCategorySymbol category={form.category} size="xs" />
                        )}
                        <span
                          className={`truncate ${
                            form.category ? 'text-slate-800' : 'text-slate-400 font-semibold'
                          }`}
                        >
                          {form.category
                            ? CATEGORY_DISPLAY_LABELS[form.category] || form.category
                            : 'Pilih / cari kategori...'}
                        </span>
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                          isCategoryDropdownOpen ? 'rotate-180 text-sky-600' : ''
                        }`}
                      />
                    </button>

                    {isCategoryDropdownOpen && (
                      <div className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
                        <div className="p-2 border-b border-slate-100 bg-slate-50/70">
                          <div className="relative flex items-center">
                            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                            <input
                              type="text"
                              autoFocus
                              placeholder="Cari kategori / golongan..."
                              value={categorySearchQuery}
                              onChange={(e) => setCategorySearchQuery(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  if (filteredCategoryOptions.length > 0) {
                                    const firstMatch = filteredCategoryOptions[0];
                                    const nextAutoStatus = !statusResepManuallyEditedRef.current
                                      ? getDefaultPrescriptionStatusSuggestion({
                                          category: firstMatch,
                                          kelas: form.kelas,
                                          nappza: form.nappza
                                        })
                                      : form.statusResep;
                                    setForm({
                                      ...form,
                                      category: firstMatch as Medicine['category'],
                                      statusResep: nextAutoStatus
                                    });
                                    setCategoryValidationError('');
                                    setCategorySearchQuery('');
                                    setIsCategoryDropdownOpen(false);
                                  } else if (categorySearchQuery.trim()) {
                                    handleConfirmAddCategory(categorySearchQuery);
                                  }
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  setIsCategoryDropdownOpen(false);
                                }
                              }}
                              className="w-full pl-8 pr-7 py-1.5 text-xs font-bold bg-white border border-slate-200 rounded-lg focus:ring-2 focus:ring-sky-500 focus:border-sky-400 outline-none text-slate-800 placeholder:text-slate-400 placeholder:font-semibold"
                            />
                            {categorySearchQuery && (
                              <button
                                type="button"
                                onClick={() => setCategorySearchQuery('')}
                                aria-label="Bersihkan pencarian kategori"
                                className="absolute right-2 p-0.5 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div
                          role="listbox"
                          aria-label="Daftar Kategori / Golongan"
                          className="max-h-52 overflow-y-auto custom-scrollbar py-1"
                        >
                          {allCategoryOptions.length === 0 ? (
                            <div className="px-3 py-2.5 text-[11px] text-slate-400 text-center">
                              Daftar kategori kosong. Klik tombol + untuk menambah.
                            </div>
                          ) : filteredCategoryOptions.length === 0 ? (
                            <div className="px-3 py-2.5 text-center space-y-2">
                              <p className="text-[11px] text-slate-400">
                                Kategori &ldquo;{categorySearchQuery.trim()}&rdquo; tidak ditemukan.
                              </p>
                              {categorySearchQuery.trim() && (
                                <button
                                  type="button"
                                  onClick={() => handleConfirmAddCategory(categorySearchQuery)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 font-extrabold text-[11px] border border-sky-200 transition cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                  Tambah &ldquo;{categorySearchQuery.trim()}&rdquo;
                                </button>
                              )}
                            </div>
                          ) : (
                            filteredCategoryOptions.map((cat) => {
                              const isSelected =
                                String(form.category || '').toLowerCase() === cat.toLowerCase();
                              return (
                                <div
                                  key={cat}
                                  role="option"
                                  aria-selected={isSelected}
                                  onClick={() => {
                                    const nextAutoStatus = !statusResepManuallyEditedRef.current
                                      ? getDefaultPrescriptionStatusSuggestion({
                                          category: cat,
                                          kelas: form.kelas,
                                          nappza: form.nappza
                                        })
                                      : form.statusResep;
                                    setForm({
                                      ...form,
                                      category: cat as Medicine['category'],
                                      statusResep: nextAutoStatus
                                    });
                                    setCategoryValidationError('');
                                    setCategorySearchQuery('');
                                    setIsCategoryDropdownOpen(false);
                                  }}
                                  className={`px-2.5 py-2 flex items-center justify-between gap-2 text-xs font-bold cursor-pointer transition-colors ${
                                    isSelected
                                      ? 'bg-sky-50 text-sky-800'
                                      : 'text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  <span className="flex items-center gap-2 min-w-0 truncate">
                                    <MedicineCategorySymbol category={cat} size="xs" />
                                    <span className="truncate">
                                      {CATEGORY_DISPLAY_LABELS[cat] || cat}
                                    </span>
                                    {isSelected && (
                                      <Check className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                                    )}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteCategoryOption(cat);
                                    }}
                                    title={`Hapus kategori ${cat}`}
                                    aria-label={`Hapus kategori ${cat}`}
                                    className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer shrink-0 inline-flex items-center justify-center"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCategoryDropdownOpen(false);
                      setIsAddingCategory((prev) => !prev);
                      setNewCategoryInput('');
                    }}
                    title="Tambah nama kategori / golongan baru"
                    aria-label="Tambah nama kategori / golongan baru"
                    className={`p-2.5 rounded-xl border font-black transition cursor-pointer shrink-0 inline-flex items-center justify-center ${
                      isAddingCategory
                        ? 'bg-slate-200 border-slate-300 text-slate-700 hover:bg-slate-300'
                        : 'bg-sky-50 border-sky-200 text-sky-700 hover:bg-sky-100'
                    }`}
                  >
                    {isAddingCategory ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                  </button>
                </div>
                {categoryValidationError && (
                  <p className="mt-1 text-[11px] font-bold text-rose-600">
                    {categoryValidationError}
                  </p>
                )}
                {isAddingCategory && (
                  <div className="mt-2 flex items-center gap-1.5">
                    <MedicineCategorySymbol
                      category={newCategoryInput.trim() || 'Baru'}
                      size="sm"
                    />
                    <input
                      type="text"
                      autoFocus
                      placeholder="Nama kategori / golongan baru..."
                      value={newCategoryInput}
                      onChange={(e) => setNewCategoryInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleConfirmAddCategory();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setIsAddingCategory(false);
                          setNewCategoryInput('');
                        }
                      }}
                      className="flex-1 min-w-0 px-2.5 py-2 border border-sky-300 rounded-xl font-bold text-xs bg-sky-50/40 focus:bg-white focus:ring-2 focus:ring-sky-500 outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleConfirmAddCategory()}
                      disabled={!newCategoryInput.trim()}
                      className="px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-extrabold text-[11px] transition cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      Simpan
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Kelas Terapi *</label>
                <input
                  type="text"
                  list="masterMedKelasTerapiList"
                  required
                  placeholder="Contoh: Analgesik / Antipiretik, Antibiotik, dll"
                  value={form.kelas}
                  onChange={(e) => {
                    const nextKelas = e.target.value;
                    setForm((prev) => ({
                      ...prev,
                      kelas: nextKelas,
                      statusResep: !statusResepManuallyEditedRef.current
                        ? getDefaultPrescriptionStatusSuggestion({
                            category: prev.category,
                            kelas: nextKelas,
                            nappza: prev.nappza
                          })
                        : prev.statusResep
                    }));
                  }}
                  className="w-full p-2.5 border rounded-xl font-bold bg-white focus:ring-2 focus:ring-sky-500 outline-none"
                />
                <datalist id="masterMedKelasTerapiList">
                  {Array.from(
                    new Set([
                      'Analgesik / Antipiretik',
                      'Antibiotik / Antimikroba',
                      'Antiinflamasi / NSAID',
                      'Antihipertensi (CCB / ACE-I / ARB)',
                      'Antidiabetes Oral',
                      'Antihistamin / Antialergi',
                      'Antitusif & Ekspektoran (Batuk / Flu)',
                      'Gastrointestinal (Antasida / PPI / H2 Blocker)',
                      'Antikolesterol / Statin',
                      'Kortikosteroid',
                      'Sedatif / Anxiolitik',
                      'Vitamin, Mineral & Suplemen',
                      'Herbal & Fitofarmaka',
                      'Alat Kesehatan Habis Pakai',
                      ...medicines.map((m) => m.kelas).filter((k): k is string => !!k)
                    ])
                  )
                    .sort()
                    .map((k) => (
                      <option key={k} value={k} />
                    ))}
                </datalist>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Rak / Lokasi Penyimpanan
                </label>
                <input
                  type="text"
                  list="masterMedRackLocationList"
                  placeholder="Contoh: Rak A-1, Etalase Depan, Kulkas"
                  value={form.rack}
                  onChange={(e) => setForm({ ...form, rack: e.target.value })}
                  className="w-full p-2.5 border rounded-xl font-bold bg-white focus:ring-2 focus:ring-sky-500 outline-none"
                />
                <datalist id="masterMedRackLocationList">
                  {Array.from(
                    new Set([
                      'Rak A-1',
                      'Rak A-2',
                      'Rak B-1',
                      'Rak B-2',
                      'Rak C-1',
                      'Rak Obat Bebas',
                      'Rak Obat Keras',
                      'Etalase Depan',
                      'Lemari Narkotik & Psikotropik',
                      'Kulkas (2-8°C)',
                      ...medicines
                        .map((m) => m.rack)
                        .filter((r): r is string => Boolean(r && r.trim()))
                    ])
                  )
                    .sort()
                    .map((r) => (
                      <option key={r} value={r} />
                    ))}
                </datalist>
              </div>
            </div>

            {/* Rincian Zat Aktif & Kekuatan, Bentuk Sediaan, NAPPZA & Status Resep */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-3 bg-slate-50 border border-slate-200 rounded-2xl">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Zat Aktif &amp; Kekuatan *
                </label>
                <ActiveIngredientHistoryInput
                  value={form.kekuatan}
                  onChange={(val) => setForm({ ...form, kekuatan: val })}
                  medicines={medicines}
                  required
                  placeholder="Contoh: Paracetamol 500 mg"
                />
                <span className="text-[10px] text-slate-400 mt-0.5 block">
                  Nama zat aktif generik beserta dosis (klik saran riwayat yang muncul)
                </span>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Bentuk Sediaan *</label>
                <input
                  type="text"
                  list="masterMedBentukSediaanList"
                  required
                  placeholder="Contoh: Tablet, Kapsul, Sirup, Salep"
                  value={form.form}
                  onChange={(e) => setForm({ ...form, form: e.target.value })}
                  className="w-full p-2.5 border rounded-xl font-bold bg-white focus:ring-2 focus:ring-sky-500 outline-none"
                />
                <datalist id="masterMedBentukSediaanList">
                  {Array.from(
                    new Set([
                      ...COMMON_BENTUK_SEDIAAN_OPTIONS,
                      ...medicines
                        .map((m) => m.form)
                        .filter((f): f is string => Boolean(f && f.trim()))
                    ])
                  )
                    .sort()
                    .map((opt) => (
                      <option key={opt} value={opt} />
                    ))}
                </datalist>
                <span className="text-[10px] text-slate-400 mt-0.5 block">
                  Otomatis terbawa ke Form Pesanan Pembelian (PO)
                </span>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Kategori NAPPZA *</label>
                <select
                  value={form.nappza}
                  onChange={(e) => {
                    const nextNappza = e.target.value;
                    setForm((prev) => ({
                      ...prev,
                      nappza: nextNappza,
                      statusResep: !statusResepManuallyEditedRef.current
                        ? getDefaultPrescriptionStatusSuggestion({
                            category: prev.category,
                            kelas: prev.kelas,
                            nappza: nextNappza
                          })
                        : prev.statusResep
                    }));
                  }}
                  className="w-full p-2.5 border rounded-xl font-bold bg-white focus:ring-2 focus:ring-sky-500 outline-none"
                >
                  <option value="Non-NAPPZA">Non-NAPPZA (Bukan NAPPZA)</option>
                  <option value="Prekursor">Prekursor Farmasi (Wajib SIPNAP)</option>
                  <option value="OOT">OOT - Obat-Obat Tertentu (BPOM)</option>
                  <option value="Psikotropik">Psikotropik (Wajib SIPNAP)</option>
                  <option value="Narkotik">Narkotik (Wajib SIPNAP)</option>
                </select>
                <span className="text-[10px] text-slate-400 mt-0.5 block">
                  Klasifikasi pelaporan regulasi BPOM &amp; SIPNAP
                </span>
              </div>

              <div ref={statusResepDropdownRef} className="relative">
                <label className="block font-bold text-slate-700 mb-1">
                  Status Resep (Order Portal) *
                </label>
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => setIsStatusResepDropdownOpen((prev) => !prev)}
                      aria-haspopup="listbox"
                      aria-expanded={isStatusResepDropdownOpen}
                      className="w-full p-2.5 border rounded-xl font-bold bg-white hover:bg-slate-50 focus:ring-2 focus:ring-sky-500 outline-none flex items-center justify-between gap-2 text-left cursor-pointer transition"
                    >
                      <span className="flex items-center gap-1.5 min-w-0 truncate">
                        {(() => {
                          const statusEval = classifyPrescriptionStatusLabel(
                            form.statusResep || 'Tanpa Resep',
                            statusResepConfigs
                          );
                          return (
                            <>
                              <span
                                className={`w-2.5 h-2.5 rounded-full shrink-0 ${statusEval.colorTheme.dotClass}`}
                              />
                              <span className="truncate text-slate-800">
                                {form.statusResep || 'Tanpa Resep'}
                              </span>
                            </>
                          );
                        })()}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                          isStatusResepDropdownOpen ? 'rotate-180 text-sky-600' : ''
                        }`}
                      />
                    </button>

                    {isStatusResepDropdownOpen && (
                      <div className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
                        <div className="p-2 border-b border-slate-100 bg-slate-50/70">
                          <div className="relative flex items-center">
                            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                            <input
                              type="text"
                              autoFocus
                              placeholder="Cari status resep..."
                              value={statusResepSearchQuery}
                              onChange={(e) => setStatusResepSearchQuery(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  if (filteredStatusResepOptions.length > 0) {
                                    statusResepManuallyEditedRef.current = true;
                                    setForm({
                                      ...form,
                                      statusResep: filteredStatusResepOptions[0]
                                    });
                                    setStatusResepSearchQuery('');
                                    setIsStatusResepDropdownOpen(false);
                                  } else if (statusResepSearchQuery.trim()) {
                                    openAddStatusResepModal(statusResepSearchQuery);
                                  }
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  setIsStatusResepDropdownOpen(false);
                                }
                              }}
                              className="w-full pl-8 pr-7 py-1.5 text-xs font-bold bg-white border border-slate-200 rounded-lg focus:ring-2 focus:ring-sky-500 focus:border-sky-400 outline-none text-slate-800 placeholder:text-slate-400 placeholder:font-semibold"
                            />
                            {statusResepSearchQuery && (
                              <button
                                type="button"
                                onClick={() => setStatusResepSearchQuery('')}
                                aria-label="Bersihkan pencarian status resep"
                                className="absolute right-2 p-0.5 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div
                          role="listbox"
                          aria-label="Daftar Status Resep"
                          className="max-h-56 overflow-y-auto custom-scrollbar py-1"
                        >
                          {allStatusResepOptions.length === 0 ? (
                            <div className="px-3 py-2.5 text-[11px] text-slate-400 text-center">
                              Daftar status resep kosong. Klik tombol + untuk menambah.
                            </div>
                          ) : filteredStatusResepOptions.length === 0 ? (
                            <div className="px-3 py-2.5 text-center space-y-2">
                              <p className="text-[11px] text-slate-400">
                                Status &ldquo;{statusResepSearchQuery.trim()}&rdquo; tidak ditemukan.
                              </p>
                              {statusResepSearchQuery.trim() && (
                                <button
                                  type="button"
                                  onClick={() => openAddStatusResepModal(statusResepSearchQuery)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 font-extrabold text-[11px] border border-sky-200 transition cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                  Tambah &ldquo;{statusResepSearchQuery.trim()}&rdquo;
                                </button>
                              )}
                            </div>
                          ) : (
                            filteredStatusResepOptions.map((opt) => {
                              const isSelected =
                                String(form.statusResep || '').trim().toLowerCase() ===
                                opt.toLowerCase();
                              const optClass = classifyPrescriptionStatusLabel(
                                opt,
                                statusResepConfigs
                              );
                              return (
                                <div
                                  key={opt}
                                  role="option"
                                  aria-selected={isSelected}
                                  onClick={() => {
                                    statusResepManuallyEditedRef.current = true;
                                    setForm({ ...form, statusResep: opt });
                                    setStatusResepSearchQuery('');
                                    setIsStatusResepDropdownOpen(false);
                                  }}
                                  className={`px-2.5 py-2 flex items-center justify-between gap-2 text-xs font-bold cursor-pointer transition-colors ${
                                    isSelected
                                      ? 'bg-sky-50 text-sky-900'
                                      : 'text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                    {isSelected ? (
                                      <Check className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                                    ) : (
                                      <span
                                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${optClass.colorTheme.dotClass}`}
                                      />
                                    )}
                                    <span className="truncate">{opt}</span>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold border ${optClass.colorTheme.portalBadgeClass}`}
                                    >
                                      {optClass.requiresRx ? 'Wajib Rx' : 'Tanpa Rx'}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openEditStatusResepModal(opt);
                                      }}
                                      title={`Atur / edit status ${opt}`}
                                      aria-label={`Atur status ${opt}`}
                                      className="p-1 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-50 transition cursor-pointer inline-flex items-center justify-center"
                                    >
                                      <Edit2 className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDeleteStatusResepOption(opt);
                                      }}
                                      title={`Hapus status ${opt}`}
                                      aria-label={`Hapus status ${opt}`}
                                      className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer inline-flex items-center justify-center"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => openAddStatusResepModal()}
                    title="Tambah / atur jenis status resep baru"
                    aria-label="Tambah jenis status resep baru"
                    className="p-2.5 rounded-xl border font-black transition cursor-pointer shrink-0 inline-flex items-center justify-center bg-sky-50 border-sky-200 text-sky-700 hover:bg-sky-100"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>

                {(() => {
                  const previewReq = classifyPrescriptionStatusLabel(
                    form.statusResep || 'Tanpa Resep',
                    statusResepConfigs
                  );
                  return (
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span
                        className={`text-[10px] font-semibold ${previewReq.colorTheme.textClass}`}
                      >
                        {previewReq.requiresRx
                          ? previewReq.requiresOriginalRx
                            ? 'Wajib unggah resep & serahkan resep asli'
                            : 'Wajib unggah foto/file resep (Rx) saat checkout'
                          : 'Order langsung tanpa wajib unggah resep'}
                      </span>
                      <button
                        type="button"
                        onClick={() => openEditStatusResepModal(form.statusResep || 'Tanpa Resep')}
                        className="text-[10px] font-bold text-sky-600 hover:text-sky-800 underline shrink-0 cursor-pointer"
                      >
                        Atur Status
                      </button>
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Satuan & Konversi Bertingkat Fleksibel */}
            <MultiUnitConversionEditor
              satuanBesar={form.satuanBesar}
              satuanKecil={form.satuanKecil}
              rasioKonversi={form.rasioKonversi}
              unitLevels={form.unitLevels}
              hnaBesar={Number(form.hnaBesar) || 0}
              hppBesar={Number(form.hppBesar) || 0}
              hppKecil={Number(form.hppKecil) || 0}
              sellPriceReguler={Number(form.sellPriceReguler) || 0}
              medicineName={form.name}
              medicines={medicines}
              onChangeUnits={handleUnitsChange}
              onApplySuggestedRatio={updateRasio}
            />

            {/* Pricing & Markup */}
            <div className="p-3.5 sm:p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                <div>
                  <span className="font-black text-slate-800 text-[11px] uppercase tracking-wider block">
                    Perhitungan Harga: HNA, HPP (+11%), &amp; Harga Jual Bertingkat
                  </span>
                  <span className="text-[10px] text-slate-500">
                    Ubah % Markup untuk menghitung Harga Jual otomatis, atau isi Harga Jual untuk
                    menghitung % Markup otomatis terhadap HPP.
                  </span>
                </div>
                <span className="text-[10px] bg-sky-100 text-sky-800 font-bold px-2.5 py-1 rounded-full border border-sky-200">
                  PPN 11% Standar
                </span>
              </div>

              {/* Kolom 1 (HNA) & Kolom 2 (HPP Otomatis Terisi) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Kolom 1: HNA (Satuan Terbesar) */}
                <div className="p-3 bg-white border border-slate-200 rounded-xl space-y-2 shadow-xs">
                  <div className="flex items-center justify-between gap-1">
                    <label className="font-bold text-slate-700 text-xs flex items-center gap-1.5">
                      <span className="w-5 h-5 rounded-full bg-slate-800 text-white inline-flex items-center justify-center text-[10px] font-black shrink-0">
                        1
                      </span>
                      <span>HNA ({form.satuanBesar || 'Box'}) *</span>
                    </label>
                    <span className="text-[10px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                      Harga Netto Apotek
                    </span>
                  </div>

                  <div className="relative">
                    <span className="absolute left-3 top-2.5 font-bold text-slate-400 text-xs">
                      Rp
                    </span>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      required
                      value={form.hnaBesar}
                      onChange={(e) => updateHna(Math.max(0, parseFloat(e.target.value) || 0))}
                      className="w-full pl-9 pr-3 py-2 border rounded-xl font-mono font-bold text-slate-900 text-sm bg-white focus:ring-2 focus:ring-sky-500 outline-none"
                      placeholder="0"
                    />
                  </div>

                  <div className="text-[10px] text-slate-500 flex flex-wrap justify-between gap-1 pt-0.5 tabular-nums">
                    <span>
                      Rasio: 1 {form.satuanBesar || 'Box'} = {form.rasioKonversi}{' '}
                      {form.satuanKecil || 'Strip'}
                    </span>
                    <span className="font-mono font-semibold text-slate-700">
                      HNA/{form.satuanKecil || 'Satuan'}: Rp{' '}
                      {Math.round(
                        (Number(form.hnaBesar) || 0) /
                          Math.max(1, Number(form.rasioKonversi) || 1)
                      ).toLocaleString('id-ID')}
                    </span>
                  </div>
                </div>

                {/* Kolom 2: HPP */}
                <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl space-y-2 shadow-xs">
                  <div className="flex items-center justify-between gap-1">
                    <label className="font-bold text-amber-900 text-xs flex items-center gap-1.5">
                      <span className="w-5 h-5 rounded-full bg-amber-600 text-white inline-flex items-center justify-center text-[10px] font-black shrink-0">
                        2
                      </span>
                      <span>HPP (HNA + 11%)</span>
                    </label>
                    <span className="text-[10px] font-black text-amber-800 bg-amber-200/80 px-2 py-0.5 rounded border border-amber-300">
                      Input Manual / Otomatis
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 tabular-nums">
                    <div className="p-2 bg-white rounded-lg border border-amber-200 focus-within:ring-2 focus-within:ring-amber-400">
                      <span className="text-[10px] text-amber-800/80 font-bold block mb-1">
                        HPP / {form.satuanBesar || 'Box'}
                      </span>
                      <div className="relative">
                        <span className="absolute left-2 top-1/2 -translate-y-1/2 font-bold text-amber-600 text-[11px]">
                          Rp
                        </span>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={form.hppBesar}
                          onChange={(e) =>
                            updateHppBesar(Math.max(0, parseFloat(e.target.value) || 0))
                          }
                          aria-label={`HPP per ${form.satuanBesar || 'Box'}`}
                          className="w-full pl-7 pr-2 py-1 border border-amber-200 rounded-md font-mono font-black text-amber-900 text-sm bg-amber-50/30 focus:bg-white outline-none"
                          placeholder="0"
                        />
                      </div>
                      <span className="text-[9px] text-slate-400 block font-mono mt-1">
                        = Rp {Number(form.hnaBesar).toLocaleString('id-ID')} + 11%
                      </span>
                    </div>

                    <div className="p-2 bg-white rounded-lg border border-amber-300 ring-1 ring-amber-300 focus-within:ring-2 focus-within:ring-amber-500">
                      <span className="text-[10px] text-amber-800 font-bold block mb-1">
                        HPP / {form.satuanKecil || 'Strip'}
                      </span>
                      <div className="relative">
                        <span className="absolute left-2 top-1/2 -translate-y-1/2 font-bold text-amber-600 text-[11px]">
                          Rp
                        </span>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={form.hppKecil}
                          onChange={(e) =>
                            updateHppKecil(Math.max(0, parseFloat(e.target.value) || 0))
                          }
                          aria-label={`HPP per ${form.satuanKecil || 'Strip'}`}
                          className="w-full pl-7 pr-2 py-1 border border-amber-200 rounded-md font-mono font-black text-amber-900 text-sm bg-amber-50/30 focus:bg-white outline-none"
                          placeholder="0"
                        />
                      </div>
                      <span className="text-[9px] text-slate-400 block font-mono mt-1">
                        = HPP {form.satuanBesar || 'Box'} ÷ {form.rasioKonversi}
                      </span>
                    </div>
                  </div>

                  <div className="text-[10px] text-amber-800 flex items-center justify-between pt-0.5 font-medium tabular-nums">
                    <span>
                      PPN 11%: Rp{' '}
                      {Math.max(0, Math.round(hppBesar - hna)).toLocaleString('id-ID')}
                    </span>
                    <span className="font-bold text-amber-900">HNA ↔ HPP Dua Arah</span>
                  </div>
                </div>
              </div>

              {/* Kolom 3: Harga Jual */}
              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <label className="font-bold text-slate-800 text-xs flex items-center gap-1.5">
                    <span className="w-5 h-5 rounded-full bg-sky-600 text-white inline-flex items-center justify-center text-[10px] font-black shrink-0">
                      3
                    </span>
                    <span>Harga Jual Bertingkat (% Markup &amp; Nominal Jual)</span>
                  </label>
                  <span className="text-[10px] text-slate-500 italic">
                    * % Markup &amp; Harga Jual saling menghitung otomatis
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {/* 1. Jual Reguler (OTC) */}
                  <div className="p-3 bg-white border-2 border-sky-200 rounded-xl space-y-2 shadow-xs">
                    <div className="flex items-center justify-between border-b border-sky-100 pb-1.5">
                      <span className="text-xs font-black text-sky-900">1. Jual Reguler (OTC)</span>
                      <span className="text-[9px] font-bold bg-sky-100 text-sky-800 px-2 py-0.5 rounded-full">
                        Umum
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          % Markup
                        </label>
                        <div className="relative">
                          <input
                            type="number"
                            step="0.1"
                            value={form.markupReguler}
                            onChange={(e) =>
                              handleMarkupChange('reguler', parseFloat(e.target.value) || 0)
                            }
                            className="w-full pl-2 pr-6 py-1.5 border rounded-lg font-mono font-bold text-xs bg-slate-50 focus:bg-white focus:ring-1 focus:ring-sky-500 outline-none text-slate-800"
                          />
                          <span className="absolute right-2 top-1.5 text-[10px] font-bold text-slate-400">
                            %
                          </span>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          Harga Jual (Rp)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={form.sellPriceReguler}
                          onChange={(e) =>
                            handlePriceChange('reguler', parseInt(e.target.value, 10) || 0)
                          }
                          className="w-full px-2 py-1.5 border rounded-lg font-mono font-black text-xs bg-white text-sky-900 focus:ring-1 focus:ring-sky-500 outline-none"
                        />
                      </div>
                    </div>

                    <div className="p-1.5 bg-slate-50 rounded-lg flex items-center justify-between text-[10px] tabular-nums">
                      <span className="text-slate-500 font-medium">
                        Margin/{form.satuanKecil || 'Satuan'}:
                      </span>
                      <span className="font-mono font-bold text-emerald-700">
                        +Rp{' '}
                        {Math.max(
                          0,
                          (Number(form.sellPriceReguler) || 0) - hppKecil
                        ).toLocaleString('id-ID')}
                      </span>
                    </div>
                  </div>

                  {/* 2. Jual Pasien Klinik */}
                  <div className="p-3 bg-white border-2 border-indigo-200 rounded-xl space-y-2 shadow-xs">
                    <div className="flex items-center justify-between border-b border-indigo-100 pb-1.5">
                      <span className="text-xs font-black text-indigo-900">
                        2. Jual Pasien Klinik
                      </span>
                      <span className="text-[9px] font-bold bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded-full">
                        Klinik
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          % Markup
                        </label>
                        <div className="relative">
                          <input
                            type="number"
                            step="0.1"
                            value={form.markupKlinik}
                            onChange={(e) =>
                              handleMarkupChange('klinik', parseFloat(e.target.value) || 0)
                            }
                            className="w-full pl-2 pr-6 py-1.5 border rounded-lg font-mono font-bold text-xs bg-slate-50 focus:bg-white focus:ring-1 focus:ring-indigo-500 outline-none text-slate-800"
                          />
                          <span className="absolute right-2 top-1.5 text-[10px] font-bold text-slate-400">
                            %
                          </span>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          Harga Jual (Rp)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={form.sellPriceKlinik}
                          onChange={(e) =>
                            handlePriceChange('klinik', parseInt(e.target.value, 10) || 0)
                          }
                          className="w-full px-2 py-1.5 border rounded-lg font-mono font-black text-xs bg-white text-indigo-900 focus:ring-1 focus:ring-indigo-500 outline-none"
                        />
                      </div>
                    </div>

                    <div className="p-1.5 bg-slate-50 rounded-lg flex items-center justify-between text-[10px] tabular-nums">
                      <span className="text-slate-500 font-medium">
                        Margin/{form.satuanKecil || 'Satuan'}:
                      </span>
                      <span className="font-mono font-bold text-emerald-700">
                        +Rp{' '}
                        {Math.max(
                          0,
                          (Number(form.sellPriceKlinik) || 0) - hppKecil
                        ).toLocaleString('id-ID')}
                      </span>
                    </div>
                  </div>

                  {/* 3. Jual Khusus Mitra (Satuan Lebih Kecil Fleksibel & Satuan Besar Independen) */}
                  <div className="p-3 bg-white border-2 border-emerald-200 rounded-xl space-y-2.5 shadow-xs">
                    <div className="flex items-center justify-between border-b border-emerald-100 pb-1.5">
                      <span className="text-xs font-black text-emerald-900">
                        3. Jual Khusus Mitra
                      </span>
                      <span className="text-[9px] font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                        Mitra • Independen
                      </span>
                    </div>

                    {/* A. Satuan Lebih Kecil (Fleksibel Pilih Satuan) */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-[10px] font-extrabold text-emerald-800 uppercase tracking-wide shrink-0">
                          Satuan Kecil
                        </span>
                        <select
                          value={activeMitraSmallOption?.unit || form.satuanKecil || ''}
                          onChange={(e) => handleMitraSmallUnitChange(e.target.value)}
                          className="max-w-[155px] px-1.5 py-0.5 text-[10px] font-bold text-emerald-900 bg-emerald-50 border border-emerald-300 rounded-md focus:ring-1 focus:ring-emerald-500 outline-none cursor-pointer"
                          title="Pilih satuan lebih kecil untuk penetapan harga khusus Mitra (mendukung satuan bertingkat)"
                        >
                          {mitraSmallUnitOptions.map((opt) => (
                            <option key={opt.unit} value={opt.unit}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 mb-1">
                            % Markup ({activeMitraSmallOption?.unit || form.satuanKecil || 'Kecil'})
                          </label>
                          <div className="relative">
                            <input
                              type="number"
                              step="0.1"
                              value={form.markupMitra}
                              onChange={(e) =>
                                handleMarkupChange('mitra', parseFloat(e.target.value) || 0)
                              }
                              className="w-full pl-2 pr-6 py-1.5 border rounded-lg font-mono font-bold text-xs bg-slate-50 focus:bg-white focus:ring-1 focus:ring-emerald-500 outline-none text-slate-800"
                            />
                            <span className="absolute right-2 top-1.5 text-[10px] font-bold text-slate-400">
                              %
                            </span>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 mb-1">
                            Harga/{activeMitraSmallOption?.unit || form.satuanKecil || 'Kecil'} (Rp)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={form.sellPriceMitra}
                            onChange={(e) =>
                              handlePriceChange('mitra', parseInt(e.target.value, 10) || 0)
                            }
                            className="w-full px-2 py-1.5 border rounded-lg font-mono font-black text-xs bg-white text-emerald-900 focus:ring-1 focus:ring-emerald-500 outline-none"
                          />
                        </div>
                      </div>

                      <div className="p-1.5 bg-slate-50 rounded-lg space-y-0.5 text-[10px] tabular-nums">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500 font-medium">
                            Margin/{activeMitraSmallOption?.unit || form.satuanKecil || 'Satuan'}:
                          </span>
                          <span className="font-mono font-bold text-emerald-700">
                            +Rp{' '}
                            {Math.max(
                              0,
                              (Number(form.sellPriceMitra) || 0) - hppMitraSmallUnit
                            ).toLocaleString('id-ID')}
                          </span>
                        </div>
                        {mitraSmallUnitFactor > 1 && (
                          <div className="flex items-center justify-between text-[9px] text-slate-500">
                            <span>
                              HPP/{activeMitraSmallOption?.unit}: Rp{' '}
                              {hppMitraSmallUnit.toLocaleString('id-ID')}
                            </span>
                            <span className="font-mono">
                              ≈ Rp{' '}
                              {Math.round(
                                (Number(form.sellPriceMitra) || 0) / mitraSmallUnitFactor
                              ).toLocaleString('id-ID')}
                              /{form.satuanKecil || 'Tab'}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* B. Satuan Besar (Independen) */}
                    <div className="pt-2 border-t border-emerald-100 space-y-1.5">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[10px] font-extrabold text-teal-800 uppercase tracking-wide">
                          Satuan Besar ({form.satuanBesar || 'Box'})
                        </span>
                        <span className="text-[9px] font-semibold text-teal-700 bg-teal-50 border border-teal-200 px-1.5 py-0.5 rounded">
                          Terpisah
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 mb-1">
                            % Markup Besar
                          </label>
                          <div className="relative">
                            <input
                              type="number"
                              step="0.1"
                              value={form.markupMitraBesar}
                              onChange={(e) =>
                                handleMitraBesarMarkupChange(parseFloat(e.target.value) || 0)
                              }
                              className="w-full pl-2 pr-6 py-1.5 border rounded-lg font-mono font-bold text-xs bg-slate-50 focus:bg-white focus:ring-1 focus:ring-teal-500 outline-none text-slate-800"
                            />
                            <span className="absolute right-2 top-1.5 text-[10px] font-bold text-slate-400">
                              %
                            </span>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 mb-1">
                            Harga Besar (Rp)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={form.sellPriceMitraBesar}
                            onChange={(e) =>
                              handleMitraBesarPriceChange(parseInt(e.target.value, 10) || 0)
                            }
                            className="w-full px-2 py-1.5 border border-teal-300 rounded-lg font-mono font-black text-xs bg-teal-50/40 focus:bg-white text-teal-900 focus:ring-1 focus:ring-teal-500 outline-none"
                          />
                        </div>
                      </div>

                      <div className="p-1.5 bg-slate-50 rounded-lg flex items-center justify-between text-[10px] tabular-nums">
                        <span className="text-slate-500 font-medium">
                          Margin/{form.satuanBesar || 'Box'}:
                        </span>
                        <span className="font-mono font-bold text-teal-700">
                          +Rp{' '}
                          {Math.max(
                            0,
                            (Number(form.sellPriceMitraBesar) || 0) - hppBesar
                          ).toLocaleString('id-ID')}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Batch & FEFO Stock: Stok Awal (Rekap Opname) vs Stok Saat Ini (Real-Time Sistem) */}
            <div className="p-3.5 sm:p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-black text-slate-800 text-[11px] uppercase tracking-wider block">
                    Informasi Stok Awal, Stok Saat Ini &amp; Multi-Batch FEFO
                  </span>
                  <span className="text-[10px] text-slate-500">
                    Stok Awal adalah rekap opname jenis &quot;Stok Awal&quot; (bukan stok sistem, tidak berubah oleh penjualan/pembelian). Stok Saat Ini adalah stok sistem real-time.
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border bg-indigo-50 border-indigo-200 text-indigo-800 text-[10px] font-bold"
                    title="Kolom Stok Awal otomatis terisi & terupdate hanya dari transaksi Stok Opname jenis Stok Awal"
                  >
                    <Lock className="w-3 h-3 shrink-0" />
                    <span>Stok Awal: Rekap Opname</span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        batches: [
                          ...prev.batches,
                          {
                            id: `B-${Date.now().toString().slice(-5)}-${prev.batches.length + 1}`,
                            batchNo: '',
                            expDate: '',
                            stock: 0
                          }
                        ]
                      }))
                    }
                    className="px-3 py-1.5 bg-sky-100 hover:bg-sky-200 text-sky-800 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah Batch / ED</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {form.batches.map((b, bIdx) => (
                  <div
                    key={b.id || bIdx}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-start bg-white p-2.5 rounded-xl border border-slate-200"
                  >
                    <div className="sm:col-span-4">
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        Nomor Batch {form.batches.length > 1 ? `#${bIdx + 1}` : ''}
                      </label>
                      <input
                        type="text"
                        value={b.batchNo}
                        onChange={(e) => {
                          const val = e.target.value;
                          setForm((prev) => {
                            const nextBatches = prev.batches.map((item, idx) =>
                              idx === bIdx ? { ...item, batchNo: val } : item
                            );
                            const resolved = resolvePrimaryBatchAndStock(
                              nextBatches,
                              val,
                              prev.expDate,
                              false
                            );
                            return {
                              ...prev,
                              batches: nextBatches,
                              batchNo: resolved.batchNo,
                              expDate: resolved.expDate
                            };
                          });
                        }}
                        placeholder="No. Batch"
                        className="w-full p-2 border rounded-xl font-mono font-bold bg-white text-xs"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        Expired Date
                      </label>
                      <input
                        type="date"
                        value={b.expDate}
                        onChange={(e) => {
                          const val = e.target.value;
                          setForm((prev) => {
                            const nextBatches = prev.batches.map((item, idx) =>
                              idx === bIdx ? { ...item, expDate: val } : item
                            );
                            const resolved = resolvePrimaryBatchAndStock(
                              nextBatches,
                              prev.batchNo,
                              val,
                              false
                            );
                            return {
                              ...prev,
                              batches: nextBatches,
                              batchNo: resolved.batchNo,
                              expDate: resolved.expDate
                            };
                          });
                        }}
                        className="w-full p-2 border rounded-xl font-mono font-bold bg-white text-xs"
                      />
                    </div>
                    <div className={form.batches.length > 1 ? 'sm:col-span-3' : 'sm:col-span-4'}>
                      <label className="flex items-center justify-between gap-1 text-[10px] font-bold text-slate-600 mb-1">
                        <span>Stok Awal ({form.satuanKecil || 'Unit'})</span>
                        <span className="text-[9px] font-extrabold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.2 rounded">
                          Opname
                        </span>
                      </label>
                      <input
                        type="number"
                        min={0}
                        readOnly
                        value={0}
                        title="Stok Awal hanya diperbarui oleh transaksi Stok Opname jenis Stok Awal (bukan stok sistem)"
                        className="w-full p-2 border rounded-xl font-mono font-bold text-xs bg-indigo-50/60 text-indigo-950 border-indigo-200 cursor-default tabular-nums"
                      />
                      <p className="mt-1 text-[10px] leading-snug text-slate-500">
                        Update terakhir: Belum ada opname jenis Stok Awal
                      </p>
                    </div>
                    {form.batches.length > 1 && (
                      <div className="sm:col-span-1 flex justify-end pt-5">
                        <button
                          type="button"
                          onClick={() => {
                            setForm((prev) => {
                              const nextBatches = prev.batches.filter((_, idx) => idx !== bIdx);
                              const resolved = resolvePrimaryBatchAndStock(
                                nextBatches,
                                prev.batchNo,
                                prev.expDate,
                                false
                              );
                              return {
                                ...prev,
                                batches: nextBatches,
                                batchNo: resolved.batchNo,
                                expDate: resolved.expDate
                              };
                            });
                          }}
                          className="p-2 text-rose-500 hover:bg-rose-50 rounded-lg cursor-pointer"
                          title="Hapus Batch ini"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="flex items-center justify-between gap-1 font-bold text-slate-700 mb-1">
                    <span>Stok Saat Ini</span>
                    <span className="text-[9px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                      Sistem Real-Time
                    </span>
                  </label>
                  <input
                    type="number"
                    readOnly
                    value={0}
                    className="w-full p-2.5 border border-emerald-200 rounded-xl font-mono font-black bg-emerald-50/70 text-emerald-950 tabular-nums cursor-default"
                  />
                  <p className="mt-1 text-[10px] leading-snug text-slate-500">
                    Stok sistem real-time — otomatis update setiap transaksi pembelian, penjualan, dan stok opname.
                  </p>
                </div>
                <div>
                  <label className="block font-bold text-slate-600 mb-1">Stok Minimum</label>
                  <input
                    type="number"
                    min={0}
                    value={form.minStock}
                    onChange={(e) =>
                      setForm({ ...form, minStock: Math.max(0, parseInt(e.target.value, 10) || 0) })
                    }
                    className="w-full p-2.5 border rounded-xl font-mono font-bold bg-white tabular-nums"
                  />
                  <p className="mt-1 text-[10px] leading-snug text-slate-500">
                    Batas pemicu Defecta — jika stok sistem menyentuh angka ini (≤ Stok Minimum), produk otomatis tercatat di tabel Defecta / Rencana Pengadaan. Berbeda dengan Buffer Stok (penyangga) yang dihitung saat rencana pengadaan.
                  </p>
                </div>
              </div>
            </div>

            {/* Status Kepemilikan Produk (Milik Sendiri vs Konsinyasi - Default: Milik Sendiri) */}
            <div className="p-3.5 rounded-2xl border border-violet-200/80 bg-violet-50/40 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="font-black text-[11px] uppercase tracking-wider text-violet-900 block">
                    Status Kepemilikan Produk
                  </span>
                  <span className="text-[10px] text-slate-500">
                    Default adalah Milik Sendiri. Pilih Konsinyasi untuk produk titipan agar terpisah dari valuasi aset &amp; defecta PBF reguler.
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {(['MILIK_SENDIRI', 'KONSINYASI'] as MedicineOwnershipType[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, ownershipType: mode }))}
                      className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition cursor-pointer ${
                        form.ownershipType === mode
                          ? mode === 'KONSINYASI'
                            ? 'bg-violet-600 text-white border-violet-600'
                            : 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {mode === 'KONSINYASI' ? 'Konsinyasi' : 'Milik Sendiri'}
                    </button>
                  ))}
                </div>
              </div>

              {form.ownershipType === 'KONSINYASI' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                  <div>
                    <label className="block font-bold text-violet-900 mb-1">
                      Nama Penitip / Mitra *
                    </label>
                    <ConsignorSearchInput
                      value={form.consignorName}
                      selectedId={form.consignorId}
                      selectedType={form.consignorType}
                      suppliers={suppliers}
                      mitraList={mitraList}
                      extraNames={extraConsignorNames}
                      required={form.ownershipType === 'KONSINYASI'}
                      dropdownDirection="up"
                      placeholder="Cari Supplier / PBF atau Mitra..."
                      inputClassName="!py-2"
                      onChange={(sel) =>
                        setForm((prev) => ({
                          ...prev,
                          consignorId: sel.consignorId,
                          consignorName: sel.consignorName,
                          consignorType: sel.consignorType
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-violet-900 mb-1">
                      Harga Setor / Satuan Kecil (Rp)
                    </label>
                    <input
                      type="number"
                      min={0}
                      placeholder={String(hppKecil || 0)}
                      value={form.consignmentCostPerUnit}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          consignmentCostPerUnit: Math.max(0, Number(e.target.value) || 0)
                        })
                      }
                      className="w-full p-2 border border-violet-200 rounded-xl font-mono font-bold bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-violet-900 mb-1">
                      Komisi Apotek (%) (Opsional)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      value={form.consignmentCommissionPercent}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          consignmentCommissionPercent: Math.max(
                            0,
                            Math.min(100, Number(e.target.value) || 0)
                          )
                        })
                      }
                      className="w-full p-2 border border-violet-200 rounded-xl font-mono font-bold bg-white"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="pt-3 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 border-t sticky bottom-0 bg-white py-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 py-2.5 bg-slate-200 hover:bg-slate-300 rounded-xl font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[42px] px-6 py-2.5 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white font-black rounded-xl shadow-md uppercase tracking-wider cursor-pointer"
              >
                {isSaving ? 'Menyimpan...' : 'Simpan Master Obat'}
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Form Tambah / Edit & Pengaturan Jenis Status Resep */}
      {isStatusResepModalOpen && (
        <div
          className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center z-[70] p-3 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Pengaturan Jenis Status Resep"
        >
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92vh] flex flex-col">
            <div className="px-4 sm:px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Palette className="w-4 h-4 text-sky-400 shrink-0" />
                <h3 className="font-extrabold text-xs sm:text-sm uppercase tracking-wide truncate">
                  {statusResepForm.id || statusResepForm.previousName
                    ? 'Edit Jenis Status Resep'
                    : 'Tambah Jenis Status Resep'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsStatusResepModalOpen(false)}
                aria-label="Tutup pengaturan status resep"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto custom-scrollbar text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Nama / Jenis Status Resep *
                </label>
                <input
                  type="text"
                  autoFocus
                  placeholder="Contoh: Wajib Resep Dokter, Bebas / OTC, Resep Khusus..."
                  value={statusResepForm.name}
                  onChange={(e) => {
                    setStatusResepForm({ ...statusResepForm, name: e.target.value });
                    if (statusResepFormError) setStatusResepFormError('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveStatusResepConfig();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setIsStatusResepModalOpen(false);
                    }
                  }}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-xl font-bold text-slate-900 bg-white focus:ring-2 focus:ring-sky-500 focus:border-sky-400 outline-none"
                />
                {statusResepFormError && (
                  <p className="text-[11px] font-bold text-rose-600 mt-1">{statusResepFormError}</p>
                )}
              </div>

              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                <span className="font-black text-[11px] uppercase tracking-wider text-slate-700 block">
                  Aturan Order di Ruang Reguler
                </span>
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={statusResepForm.requiresRx}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setStatusResepForm((prev) => ({
                        ...prev,
                        requiresRx: checked,
                        requiresOriginalRx: checked ? prev.requiresOriginalRx : false
                      }));
                    }}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 cursor-pointer"
                  />
                  <div>
                    <span className="font-extrabold text-slate-900 block">
                      Wajib Upload Resep (Rx)
                    </span>
                    <span className="text-[11px] text-slate-500 block">
                      Jika dicentang, pembeli di Ruang Order Reguler wajib mengunggah foto/file resep
                      sebelum checkout. Jika tidak dicentang, produk dapat diorder langsung tanpa
                      resep.
                    </span>
                  </div>
                </label>

                {statusResepForm.requiresRx && (
                  <label className="flex items-start gap-2.5 pl-6 pt-2 border-t border-slate-200/80 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={statusResepForm.requiresOriginalRx}
                      onChange={(e) =>
                        setStatusResepForm((prev) => ({
                          ...prev,
                          requiresOriginalRx: e.target.checked
                        }))
                      }
                      className="mt-0.5 w-4 h-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500 cursor-pointer"
                    />
                    <div>
                      <span className="font-bold text-slate-800 block">
                        Wajib Serahkan Resep Asli Fisik
                      </span>
                      <span className="text-[10px] text-slate-500 block">
                        Tandai khusus untuk obat yang memerlukan penyerahan resep fisik asli saat
                        pengambilan/pengiriman (mis. Narkotik / Psikotropik).
                      </span>
                    </div>
                  </label>
                )}
              </div>

              <div className="space-y-2">
                <span className="block font-bold text-slate-700">Pilihan Warna Penanda</span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {PRESCRIPTION_STATUS_COLOR_PALETTE.map((theme) => {
                    const isPicked = statusResepForm.color === theme.key;
                    return (
                      <button
                        key={theme.key}
                        type="button"
                        onClick={() =>
                          setStatusResepForm((prev) => ({ ...prev, color: theme.key }))
                        }
                        className={`px-2.5 py-2 rounded-xl border text-left flex items-center gap-2 transition cursor-pointer ${
                          isPicked
                            ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className={`w-4 h-4 rounded-full shrink-0 border border-white/60 shadow-2xs ${theme.dotClass}`}
                        />
                        <span className="font-bold text-[11px] truncate">{theme.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {(() => {
                const selectedTheme = getPrescriptionStatusColorTheme(statusResepForm.color);
                const previewName = statusResepForm.name.trim() || 'Nama Status Resep';
                return (
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-600">Pratinjau Penanda:</span>
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-black border ${selectedTheme.badgeClass}`}
                    >
                      {statusResepForm.requiresRx ? (
                        <ShieldAlert className="w-3 h-3 shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                      )}
                      <span>{previewName}</span>
                    </span>
                  </div>
                );
              })()}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsStatusResepModalOpen(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleSaveStatusResepConfig}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-extrabold shadow-xs cursor-pointer"
                >
                  Simpan &amp; Gunakan Status
                </button>
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-black text-[11px] uppercase tracking-wider text-slate-600">
                    Daftar Status Resep ({statusResepConfigs.length})
                  </span>
                  <button
                    type="button"
                    onClick={handleResetStatusResepConfigs}
                    className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                    title="Kembalikan pengaturan default"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset Default</span>
                  </button>
                </div>

                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white max-h-48 overflow-y-auto custom-scrollbar">
                  {statusResepConfigs.length === 0 ? (
                    <div className="p-3 text-center text-[11px] text-slate-400">
                      Belum ada status resep terkonfigurasi.
                    </div>
                  ) : (
                    statusResepConfigs.map((cfg) => {
                      const theme = getPrescriptionStatusColorTheme(cfg.color);
                      const isEditingThis =
                        statusResepForm.id === cfg.id ||
                        (statusResepForm.previousName &&
                          statusResepForm.previousName.toLowerCase() === cfg.name.toLowerCase());
                      return (
                        <div
                          key={cfg.id}
                          className={`px-3 py-2 flex items-center justify-between gap-2 ${
                            isEditingThis ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <span
                              className={`w-2.5 h-2.5 rounded-full shrink-0 ${theme.dotClass}`}
                            />
                            <div className="min-w-0">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-black border ${theme.badgeClass}`}
                              >
                                {cfg.requiresRx ? (
                                  <ShieldAlert className="w-2.5 h-2.5 shrink-0" />
                                ) : (
                                  <CheckCircle2 className="w-2.5 h-2.5 shrink-0" />
                                )}
                                <span className="truncate">{cfg.name}</span>
                              </span>
                              <span className="block text-[10px] text-slate-500 mt-0.5">
                                {cfg.requiresRx
                                  ? cfg.requiresOriginalRx
                                    ? 'Wajib Upload Rx + Resep Asli Fisik'
                                    : 'Wajib Upload Foto/File Resep (Rx)'
                                  : 'Order Langsung Tanpa Upload Resep'}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => openEditStatusResepModal(cfg)}
                              title={`Edit ${cfg.name}`}
                              aria-label={`Edit ${cfg.name}`}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-sky-700 hover:bg-sky-50 cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteStatusResepOption(cfg.id)}
                              title={`Hapus ${cfg.name}`}
                              aria-label={`Hapus ${cfg.name}`}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {isScannerOpen && (
        <Suspense fallback={null}>
          <CameraBarcodeScannerModal
            isOpen={true}
            onClose={() => setIsScannerOpen(false)}
            title="Scan Barcode Kemasan Obat"
            subtitle="Arahkan kamera ke barcode kemasan pabrik untuk mengisinya ke form obat."
            scanMode="barcode"
            onScanSuccess={(decoded) => {
              setForm((prev) => ({ ...prev, barcode: decoded }));
            }}
          />
        </Suspense>
      )}
    </>
  );
};
