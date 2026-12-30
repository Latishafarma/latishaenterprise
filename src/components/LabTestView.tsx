import React, { useState, useMemo, useEffect } from 'react';
import { demoSetItem } from '../utils/demoSandbox';
import {
  FlaskConical,
  Plus,
  Search,
  Printer,
  Edit2,
  Trash2,
  FileText,
  CheckCircle2,
  AlertTriangle,
  User,
  Calendar,
  Clock,
  X,
  Save,
  Sparkles,
  Activity,
  Database,
  RefreshCw,
  Code,
  AlertCircle,
  Copy,
  Check,
  ChevronDown,
  Package,
  PackageCheck,
  ArrowRightLeft
} from 'lucide-react';
import {
  LabTestRecord,
  LabTestItem,
  LabBhpItem,
  Patient,
  Doctor,
  PharmacyProfile,
  DPJProfile,
  Staff,
  Medicine,
  StockMutation,
  Transaction,
  isClinicalSupportRole
} from '../types';
import {
  CLINICAL_STANDARDS,
  ClinicalStandard,
  findClinicalStandard,
  evaluateLabResultStatus,
  getGenderAdjustedTemplates,
  evaluateBloodPressureDiagnosis,
  buildLabDiagnosticConclusion
} from '../utils/labStandards';
import {
  useFacilityProfiles,
  formatPharmacyAddress
} from '../utils/facilityProfileHelper';
import { openPrintWindow } from '../utils/printHelper';
import { MedicineCategorySymbol } from './MedicineCategorySymbol';
import {
  getMedicineUnitOptions,
  resolveMedicineUnitFactor
} from '../utils/unitConversionHelper';
import { isAlkesOrBmhpMedicine } from './AlkesBmhpInputModal';
import {
  SUPABASE_LAB_TEST_SQL_SCHEMA,
  DEFAULT_LAB_TEST_TABLE,
  getSupabaseConfig,
  setSupabaseConfig,
  fetchPatientsPaginatedFromSupabase,
  deduplicatePatients
} from '../utils/supabaseClient';
import { useIsOwnerAdmin } from '../utils/roleAccess';
import { isDemoMode } from '../utils/demoSandbox';
import { resolveExaminerCredentials } from '../utils/examinerHelper';
import {
  computeLabStockSyncStatus,
  LabStockSyncStatus
} from '../utils/labStockSyncHelper';

interface LabTestViewProps {
  labRecords: LabTestRecord[];
  patients: Patient[];
  doctors: Doctor[];
  staffList?: Staff[];
  medicines?: Medicine[];
  stockMutations?: StockMutation[];
  transactions?: Transaction[];
  pharmacyProfile?: PharmacyProfile;
  dpjProfile?: DPJProfile;
  onAddLabRecord: (record: LabTestRecord) => void;
  onUpdateLabRecord: (
    record: LabTestRecord
  ) => { autoSyncedMutations?: number; autoSyncedSummary?: string[] } | void;
  onDeleteLabRecord: (
    id: string
  ) =>
    | Promise<{
        success?: boolean;
        needsTableSetup?: boolean;
        isDemo?: boolean;
        error?: string;
      } | void>
    | void;
  onSyncLabFollowUpStock?: (records: LabTestRecord[]) => Promise<{
    success: boolean;
    syncedDocCount: number;
    totalMutationsCreated: number;
    summaryLines: string[];
    isDemo?: boolean;
    error?: string;
  }>;
  onSyncSupabase?: () => Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }>;
  needsTableSetup?: boolean;
  isDemoSandbox?: boolean;
}

export const LabTestView: React.FC<LabTestViewProps> = ({
  labRecords,
  patients,
  doctors,
  staffList = [],
  medicines = [],
  stockMutations = [],
  transactions = [],
  pharmacyProfile: propPharmacyProfile,
  dpjProfile: propDpjProfile,
  onAddLabRecord,
  onUpdateLabRecord,
  onDeleteLabRecord,
  onSyncLabFollowUpStock,
  onSyncSupabase,
  needsTableSetup = false,
  isDemoSandbox = false
}) => {
  const {
    pharmacyProfile: savedPharm,
    apjProfile,
    dpjProfile: savedDpj
  } = useFacilityProfiles();
  const pharmacyProfile = propPharmacyProfile || savedPharm;
  const dpjProfile = propDpjProfile || savedDpj;
  const pharmacyFullAddress = formatPharmacyAddress(pharmacyProfile);
  const allowZeroOrNegativeStock = Boolean(pharmacyProfile.allowPosZeroOrNegativeStock);

  // Search & Filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ABNORMAL' | 'NORMAL'>('ALL');
  
  // Modal states
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<LabTestRecord | null>(null);
  const [printRecord, setPrintRecord] = useState<LabTestRecord | null>(null);
  const [recordToDelete, setRecordToDelete] = useState<LabTestRecord | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Supabase sync & schema modal states
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncToast, setSyncToast] = useState<{
    type: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);
  const isOwnerAdmin = useIsOwnerAdmin();
  const [showSchemaModal, setShowSchemaModal] = useState(false);
  const [copiedSchema, setCopiedSchema] = useState(false);
  const [labTableInput, setLabTableInput] = useState(
    () => getSupabaseConfig().labTestTable || DEFAULT_LAB_TEST_TABLE
  );
  const [isSyncingFollowUpStock, setIsSyncingFollowUpStock] = useState(false);
  const [confirmFollowUpRecord, setConfirmFollowUpRecord] = useState<{
    record: LabTestRecord;
    syncInfo: LabStockSyncStatus;
  } | null>(null);

  const handleRunSupabaseSync = async () => {
    if (!onSyncSupabase) return;
    setIsSyncing(true);
    setSyncToast(null);
    try {
      const res = await onSyncSupabase();
      if (res.isDemo) {
        setSyncToast({
          type: 'warning',
          message:
            'Mode Demo / Sandbox aktif. Sinkronisasi ke Supabase produksi dinonaktifkan otomatis untuk isolasi data demo.'
        });
      } else if (res.success) {
        setSyncToast({
          type: 'success',
          message: `Sinkronisasi 2-arah berhasil! Total ${res.count ?? labRecords.length} dokumen Pemeriksaan & Cek Lab tersinkron dengan Supabase.`
        });
      } else if (res.needsTableSetup) {
        setSyncToast({
          type: 'warning',
          message: `Tabel "${labTableInput || DEFAULT_LAB_TEST_TABLE}" belum dibuat di Supabase. Salin skrip SQL pada modal Skema SQL.`
        });
      } else {
        setSyncToast({
          type: 'error',
          message: res.error || 'Gagal menyinkronkan data Pemeriksaan & Cek Lab ke Supabase.'
        });
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSaveTableName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isDemoSandbox) {
      setSyncToast({
        type: 'warning',
        message: 'Konfigurasi Supabase tidak dapat diubah saat Mode Demo Sandbox aktif.'
      });
      return;
    }
    const cleaned = labTableInput.trim() || DEFAULT_LAB_TEST_TABLE;
    setLabTableInput(cleaned);
    setSupabaseConfig({ labTestTable: cleaned });
    await handleRunSupabaseSync();
  };

  const handleCopySchema = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_LAB_TEST_SQL_SCHEMA);
      setCopiedSchema(true);
      setTimeout(() => setCopiedSchema(false), 2500);
    } catch {
      setSyncToast({
        type: 'warning',
        message: 'Gagal menyalin otomatis. Silakan blok dan salin teks SQL secara manual.'
      });
    }
  };

  const activeStaffOptions = useMemo(() => {
    return staffList.filter((s) => s.status !== 'Non-Aktif');
  }, [staffList]);

  const defaultAnalyst = useMemo(() => {
    const nurseOrAnalyst = activeStaffOptions.find(
      (s) => isClinicalSupportRole(s.role) || s.role === 'Apoteker'
    );
    return nurseOrAnalyst?.name || activeStaffOptions[0]?.name || 'Analis Latisha Farma';
  }, [activeStaffOptions]);

  // Form input state
  const [selectedRmId, setSelectedRmId] = useState('');
  const [customPatientName, setCustomPatientName] = useState('');
  const [customPatientNik, setCustomPatientNik] = useState('');
  const [customPatientAge, setCustomPatientAge] = useState<string>('');
  const [customPatientGender, setCustomPatientGender] = useState<'Laki-laki' | 'Perempuan'>('Laki-laki');
  const [bloodPressure, setBloodPressure] = useState('');
  const [examDate, setExamDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [examTime, setExamTime] = useState(() => new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }));
  const [doctorName, setDoctorName] = useState('');
  const [analystName, setAnalystName] = useState('');
  const [clinicalDiagnosis, setClinicalDiagnosis] = useState('');
  const [conclusion, setConclusion] = useState('');
  const [isConclusionManual, setIsConclusionManual] = useState(false);
  const [cost, setCost] = useState<number>(0);

  const bpDiagnosisPreview = useMemo(
    () => evaluateBloodPressureDiagnosis(bloodPressure),
    [bloodPressure]
  );

  // Manual input mode & Autocomplete state for patient name
  const [isManualPatientInput, setIsManualPatientInput] = useState(false);
  const [showPatientAutocomplete, setShowPatientAutocomplete] = useState(false);

  // Search/Filter registered patient inside Lab Document Form Modal
  const [patientSearchQuery, setPatientSearchQuery] = useState('');
  const [remoteLabPatients, setRemoteLabPatients] = useState<Patient[]>([]);

  useEffect(() => {
    const clean = patientSearchQuery.trim();
    if (isManualPatientInput || clean.length < 2 || isDemoMode()) {
      setRemoteLabPatients([]);
      return;
    }
    const cfg = getSupabaseConfig();
    if (!cfg.url || !cfg.key) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      fetchPatientsPaginatedFromSupabase({
        page: 1,
        pageSize: 20,
        searchQuery: clean
      }).then((res) => {
        if (!cancelled && res.data) {
          setRemoteLabPatients(res.data);
        }
      });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [patientSearchQuery, isManualPatientInput]);

  const filteredRegisteredPatients = useMemo(() => {
    const q = patientSearchQuery.toLowerCase().trim();
    if (!q) return patients.slice(0, 25);
    const localMatches: Patient[] = [];
    for (const p of patients) {
      if (
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (p.noRm || '').toLowerCase().includes(q) ||
        (p.nik && p.nik.includes(q))
      ) {
        localMatches.push(p);
        if (localMatches.length >= 25 && remoteLabPatients.length === 0) break;
      }
    }
    if (remoteLabPatients.length === 0) {
      return localMatches.slice(0, 25);
    }
    return deduplicatePatients([...remoteLabPatients, ...localMatches]).slice(0, 25);
  }, [patients, remoteLabPatients, patientSearchQuery]);

  // Multi-parameter list in form
  const [testItems, setTestItems] = useState<LabTestItem[]>([
    {
      id: `ITEM-1`,
      parameter: 'Gula Darah Sewaktu (GDS)',
      result: '110',
      unit: 'mg/dL',
      referenceRange: '70 - 200',
      status: 'Normal',
      notes: '',
      price: 20000,
      productId: '',
      productName: '',
      productQty: 1,
      productUnit: '',
      productUnitPrice: 0
    }
  ]);

  // Optional BHP / Bahan Habis Pakai list in form (100% in-memory search — hemat kuota Supabase)
  const [bhpItems, setBhpItems] = useState<LabBhpItem[]>([]);
  const [onlyAlkesBhpFilter, setOnlyAlkesBhpFilter] = useState(true);

  // Anchored searchable dropdown states for Rincian Parameter & Input BHP
  const [activeParamDropdown, setActiveParamDropdown] = useState<{
    rowId: string;
    top: number;
    left: number;
    width: number;
    openUp: boolean;
  } | null>(null);

  const [activeProductDropdown, setActiveProductDropdown] = useState<{
    rowId: string;
    top: number;
    left: number;
    width: number;
    openUp: boolean;
    query: string;
  } | null>(null);

  const [activeBhpDropdown, setActiveBhpDropdown] = useState<{
    rowId: string;
    top: number;
    left: number;
    width: number;
    openUp: boolean;
    query: string;
  } | null>(null);

  const [activeAnalystDropdown, setActiveAnalystDropdown] = useState<{
    top: number;
    left: number;
    width: number;
    openUp: boolean;
    showAll: boolean;
  } | null>(null);

  useEffect(() => {
    if (!isFormModalOpen) {
      setActiveParamDropdown(null);
      setActiveProductDropdown(null);
      setActiveBhpDropdown(null);
      setActiveAnalystDropdown(null);
    }
  }, [isFormModalOpen]);

  const computeDropdownRect = (el: HTMLElement, minWidth: number) => {
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < 240 && rect.top > 240;
    const width = Math.max(rect.width, minWidth);
    const maxLeft = Math.max(8, window.innerWidth - width - 12);
    return {
      top: openUp ? rect.top - 4 : rect.bottom + 4,
      left: Math.min(rect.left, maxLeft),
      width,
      openUp
    };
  };

  const filteredClinicalParams = useMemo(() => {
    if (!activeParamDropdown) return CLINICAL_STANDARDS;
    const activeRow = testItems.find((i) => i.id === activeParamDropdown.rowId);
    const q = (activeRow?.parameter || '').toLowerCase().trim();
    if (!q) return CLINICAL_STANDARDS;
    return CLINICAL_STANDARDS.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.aliases.some((a) => a.toLowerCase().includes(q))
    );
  }, [activeParamDropdown, testItems]);

  const filteredLabProducts = useMemo(() => {
    if (!activeProductDropdown) return [];
    const q = activeProductDropdown.query.toLowerCase().trim();
    if (!q) return medicines.slice(0, 30);
    return medicines
      .filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          (m.barcode || '').toLowerCase().includes(q) ||
          (m.category || '').toLowerCase().includes(q) ||
          (m.kelas || '').toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [activeProductDropdown, medicines]);

  // Master Alkes/BHP dari memori lokal — 0 request Supabase
  const alkesBhpCatalog = useMemo(
    () => (medicines || []).filter((m) => isAlkesOrBmhpMedicine(m)),
    [medicines]
  );

  const filteredBhpProducts = useMemo(() => {
    if (!activeBhpDropdown) return [];
    const pool =
      onlyAlkesBhpFilter && alkesBhpCatalog.length > 0 ? alkesBhpCatalog : medicines;
    const q = activeBhpDropdown.query.toLowerCase().trim();
    if (!q) return pool.slice(0, 30);
    return pool
      .filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          (m.barcode || '').toLowerCase().includes(q) ||
          (m.category || '').toLowerCase().includes(q) ||
          (m.kelas || '').toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [activeBhpDropdown, onlyAlkesBhpFilter, alkesBhpCatalog, medicines]);

  const filteredAnalystOptions = useMemo(() => {
    if (!activeAnalystDropdown) return [];
    if (activeAnalystDropdown.showAll) return activeStaffOptions;
    const q = analystName.toLowerCase().trim();
    if (!q) return activeStaffOptions;
    return activeStaffOptions.filter(
      (st) =>
        st.name.toLowerCase().includes(q) ||
        (st.role || '').toLowerCase().includes(q)
    );
  }, [activeAnalystDropdown, activeStaffOptions, analystName]);

  // Sinkronkan kolom Kesimpulan & Catatan Hasil Laborat otomatis dari Interpretasi parameter & Tekanan Darah
  const syncAutoConclusion = (
    nextItems: LabTestItem[],
    nextBp: string,
    nextGender: 'Laki-laki' | 'Perempuan',
    force = false
  ) => {
    if (!force && isConclusionManual) return;
    const autoText = buildLabDiagnosticConclusion(nextItems, nextBp, nextGender);
    setConclusion(autoText);
    if (force) {
      setIsConclusionManual(false);
    }
  };

  // Handle perubahan input Tekanan Darah pada 1. Informasi Pasien & Pemeriksa
  const handleBloodPressureChange = (val: string) => {
    setBloodPressure(val);
    syncAutoConclusion(testItems, val, customPatientGender);
  };

  // Synchronize test items reference ranges and evaluate status whenever gender changes
  const updateTestItemsForGender = (gender: 'Laki-laki' | 'Perempuan', currentItems?: LabTestItem[]) => {
    const targetItems = currentItems || testItems;
    const updated = targetItems.map((item) => {
      const std = findClinicalStandard(item.parameter);
      if (std) {
        const newRange = gender === 'Perempuan' ? std.rangeFemale : std.rangeMale;
        const newStatus = evaluateLabResultStatus(item.parameter, item.result, gender, newRange);
        return {
          ...item,
          referenceRange: newRange,
          unit: std.unit,
          status: newStatus
        };
      }
      // If not in clinical standards, re-evaluate with existing range
      const newStatus = evaluateLabResultStatus(item.parameter, item.result, gender, item.referenceRange);
      return {
        ...item,
        status: newStatus
      };
    });
    setTestItems(updated);
    syncAutoConclusion(updated, bloodPressure, gender);
  };

  // Handle explicit gender change in the form
  const handleGenderChange = (newGender: 'Laki-laki' | 'Perempuan') => {
    setCustomPatientGender(newGender);
    updateTestItemsForGender(newGender);
  };

  // Open Create Form Modal (Bersihkan semua kolom kecuali tanggal dan jam)
  const handleOpenCreateModal = () => {
    setFormError(null);
    setEditingRecord(null);
    setPatientSearchQuery('');
    setSelectedRmId('');
    setCustomPatientName('');
    setCustomPatientNik('');
    setCustomPatientAge('');
    setCustomPatientGender('Laki-laki');
    setBloodPressure('');
    setIsManualPatientInput(false);
    setShowPatientAutocomplete(false);
    
    // Tanggal dan jam tetap dipertahankan
    setExamDate(new Date().toISOString().split('T')[0]);
    setExamTime(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }));
    
    setDoctorName('');
    setAnalystName(''); // Bersihkan kolom petugas/analis ketika form baru
    setClinicalDiagnosis('');
    setConclusion('');
    setIsConclusionManual(false);
    setCost(0);
    
    // Kosongkan parameter tes & BHP saat pertama kali buka form
    setTestItems([]);
    setBhpItems([]);
    setActiveParamDropdown(null);
    setActiveProductDropdown(null);
    setActiveBhpDropdown(null);
    setActiveAnalystDropdown(null);
    setIsFormModalOpen(true);
  };

  // Open Edit Form Modal
  const handleOpenEditModal = (rec: LabTestRecord) => {
    setFormError(null);
    setEditingRecord(rec);
    setPatientSearchQuery('');
    setSelectedRmId(rec.rmId);
    setCustomPatientName(rec.patientName);
    setCustomPatientNik(rec.nik || '');
    setCustomPatientAge(rec.age && rec.age > 0 ? String(rec.age) : '');
    const recGender: 'Laki-laki' | 'Perempuan' = rec.gender || 'Laki-laki';
    setCustomPatientGender(recGender);
    setBloodPressure(rec.bloodPressure || '');
    setExamDate(rec.date);
    setExamTime(rec.time);
    setDoctorName(rec.doctorName || doctors[0]?.name || activeStaffOptions[0]?.name || '');
    setAnalystName(rec.analystName);
    setClinicalDiagnosis(rec.clinicalDiagnosis || '');
    const syncedItems: LabTestItem[] =
      rec.items.length > 0
        ? rec.items.map((it) => {
            const syncedStatus =
              it.result && it.result.trim() !== ''
                ? evaluateLabResultStatus(it.parameter, it.result, recGender, it.referenceRange)
                : it.status || 'Normal';
            return {
              ...it,
              status: syncedStatus,
              productQty: it.productId
                ? Math.max(1, Number(it.productQty) || 1)
                : it.productQty !== undefined && it.productQty !== null
                ? Number(it.productQty)
                : undefined
            };
          })
        : [];
    const existingConclusion = String(rec.conclusion || '').trim();
    setConclusion(
      existingConclusion ||
        buildLabDiagnosticConclusion(syncedItems, rec.bloodPressure || '', recGender)
    );
    setIsConclusionManual(false);
    setCost(rec.cost || 0);
    setTestItems(syncedItems);
    setBhpItems(
      Array.isArray(rec.bhpItems) && rec.bhpItems.length > 0
        ? rec.bhpItems.map((b, idx) => ({
            ...b,
            id: b.id || `BHP-${idx + 1}`,
            qty: Math.max(1, Number(b.qty) || 1),
            unit: b.unit || 'Pcs',
            unitPrice: Math.max(0, Number(b.unitPrice) || 0),
            price: Math.max(0, Number(b.price) || 0),
            notes: b.notes || '',
            includedInPackage: Boolean(b.includedInPackage)
          }))
        : []
    );
    setActiveParamDropdown(null);
    setActiveProductDropdown(null);
    setActiveBhpDropdown(null);
    setActiveAnalystDropdown(null);
    setIsFormModalOpen(true);
  };

  // Handle patient dropdown change (Mengambil nama dan data dari data master pasien)
  const handlePatientSelectChange = (rmId: string) => {
    setSelectedRmId(rmId);
    const p = patients.find((item) => item.id === rmId || item.nik === rmId);
    if (p) {
      setCustomPatientName(p.name);
      setCustomPatientNik(p.nik);
      setCustomPatientAge(p.age && p.age > 0 ? String(p.age) : '');
      setCustomPatientGender(p.gender);
      updateTestItemsForGender(p.gender);
    } else {
      setCustomPatientName('');
      setCustomPatientNik('');
      setCustomPatientAge('');
    }
  };

  // Add parameter row (kosongkan satuan/rujukan sampai parameter dipilih agar 100% sinkron dengan standar/template)
  const handleAddParamRow = () => {
    setTestItems((prev) => [
      ...prev,
      {
        id: `ITEM-${Date.now()}-${prev.length + 1}`,
        parameter: '',
        result: '',
        unit: '',
        referenceRange: '',
        status: 'Normal',
        notes: '',
        price: 0,
        productId: '',
        productName: '',
        productQty: 1,
        productUnit: '',
        productUnitPrice: 0
      }
    ]);
  };

  const recalcTotalLabCost = (nextItems: LabTestItem[], nextBhp: LabBhpItem[]) => {
    const paramSum = nextItems.reduce((acc, it) => acc + (Number(it.price) || 0), 0);
    const bhpSum = nextBhp.reduce(
      (acc, b) => acc + (b.includedInPackage ? 0 : Number(b.price) || 0),
      0
    );
    setCost(paramSum + bhpSum);
  };

  // Remove parameter row and update total cost & auto conclusion
  const handleRemoveParamRow = (id: string) => {
    setTestItems((prev) => {
      const next = prev.filter((item) => item.id !== id);
      recalcTotalLabCost(next, bhpItems);
      syncAutoConclusion(next, bloodPressure, customPatientGender);
      return next;
    });
    if (activeParamDropdown?.rowId === id) setActiveParamDropdown(null);
    if (activeProductDropdown?.rowId === id) setActiveProductDropdown(null);
  };

  // Add optional BHP row
  const handleAddBhpRow = () => {
    setBhpItems((prev) => [
      ...prev,
      {
        id: `BHP-${Date.now()}-${prev.length + 1}`,
        productId: '',
        productName: '',
        qty: 1,
        unit: 'Pcs',
        unitPrice: 0,
        price: 0,
        notes: '',
        includedInPackage: false
      }
    ]);
  };

  // Remove BHP row and update total cost
  const handleRemoveBhpRow = (id: string) => {
    setBhpItems((prev) => {
      const next = prev.filter((item) => item.id !== id);
      recalcTotalLabCost(testItems, next);
      return next;
    });
    if (activeBhpDropdown?.rowId === id) setActiveBhpDropdown(null);
  };

  // Pilih atau hapus produk BHP dari Master Data (in-memory — 0 query Supabase)
  const handleSelectBhpProductForRow = (rowId: string, med: Medicine | null) => {
    if (med && !allowZeroOrNegativeStock) {
      const liveMed = medicines.find((m) => m.id === med.id) || med;
      const avail = Number(liveMed.stock) || 0;
      const unitLabel = liveMed.satuanKecil || liveMed.unit || 'Pcs';
      if (avail <= 0) {
        setFormError(
          `Produk BHP "${liveMed.name}" diblokir: stok saat ini ${avail} ${unitLabel}. Pengaturan Transaksi Stok 0 / Minus sedang OFF.`
        );
        return;
      }
    }
    setFormError(null);
    setBhpItems((prev) => {
      const next = prev.map((item) => {
        if (item.id !== rowId) return item;
        if (!med) {
          return {
            ...item,
            productId: '',
            productName: '',
            qty: 1,
            unit: 'Pcs',
            unitPrice: 0,
            price: 0
          };
        }
        const currentQty = Number(item.qty);
        const qty = Number.isFinite(currentQty) && currentQty >= 1 ? Math.floor(currentQty) : 1;
        const unitLabel = med.satuanKecil || med.unit || 'Pcs';
        const unitPrice = Number(med.sellPriceKlinik) || Number(med.sellPrice) || 0;
        return {
          ...item,
          productId: med.id,
          productName: med.name,
          qty,
          unit: unitLabel,
          unitPrice,
          price: unitPrice * qty
        };
      });
      recalcTotalLabCost(testItems, next);
      return next;
    });
    setActiveBhpDropdown(null);
  };

  // Update single BHP row (qty, unit, price, notes)
  const handleUpdateBhpRow = (id: string, field: keyof LabBhpItem, val: any) => {
    setBhpItems((prev) => {
      let shouldRecalc = false;
      const next = prev.map((item) => {
        if (item.id !== id) return item;
        const updated: LabBhpItem = { ...item };
        if (field === 'price') {
          const parsed = val === '' ? 0 : parseFloat(String(val)) || 0;
          updated.price = Math.max(0, parsed);
          shouldRecalc = true;
        } else if (field === 'qty') {
          const parsedQty = val === '' ? 0 : parseInt(String(val), 10);
          const safeQty = Number.isNaN(parsedQty) ? 0 : Math.max(0, parsedQty);
          updated.qty = safeQty;
          if (updated.productId) {
            const matchedMed = medicines.find((m) => m.id === updated.productId);
            const factor = matchedMed
              ? Math.max(1, resolveMedicineUnitFactor(matchedMed, updated.unit))
              : 1;
            const baseUnitPrice = matchedMed
              ? Number(matchedMed.sellPriceKlinik) || Number(matchedMed.sellPrice) || 0
              : updated.unitPrice || 0;
            const unitPrice = matchedMed ? Math.round(baseUnitPrice * factor) : baseUnitPrice;
            updated.unitPrice = unitPrice;
            updated.price = unitPrice * safeQty;
            shouldRecalc = true;
          }
        } else if (field === 'unit') {
          const nextUnit = String(val || 'Pcs');
          updated.unit = nextUnit;
          if (updated.productId) {
            const matchedMed = medicines.find((m) => m.id === updated.productId);
            if (matchedMed) {
              const factor = Math.max(1, resolveMedicineUnitFactor(matchedMed, nextUnit));
              const baseUnitPrice =
                Number(matchedMed.sellPriceKlinik) || Number(matchedMed.sellPrice) || 0;
              const unitPrice = Math.round(baseUnitPrice * factor);
              updated.unitPrice = unitPrice;
              updated.price = unitPrice * Math.max(0, Number(updated.qty) || 0);
              shouldRecalc = true;
            }
          }
        } else if (field === 'includedInPackage') {
          updated.includedInPackage = Boolean(val);
          shouldRecalc = true;
        } else {
          (updated as any)[field] = val;
        }
        return updated;
      });
      if (shouldRecalc) {
        recalcTotalLabCost(testItems, next);
      }
      return next;
    });
  };

  // Pilih parameter klinis standar dari dropdown agar Nama, Satuan, Nilai Rujukan, & Interpretasi 100% sinkron dengan template paket
  const handleSelectStandardParam = (rowId: string, std: ClinicalStandard) => {
    const newRange = customPatientGender === 'Perempuan' ? std.rangeFemale : std.rangeMale;
    setTestItems((prev) => {
      const next = prev.map((item) => {
        if (item.id !== rowId) return item;
        return {
          ...item,
          parameter: std.name,
          unit: std.unit,
          referenceRange: newRange,
          status: evaluateLabResultStatus(std.name, item.result, customPatientGender, newRange)
        };
      });
      syncAutoConclusion(next, bloodPressure, customPatientGender);
      return next;
    });
    setActiveParamDropdown(null);
  };

  // Pilih atau hapus produk Master Data Produk pada baris parameter (otomatis isi Harga = sellPrice * QTY & total biaya)
  const handleSelectProductForRow = (rowId: string, med: Medicine | null) => {
    if (med && !allowZeroOrNegativeStock) {
      const liveMed = medicines.find((m) => m.id === med.id) || med;
      const avail = Number(liveMed.stock) || 0;
      const unitLabel = liveMed.satuanKecil || liveMed.unit || 'Pcs';
      if (avail <= 0) {
        setFormError(
          `Produk "${liveMed.name}" diblokir: stok saat ini ${avail} ${unitLabel}. Pengaturan Transaksi Stok 0 / Minus sedang OFF.`
        );
        return;
      }
    }
    setFormError(null);
    setTestItems((prev) => {
      const next = prev.map((item) => {
        if (item.id !== rowId) return item;
        if (!med) {
          return {
            ...item,
            productId: '',
            productName: '',
            productQty: 1,
            productUnit: '',
            productUnitPrice: 0,
            price: 0
          };
        }
        const currentQty = Number(item.productQty);
        const qty = Number.isFinite(currentQty) && currentQty >= 1 ? Math.floor(currentQty) : 1;
        const unitPrice = Number(med.sellPriceKlinik) || Number(med.sellPrice) || 0;
        return {
          ...item,
          productId: med.id,
          productName: med.name,
          productQty: qty,
          productUnit: med.satuanKecil || med.unit || 'Pcs',
          productUnitPrice: unitPrice,
          price: unitPrice * qty
        };
      });
      recalcTotalLabCost(next, bhpItems);
      return next;
    });
    setActiveProductDropdown(null);
  };

  // Update single parameter row with auto clinical standard lookup, gender evaluator, QTY & price summation
  const handleUpdateParamRow = (id: string, field: keyof LabTestItem, val: any) => {
    setTestItems((prev) => {
      let shouldRecalcCost = false;
      const next = prev.map((item) => {
        if (item.id === id) {
          const updated: LabTestItem = { ...item };
          if (field === 'price') {
            const parsed = val === '' ? 0 : parseFloat(String(val)) || 0;
            updated.price = Math.max(0, parsed);
            shouldRecalcCost = true;
          } else if (field === 'productQty') {
            if (val === '' || val === null || val === undefined) {
              updated.productQty = undefined;
              if (updated.productId) {
                updated.price = 0;
                shouldRecalcCost = true;
              }
            } else {
              const parsedQty = parseInt(String(val), 10);
              const safeQty = Number.isNaN(parsedQty) ? 0 : Math.max(0, parsedQty);
              updated.productQty = safeQty;
              if (updated.productId) {
                const matchedMed = medicines.find((m) => m.id === updated.productId);
                const unitPrice = matchedMed
                  ? Number(matchedMed.sellPriceKlinik) || Number(matchedMed.sellPrice) || 0
                  : Number(updated.productUnitPrice) || 0;
                updated.productUnitPrice = unitPrice;
                updated.price = unitPrice * safeQty;
                shouldRecalcCost = true;
              }
            }
          } else {
            (updated as any)[field] = val;
          }

          // Jika nama parameter berubah: sinkronkan otomatis Satuan, Nilai Rujukan (L)/(P), dan Interpretasi dengan standar template paket
          if (field === 'parameter') {
            const std = findClinicalStandard(String(val));
            if (std) {
              updated.unit = std.unit;
              updated.referenceRange =
                customPatientGender === 'Perempuan' ? std.rangeFemale : std.rangeMale;
              updated.status = evaluateLabResultStatus(
                std.name,
                updated.result,
                customPatientGender,
                updated.referenceRange
              );
            } else if (updated.result) {
              updated.status = evaluateLabResultStatus(
                String(val),
                updated.result,
                customPatientGender,
                updated.referenceRange
              );
            }
          }

          // Jika nilai hasil berubah: evaluasi interpretasi langsung terhadap Nilai Rujukan aktif
          if (field === 'result') {
            updated.status = evaluateLabResultStatus(
              updated.parameter,
              String(val),
              customPatientGender,
              updated.referenceRange
            );
          }

          // Jika nilai rujukan diubah manual: evaluasi ulang interpretasi agar selalu sinkron
          if (field === 'referenceRange') {
            updated.status = evaluateLabResultStatus(
              updated.parameter,
              updated.result,
              customPatientGender,
              String(val)
            );
          }

          return updated;
        }
        return item;
      });

      if (shouldRecalcCost) {
        recalcTotalLabCost(next, bhpItems);
      }

      if (
        field === 'parameter' ||
        field === 'result' ||
        field === 'referenceRange' ||
        field === 'status'
      ) {
        syncAutoConclusion(next, bloodPressure, customPatientGender);
      }

      return next;
    });
  };

  // Current templates adapted to the selected gender
  const currentTemplates = useMemo(() => {
    return getGenderAdjustedTemplates(customPatientGender);
  }, [customPatientGender]);

  // Apply template with default prices and update total cost automatically
  const handleApplyTemplate = (tmpl: ReturnType<typeof getGenderAdjustedTemplates>[0]) => {
    const newItems: LabTestItem[] = tmpl.items.map((it, idx) => ({
      id: `ITEM-${Date.now()}-${idx}-${Math.random().toString().slice(2, 6)}`,
      parameter: it.parameter,
      result: '',
      unit: it.unit,
      referenceRange: it.referenceRange,
      status: 'Normal',
      notes: '',
      price: 20000,
      productId: '',
      productName: '',
      productQty: 1,
      productUnit: '',
      productUnitPrice: 0
    }));

    setTestItems((prev) => {
      const next = [...prev, ...newItems];
      recalcTotalLabCost(next, bhpItems);
      return next;
    });
  };

  const hasValidProductSelection = (item: LabTestItem): boolean =>
    Boolean(
      item.productId &&
        item.productId.trim() !== '' &&
        item.productName &&
        item.productName.trim() !== ''
    );

  const hasValidProductQty = (item: LabTestItem): boolean => {
    const qty = Number(item.productQty);
    return Number.isFinite(qty) && qty >= 1;
  };

  const hasValidBhpSelection = (bhp: LabBhpItem): boolean =>
    Boolean(
      bhp.productId &&
        bhp.productId.trim() !== '' &&
        bhp.productName &&
        bhp.productName.trim() !== ''
    );

  const hasValidBhpQty = (bhp: LabBhpItem): boolean => {
    const qty = Number(bhp.qty);
    return Number.isFinite(qty) && qty >= 1;
  };

  const labFormValidation = useMemo(() => {
    const hasItems = testItems.length > 0;
    const missingProductCount = testItems.filter((it) => !hasValidProductSelection(it)).length;
    const invalidQtyCount = testItems.filter((it) => !hasValidProductQty(it)).length;
    const missingBhpProductCount = bhpItems.filter((b) => !hasValidBhpSelection(b)).length;
    const invalidBhpQtyCount = bhpItems.filter((b) => !hasValidBhpQty(b)).length;

    const insufficientStockItems: Array<{
      id: string;
      name: string;
      stock: number;
      requested: number;
      unit: string;
    }> = [];

    if (!allowZeroOrNegativeStock) {
      const requestedByMed = new Map<string, { name: string; requested: number }>();
      const addRequested = (
        medIdRaw?: string,
        fallbackName?: string,
        qtyRaw?: number,
        unitRaw?: string
      ) => {
        if (!medIdRaw) return;
        const med = medicines.find((m) => m.id === medIdRaw);
        if (!med) return;
        const qtyVal = Math.max(0, Number(qtyRaw) || 0);
        if (qtyVal <= 0) return;
        const factor = Math.max(1, resolveMedicineUnitFactor(med, unitRaw));
        const prev = requestedByMed.get(med.id);
        requestedByMed.set(med.id, {
          name: med.name || fallbackName || med.id,
          requested: (prev?.requested || 0) + qtyVal * factor
        });
      };

      testItems.forEach((it) => {
        addRequested(it.productId, it.productName, it.productQty, it.productUnit);
      });
      bhpItems.forEach((bhp) => {
        addRequested(bhp.productId, bhp.productName, bhp.qty, bhp.unit);
      });

      const prevRequestedByMed = new Map<string, number>();
      const addPrevRequested = (medIdRaw?: string, qtyRaw?: number, unitRaw?: string) => {
        if (!medIdRaw) return;
        const med = medicines.find((m) => m.id === medIdRaw);
        const qtyVal = Math.max(0, Number(qtyRaw) || 0);
        if (qtyVal <= 0) return;
        const factor = med ? Math.max(1, resolveMedicineUnitFactor(med, unitRaw)) : 1;
        prevRequestedByMed.set(
          medIdRaw,
          (prevRequestedByMed.get(medIdRaw) || 0) + qtyVal * factor
        );
      };

      if (editingRecord) {
        (editingRecord.items || []).forEach((it) => {
          addPrevRequested(it.productId, it.productQty, it.productUnit);
        });
        (editingRecord.bhpItems || []).forEach((bhp) => {
          addPrevRequested(bhp.productId, bhp.qty, bhp.unit);
        });
      }

      requestedByMed.forEach((entry, medId) => {
        const med = medicines.find((m) => m.id === medId);
        if (!med) return;
        const avail = Number(med.stock) || 0;
        const alreadyOnEditedRecord = prevRequestedByMed.get(medId) || 0;
        const deltaRequested = editingRecord
          ? Math.max(0, entry.requested - alreadyOnEditedRecord)
          : entry.requested;
        if (deltaRequested <= 0) return;
        if (avail <= 0 || deltaRequested > avail) {
          insufficientStockItems.push({
            id: medId,
            name: entry.name,
            stock: avail,
            requested: entry.requested,
            unit: med.satuanKecil || med.unit || 'Pcs'
          });
        }
      });
    }

    const canSubmit =
      hasItems &&
      missingProductCount === 0 &&
      invalidQtyCount === 0 &&
      missingBhpProductCount === 0 &&
      invalidBhpQtyCount === 0 &&
      insufficientStockItems.length === 0;
    return {
      hasItems,
      missingProductCount,
      invalidQtyCount,
      missingBhpProductCount,
      invalidBhpQtyCount,
      insufficientStockItems,
      canSubmit
    };
  }, [testItems, bhpItems, medicines, allowZeroOrNegativeStock, editingRecord]);

  // Save Record
  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!customPatientName.trim()) {
      setFormError('Nama pasien wajib diisi.');
      return;
    }
    if (testItems.length === 0) {
      setFormError('Dokumen cek lab harus memuat minimal 1 parameter uji.');
      return;
    }
    if (testItems.some((it) => !hasValidProductSelection(it))) {
      setFormError('Kolom Nama Produk (Master Data) wajib dipilih pada setiap baris parameter.');
      return;
    }
    if (testItems.some((it) => !hasValidProductQty(it))) {
      setFormError('Kolom QTY wajib diisi minimal 1 pada setiap baris parameter.');
      return;
    }
    if (bhpItems.some((b) => !hasValidBhpSelection(b))) {
      setFormError('Kolom Nama BHP wajib dipilih dari Master Data (atau hapus baris BHP yang kosong).');
      return;
    }
    if (bhpItems.some((b) => !hasValidBhpQty(b))) {
      setFormError('Kolom QTY BHP wajib diisi minimal 1.');
      return;
    }
    if (!allowZeroOrNegativeStock && labFormValidation.insufficientStockItems.length > 0) {
      const detail = labFormValidation.insufficientStockItems
        .map((it) => `${it.name} (stok: ${it.stock}, diminta: ${it.requested} ${it.unit})`)
        .join('; ');
      setFormError(
        `Penyimpanan Cek Lab diblokir: produk/BHP stok 0/minus atau tidak mencukupi (${detail}). Pengaturan Transaksi Stok 0 / Minus sedang OFF.`
      );
      return;
    }

    const normalizedItems: LabTestItem[] = testItems.map((it) => ({
      ...it,
      productQty: Math.max(1, Math.floor(Number(it.productQty) || 1))
    }));

    const normalizedBhpItems: LabBhpItem[] = bhpItems.map((b) => ({
      ...b,
      qty: Math.max(1, Math.floor(Number(b.qty) || 1)),
      unit: b.unit || 'Pcs',
      unitPrice: Math.max(0, Number(b.unitPrice) || 0),
      price: Math.max(0, Number(b.price) || 0),
      ...(b.notes && b.notes.trim() ? { notes: b.notes.trim() } : { notes: undefined }),
      ...(b.includedInPackage ? { includedInPackage: true } : { includedInPackage: undefined })
    }));

    const parsedAge = Math.max(0, parseInt(customPatientAge, 10) || 0);
    const cleanedBloodPressure = bloodPressure.trim();

    if (editingRecord) {
      // Update
      const updated: LabTestRecord = {
        ...editingRecord,
        rmId: selectedRmId || editingRecord.rmId,
        patientName: customPatientName,
        nik: customPatientNik,
        age: parsedAge,
        gender: customPatientGender,
        bloodPressure: cleanedBloodPressure || undefined,
        date: examDate,
        time: examTime,
        doctorName,
        analystName: analystName || defaultAnalyst,
        clinicalDiagnosis,
        items: normalizedItems,
        bhpItems: normalizedBhpItems.length > 0 ? normalizedBhpItems : undefined,
        conclusion,
        cost
      };
      const updateRes = onUpdateLabRecord(updated);
      const autoCount = updateRes?.autoSyncedMutations || 0;
      const autoSummary = updateRes?.autoSyncedSummary || [];
      setSyncToast({
        type: 'success',
        message:
          autoCount > 0
            ? `Dokumen lab #${updated.id} diperbarui & ${autoCount} mutasi stok susulan otomatis dicatat ke Kartu Stok (${autoSummary.join(', ')}).`
            : isDemoSandbox
            ? `Dokumen lab #${updated.id} diperbarui di Mode Demo Sandbox (terisolasi lokal).`
            : `Dokumen lab #${updated.id} diperbarui & disinkronkan ke Supabase.`
      });
    } else {
      // Create New
      const newRec: LabTestRecord = {
        id: `LAB-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(100 + Math.random() * 900)}`,
        rmId: selectedRmId || `RM-${Math.floor(100 + Math.random() * 900)}`,
        patientName: customPatientName,
        nik: customPatientNik,
        age: parsedAge,
        gender: customPatientGender,
        ...(cleanedBloodPressure ? { bloodPressure: cleanedBloodPressure } : {}),
        date: examDate,
        time: examTime,
        doctorName,
        analystName: analystName || defaultAnalyst,
        clinicalDiagnosis,
        items: normalizedItems,
        ...(normalizedBhpItems.length > 0 ? { bhpItems: normalizedBhpItems } : {}),
        conclusion,
        cost
      };
      onAddLabRecord(newRec);
      setSyncToast({
        type: 'success',
        message: isDemoSandbox
          ? `Dokumen lab baru #${newRec.id} disimpan di Mode Demo Sandbox (terisolasi lokal).`
          : `Dokumen lab baru #${newRec.id} disimpan & disinkronkan ke Supabase.`
      });
    }

    setIsFormModalOpen(false);
  };

  // Filtered Records
  const filteredRecords = useMemo(() => {
    const q = searchQuery.toLowerCase();
    return labRecords.filter((rec) => {
      const matchSearch =
        rec.patientName.toLowerCase().includes(q) ||
        rec.rmId.toLowerCase().includes(q) ||
        rec.id.toLowerCase().includes(q) ||
        (rec.doctorName && rec.doctorName.toLowerCase().includes(q)) ||
        rec.items.some(
          (i) =>
            i.parameter.toLowerCase().includes(q) ||
            (i.productName && i.productName.toLowerCase().includes(q))
        ) ||
        (rec.bhpItems || []).some(
          (b) => b.productName && b.productName.toLowerCase().includes(q)
        );

      let matchStatus = true;
      const hasAbnormal = rec.items.some((i) => i.status === 'Tinggi' || i.status === 'Rendah' || i.status === 'Kritis');
      if (statusFilter === 'ABNORMAL') matchStatus = hasAbnormal;
      if (statusFilter === 'NORMAL') matchStatus = !hasAbnormal;

      return matchSearch && matchStatus;
    });
  }, [labRecords, searchQuery, statusFilter]);

  // Metrics
  const metrics = useMemo(() => {
    const totalDocs = labRecords.length;
    const thisMonth = new Date().toISOString().slice(0, 7);
    const thisMonthDocs = labRecords.filter((r) => r.date.startsWith(thisMonth)).length;
    let totalParams = 0;
    let abnormalParams = 0;

    labRecords.forEach((r) => {
      totalParams += r.items.length;
      abnormalParams += r.items.filter((i) => i.status !== 'Normal').length;
    });

    return {
      totalDocs,
      thisMonthDocs,
      totalParams,
      abnormalParams
    };
  }, [labRecords]);

  // Status sinkronisasi mutasi & kartu stok untuk setiap dokumen Cek Lab
  const syncStatusByRecordId = useMemo(() => {
    const map = new Map<string, LabStockSyncStatus>();
    labRecords.forEach((rec) => {
      map.set(
        rec.id,
        computeLabStockSyncStatus(rec, medicines, stockMutations, transactions)
      );
    });
    return map;
  }, [labRecords, medicines, stockMutations, transactions]);

  const pendingPaidSyncRecords = useMemo(() => {
    return labRecords.filter(
      (rec) => syncStatusByRecordId.get(rec.id)?.status === 'NEEDS_FOLLOWUP_PAID'
    );
  }, [labRecords, syncStatusByRecordId]);

  const handleExecuteFollowUpStockSync = async (targetRecords: LabTestRecord[]) => {
    if (!onSyncLabFollowUpStock || targetRecords.length === 0) return;
    setIsSyncingFollowUpStock(true);
    try {
      const res = await onSyncLabFollowUpStock(targetRecords);
      if (res.totalMutationsCreated === 0) {
        setSyncToast({
          type: 'warning',
          message:
            'Tidak ada mutasi stok susulan yang perlu dicatat (semua produk sudah tercatat atau Master Data Produk belum dipilih).'
        });
      } else if (res.error) {
        setSyncToast({
          type: 'warning',
          message: `${res.totalMutationsCreated} mutasi stok susulan (${res.syncedDocCount} dokumen lab) dicatat secara lokal: ${res.summaryLines.join(', ')}. Sinkronisasi Supabase tertunda (${res.error}).`
        });
      } else {
        setSyncToast({
          type: 'success',
          message: `${res.totalMutationsCreated} mutasi stok susulan (${res.syncedDocCount} dokumen lab) berhasil dicatat ke Kartu Stok${
            res.isDemo ? ' (Mode Demo Sandbox)' : ' & disinkronkan ke Supabase'
          }: ${res.summaryLines.join(', ')}.`
        });
      }
    } finally {
      setIsSyncingFollowUpStock(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-purple-900 via-indigo-900 to-slate-900 text-white p-5 sm:p-6 rounded-2xl shadow-md border border-purple-800/40 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-purple-300 font-extrabold text-xs uppercase tracking-wider">
            <FlaskConical className="w-4 h-4 text-purple-400" />
            <span>Modul Pelayanan Dokter & Laboratorium Klinik</span>
            {isDemoSandbox ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-amber-400/20 border border-amber-300/40 text-amber-200 text-[10px] font-bold normal-case tracking-normal">
                <Database className="w-3 h-3" />
                Mode Demo Sandbox
              </span>
            ) : needsTableSetup ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-rose-500/20 border border-rose-300/40 text-rose-200 text-[10px] font-bold normal-case tracking-normal">
                <AlertCircle className="w-3 h-3" />
                Tabel Supabase Perlu Setup
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-300/40 text-emerald-200 text-[10px] font-bold normal-case tracking-normal">
                <CheckCircle2 className="w-3 h-3" />
                Supabase Live: {labTableInput}
              </span>
            )}
          </div>
          <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white flex items-center gap-2">
            Pemeriksaan & Cek Lab (POCT)
          </h1>
          <p className="text-xs text-purple-200/80 max-w-2xl">
            Pencatatan hasil diagnostik laboratorium terpadu (Gula Darah, Profil Lipid, Asam Urat, Hematologi, Urin). Terintegrasi otomatis ke ruang periksa dokter (SOAP Kolom Objektif) &amp; tersinkron 2-arah ke Supabase.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onSyncLabFollowUpStock && pendingPaidSyncRecords.length > 0 && (
            <button
              type="button"
              onClick={() => handleExecuteFollowUpStockSync(pendingPaidSyncRecords)}
              disabled={isSyncingFollowUpStock}
              className="px-3.5 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-extrabold text-xs rounded-xl shadow-md transition flex items-center gap-1.5 cursor-pointer"
              title="Catat mutasi stok susulan ke Kartu Stok untuk dokumen lab yang sudah selesai di POS Kasir"
            >
              <ArrowRightLeft className={`w-3.5 h-3.5 ${isSyncingFollowUpStock ? 'animate-spin' : ''}`} />
              <span>
                {isSyncingFollowUpStock
                  ? 'Memproses Mutasi...'
                  : `Mutasi Susulan (${pendingPaidSyncRecords.length})`}
              </span>
            </button>
          )}

          {onSyncSupabase && (
            <button
              type="button"
              onClick={handleRunSupabaseSync}
              disabled={isSyncing}
              className="px-3.5 py-2.5 bg-white/10 hover:bg-white/20 disabled:opacity-60 text-white border border-white/20 font-bold text-xs rounded-xl transition flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Menyinkronkan...' : 'Sinkronkan Supabase'}</span>
            </button>
          )}

          {isOwnerAdmin && (
            <button
              type="button"
              onClick={() => setShowSchemaModal(true)}
              className="px-3.5 py-2.5 bg-white/10 hover:bg-white/20 text-white border border-white/20 font-bold text-xs rounded-xl transition flex items-center gap-1.5 cursor-pointer"
            >
              <Code className="w-3.5 h-3.5" />
              <span>Skema SQL</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleOpenCreateModal}
            className="px-4 py-2.5 bg-purple-600 hover:bg-purple-500 text-white font-extrabold text-xs rounded-xl shadow-lg transition flex items-center justify-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Dokumen Cek Lab</span>
          </button>
        </div>
      </div>

      {/* Follow-up Stock Mutation Alert Banner (when POS finished earlier without stock mutation) */}
      {onSyncLabFollowUpStock && pendingPaidSyncRecords.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950">
          <div className="flex items-start gap-2.5">
            <ArrowRightLeft className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-extrabold">
                Terdapat {pendingPaidSyncRecords.length} dokumen Cek Lab dengan POS selesai yang mutasi stok produknya belum tercatat di Kartu Stok.
              </p>
              <p className="text-[11px] text-amber-800 mt-0.5">
                Klik tombol di samping untuk mencatat mutasi keluar &amp; memotong saldo stok FEFO susulan secara otomatis tanpa mengubah omset kasir.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleExecuteFollowUpStockSync(pendingPaidSyncRecords)}
            disabled={isSyncingFollowUpStock}
            className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white rounded-xl font-extrabold text-xs shrink-0 flex items-center gap-1.5 cursor-pointer transition"
          >
            <PackageCheck className="w-4 h-4" />
            <span>
              {isSyncingFollowUpStock
                ? 'Menyinkronkan...'
                : `Sinkronkan Semua Mutasi Susulan (${pendingPaidSyncRecords.length})`}
            </span>
          </button>
        </div>
      )}

      {/* Demo Mode Isolation Notice */}
      {isDemoSandbox && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-950">
          <Database className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Isolasi Mode Demo / Sandbox Aktif</p>
            <p className="text-[11px] text-amber-800 mt-0.5">
              Seluruh dokumen Pemeriksaan &amp; Cek Lab pada sesi ini disimpan secara lokal di sandbox demo dan tidak pernah membaca atau menulis ke database Supabase produksi.
            </p>
          </div>
        </div>
      )}

      {/* Table Setup Warning (APJ / Owner Only) */}
      {isOwnerAdmin && needsTableSetup && !isDemoSandbox && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">
                Tabel Supabase &ldquo;{labTableInput}&rdquo; belum dibuat:
              </p>
              <p className="text-[11px] text-amber-800 mt-0.5">
                Salin dan jalankan skrip SQL di Dashboard Supabase agar seluruh hasil pemeriksaan &amp; cek lab tersinkronisasi 2-arah secara real-time.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowSchemaModal(true)}
            className="px-3 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-bold text-xs shrink-0 cursor-pointer"
          >
            Buka Skema SQL Setup
          </button>
        </div>
      )}

      {/* Dismissible Inline Toast */}
      {syncToast && (
        <div
          className={`p-3 rounded-2xl border text-xs font-semibold flex items-center justify-between gap-3 ${
            syncToast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : syncToast.type === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {syncToast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{syncToast.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setSyncToast(null)}
            className="p-1 rounded-lg hover:bg-black/5 shrink-0 cursor-pointer"
            aria-label="Tutup notifikasi"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center shrink-0">
            <FileText className="w-5 h-5" />
          </div>
          <div>
            <span className="text-[11px] font-bold text-slate-500 block">Total Dokumen Lab</span>
            <strong className="text-xl font-black text-slate-900">{metrics.totalDocs}</strong>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            <Calendar className="w-5 h-5" />
          </div>
          <div>
            <span className="text-[11px] font-bold text-slate-500 block">Pemeriksaan Bulan Ini</span>
            <strong className="text-xl font-black text-slate-900">{metrics.thisMonthDocs}</strong>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <span className="text-[11px] font-bold text-slate-500 block">Total Parameter Uji</span>
            <strong className="text-xl font-black text-slate-900">{metrics.totalParams}</strong>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <span className="text-[11px] font-bold text-slate-500 block">Parameter Abnormal</span>
            <strong className="text-xl font-black text-amber-700">{metrics.abnormalParams}</strong>
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex flex-col md:flex-row gap-3 items-center justify-between">
        <div className="relative w-full md:w-80">
          <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
          <input
            type="text"
            placeholder="Cari pasien, No. RM, parameter, atau produk..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:bg-white focus:ring-2 focus:ring-purple-500"
          />
        </div>

        <div className="flex items-center gap-2 w-full md:w-auto">
          <span className="text-xs font-bold text-slate-500">Filter Status:</span>
          <div className="flex bg-slate-100 p-1 rounded-xl text-xs font-bold">
            <button
              onClick={() => setStatusFilter('ALL')}
              className={`px-3 py-1.5 rounded-lg transition ${
                statusFilter === 'ALL' ? 'bg-white text-purple-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              Semua
            </button>
            <button
              onClick={() => setStatusFilter('ABNORMAL')}
              className={`px-3 py-1.5 rounded-lg transition ${
                statusFilter === 'ABNORMAL' ? 'bg-white text-amber-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              Ada Abnormal
            </button>
            <button
              onClick={() => setStatusFilter('NORMAL')}
              className={`px-3 py-1.5 rounded-lg transition ${
                statusFilter === 'NORMAL' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              Semua Normal
            </button>
          </div>
        </div>
      </div>

      {/* Table of Lab Test Records */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[11px]">
                <th className="p-3.5">No. Lab / Waktu</th>
                <th className="p-3.5">Pasien & No. RM</th>
                <th className="p-3.5">Dokter / Analis</th>
                <th className="p-3.5">Parameter Diperiksa</th>
                <th className="p-3.5">Nama Produk &amp; BHP</th>
                <th className="p-3.5">Kesimpulan Klinis</th>
                <th className="p-3.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-400">
                    <FlaskConical className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                    <p className="font-bold text-slate-600 text-sm">Belum ada dokumen hasil laboratorium.</p>
                    <p className="text-xs text-slate-400 mt-1">
                      Klik tombol "+ Tambah Dokumen Cek Lab" untuk mencatat hasil tes pasien.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredRecords.map((rec) => {
                  const syncInfo = syncStatusByRecordId.get(rec.id);
                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="p-3.5 align-top">
                        <span className="font-mono font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                          {rec.id}
                        </span>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-1 font-mono">
                          <Calendar className="w-3 h-3 text-slate-400" />
                          <span>{rec.date}</span>
                          <span className="text-slate-300">·</span>
                          <Clock className="w-3 h-3 text-slate-400" />
                          <span>{rec.time} WIB</span>
                        </div>
                      </td>

                      <td className="p-3.5 align-top">
                        <strong className="text-slate-900 text-sm block">{rec.patientName}</strong>
                        <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                          {rec.rmId} · {rec.age} th · {rec.gender}
                        </div>
                        {rec.bloodPressure && (
                          <span className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-mono font-bold">
                            TD: {rec.bloodPressure} mmHg
                          </span>
                        )}
                      </td>

                      <td className="p-3.5 align-top">
                        <div className="text-slate-800 font-bold">{rec.doctorName || '-'}</div>
                        <div className="text-[11px] text-slate-500">Analis: {rec.analystName}</div>
                      </td>

                      <td className="p-3.5 align-top max-w-xs">
                        <div className="flex flex-wrap gap-1.5">
                          {rec.items.map((item, idx) => {
                            const isHigh = item.status === 'Tinggi' || item.status === 'Kritis';
                            const isLow = item.status === 'Rendah';
                            return (
                              <span
                                key={idx}
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-md border font-mono ${
                                  isHigh
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                    : isLow
                                    ? 'bg-sky-50 text-sky-700 border-sky-200'
                                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                }`}
                              >
                                {item.parameter}: {item.result} {item.unit}
                              </span>
                            );
                          })}
                        </div>
                      </td>

                      <td className="p-3.5 align-top max-w-xs">
                        {(() => {
                          const productEntries: {
                            key: string;
                            name: string;
                            qty: number;
                            unit: string;
                          }[] = [];
                          const entryMap = new Map<string, number>();
                          rec.items.forEach((it) => {
                            const name = String(it.productName || '').trim();
                            if (!name) return;
                            const key = String(it.productId || name).trim().toLowerCase();
                            const qty = Math.max(1, Number(it.productQty) || 1);
                            const unit = String(it.productUnit || 'Pcs').trim();
                            const existingIdx = entryMap.get(key);
                            if (existingIdx !== undefined) {
                              productEntries[existingIdx].qty += qty;
                            } else {
                              entryMap.set(key, productEntries.length);
                              productEntries.push({ key, name, qty, unit });
                            }
                          });

                          const bhpEntries: {
                            key: string;
                            name: string;
                            qty: number;
                            unit: string;
                          }[] = [];
                          const bhpEntryMap = new Map<string, number>();
                          (rec.bhpItems || []).forEach((b) => {
                            const name = String(b.productName || '').trim();
                            if (!name) return;
                            const key = `${String(b.productId || name).trim().toLowerCase()}__${String(b.unit || 'Pcs').trim().toLowerCase()}`;
                            const qty = Math.max(1, Number(b.qty) || 1);
                            const unit = String(b.unit || 'Pcs').trim();
                            const existingIdx = bhpEntryMap.get(key);
                            if (existingIdx !== undefined) {
                              bhpEntries[existingIdx].qty += qty;
                            } else {
                              bhpEntryMap.set(key, bhpEntries.length);
                              bhpEntries.push({ key, name, qty, unit });
                            }
                          });

                          if (productEntries.length === 0 && bhpEntries.length === 0) {
                            return (
                              <span className="text-[11px] text-slate-400 italic">
                                Belum dipilih
                              </span>
                            );
                          }
                          return (
                            <div className="space-y-1.5">
                              <div className="flex flex-wrap gap-1.5">
                                {productEntries.map((prod) => (
                                  <span
                                    key={prod.key}
                                    className="text-[10px] font-bold px-2 py-0.5 rounded-md border bg-purple-50 text-purple-800 border-purple-200"
                                  >
                                    {prod.name} × {prod.qty} {prod.unit}
                                  </span>
                                ))}
                                {bhpEntries.map((bhp) => (
                                  <span
                                    key={`bhp-${bhp.key}`}
                                    className="text-[10px] font-bold px-2 py-0.5 rounded-md border bg-teal-50 text-teal-800 border-teal-200"
                                    title="Bahan Habis Pakai (BHP)"
                                  >
                                    BHP: {bhp.name} × {bhp.qty} {bhp.unit}
                                  </span>
                                ))}
                              </div>
                              {syncInfo && syncInfo.status === 'SYNCED' && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                  <PackageCheck className="w-3 h-3" />
                                  Mutasi &amp; Kartu Stok Tercatat
                                </span>
                              )}
                              {syncInfo && syncInfo.status === 'NEEDS_FOLLOWUP_PAID' && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-300 px-1.5 py-0.5 rounded">
                                  <AlertTriangle className="w-3 h-3 text-amber-600" />
                                  POS Selesai · Belum Mutasi ({syncInfo.missingItems.length})
                                </span>
                              )}
                              {syncInfo && syncInfo.status === 'PENDING_POS_OR_MANUAL' && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded">
                                  <Clock className="w-3 h-3 text-slate-500" />
                                  Menunggu POS / Mutasi Manual
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </td>

                      <td className="p-3.5 align-top max-w-xs">
                        <p className="text-slate-700 text-xs italic leading-snug line-clamp-2">
                          "{rec.conclusion || 'Tidak ada catatan kesimpulan'}"
                        </p>
                      </td>

                      <td className="p-3.5 align-top text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {onSyncLabFollowUpStock &&
                            syncInfo &&
                            syncInfo.missingItems.length > 0 && (
                              <button
                                type="button"
                                disabled={isSyncingFollowUpStock}
                                onClick={() => {
                                  if (syncInfo.status === 'NEEDS_FOLLOWUP_PAID') {
                                    void handleExecuteFollowUpStockSync([rec]);
                                  } else {
                                    setConfirmFollowUpRecord({ record: rec, syncInfo });
                                  }
                                }}
                                className={`px-2 py-1.5 rounded-lg text-[11px] font-bold transition flex items-center gap-1 cursor-pointer disabled:opacity-50 ${
                                  syncInfo.status === 'NEEDS_FOLLOWUP_PAID'
                                    ? 'bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300'
                                    : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200'
                                }`}
                                title={
                                  syncInfo.status === 'NEEDS_FOLLOWUP_PAID'
                                    ? 'POS sudah selesai — klik untuk catat mutasi stok susulan ke Kartu Stok'
                                    : 'Catat mutasi stok susulan langsung ke Kartu Stok tanpa melewati POS Kasir'
                                }
                              >
                                <ArrowRightLeft className="w-3.5 h-3.5" />
                                <span className="hidden xl:inline">Mutasi Susulan</span>
                              </button>
                            )}

                          {/* Print / Preview */}
                          <button
                            onClick={() => setPrintRecord(rec)}
                            className="p-1.5 bg-slate-100 hover:bg-purple-100 text-slate-600 hover:text-purple-700 rounded-lg transition"
                            title="Cetak Surat Hasil Lab Resmi"
                          >
                            <Printer className="w-4 h-4" />
                          </button>

                          {/* Edit */}
                          <button
                            onClick={() => handleOpenEditModal(rec)}
                            className="p-1.5 bg-slate-100 hover:bg-sky-100 text-slate-600 hover:text-sky-700 rounded-lg transition"
                            title="Edit Data Lab"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>

                          {/* Delete */}
                          <button
                            onClick={() => setRecordToDelete(rec)}
                            className="p-1.5 bg-slate-100 hover:bg-rose-100 text-slate-600 hover:text-rose-700 rounded-lg transition"
                            title="Hapus Data Lab"
                          >
                            <Trash2 className="w-4 h-4" />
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
      </div>

      {/* ================= MODAL FORM INPUT / EDIT HASIL LAB (MULTI-PARAMETER) ================= */}
      {isFormModalOpen && (
        <div
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-start justify-center p-4 z-50 overflow-y-auto"
          onScroll={() => {
            setActiveParamDropdown(null);
            setActiveProductDropdown(null);
            setActiveBhpDropdown(null);
            setActiveAnalystDropdown(null);
          }}
        >
          <div className="bg-white rounded-3xl w-fit min-w-[min(97vw,1200px)] max-w-[97vw] p-4 sm:p-5 shadow-2xl my-auto space-y-4 border border-slate-200">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b pb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center">
                  <FlaskConical className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    {editingRecord ? 'Edit Dokumen Hasil Laboratorium' : 'Formulir Hasil Cek Laboratorium Baru'}
                  </h3>
                  <span className="text-xs text-slate-500">
                    Input multi-parameter diagnostik dalam 1 dokumen resmi
                  </span>
                </div>
              </div>

              <button
                onClick={() => setIsFormModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700 rounded-xl hover:bg-slate-100 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Form */}
            <form onSubmit={handleSaveForm} className="space-y-5 text-xs">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Section 1: Pasien & Petugas */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                <span className="font-extrabold text-slate-800 text-[11px] uppercase tracking-wider block">
                  1. Informasi Pasien & Pemeriksa
                </span>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <div className="relative md:col-span-6">
                    <div className="flex items-center justify-between mb-1">
                      <label className="block font-bold text-slate-700">Nama Pasien *</label>
                      <label className="flex items-center gap-1.5 text-[11px] font-bold text-purple-700 cursor-pointer select-none bg-purple-50 px-2 py-0.5 rounded-lg border border-purple-200">
                        <input
                          type="checkbox"
                          checked={isManualPatientInput}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setIsManualPatientInput(checked);
                            if (checked) {
                              setShowPatientAutocomplete(false);
                            }
                          }}
                          className="w-3.5 h-3.5 accent-purple-600 rounded cursor-pointer"
                        />
                        <span>Input Manual Nama</span>
                      </label>
                    </div>

                    <div className="relative">
                      <input
                        type="text"
                        required
                        placeholder={isManualPatientInput ? "Ketik nama pasien manual..." : "Ketik nama / No. RM pasien terdaftar..."}
                        value={customPatientName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCustomPatientName(val);
                          if (!isManualPatientInput) {
                            setPatientSearchQuery(val);
                            setShowPatientAutocomplete(true);
                          }
                        }}
                        onFocus={() => {
                          if (!isManualPatientInput) {
                            setShowPatientAutocomplete(true);
                          }
                        }}
                        className="w-full pl-8 pr-3 py-2.5 border border-slate-300 rounded-xl text-xs font-bold bg-white outline-none focus:ring-2 focus:ring-purple-500"
                      />
                      <User className="w-4 h-4 text-slate-400 absolute left-2.5 top-3" />
                    </div>

                    {/* Autocomplete Dropdown */}
                    {!isManualPatientInput && showPatientAutocomplete && patientSearchQuery.trim().length > 0 && filteredRegisteredPatients.length > 0 && (
                      <div className="absolute left-0 right-0 top-full mt-1 bg-white rounded-2xl shadow-xl border border-slate-200 max-h-52 overflow-y-auto z-50 divide-y divide-slate-100">
                        {filteredRegisteredPatients.map((p) => (
                          <div
                            key={p.id}
                            onClick={() => {
                              setSelectedRmId(p.id);
                              setCustomPatientName(p.name);
                              setCustomPatientNik(p.nik || '');
                              setCustomPatientAge(p.age && p.age > 0 ? String(p.age) : '');
                              setCustomPatientGender(p.gender);
                              updateTestItemsForGender(p.gender);
                              setShowPatientAutocomplete(false);
                              setPatientSearchQuery('');
                            }}
                            className="p-2.5 hover:bg-purple-50 cursor-pointer transition flex items-center justify-between text-xs"
                          >
                            <div>
                              <strong className="text-slate-900 block">{p.name}</strong>
                              <span className="text-[10px] text-slate-500 font-mono">RM: {p.id} · NIK: {p.nik || '-'}</span>
                            </div>
                            <span className="text-[10px] bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full font-bold">
                              {p.gender}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="md:col-span-3">
                    <label className="block font-bold text-slate-700 mb-1">No. Rekam Medis (RM)</label>
                    <input
                      type="text"
                      value={selectedRmId}
                      onChange={(e) => setSelectedRmId(e.target.value)}
                      className="w-full p-2.5 border border-slate-300 rounded-xl font-mono bg-white font-bold outline-none focus:ring-2 focus:ring-purple-500"
                      placeholder="RM-001 (Opsional)..."
                    />
                  </div>

                  <div className="md:col-span-3">
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <label className="block font-bold text-slate-700">Tekanan Darah</label>
                      {bpDiagnosisPreview && (
                        <span
                          className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded border truncate max-w-[130px] ${
                            bpDiagnosisPreview.severity === 'high'
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : bpDiagnosisPreview.severity === 'warning'
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : bpDiagnosisPreview.severity === 'low'
                              ? 'bg-sky-50 text-sky-700 border-sky-200'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                          title={bpDiagnosisPreview.diagnosisText}
                        >
                          {bpDiagnosisPreview.category}
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <Activity className="w-3.5 h-3.5 text-rose-500 absolute left-2.5 top-3 pointer-events-none" />
                      <input
                        type="text"
                        value={bloodPressure}
                        onChange={(e) => handleBloodPressureChange(e.target.value)}
                        className="w-full pl-8 pr-12 py-2.5 border border-slate-300 rounded-xl font-mono bg-white font-bold text-slate-800 outline-none focus:ring-2 focus:ring-purple-500"
                        placeholder="120/80"
                        title="Otomatis dicatat dengan bahasa diagnosa ke Kesimpulan & Catatan Hasil Laborat"
                      />
                      <span className="text-[10px] font-mono font-bold text-slate-400 absolute right-2.5 top-3 pointer-events-none">
                        mmHg
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Usia (Tahun)</label>
                    <input
                      type="number"
                      placeholder="30"
                      value={customPatientAge}
                      onChange={(e) => setCustomPatientAge(e.target.value)}
                      className="w-full p-2 border rounded-xl font-mono bg-white"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Jenis Kelamin <span className="text-[10px] text-purple-600 font-mono">((P)/(L))</span>
                    </label>
                    <select
                      value={customPatientGender}
                      onChange={(e) => handleGenderChange(e.target.value as any)}
                      className="w-full p-2 border rounded-xl bg-white font-bold text-slate-800"
                    >
                      <option value="Laki-laki">Laki-laki (L)</option>
                      <option value="Perempuan">Perempuan (P)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Tanggal Periksa</label>
                    <input
                      type="date"
                      value={examDate}
                      onChange={(e) => setExamDate(e.target.value)}
                      className="w-full p-2 border rounded-xl font-mono bg-white"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Jam</label>
                    <input
                      type="text"
                      value={examTime}
                      onChange={(e) => setExamTime(e.target.value)}
                      className="w-full p-2 border rounded-xl font-mono bg-white"
                      placeholder="09:30"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Dokter / Petugas Pengirim</label>
                    <select
                      value={doctorName}
                      onChange={(e) => setDoctorName(e.target.value)}
                      className="w-full p-2 border rounded-xl bg-white"
                    >
                      <option value="">-- Pilih Dokter / Petugas Pengirim --</option>
                      {(() => {
                        const seen = new Set<string>();
                        const opts: { key: string; name: string; label: string }[] = [];
                        activeStaffOptions.forEach((s) => {
                          const clean = String(s.name || '').trim();
                          const low = clean.toLowerCase();
                          if (!clean || seen.has(low)) return;
                          seen.add(low);
                          opts.push({ key: `STF-${s.id}`, name: clean, label: `${clean} (${s.role})` });
                        });
                        doctors.forEach((d) => {
                          const clean = String(d.name || '').trim();
                          const low = clean.toLowerCase();
                          if (!clean || seen.has(low)) return;
                          seen.add(low);
                          opts.push({ key: `DOC-${d.id}`, name: clean, label: clean });
                        });
                        if (doctorName && !seen.has(doctorName.trim().toLowerCase())) {
                          opts.push({ key: 'CURR-DOC', name: doctorName, label: doctorName });
                        }
                        return opts.map((o) => (
                          <option key={o.key} value={o.name}>
                            {o.label}
                          </option>
                        ));
                      })()}
                    </select>
                  </div>
                </div>
              </div>

              {/* Section 2: Preset Paket Lab Cepat dengan Standar Gender Otomatis */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-slate-800 text-[11px] uppercase tracking-wider flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                    <span>Template Paket Parameter Klinis:</span>
                    <span
                      className={`text-[9px] px-1.5 py-0.2 rounded font-mono font-bold ${
                        customPatientGender === 'Perempuan'
                          ? 'bg-pink-100 text-pink-700 border border-pink-200'
                          : 'bg-blue-100 text-blue-700 border border-blue-200'
                      }`}
                    >
                      Standar Nilai Rujukan: {customPatientGender === 'Perempuan' ? '(P)erempuan' : '(L)aki-laki'}
                    </span>
                  </span>
                  <span className="text-[10px] text-slate-500">Klik paket untuk tambah baris otomatis</span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {currentTemplates.map((tmpl) => (
                    <button
                      key={tmpl.name}
                      type="button"
                      onClick={() => handleApplyTemplate(tmpl)}
                      className="px-2.5 py-1.5 bg-purple-50 hover:bg-purple-100 text-purple-700 rounded-lg font-bold text-[11px] border border-purple-200 transition flex items-center gap-1"
                      title={tmpl.description}
                    >
                      <Plus className="w-3 h-3" />
                      <span>{tmpl.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Section 3: Multi-Parameter Items Table */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-slate-800 text-[11px] uppercase tracking-wider">
                    2. Rincian Parameter Pemeriksaan ({testItems.length} Parameter)
                  </span>

                  <button
                    type="button"
                    onClick={handleAddParamRow}
                    className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold text-xs flex items-center gap-1 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah Baris Parameter</span>
                  </button>
                </div>

                <div className="border border-slate-200 rounded-2xl overflow-x-auto lg:overflow-x-visible shadow-xs">
                  <table className="w-full text-left text-[11px] border-collapse">
                    <thead>
                      <tr className="bg-slate-100/80 border-b text-slate-600 font-bold uppercase text-[10px]">
                        <th className="px-2 py-2.5 min-w-[140px]">Nama Parameter / Uji *</th>
                        <th className="px-2 py-2.5 min-w-[140px]">Nama Produk (Master Data) *</th>
                        <th className="px-1.5 py-2.5 w-14 text-center whitespace-nowrap">QTY *</th>
                        <th className="px-1.5 py-2.5 w-20 whitespace-nowrap">Nilai Hasil *</th>
                        <th className="px-1.5 py-2.5 w-16 whitespace-nowrap">Satuan</th>
                        <th className="px-1.5 py-2.5 w-28 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <span>Nilai Rujukan</span>
                            <span
                              className={`text-[9px] px-1 py-0.2 rounded font-mono font-black ${
                                customPatientGender === 'Perempuan'
                                  ? 'bg-pink-100 text-pink-700 border border-pink-300'
                                  : 'bg-blue-100 text-blue-700 border border-blue-300'
                              }`}
                              title={`Nilai rujukan klinis disinkronkan otomatis untuk ${customPatientGender}`}
                            >
                              {customPatientGender === 'Perempuan' ? '(P)' : '(L)'}
                            </span>
                          </div>
                        </th>
                        <th className="px-1.5 py-2.5 w-24 whitespace-nowrap">Interpretasi</th>
                        <th className="px-1.5 py-2.5 min-w-[90px]">Catatan</th>
                        <th className="px-1.5 py-2.5 w-24 text-right whitespace-nowrap" title="Mengambil Harga Jual Klinik dari Master Data Produk × QTY">Harga (Rp)</th>
                        <th className="px-1.5 py-2.5 w-9 text-center">Hapus</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {testItems.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="p-5 text-center text-slate-400 text-xs">
                            Belum ada parameter uji. Klik <strong>Template Paket Parameter Klinis</strong> di atas atau tombol <strong>+ Tambah Baris Parameter</strong>.
                          </td>
                        </tr>
                      ) : (
                        testItems.map((item) => {
                          const isEditingProduct = activeProductDropdown?.rowId === item.id;
                          const productInputValue = isEditingProduct
                            ? activeProductDropdown.query
                            : item.productName || '';
                          const isProductValid = hasValidProductSelection(item);
                          const isQtyValid = hasValidProductQty(item);
                          return (
                            <tr key={item.id} className="hover:bg-slate-50/50 align-middle">
                              <td className="p-2">
                                <input
                                  type="text"
                                  required
                                  placeholder="Pilih / ketik parameter (GDS, AU, Hb...)"
                                  value={item.parameter}
                                  onFocus={(e) => {
                                    setActiveProductDropdown(null);
                                    setActiveBhpDropdown(null);
                                    const rect = computeDropdownRect(e.currentTarget, 290);
                                    setActiveParamDropdown({ rowId: item.id, ...rect });
                                  }}
                                  onChange={(e) => {
                                    handleUpdateParamRow(item.id, 'parameter', e.target.value);
                                    const rect = computeDropdownRect(e.currentTarget, 290);
                                    setActiveParamDropdown({ rowId: item.id, ...rect });
                                  }}
                                  onBlur={() => {
                                    setTimeout(() => {
                                      setActiveParamDropdown((curr) =>
                                        curr?.rowId === item.id ? null : curr
                                      );
                                    }, 160);
                                  }}
                                  className="w-full p-1.5 border border-slate-300 rounded-lg font-bold bg-white focus:ring-1 focus:ring-purple-500 outline-none"
                                />
                              </td>
                              <td className="p-2">
                                <div className="relative flex items-center">
                                  <input
                                    type="text"
                                    required
                                    placeholder="Wajib pilih produk..."
                                    value={productInputValue}
                                    onFocus={(e) => {
                                      setActiveParamDropdown(null);
                                      setActiveBhpDropdown(null);
                                      const rect = computeDropdownRect(e.currentTarget, 310);
                                      setActiveProductDropdown({
                                        rowId: item.id,
                                        query: item.productName || '',
                                        ...rect
                                      });
                                    }}
                                    onChange={(e) => {
                                      const q = e.target.value;
                                      const rect = computeDropdownRect(e.currentTarget, 310);
                                      setActiveProductDropdown({
                                        rowId: item.id,
                                        query: q,
                                        ...rect
                                      });
                                      if (q.trim() === '' && item.productId) {
                                        handleSelectProductForRow(item.id, null);
                                      }
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Escape') {
                                        setActiveProductDropdown(null);
                                      } else if (
                                        e.key === 'Enter' &&
                                        activeProductDropdown?.rowId === item.id &&
                                        filteredLabProducts.length > 0
                                      ) {
                                        e.preventDefault();
                                        handleSelectProductForRow(item.id, filteredLabProducts[0]);
                                      }
                                    }}
                                    onBlur={() => {
                                      setTimeout(() => {
                                        setActiveProductDropdown((curr) =>
                                          curr?.rowId === item.id ? null : curr
                                        );
                                      }, 160);
                                    }}
                                    className={`w-full p-1.5 pr-6 border rounded-lg text-xs outline-none focus:ring-1 focus:ring-purple-500 ${
                                      isProductValid
                                        ? 'border-purple-300 bg-purple-50/40 font-bold text-purple-900'
                                        : 'border-rose-300 bg-rose-50/40 text-slate-700'
                                    }`}
                                    title={
                                      isProductValid
                                        ? `${item.productName} (Rp ${(item.productUnitPrice || 0).toLocaleString('id-ID')}/${item.productUnit || 'Pcs'}) - Stok dipotong otomatis saat POS selesai`
                                        : 'Wajib pilih produk dari Master Data Produk untuk isi harga & potong stok otomatis saat POS selesai'
                                    }
                                  />
                                  {item.productId && (
                                    <button
                                      type="button"
                                      onMouseDown={(e) => {
                                        e.preventDefault();
                                        handleSelectProductForRow(item.id, null);
                                      }}
                                      className="absolute right-1.5 text-slate-400 hover:text-rose-600 p-0.5 rounded"
                                      title="Hapus pilihan produk"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="p-2">
                                <input
                                  type="number"
                                  required
                                  min={1}
                                  step={1}
                                  placeholder="1"
                                  value={
                                    item.productQty === undefined || item.productQty === null
                                      ? ''
                                      : item.productQty
                                  }
                                  onChange={(e) =>
                                    handleUpdateParamRow(item.id, 'productQty', e.target.value)
                                  }
                                  className={`w-full p-1.5 border rounded-lg font-mono font-bold text-center outline-none focus:ring-1 focus:ring-purple-500 ${
                                    !isQtyValid
                                      ? 'border-rose-400 bg-rose-50 text-rose-700'
                                      : isProductValid
                                      ? 'border-purple-300 bg-white text-purple-800'
                                      : 'border-slate-300 bg-white text-slate-700'
                                  }`}
                                  title="Wajib diisi minimal 1 (mengalikan harga produk & mengurangi stok saat POS selesai)"
                                />
                              </td>
                              <td className="p-2">
                                <input
                                  type="text"
                                  required
                                  placeholder="Hasil..."
                                  value={item.result}
                                  onChange={(e) =>
                                    handleUpdateParamRow(item.id, 'result', e.target.value)
                                  }
                                  className="w-full p-1.5 border border-slate-300 rounded-lg font-mono font-extrabold text-purple-700 bg-white focus:ring-1 focus:ring-purple-500 outline-none"
                                />
                              </td>
                              <td className="p-2">
                                <input
                                  type="text"
                                  placeholder="mg/dL"
                                  value={item.unit}
                                  onChange={(e) =>
                                    handleUpdateParamRow(item.id, 'unit', e.target.value)
                                  }
                                  className="w-full p-1.5 border border-slate-300 rounded-lg font-mono bg-white"
                                />
                              </td>
                              <td className="p-2">
                                <input
                                  type="text"
                                  placeholder="70 - 200"
                                  value={item.referenceRange}
                                  onChange={(e) =>
                                    handleUpdateParamRow(item.id, 'referenceRange', e.target.value)
                                  }
                                  className="w-full p-1.5 border border-slate-300 rounded-lg font-mono bg-white"
                                />
                              </td>
                              <td className="p-2">
                                <select
                                  value={item.status}
                                  onChange={(e) =>
                                    handleUpdateParamRow(item.id, 'status', e.target.value as any)
                                  }
                                  className={`w-full p-1.5 border rounded-lg font-bold ${
                                    item.status === 'Tinggi' ||
                                    item.status === 'Kritis' ||
                                    item.status === 'Abnormal'
                                      ? 'bg-rose-50 text-rose-700 border-rose-300'
                                      : item.status === 'Rendah'
                                      ? 'bg-sky-50 text-sky-700 border-sky-300'
                                      : 'bg-emerald-50 text-emerald-700 border-emerald-300'
                                  }`}
                                >
                                  <option value="Normal">Normal</option>
                                  <option value="Tinggi">Tinggi</option>
                                  <option value="Rendah">Rendah</option>
                                  <option value="Kritis">Kritis</option>
                                  <option value="Abnormal">Abnormal</option>
                                </select>
                              </td>
                              <td className="p-2">
                                <input
                                  type="text"
                                  placeholder="Catatan..."
                                  value={item.notes || ''}
                                  onChange={(e) =>
                                    handleUpdateParamRow(item.id, 'notes', e.target.value)
                                  }
                                  className="w-full p-1.5 border border-slate-300 rounded-lg text-slate-600 bg-white"
                                />
                              </td>
                              <td className="p-2">
                                <input
                                  type="number"
                                  min="0"
                                  placeholder="0"
                                  value={item.price !== undefined && item.price !== null ? item.price : ''}
                                  onChange={(e) =>
                                    handleUpdateParamRow(item.id, 'price', e.target.value)
                                  }
                                  className="w-full p-1.5 border border-slate-300 rounded-lg font-mono font-bold text-right text-slate-800 bg-white focus:ring-1 focus:ring-purple-500"
                                  title="Terisi otomatis dari Harga Jual Klinik Master Data Produk × QTY (dapat diedit manual)"
                                />
                              </td>
                              <td className="p-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveParamRow(item.id)}
                                  className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition"
                                  title="Hapus baris"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Anchored Floating Searchable Dropdown: Parameter Uji Standar (sinkron template paket) */}
                {activeParamDropdown && filteredClinicalParams.length > 0 && (
                  <div
                    style={{
                      position: 'fixed',
                      top: activeParamDropdown.openUp ? undefined : activeParamDropdown.top,
                      bottom: activeParamDropdown.openUp
                        ? window.innerHeight - activeParamDropdown.top
                        : undefined,
                      left: activeParamDropdown.left,
                      width: activeParamDropdown.width
                    }}
                    className="z-[80] bg-white rounded-xl shadow-2xl border border-slate-200 max-h-60 overflow-y-auto divide-y divide-slate-100"
                  >
                    {filteredClinicalParams.map((std) => {
                      const stdRange =
                        customPatientGender === 'Perempuan' ? std.rangeFemale : std.rangeMale;
                      return (
                        <button
                          key={std.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSelectStandardParam(activeParamDropdown.rowId, std);
                          }}
                          className="w-full text-left px-3 py-2 hover:bg-purple-50 transition flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">{std.name}</div>
                            <div className="text-[10px] text-slate-500">{std.category}</div>
                          </div>
                          <div className="text-right shrink-0 font-mono text-[10px]">
                            <div className="font-bold text-purple-700">{stdRange}</div>
                            <div className="text-slate-500">{std.unit}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Anchored Floating Searchable Dropdown: Master Data Produk */}
                {activeProductDropdown && (
                  <div
                    style={{
                      position: 'fixed',
                      top: activeProductDropdown.openUp ? undefined : activeProductDropdown.top,
                      bottom: activeProductDropdown.openUp
                        ? window.innerHeight - activeProductDropdown.top
                        : undefined,
                      left: activeProductDropdown.left,
                      width: activeProductDropdown.width
                    }}
                    className="z-[80] bg-white rounded-xl shadow-2xl border border-purple-200 max-h-64 overflow-y-auto divide-y divide-slate-100"
                  >
                    {filteredLabProducts.length === 0 ? (
                      <div className="px-3 py-3 text-center text-[11px] text-slate-400">
                        Produk tidak ditemukan di Master Data Produk.
                      </div>
                    ) : (
                      filteredLabProducts.map((med) => {
                        const isBlockedOutOfStock =
                          !allowZeroOrNegativeStock && (Number(med.stock) || 0) <= 0;
                        return (
                          <button
                            key={med.id}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectProductForRow(activeProductDropdown.rowId, med);
                            }}
                            className={`w-full text-left px-3 py-2 transition flex items-center justify-between gap-2 text-xs ${
                              isBlockedOutOfStock
                                ? 'bg-rose-50/50 opacity-70 cursor-not-allowed hover:bg-rose-50'
                                : 'hover:bg-purple-50 cursor-pointer'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 truncate flex items-center gap-1.5">
                                <span className="truncate">{med.name}</span>
                                {isBlockedOutOfStock && (
                                  <span className="px-1.5 py-0.5 rounded bg-rose-100 border border-rose-200 text-rose-700 text-[9px] font-extrabold shrink-0">
                                    Terkunci
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                                <MedicineCategorySymbol category={med.category} size="xs" />
                                <span>· Stok:</span>{' '}
                                <span
                                  className={`font-mono font-bold ${
                                    med.stock <= 0 ? 'text-rose-600' : 'text-emerald-700'
                                  }`}
                                >
                                  {med.stock} {med.satuanKecil || med.unit}
                                </span>
                              </div>
                            </div>
                            <div className="text-right shrink-0 font-mono text-purple-700">
                              <div className="font-extrabold text-[11px]">
                                Rp {(Number(med.sellPriceKlinik) || Number(med.sellPrice) || 0).toLocaleString('id-ID')}
                              </div>
                              <div className="text-[9px] font-sans text-slate-500">Harga Klinik</div>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {/* Section 3: Input BHP / Bahan Habis Pakai (Opsional — Pencarian Memori Lokal Hemat Kuota Supabase) */}
              <div className="space-y-2 p-3.5 bg-teal-50/40 rounded-2xl border border-teal-200/80">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-extrabold text-teal-900 text-[11px] uppercase tracking-wider flex items-center gap-1.5">
                      <Package className="w-3.5 h-3.5 text-teal-600" />
                      <span>3. Bahan Habis Pakai / BHP ({bhpItems.length} Item · Opsional)</span>
                    </span>
                    <label
                      className="flex items-center gap-1.5 text-[10px] font-bold text-teal-800 bg-white px-2 py-0.5 rounded-lg border border-teal-200 cursor-pointer select-none"
                      title="Filter produk Master Data khusus kategori Alat Kesehatan / BHP / BMHP secara lokal tanpa membebani kuota Supabase"
                    >
                      <input
                        type="checkbox"
                        checked={onlyAlkesBhpFilter}
                        onChange={(e) => setOnlyAlkesBhpFilter(e.target.checked)}
                        className="w-3 h-3 accent-teal-600 rounded cursor-pointer"
                      />
                      <span>Khusus Alkes/BHP ({alkesBhpCatalog.length})</span>
                    </label>
                  </div>

                  <button
                    type="button"
                    onClick={handleAddBhpRow}
                    className="px-3 py-1.5 bg-teal-700 hover:bg-teal-800 text-white rounded-xl font-bold text-xs flex items-center gap-1 transition cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah BHP</span>
                  </button>
                </div>

                {bhpItems.length === 0 ? (
                  <p className="text-[11px] text-teal-800/80 bg-white/80 border border-dashed border-teal-200 rounded-xl px-3 py-2.5">
                    Belum ada BHP tambahan (contoh: Blood Lancet, Alcohol Swab, Handscoon, Kapas, Spuit). Klik <strong>+ Tambah BHP</strong> jika pemeriksaan menggunakan bahan habis pakai di luar produk parameter uji.
                  </p>
                ) : (
                  <>
                    <div className="border border-teal-200 rounded-xl bg-white overflow-x-auto lg:overflow-x-visible shadow-xs">
                      <table className="w-full text-left text-[11px] border-collapse">
                        <thead>
                          <tr className="bg-teal-50/90 border-b border-teal-200 text-teal-900 font-bold uppercase text-[10px]">
                            <th className="px-2 py-2 min-w-[210px]">Nama BHP / Alkes (Master Data) *</th>
                            <th className="px-1.5 py-2 w-16 text-center whitespace-nowrap">QTY *</th>
                            <th className="px-1.5 py-2 w-24 whitespace-nowrap">Satuan</th>
                            <th className="px-1.5 py-2 min-w-[140px]">Catatan BHP</th>
                            <th
                              className="px-1.5 py-2 w-28 text-right whitespace-nowrap"
                              title="Otomatis dari Harga Jual Klinik × QTY (dapat diubah ke 0 jika sudah termasuk tarif lab)"
                            >
                              Harga (Rp)
                            </th>
                            <th className="px-1.5 py-2 w-10 text-center">Hapus</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {bhpItems.map((bhp) => {
                            const isEditingBhp = activeBhpDropdown?.rowId === bhp.id;
                            const bhpInputValue = isEditingBhp
                              ? activeBhpDropdown.query
                              : bhp.productName || '';
                            const isBhpValid = hasValidBhpSelection(bhp);
                            const isBhpQtyValid = hasValidBhpQty(bhp);
                            const matchedMed = bhp.productId
                              ? medicines.find((m) => m.id === bhp.productId)
                              : undefined;
                            const unitOptions: string[] = matchedMed
                              ? Array.from(
                                  new Set(
                                    getMedicineUnitOptions(matchedMed)
                                      .map((opt) => opt.unit)
                                      .filter(Boolean)
                                  )
                                )
                              : [bhp.unit || 'Pcs'];

                            return (
                              <tr key={bhp.id} className="hover:bg-teal-50/30 align-middle">
                                <td className="p-2">
                                  <div className="relative flex items-center">
                                    <input
                                      type="text"
                                      required
                                      placeholder="Cari BHP (Lancet, Alcohol Swab, Handscoon...)"
                                      value={bhpInputValue}
                                      onFocus={(e) => {
                                        setActiveParamDropdown(null);
                                        setActiveProductDropdown(null);
                                        setActiveAnalystDropdown(null);
                                        const rect = computeDropdownRect(e.currentTarget, 320);
                                        setActiveBhpDropdown({
                                          rowId: bhp.id,
                                          query: bhp.productName || '',
                                          ...rect
                                        });
                                      }}
                                      onChange={(e) => {
                                        const q = e.target.value;
                                        const rect = computeDropdownRect(e.currentTarget, 320);
                                        setActiveBhpDropdown({
                                          rowId: bhp.id,
                                          query: q,
                                          ...rect
                                        });
                                        if (q.trim() === '' && bhp.productId) {
                                          handleSelectBhpProductForRow(bhp.id, null);
                                        }
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Escape') {
                                          setActiveBhpDropdown(null);
                                        } else if (
                                          e.key === 'Enter' &&
                                          activeBhpDropdown?.rowId === bhp.id &&
                                          filteredBhpProducts.length > 0
                                        ) {
                                          e.preventDefault();
                                          handleSelectBhpProductForRow(bhp.id, filteredBhpProducts[0]);
                                        }
                                      }}
                                      onBlur={() => {
                                        setTimeout(() => {
                                          setActiveBhpDropdown((curr) =>
                                            curr?.rowId === bhp.id ? null : curr
                                          );
                                        }, 160);
                                      }}
                                      className={`w-full p-1.5 pr-6 border rounded-lg text-xs outline-none focus:ring-1 focus:ring-teal-500 ${
                                        isBhpValid
                                          ? 'border-teal-300 bg-teal-50/40 font-bold text-teal-900'
                                          : 'border-rose-300 bg-rose-50/40 text-slate-700'
                                      }`}
                                    />
                                    {bhp.productId && (
                                      <button
                                        type="button"
                                        onMouseDown={(e) => {
                                          e.preventDefault();
                                          handleSelectBhpProductForRow(bhp.id, null);
                                        }}
                                        className="absolute right-1.5 text-slate-400 hover:text-rose-600 p-0.5 rounded"
                                        title="Hapus pilihan BHP"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                                <td className="p-2">
                                  <input
                                    type="number"
                                    required
                                    min={1}
                                    step={1}
                                    value={bhp.qty || ''}
                                    onChange={(e) => handleUpdateBhpRow(bhp.id, 'qty', e.target.value)}
                                    className={`w-full p-1.5 border rounded-lg font-mono font-bold text-center outline-none focus:ring-1 focus:ring-teal-500 ${
                                      !isBhpQtyValid
                                        ? 'border-rose-400 bg-rose-50 text-rose-700'
                                        : 'border-teal-300 bg-white text-teal-900'
                                    }`}
                                  />
                                </td>
                                <td className="p-2">
                                  {unitOptions.length > 1 ? (
                                    <select
                                      value={bhp.unit}
                                      onChange={(e) => handleUpdateBhpRow(bhp.id, 'unit', e.target.value)}
                                      className="w-full p-1.5 border border-slate-300 rounded-lg font-mono bg-white text-slate-800 outline-none focus:ring-1 focus:ring-teal-500"
                                    >
                                      {unitOptions.map((u) => (
                                        <option key={u} value={u}>
                                          {u}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <span className="inline-block w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-center text-slate-700">
                                      {bhp.unit || 'Pcs'}
                                    </span>
                                  )}
                                </td>
                                <td className="p-2">
                                  <div className="space-y-1.5">
                                    <input
                                      type="text"
                                      placeholder="Catatan tambahan (opsional)..."
                                      value={bhp.notes || ''}
                                      onChange={(e) => handleUpdateBhpRow(bhp.id, 'notes', e.target.value)}
                                      className="w-full p-1.5 border border-slate-300 rounded-lg text-slate-700 bg-white outline-none focus:ring-1 focus:ring-teal-500"
                                    />
                                    <label
                                      className={`inline-flex items-center gap-1.5 text-[10px] font-bold px-2 py-0.5 rounded-md border cursor-pointer select-none transition ${
                                        bhp.includedInPackage
                                          ? 'bg-teal-100 text-teal-900 border-teal-300'
                                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-teal-50 hover:text-teal-800'
                                      }`}
                                      title="Jika dicentang, harga BHP otomatis termasuk dalam tarif cek lab tanpa menambah subtotal tagihan pasien (stok & HPP BHP tetap terpotong)"
                                    >
                                      <input
                                        type="checkbox"
                                        checked={Boolean(bhp.includedInPackage)}
                                        onChange={(e) =>
                                          handleUpdateBhpRow(
                                            bhp.id,
                                            'includedInPackage',
                                            e.target.checked
                                          )
                                        }
                                        className="w-3 h-3 accent-teal-600 rounded cursor-pointer"
                                      />
                                      <span>Harga termasuk paket</span>
                                    </label>
                                  </div>
                                </td>
                                <td className="p-2">
                                  <div className="space-y-1">
                                    <input
                                      type="number"
                                      min="0"
                                      placeholder="0"
                                      disabled={Boolean(bhp.includedInPackage)}
                                      value={bhp.price !== undefined && bhp.price !== null ? bhp.price : ''}
                                      onChange={(e) => handleUpdateBhpRow(bhp.id, 'price', e.target.value)}
                                      className={`w-full p-1.5 border rounded-lg font-mono font-bold text-right focus:ring-1 focus:ring-teal-500 ${
                                        bhp.includedInPackage
                                          ? 'border-teal-200 bg-teal-50/70 text-slate-400 line-through cursor-not-allowed'
                                          : 'border-slate-300 text-slate-800 bg-white'
                                      }`}
                                      title={
                                        bhp.includedInPackage
                                          ? 'Termasuk paket cek lab (Rp 0 ditambahkan ke tagihan pasien)'
                                          : 'Otomatis dari Harga Jual Klinik × QTY (atau centang Harga termasuk paket agar tidak menambah tagihan)'
                                      }
                                    />
                                    {bhp.includedInPackage && (
                                      <div className="text-[9px] font-extrabold text-teal-700 text-right">
                                        Include Paket (+Rp 0)
                                      </div>
                                    )}
                                  </div>
                                </td>
                                <td className="p-2 text-center">
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveBhpRow(bhp.id)}
                                    className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition"
                                    title="Hapus baris BHP"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    {(() => {
                      const billedBhpSubtotal = bhpItems.reduce(
                        (acc, b) => acc + (b.includedInPackage ? 0 : Number(b.price) || 0),
                        0
                      );
                      const includedBhpValue = bhpItems.reduce(
                        (acc, b) => acc + (b.includedInPackage ? Number(b.price) || 0 : 0),
                        0
                      );
                      const paramSubtotal = testItems.reduce(
                        (acc, it) => acc + (Number(it.price) || 0),
                        0
                      );
                      return (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-teal-800">
                          <span>
                            Stok BHP tetap otomatis terpotong saat POS selesai / Mutasi Susulan meskipun dicentang <strong>Harga termasuk paket</strong>.
                          </span>
                          <div className="flex flex-wrap items-center gap-2 font-mono font-extrabold text-teal-900">
                            <span>
                              Tagihan BHP: Rp {billedBhpSubtotal.toLocaleString('id-ID')}
                            </span>
                            {includedBhpValue > 0 && (
                              <span className="text-teal-700 font-bold">
                                (Include Paket: Rp {includedBhpValue.toLocaleString('id-ID')})
                              </span>
                            )}
                            <span className="px-2 py-0.5 rounded bg-teal-100 border border-teal-300 text-teal-950">
                              Subtotal Cek Lab: Rp {(paramSubtotal + billedBhpSubtotal).toLocaleString('id-ID')}
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                  </>
                )}

                {/* Anchored Floating Searchable Dropdown: Master Data BHP / Alkes (In-Memory) */}
                {activeBhpDropdown && (
                  <div
                    style={{
                      position: 'fixed',
                      top: activeBhpDropdown.openUp ? undefined : activeBhpDropdown.top,
                      bottom: activeBhpDropdown.openUp
                        ? window.innerHeight - activeBhpDropdown.top
                        : undefined,
                      left: activeBhpDropdown.left,
                      width: activeBhpDropdown.width
                    }}
                    className="z-[80] bg-white rounded-xl shadow-2xl border border-teal-200 max-h-64 overflow-y-auto divide-y divide-slate-100"
                  >
                    {filteredBhpProducts.length === 0 ? (
                      <div className="px-3 py-3 text-center text-[11px] text-slate-500">
                        Produk BHP tidak ditemukan.{' '}
                        {onlyAlkesBhpFilter && (
                          <span className="block text-[10px] text-teal-700 mt-0.5">
                            Lepas centang &ldquo;Khusus Alkes/BHP&rdquo; untuk mencari seluruh Master Data Produk.
                          </span>
                        )}
                      </div>
                    ) : (
                      filteredBhpProducts.map((med) => {
                        const isBlockedOutOfStock =
                          !allowZeroOrNegativeStock && (Number(med.stock) || 0) <= 0;
                        return (
                          <button
                            key={med.id}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectBhpProductForRow(activeBhpDropdown.rowId, med);
                            }}
                            className={`w-full text-left px-3 py-2 transition flex items-center justify-between gap-2 text-xs ${
                              isBlockedOutOfStock
                                ? 'bg-rose-50/50 opacity-70 cursor-not-allowed hover:bg-rose-50'
                                : 'hover:bg-teal-50 cursor-pointer'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 truncate flex items-center gap-1.5">
                                <span className="truncate">{med.name}</span>
                                {isBlockedOutOfStock && (
                                  <span className="px-1.5 py-0.5 rounded bg-rose-100 border border-rose-200 text-rose-700 text-[9px] font-extrabold shrink-0">
                                    Terkunci
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                                <MedicineCategorySymbol category={med.category} size="xs" />
                                <span>· Stok:</span>{' '}
                                <span
                                  className={`font-mono font-bold ${
                                    med.stock <= 0 ? 'text-rose-600' : 'text-emerald-700'
                                  }`}
                                >
                                  {med.stock} {med.satuanKecil || med.unit}
                                </span>
                              </div>
                            </div>
                            <div className="text-right shrink-0 font-mono text-teal-700">
                              <div className="font-extrabold text-[11px]">
                                Rp {(Number(med.sellPriceKlinik) || Number(med.sellPrice) || 0).toLocaleString('id-ID')}
                              </div>
                              <div className="text-[9px] font-sans text-slate-500">Harga Klinik</div>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {/* Section 4: Kesimpulan Klinis */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1">
                    <label className="block font-bold text-slate-700">
                      Kesimpulan &amp; Catatan Hasil Laborat
                    </label>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                          isConclusionManual
                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                            : 'bg-purple-50 text-purple-700 border-purple-200'
                        }`}
                      >
                        {isConclusionManual
                          ? 'Diedit Manual'
                          : 'Auto Diagnosa (Interpretasi & TD)'}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          syncAutoConclusion(testItems, bloodPressure, customPatientGender, true)
                        }
                        className="text-[10px] font-bold text-purple-700 hover:text-purple-900 bg-white hover:bg-purple-50 border border-purple-200 px-2 py-0.5 rounded transition flex items-center gap-1 cursor-pointer"
                        title="Generate ulang kesimpulan otomatis berdasarkan Interpretasi parameter & Tekanan Darah"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>Sinkronkan Otomatis</span>
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={3}
                    value={conclusion}
                    onChange={(e) => {
                      const val = e.target.value;
                      setConclusion(val);
                      setIsConclusionManual(val.trim() !== '');
                    }}
                    placeholder="Terisi otomatis dalam bahasa diagnosa dari Interpretasi parameter & Tekanan Darah (mis. Hiperkolesterolemia; Hipertensi Derajat 1)..."
                    className="w-full p-2.5 border border-slate-300 rounded-xl bg-white outline-none focus:ring-2 focus:ring-purple-500 text-slate-800 font-medium"
                  />
                </div>

                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Petugas / Analis (Data Pegawai)
                      </label>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={analystName}
                          placeholder="Cari pegawai atau ketik nama petugas/analis..."
                          onFocus={(e) => {
                            setActiveParamDropdown(null);
                            setActiveProductDropdown(null);
                            setActiveBhpDropdown(null);
                            const rect = computeDropdownRect(e.currentTarget, 240);
                            setActiveAnalystDropdown({
                              ...rect,
                              showAll:
                                !analystName.trim() ||
                                activeStaffOptions.some((s) => s.name === analystName)
                            });
                          }}
                          onChange={(e) => {
                            const val = e.target.value;
                            setAnalystName(val);
                            const rect = computeDropdownRect(e.currentTarget, 240);
                            setActiveAnalystDropdown({
                              ...rect,
                              showAll: val.trim() === ''
                            });
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              setActiveAnalystDropdown(null);
                            } else if (e.key === 'Enter' && activeAnalystDropdown && filteredAnalystOptions.length > 0) {
                              e.preventDefault();
                              setAnalystName(filteredAnalystOptions[0].name);
                              setActiveAnalystDropdown(null);
                            }
                          }}
                          onBlur={() => {
                            setTimeout(() => {
                              setActiveAnalystDropdown(null);
                            }, 160);
                          }}
                          className="w-full pl-8 pr-12 py-2 border border-slate-300 rounded-xl font-bold bg-white text-slate-800 outline-none focus:ring-2 focus:ring-purple-500"
                        />
                        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                          {analystName && (
                            <button
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setAnalystName('');
                                const inputEl = e.currentTarget.closest('.relative')?.querySelector('input');
                                if (inputEl instanceof HTMLElement) {
                                  const rect = computeDropdownRect(inputEl, 240);
                                  setActiveAnalystDropdown({ ...rect, showAll: true });
                                }
                              }}
                              className="p-0.5 text-slate-400 hover:text-rose-600 rounded"
                              title="Bersihkan nama petugas"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                        </div>

                        {activeAnalystDropdown && activeStaffOptions.length > 0 && (
                          <div
                            style={{
                              position: 'fixed',
                              top: activeAnalystDropdown.openUp ? undefined : activeAnalystDropdown.top,
                              bottom: activeAnalystDropdown.openUp
                                ? window.innerHeight - activeAnalystDropdown.top
                                : undefined,
                              left: activeAnalystDropdown.left,
                              width: activeAnalystDropdown.width
                            }}
                            className="z-[80] bg-white rounded-xl shadow-2xl border border-slate-200 max-h-52 overflow-y-auto divide-y divide-slate-100"
                          >
                            {filteredAnalystOptions.length === 0 ? (
                              <div className="px-3 py-2.5 text-[11px] text-slate-500">
                                Tidak ditemukan di Data Pegawai. Tetap gunakan nama manual:{' '}
                                <strong className="text-purple-700">&ldquo;{analystName}&rdquo;</strong>
                              </div>
                            ) : (
                              filteredAnalystOptions.map((st) => {
                                const isSelected = st.name === analystName;
                                return (
                                  <button
                                    key={st.id}
                                    type="button"
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      setAnalystName(st.name);
                                      setActiveAnalystDropdown(null);
                                    }}
                                    className={`w-full text-left px-3 py-2 hover:bg-purple-50 transition flex items-center justify-between gap-2 text-xs ${
                                      isSelected ? 'bg-purple-50/70' : ''
                                    }`}
                                  >
                                    <div className="min-w-0">
                                      <div className="font-bold text-slate-900 truncate">{st.name}</div>
                                      <div className="text-[10px] text-slate-500 truncate">{st.role}</div>
                                    </div>
                                    {isSelected && <Check className="w-3.5 h-3.5 text-purple-600 shrink-0" />}
                                  </button>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Biaya Pemeriksaan (Rp)</label>
                      <input
                        type="number"
                        value={cost}
                        onChange={(e) => setCost(parseInt(e.target.value) || 0)}
                        className="w-full p-2 border rounded-xl font-mono font-bold bg-white"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Datalist for autocomplete with clinical standard parameters */}
              <datalist id="clinical-params-list">
                {CLINICAL_STANDARDS.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name} ({s.unit}) · {s.category}
                  </option>
                ))}
              </datalist>

              {/* Action Buttons */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t">
                <div className="text-[11px]">
                  {!labFormValidation.canSubmit && (
                    <span className="inline-flex items-center gap-1.5 text-rose-700 font-semibold bg-rose-50 border border-rose-200 px-3 py-1.5 rounded-xl">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {!labFormValidation.hasItems
                          ? 'Tambahkan minimal 1 parameter uji untuk mengaktifkan tombol simpan.'
                          : labFormValidation.insufficientStockItems.length > 0
                          ? `Diblokir (Stok 0/Minus OFF): ${labFormValidation.insufficientStockItems
                              .map((it) => `${it.name} [stok: ${it.stock}, diminta: ${it.requested} ${it.unit}]`)
                              .join('; ')}.`
                          : labFormValidation.missingProductCount > 0 && labFormValidation.invalidQtyCount > 0
                          ? `Wajib pilih Nama Produk (Master Data) (${labFormValidation.missingProductCount} baris) & isi QTY minimal 1 (${labFormValidation.invalidQtyCount} baris).`
                          : labFormValidation.missingProductCount > 0
                          ? `Wajib pilih Nama Produk (Master Data) pada ${labFormValidation.missingProductCount} baris parameter.`
                          : labFormValidation.invalidQtyCount > 0
                          ? `Wajib isi QTY minimal 1 pada ${labFormValidation.invalidQtyCount} baris parameter.`
                          : labFormValidation.missingBhpProductCount > 0
                          ? `Wajib pilih Nama BHP dari Master Data pada ${labFormValidation.missingBhpProductCount} baris BHP (atau hapus baris kosong).`
                          : `Wajib isi QTY minimal 1 pada ${labFormValidation.invalidBhpQtyCount} baris BHP.`}
                      </span>
                    </span>
                  )}
                </div>

                <div className="flex justify-end gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsFormModalOpen(false)}
                    className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={!labFormValidation.canSubmit}
                    title={
                      labFormValidation.canSubmit
                        ? undefined
                        : 'Wajib pilih Nama Produk (Master Data) dan isi QTY minimal 1 pada setiap baris parameter'
                    }
                    className="px-6 py-2.5 bg-purple-600 hover:bg-purple-700 disabled:bg-slate-300 disabled:text-slate-500 disabled:shadow-none disabled:cursor-not-allowed text-white font-extrabold rounded-xl shadow-md transition flex items-center gap-2"
                  >
                    <Save className="w-4 h-4" />
                    <span>{editingRecord ? 'Perbarui Dokumen Lab' : 'Simpan Dokumen Lab'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL CETAK RESMI HASIL LABORATORIUM ================= */}
      {printRecord && (
        <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4 my-6 border border-slate-300">
            {/* Top Toolbar */}
            <div className="flex items-center justify-between border-b pb-3 print:hidden">
              <span className="font-extrabold text-slate-800 text-sm flex items-center gap-2">
                <Printer className="w-4 h-4 text-purple-600" />
                <span>Lembar Hasil Pemeriksaan Laboratorium Resmi</span>
              </span>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    openPrintWindow('hasil-lab', { labId: printRecord.id }, printRecord);
                  }}
                  className="px-4 py-1.5 bg-purple-600 hover:bg-purple-700 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-sm transition cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Cetak / Print PDF</span>
                </button>
                <button
                  onClick={() => setPrintRecord(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Printable Document Sheet */}
            <div className="p-6 bg-white border border-slate-200 rounded-xl space-y-4 text-xs font-sans text-slate-900 printable-area">
              {/* Kop Klinik Terintegrasi Profil Apotek, APJ, dan DPJ */}
              <div className="border-b-2 border-slate-900 pb-3">
                <div className="flex items-center justify-between gap-4">
                  {pharmacyProfile.logoUrl ? (
                    <div className="w-16 h-16 shrink-0 flex items-center justify-center">
                      <img
                        src={pharmacyProfile.logoUrl}
                        alt="Logo Faskes"
                        className="w-16 h-16 object-contain"
                      />
                    </div>
                  ) : (
                    <div className="w-16 shrink-0" />
                  )}
                  <div className="flex-1 text-center space-y-0.5">
                    <h2 className="text-base font-black tracking-wide uppercase text-slate-900">
                      {pharmacyProfile.name}
                    </h2>
                    <p className="text-[11px] text-slate-600 font-medium">
                      {pharmacyFullAddress} · Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
                    </p>
                    <p className="text-[10px] text-slate-600 font-mono">
                      {[
                        pharmacyProfile.sia ? `SIA: ${pharmacyProfile.sia}` : '',
                        pharmacyProfile.nib ? `NIB: ${pharmacyProfile.nib}` : '',
                        pharmacyProfile.npwp ? `NPWP: ${pharmacyProfile.npwp}` : ''
                      ].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <div className="w-16 shrink-0" />
                </div>
              </div>

              {/* Judul Surat */}
              <div className="text-center space-y-0.5 pt-1">
                <h3 className="text-xs font-black uppercase tracking-wider text-purple-900 underline">
                  SURAT HASIL PEMERIKSAAN LABORATORIUM SEDERHANA (POCT)
                </h3>
                <span className="text-[10px] font-mono text-slate-500">No. Registrasi Lab: {printRecord.id}</span>
              </div>

              {/* Data Pasien & Pemeriksaan */}
              <div className="grid grid-cols-2 gap-4 p-3 bg-slate-50/80 rounded-xl border border-slate-200 text-[11px]">
                <div className="space-y-1">
                  <div className="flex">
                    <span className="w-24 text-slate-500">Nama Pasien</span>
                    <strong className="text-slate-900">: {printRecord.patientName}</strong>
                  </div>
                  <div className="flex">
                    <span className="w-24 text-slate-500">No. RM</span>
                    <span className="font-mono font-bold">: {printRecord.rmId}</span>
                  </div>
                  <div className="flex">
                    <span className="w-24 text-slate-500">Usia / Gender</span>
                    <span>: {printRecord.age} th / {printRecord.gender}</span>
                  </div>
                  {printRecord.bloodPressure && (
                    <div className="flex">
                      <span className="w-24 text-slate-500">Tekanan Darah</span>
                      <span className="font-mono font-bold">: {printRecord.bloodPressure} mmHg</span>
                    </div>
                  )}
                </div>

                <div className="space-y-1">
                  <div className="flex">
                    <span className="w-28 text-slate-500">Tanggal Periksa</span>
                    <span className="font-mono">: {printRecord.date} ({printRecord.time} WIB)</span>
                  </div>
                  <div className="flex">
                    <span className="w-28 text-slate-500">Dokter/Petugas Pengirim</span>
                    <span>: {printRecord.doctorName || dpjProfile.name}</span>
                  </div>
                  <div className="flex">
                    <span className="w-28 text-slate-500">Petugas Analis</span>
                    <span>: {printRecord.analystName}</span>
                  </div>
                </div>
              </div>

              {/* Tabel Hasil */}
              <div className="border border-slate-300 rounded-lg overflow-hidden">
                <table className="w-full text-left text-[11px] border-collapse">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-300 text-slate-700 font-bold uppercase text-[10px]">
                      <th className="p-2 border-r w-8 text-center">No</th>
                      <th className="p-2 border-r">Pemeriksaan</th>
                      <th className="p-2 border-r w-24 text-center">Hasil</th>
                      <th className="p-2 border-r w-20 text-center">Satuan</th>
                      <th className="p-2 border-r w-28 text-center">Nilai Rujukan</th>
                      <th className="p-2 text-center w-24">Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {printRecord.items.map((it, idx) => {
                      const isHigh = it.status === 'Tinggi' || it.status === 'Kritis';
                      const isLow = it.status === 'Rendah';
                      return (
                        <tr key={idx} className={isHigh || isLow ? 'bg-amber-50/30' : ''}>
                          <td className="p-2 border-r text-center font-mono">{idx + 1}</td>
                          <td className="p-2 border-r font-bold text-slate-800">{it.parameter}</td>
                          <td className="p-2 border-r text-center font-mono font-extrabold text-slate-900">
                            {it.result}
                          </td>
                          <td className="p-2 border-r text-center font-mono text-slate-600">{it.unit}</td>
                          <td className="p-2 border-r text-center font-mono text-slate-600">
                            {it.referenceRange || '-'}
                          </td>
                          <td className="p-2 text-center font-bold">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] ${
                                isHigh
                                  ? 'text-rose-700 bg-rose-100'
                                  : isLow
                                  ? 'text-sky-700 bg-sky-100'
                                  : 'text-emerald-700 bg-emerald-100'
                              }`}
                            >
                              {it.status}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Kesimpulan */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                <span className="font-extrabold text-slate-800 text-[10px] uppercase block">
                  Kesimpulan / Catatan Laboratorium:
                </span>
                <p className="text-slate-700 text-xs italic leading-relaxed">
                  "{printRecord.conclusion || 'Hasil pemeriksaan dalam batas normal.'}"
                </p>
              </div>

              {/* Tanda Tangan */}
              <div className="grid grid-cols-2 pt-6 text-center text-xs">
                <div>
                  <span className="text-slate-500 block mb-12">Petugas Pemeriksa / Analis,</span>
                  <strong className="text-slate-900 underline block">{printRecord.analystName}</strong>
                  <span className="text-[10px] text-slate-400">Petugas Laboratorium</span>
                </div>

                {(() => {
                  const examinerCreds = resolveExaminerCredentials(printRecord.doctorName, {
                    staffList,
                    doctors,
                    dpjProfile
                  });
                  return (
                    <div>
                      <span className="text-slate-500 block mb-12">
                        {pharmacyProfile.city}, {printRecord.date}<br />
                        Dokter/Petugas Pemeriksa / Penanggung Jawab,
                      </span>
                      <strong className="text-slate-900 underline block">
                        {examinerCreds.name}
                      </strong>
                      <span className="text-[10px] text-slate-600 font-mono block">
                        {examinerCreds.regLabel}: {examinerCreds.regNumber}
                      </span>
                      {examinerCreds.orgLabel && (
                        <span className="text-[10px] text-slate-400 font-mono block">
                          {examinerCreds.orgLabel}
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODAL KONFIRMASI HAPUS ================= */}
      {recordToDelete && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center gap-3 text-rose-600 font-extrabold text-sm border-b pb-3">
              <Trash2 className="w-5 h-5 text-rose-600" />
              <span>Konfirmasi Hapus Dokumen Lab</span>
            </div>

            <p className="text-slate-600 text-xs leading-relaxed">
              Apakah Anda yakin ingin menghapus dokumen hasil laboratorium{' '}
              <strong className="text-slate-900 font-mono">#{recordToDelete.id}</strong> atas nama pasien{' '}
              <strong className="text-slate-900">{recordToDelete.patientName}</strong>?
            </p>

            <div className="p-3 bg-slate-50 rounded-xl border text-xs text-slate-600 space-y-1">
              <div>Jumlah Parameter: {recordToDelete.items.length} uji</div>
              <div>Tanggal: {recordToDelete.date} ({recordToDelete.time} WIB)</div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setRecordToDelete(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition"
              >
                Batal
              </button>
              <button
                onClick={async () => {
                  const delId = recordToDelete.id;
                  const res = await Promise.resolve(onDeleteLabRecord(delId));
                  setRecordToDelete(null);
                  if (isDemoSandbox || res?.isDemo) {
                    setSyncToast({
                      type: 'success',
                      message: `Dokumen lab #${delId} dihapus dari Mode Demo Sandbox.`
                    });
                  } else if (res && res.success === false) {
                    setSyncToast({
                      type: 'warning',
                      message: res.needsTableSetup
                        ? `Dokumen lab #${delId} dihapus di aplikasi, namun Supabase menolak penghapusan (periksa Skema SQL / RLS DELETE tabel cek_lab).`
                        : `Dokumen lab #${delId} dihapus secara lokal & antre dihapus di Supabase saat sinkronisasi (${res.error || 'offline'}).`
                    });
                  } else {
                    setSyncToast({
                      type: 'success',
                      message: `Dokumen lab #${delId} dihapus permanen & disinkronkan ke Supabase.`
                    });
                  }
                }}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-extrabold rounded-xl text-xs shadow-md transition"
              >
                Hapus Dokumen
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODAL KONFIRMASI MUTASI STOK SUSULAN ================= */}
      {confirmFollowUpRecord && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl border border-slate-200 space-y-4 text-xs">
            <div className="flex items-center gap-3 text-amber-600">
              <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center shrink-0">
                <ArrowRightLeft className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-extrabold text-sm text-slate-900">
                  Konfirmasi Mutasi Stok Susulan
                </h3>
                <p className="text-[11px] text-slate-500">
                  {confirmFollowUpRecord.record.id} · {confirmFollowUpRecord.record.patientName}
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 leading-relaxed text-[11px]">
              Transaksi POS untuk dokumen lab ini belum terdeteksi tertaut otomatis. Lanjutkan mutasi stok susulan jika pembayaran POS sudah selesai secara terpisah di hari sebelumnya.
              <span className="block font-semibold mt-1 text-emerald-800">
                Catatan: Produk yang sudah dimutasi susulan di sini tidak akan dipotong ganda bila dokumen lab ini ditarik ke POS Kasir nanti.
              </span>
            </div>

            <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-48 overflow-y-auto">
              {confirmFollowUpRecord.syncInfo.missingItems.map((item) => (
                <div
                  key={item.medicineId}
                  className="px-3 py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">{item.medicineName}</div>
                    <div className="text-[10px] text-slate-500 font-mono">
                      Saldo saat ini: {item.currentStock} {item.unit}
                    </div>
                  </div>
                  <span className="font-mono font-extrabold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded shrink-0">
                    -{item.missingQty} {item.unit}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setConfirmFollowUpRecord(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSyncingFollowUpStock}
                onClick={async () => {
                  const target = confirmFollowUpRecord.record;
                  setConfirmFollowUpRecord(null);
                  await handleExecuteFollowUpStockSync([target]);
                }}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-extrabold rounded-xl shadow-md transition flex items-center gap-1.5 cursor-pointer"
              >
                <PackageCheck className="w-4 h-4" />
                <span>Ya, Catat Mutasi Susulan</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODAL SKEMA SQL SUPABASE CEK LAB ================= */}
      {isOwnerAdmin && showSchemaModal && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            <div className="p-5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-black text-base text-slate-900 flex items-center gap-2">
                  <Database className="w-4 h-4 text-purple-600" />
                  Skema SQL Supabase — Pemeriksaan &amp; Cek Lab (POCT)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tabel <strong className="font-mono">{labTableInput}</strong> untuk sinkronisasi dokumen pemeriksaan laboratorium pasien secara 2-arah &amp; real-time.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSchemaModal(false)}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <form
                onSubmit={handleSaveTableName}
                className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end bg-slate-50 p-3 rounded-2xl border border-slate-200"
              >
                <div className="flex-1">
                  <label className="block font-bold text-slate-700 mb-1">
                    Nama Tabel Cek Lab di Supabase
                  </label>
                  <input
                    type="text"
                    value={labTableInput}
                    onChange={(e) => setLabTableInput(e.target.value)}
                    disabled={isDemoSandbox}
                    className="w-full p-2 border rounded-xl font-mono font-bold bg-white disabled:opacity-60"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isDemoSandbox || isSyncing}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl font-bold cursor-pointer"
                >
                  Simpan &amp; Tes Koneksi
                </button>
              </form>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-700">
                    Salin &amp; jalankan pada Supabase Dashboard &rarr; SQL Editor:
                  </span>
                  <button
                    type="button"
                    onClick={handleCopySchema}
                    className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedSchema ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedSchema ? 'SQL Tersalin!' : 'Salin SQL'}</span>
                  </button>
                </div>
                <pre className="p-4 rounded-2xl bg-slate-950 text-emerald-300 font-mono text-[11px] overflow-x-auto max-h-80 leading-relaxed">
                  {SUPABASE_LAB_TEST_SQL_SCHEMA}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
