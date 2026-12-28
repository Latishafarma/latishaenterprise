import React, { useState, useRef, useEffect, useMemo, useDeferredValue } from 'react';
import {
  FolderOpen,
  Search,
  Printer,
  FileText,
  Calendar,
  X,
  User,
  HeartPulse,
  Pill,
  Trash2,
  Pencil,
  CheckSquare,
  Square,
  CheckCircle,
  Users,
  Plus,
  AlertCircle,
  Save,
  Clock,
  Activity,
  Check,
  Code,
  Copy,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Stethoscope,
  Tag
} from 'lucide-react';
import { INITIAL_PATIENTS, INITIAL_ICD10_LIST, mergeIcd10Catalog } from '../data/initialData';
import {
  RMERecord,
  EPrescription,
  Staff,
  Doctor,
  Medicine,
  ICD10Item,
  StaffFeeItem,
  PrescriptionItem,
  VitalSign,
  Patient,
  FeeConfig,
  getStaffActiveRoles,
  isClinicalSupportRole
} from '../types';
import { openPrintWindow } from '../utils/printHelper';
import { PaginationControls } from './PaginationControls';
import { useFacilityProfiles, formatPharmacyAddress } from '../utils/facilityProfileHelper';
import {
  SUPABASE_RME_SQL_SCHEMA,
  fetchRmeFromSupabase,
  isDemoRmeId,
  checkPatientInSupabase,
  searchICD10InSupabase,
  getSupabaseConfig,
  deduplicatePatients
} from '../utils/supabaseClient';
import { getDeletedIdsSet } from '../utils/deletionRegistry';
import { useIsOwnerAdmin } from '../utils/roleAccess';
import { demoGetItem, demoSetItem, isDemoMode } from '../utils/demoSandbox';
import {
  resolveSafePatientAge,
  resolveValidNik,
  isValidHumanAge,
  isPlaceholderNik,
  findMatchingPatient
} from '../utils/patientHelper';
import { MedicationLabelConfigurator } from './MedicationLabelConfigurator';
import { ManualRMEModal, ManualRmeSubmitResult } from './ManualRMEModal';
import {
  MedicationLabelItem,
  MedicationLabelLayout,
  buildMedicationLabelItems,
  formatPrescriptionSignaAndWaktu,
  getRacikanIngredientBulletLines,
  isRacikanPrescriptionItem,
  normalizePrescriptionItemForRx,
  saveMedicationLabelPrintPayload,
  syncStoredMedicationLabelWithPrescription
} from '../utils/medicationLabelHelper';
import { RmeRxInputModal, RmeRxSummarySection } from './RmeRxInputModal';
import { evaluate24HourEditWindow } from '../utils/apjEditApprovalGuard';
import { ApjOver24hApprovalModal, ApjApprovalResult } from './ApjOver24hApprovalModal';
import { resolveExaminerCredentials, buildRmeExaminerOptions } from '../utils/examinerHelper';
import { compareTransactionDateTimeDesc } from '../utils/dateSortHelper';

function toRomanNumeral(num: number): string {
  const n = Math.max(1, Math.round(num || 1));
  const map: [number, string][] = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I']
  ];
  let result = '';
  let rem = n;
  for (const [val, sym] of map) {
    while (rem >= val) {
      result += sym;
      rem -= val;
    }
  }
  return result;
}

function formatStandardSigna(dosage: string, unit: string): { latin: string; clearText: string } {
  const raw = (dosage || '3x1 Sesudah Makan').trim();
  const lower = raw.toLowerCase();
  const unitLower = (unit || 'Tablet').toLowerCase();

  let freqLatin = '3 d.d. I';
  const freqMatch = lower.match(/(\d+)\s*[x×]\s*(\d+(?:[.,]\d+)?)/);
  if (freqMatch) {
    const times = parseInt(freqMatch[1], 10) || 1;
    const doseNum = parseFloat(freqMatch[2].replace(',', '.')) || 1;
    const doseRoman = Number.isInteger(doseNum) ? toRomanNumeral(doseNum) : String(doseNum);
    freqLatin = `${times} d.d. ${doseRoman}`;
  } else if (lower.includes('bila perlu') || lower.includes('prn')) {
    freqLatin = 'p.r.n. I';
  }

  let unitLatin = 'tab.';
  if (unitLower.includes('kapsul') || lower.includes('kapsul')) unitLatin = 'caps.';
  else if (unitLower.includes('kaplet') || lower.includes('kaplet')) unitLatin = 'capl.';
  else if (unitLower.includes('botol') || unitLower.includes('sirup') || lower.includes('sendok') || lower.includes('ml')) unitLatin = 'cth.';
  else if (unitLower.includes('tube') || unitLower.includes('salep') || unitLower.includes('krim') || lower.includes('oles')) unitLatin = 'u.e.';
  else if (unitLower.includes('bungkus') || unitLower.includes('puyer') || unitLower.includes('sachet')) unitLatin = 'pulv.';
  else if (unitLower.includes('ampul') || unitLower.includes('vial')) unitLatin = 'inj.';
  else if (unitLower.includes('tetes')) unitLatin = 'gtt.';

  let timeLatin = '';
  if (lower.includes('sesudah makan') || lower.includes('setelah makan') || lower.includes('p.c')) {
    timeLatin = 'p.c.';
  } else if (lower.includes('sebelum makan') || lower.includes('a.c')) {
    timeLatin = 'a.c.';
  } else if (lower.includes('bersama makan') || lower.includes('d.c')) {
    timeLatin = 'd.c.';
  }
  if (lower.includes('malam')) timeLatin = `${timeLatin} h.v.`.trim();
  if (lower.includes('pagi')) timeLatin = `${timeLatin} m.`.trim();
  if (lower.includes('habiskan') || lower.includes('antibiotik')) timeLatin = `${timeLatin} (habiskan)`.trim();

  const latin = `S ${freqLatin} ${unitLatin} ${timeLatin}`.replace(/\s+/g, ' ').trim();
  return { latin, clearText: raw };
}

function lookupPatientForRx(rmId: string, patientName: string): Patient | null {
  try {
    const saved = demoGetItem('latisha_patients');
    const list: Patient[] = saved ? JSON.parse(saved) : INITIAL_PATIENTS;
    return (
      list.find((p) => p.id === rmId || p.name.toLowerCase() === patientName.toLowerCase()) || null
    );
  } catch {
    return (
      INITIAL_PATIENTS.find((p) => p.id === rmId || p.name.toLowerCase() === patientName.toLowerCase()) ||
      null
    );
  }
}

interface RmeCloudResult {
  success: boolean;
  count?: number;
  uploadedCount?: number;
  deletedFlushedCount?: number;
  needsTableSetup?: boolean;
  isDemo?: boolean;
  error?: string;
}

export interface RmeUpdateSyncResult {
  updatedPosIds?: string[];
  updatedFakturIds?: string[];
}

interface RMEHistoryViewProps {
  rmeRecords: RMERecord[];
  patients?: Patient[];
  doctors?: Doctor[];
  staffList?: Staff[];
  medicines?: Medicine[];
  icd10List?: ICD10Item[];
  currentBranchId?: string;
  feeConfig?: FeeConfig;
  onToggleStaffFeeEnabled?: (enabled: boolean) => void | Promise<any>;
  onAddRecord?: (record: RMERecord, prescription?: EPrescription) => Promise<ManualRmeSubmitResult> | void;
  onUpdateRecord?: (record: RMERecord) => RmeUpdateSyncResult | Promise<RmeUpdateSyncResult | void> | void;
  onDeleteRecord?: (id: string) => void | Promise<RmeCloudResult | void>;
  onBulkDeleteRecords?: (ids: string[]) => void | Promise<RmeCloudResult | void>;
  onSyncRmeFromSupabase?: (records: RMERecord[]) => void;
  onSyncRmeSupabase?: () => Promise<RmeCloudResult>;
  onAddIcd10?: (item: ICD10Item) => void;
  needsTableSetup?: boolean;
  isDemoSandbox?: boolean;
}

export const RMEHistoryView: React.FC<RMEHistoryViewProps> = ({
  rmeRecords,
  patients = [],
  doctors = [],
  staffList = [],
  medicines = [],
  icd10List = [],
  currentBranchId = 'BR-01',
  feeConfig,
  onToggleStaffFeeEnabled,
  onAddRecord,
  onUpdateRecord,
  onDeleteRecord,
  onBulkDeleteRecords,
  onSyncRmeFromSupabase,
  onSyncRmeSupabase,
  onAddIcd10,
  needsTableSetup = false,
  isDemoSandbox = false
}) => {
  const { pharmacyProfile, apjProfile, dpjProfile } = useFacilityProfiles();
  const pharmacyFullAddress = formatPharmacyAddress(pharmacyProfile);

  const [isInputRmeModalOpen, setIsInputRmeModalOpen] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedDiagnosisIds, setExpandedDiagnosisIds] = useState<Record<string, boolean>>({});
  const [selectedRecord, setSelectedRecord] = useState<RMERecord | null>(null);
  const [printType, setPrintType] = useState<'rme' | 'copy-resep' | 'surat-sakit' | 'etiket-obat'>('rme');
  const [etiketLabels, setEtiketLabels] = useState<MedicationLabelItem[]>([]);
  const [etiketLayout, setEtiketLayout] = useState<MedicationLabelLayout>('thermal-80');

  const openRmePrintModal = (
    rec: RMERecord,
    initialType: 'rme' | 'copy-resep' | 'surat-sakit' | 'etiket-obat'
  ) => {
    setSelectedRecord(rec);
    setPrintType(initialType);
    setEtiketLabels(buildMedicationLabelItems(rec.prescription || [], medicines));
  };

  // Auto-refresh selectedRecord & etiketLabels whenever rmeRecords or medicines are updated
  useEffect(() => {
    if (!selectedRecord) return;
    const latest = rmeRecords.find((r) => r.id === selectedRecord.id);
    if (!latest) return;
    if (latest !== selectedRecord) {
      setSelectedRecord(latest);
    }
    setEtiketLabels(buildMedicationLabelItems(latest.prescription || [], medicines));
  }, [rmeRecords, medicines, selectedRecord?.id]);

  const handlePrintRmeEtiket = (rec: RMERecord) => {
    const patientInfo = lookupPatientForRx(rec.rmId, rec.patientName);
    saveMedicationLabelPrintPayload({
      rxId: `CRX/${rec.id}`,
      rmId: rec.rmId,
      patientName: rec.patientName,
      patientAge: rec.age ? String(rec.age) : undefined,
      patientGender: rec.gender,
      patientAddress: patientInfo?.address,
      doctorName: rec.doctorName,
      date: rec.date,
      screenedBy: apjProfile.name,
      layout: etiketLayout,
      labels: etiketLabels,
      createdAt: new Date().toISOString()
    });
    openPrintWindow('etiket-obat', { rxId: `CRX/${rec.id}`, layout: etiketLayout });
  };

  // Supabase Integration State
  const isOwnerAdmin = useIsOwnerAdmin();
  const [showRmeSqlModal, setShowRmeSqlModal] = useState(false);
  const [copiedRmeSql, setCopiedRmeSql] = useState(false);
  const [syncRmeLoading, setSyncRmeLoading] = useState(false);
  const [syncRmeNotice, setSyncRmeNotice] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  // Edit Modal State
  const [editingRecord, setEditingRecord] = useState<RMERecord | null>(null);
  const [pendingApjEditRecord, setPendingApjEditRecord] = useState<RMERecord | null>(null);
  const [editPatientName, setEditPatientName] = useState('');
  const [editRmId, setEditRmId] = useState('');
  const [editAge, setEditAge] = useState<number>(0);
  const [editGender, setEditGender] = useState<'Laki-laki' | 'Perempuan'>('Laki-laki');
  const [editNik, setEditNik] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editTime, setEditTime] = useState('');
  const [editDoctorName, setEditDoctorName] = useState('');
  const [isEditDoctorDropdownOpen, setIsEditDoctorDropdownOpen] = useState(false);
  const [isEditDoctorFilterActive, setIsEditDoctorFilterActive] = useState(false);
  const [highlightedEditDoctorIdx, setHighlightedEditDoctorIdx] = useState(0);
  const editDoctorDropdownRef = useRef<HTMLDivElement | null>(null);
  const [editPatientAnomalyNote, setEditPatientAnomalyNote] = useState<string | null>(null);
  const [isEditPatientDropdownOpen, setIsEditPatientDropdownOpen] = useState(false);
  const [highlightedEditPatientIdx, setHighlightedEditPatientIdx] = useState(0);
  const [remoteEditPatients, setRemoteEditPatients] = useState<Patient[]>([]);
  const [isSearchingEditPatients, setIsSearchingEditPatients] = useState(false);
  const editPatientDropdownRef = useRef<HTMLDivElement | null>(null);
  const deferredEditPatientQuery = useDeferredValue(editPatientName);
  const [editVital, setEditVital] = useState<VitalSign>({
    td: '120/80',
    suhu: 36.5,
    nadi: 80,
    spo2: 98,
    bb: 60,
    tb: 165
  });
  const [editSoapS, setEditSoapS] = useState('');
  const [editSoapO, setEditSoapO] = useState('');
  const [editSoapA, setEditSoapA] = useState('');
  const [editSoapP, setEditSoapP] = useState('');
  const [editSelectedIcds, setEditSelectedIcds] = useState<ICD10Item[]>([]);
  const [editIcdQuery, setEditIcdQuery] = useState('');
  const [isEditIcdDropdownOpen, setIsEditIcdDropdownOpen] = useState(false);
  const [highlightedEditIcdIdx, setHighlightedEditIcdIdx] = useState(0);
  const [remoteEditIcds, setRemoteEditIcds] = useState<ICD10Item[]>([]);
  const [isSearchingRemoteIcd, setIsSearchingRemoteIcd] = useState(false);
  const [forceRemoteIcdQuery, setForceRemoteIcdQuery] = useState('');
  const editIcdDropdownRef = useRef<HTMLDivElement | null>(null);
  const deferredEditIcdQuery = useDeferredValue(editIcdQuery);

  // Gabungkan master Supabase/lokal + ICD-10 bawaan (termasuk Kontrasepsi & Neuropati) + diagnosa arsip RME
  const effectiveIcd10Pool = useMemo(
    () => mergeIcd10Catalog(icd10List, rmeRecords),
    [icd10List, rmeRecords]
  );

  const effectiveIcd10ByCode = useMemo(() => {
    const map = new Map<string, ICD10Item>();
    for (const item of effectiveIcd10Pool) {
      const key = String(item.code || '').trim().toUpperCase();
      if (key && !map.has(key)) {
        map.set(key, item);
      }
    }
    return map;
  }, [effectiveIcd10Pool]);

  const extractRecordIcd10Details = (rec: RMERecord): ICD10Item[] => {
    const result: ICD10Item[] = [];
    const seen = new Set<string>();
    const pushUnique = (item: ICD10Item) => {
      const cleanCode = String(item.code || '').trim().toUpperCase();
      if (!cleanCode || cleanCode === '-' || seen.has(cleanCode)) return;
      seen.add(cleanCode);
      const master = effectiveIcd10ByCode.get(cleanCode);
      const providedName = String(item.name || '').trim();
      result.push({
        code: cleanCode,
        name:
          providedName && providedName.toUpperCase() !== cleanCode
            ? providedName
            : master?.name || providedName || cleanCode,
        category:
          String(item.category || '').trim() && item.category !== 'Umum'
            ? String(item.category)
            : master?.category || String(item.category || 'Umum')
      });
    };

    if (Array.isArray(rec.icdList) && rec.icdList.length > 0) {
      rec.icdList.forEach(pushUnique);
    } else if (rec.icdCode && rec.icdCode.trim() && rec.icdCode.trim() !== '-') {
      const codes = rec.icdCode
        .split(/[,;]+/)
        .map((c) => c.trim())
        .filter(Boolean);
      const names = (rec.icdName || '')
        .split(/[;]+/)
        .map((n) => n.trim())
        .filter(Boolean);
      codes.forEach((code, idx) => {
        pushUnique({
          code,
          name: names[idx] || (codes.length === 1 ? rec.icdName || rec.soapA || code : code),
          category: 'Umum'
        });
      });
    } else if (rec.soapA && rec.soapA.trim()) {
      const segments = rec.soapA
        .split(/[;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      segments.forEach((seg) => {
        const match = seg.match(/^([A-Za-z]\d{2}(?:\.\d{1,2})?)\s*[-–:]\s*(.+)$/);
        if (match) {
          pushUnique({ code: match[1].toUpperCase(), name: match[2].trim(), category: 'Umum' });
        }
      });
    }

    return result;
  };

  const localFilteredEditIcds = useMemo(() => {
    const q = deferredEditIcdQuery.trim().toLowerCase();
    if (!q) return effectiveIcd10Pool.slice(0, 35);
    const matches: ICD10Item[] = [];
    for (let i = 0; i < effectiveIcd10Pool.length; i++) {
      const item = effectiveIcd10Pool[i];
      if (
        item.code.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        (item.category || '').toLowerCase().includes(q)
      ) {
        matches.push(item);
        if (matches.length >= 35) break;
      }
    }
    return matches;
  }, [effectiveIcd10Pool, deferredEditIcdQuery]);

  // Low-egress cloud fallback: hanya query Supabase jika minimal 3 huruf DAN hasil lokal kosong (atau diminta manual)
  useEffect(() => {
    if (!editingRecord || !isEditIcdDropdownOpen) return;
    const term = deferredEditIcdQuery.trim();
    const termLower = term.toLowerCase();
    if (term.length < 3 || isDemoSandbox || isDemoMode()) {
      setRemoteEditIcds([]);
      setIsSearchingRemoteIcd(false);
      return;
    }
    const shouldQueryCloud =
      localFilteredEditIcds.length === 0 || forceRemoteIcdQuery === termLower;
    if (!shouldQueryCloud) {
      setRemoteEditIcds([]);
      setIsSearchingRemoteIcd(false);
      return;
    }

    let cancelled = false;
    setIsSearchingRemoteIcd(true);
    const timer = setTimeout(() => {
      searchICD10InSupabase(term)
        .then((results) => {
          if (!cancelled) {
            setRemoteEditIcds(results);
            setIsSearchingRemoteIcd(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setRemoteEditIcds([]);
            setIsSearchingRemoteIcd(false);
          }
        });
    }, 380);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    editingRecord,
    isEditIcdDropdownOpen,
    deferredEditIcdQuery,
    localFilteredEditIcds.length,
    forceRemoteIcdQuery,
    isDemoSandbox
  ]);

  const filteredEditIcds = useMemo(() => {
    if (remoteEditIcds.length === 0) return localFilteredEditIcds;
    const map = new Map<string, ICD10Item>();
    localFilteredEditIcds.forEach((item) => map.set(item.code.toUpperCase(), item));
    remoteEditIcds.forEach((item) => {
      const code = String(item.code || '').trim().toUpperCase();
      if (code && !map.has(code)) map.set(code, item);
    });
    return Array.from(map.values()).slice(0, 35);
  }, [localFilteredEditIcds, remoteEditIcds]);
  const [editAssignedStaff, setEditAssignedStaff] = useState<StaffFeeItem[]>([]);
  const [editPrescription, setEditPrescription] = useState<PrescriptionItem[]>([]);
  const [isEditRxModalOpen, setIsEditRxModalOpen] = useState(false);
  const [openRacikanInEditRxModal, setOpenRacikanInEditRxModal] = useState(false);
  const [openAlkesInEditRxModal, setOpenAlkesInEditRxModal] = useState(false);
  const [editDoctorFee, setEditDoctorFee] = useState<number>(20000);
  const [editMedicalSupportFee, setEditMedicalSupportFee] = useState<number>(5000);
  const [editAdminFee, setEditAdminFee] = useState<number>(1000);
  const [editStaffFeeEnabled, setEditStaffFeeEnabled] = useState<boolean>(
    feeConfig ? feeConfig.rmeStaffFeeEnabled !== false : true
  );
  const effectiveEditStaffFeeEnabled = feeConfig
    ? feeConfig.rmeStaffFeeEnabled !== false
    : editStaffFeeEnabled;
  const [selectedNewMedId, setSelectedNewMedId] = useState('');
  const [medSearchQuery, setMedSearchQuery] = useState('');
  const [isMedDropdownOpen, setIsMedDropdownOpen] = useState(false);
  const [highlightedMedIdx, setHighlightedMedIdx] = useState(0);
  const medDropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (medDropdownRef.current && !medDropdownRef.current.contains(target)) {
        setIsMedDropdownOpen(false);
      }
      if (editPatientDropdownRef.current && !editPatientDropdownRef.current.contains(target)) {
        setIsEditPatientDropdownOpen(false);
      }
      if (editDoctorDropdownRef.current && !editDoctorDropdownRef.current.contains(target)) {
        setIsEditDoctorDropdownOpen(false);
        setIsEditDoctorFilterActive(false);
      }
      if (editIcdDropdownRef.current && !editIcdDropdownRef.current.contains(target)) {
        setIsEditIcdDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Build complete synchronized Dokter/Petugas Pemeriksa dropdown list for Edit e-RME Modal
  const dpjpDoctorOptions = useMemo(
    () =>
      buildRmeExaminerOptions({
        staffList,
        doctors,
        dpjProfile,
        apjProfile,
        rmeRecords
      }),
    [staffList, doctors, dpjProfile, apjProfile, rmeRecords]
  );

  const filteredEditDoctorOptions = useMemo(() => {
    if (!isEditDoctorFilterActive) return dpjpDoctorOptions;
    const q = editDoctorName.trim().toLowerCase();
    if (!q) return dpjpDoctorOptions;
    const matched = dpjpDoctorOptions.filter(
      (opt) =>
        opt.name.toLowerCase().includes(q) ||
        opt.roleLabel.toLowerCase().includes(q) ||
        opt.badge.toLowerCase().includes(q) ||
        opt.license.toLowerCase().includes(q)
    );
    return matched.length > 0 ? matched : dpjpDoctorOptions;
  }, [dpjpDoctorOptions, editDoctorName, isEditDoctorFilterActive]);

  // Debounced remote patient search on Supabase Master Pasien when editing RME
  useEffect(() => {
    if (!editingRecord || !isEditPatientDropdownOpen) return;
    const q = deferredEditPatientQuery.trim();
    if (q.length < 2 || isDemoSandbox || isDemoMode()) {
      setRemoteEditPatients([]);
      setIsSearchingEditPatients(false);
      return;
    }
    const cfg = getSupabaseConfig();
    if (!cfg.url || !cfg.key) return;

    let cancelled = false;
    setIsSearchingEditPatients(true);
    const timer = window.setTimeout(() => {
      checkPatientInSupabase({ query: q })
        .then((res) => {
          if (cancelled) return;
          const matches = res.matches || (res.patient ? [res.patient] : []);
          setRemoteEditPatients(matches);
        })
        .catch(() => {
          if (!cancelled) setRemoteEditPatients([]);
        })
        .finally(() => {
          if (!cancelled) setIsSearchingEditPatients(false);
        });
    }, 260);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [editingRecord, isEditPatientDropdownOpen, deferredEditPatientQuery, isDemoSandbox]);

  const combinedEditPatientPool = useMemo(
    () => deduplicatePatients([...(patients || []), ...remoteEditPatients]),
    [patients, remoteEditPatients]
  );

  const filteredEditPatients = useMemo(() => {
    const q = deferredEditPatientQuery.trim().toLowerCase();
    if (!q) return combinedEditPatientPool.slice(0, 25);
    const matches: Patient[] = [];
    for (let i = 0; i < combinedEditPatientPool.length; i++) {
      const p = combinedEditPatientPool[i];
      if (
        p.name.toLowerCase().includes(q) ||
        (p.noRm || '').toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (p.nik || '').toLowerCase().includes(q) ||
        (p.phone || '').toLowerCase().includes(q)
      ) {
        matches.push(p);
        if (matches.length >= 25) break;
      }
    }
    return matches;
  }, [combinedEditPatientPool, deferredEditPatientQuery]);

  const selectedMedObj = medicines.find((m) => m.id === selectedNewMedId);
  const selectedMedDisplay = selectedMedObj
    ? `${selectedMedObj.name} (${selectedMedObj.satuanKecil || selectedMedObj.unit}) - Stok: ${selectedMedObj.stock}`
    : '';

  const filteredMedOptions = useMemo(() => {
    const q = medSearchQuery.trim().toLowerCase();
    const matched =
      !q || (selectedNewMedId && medSearchQuery === selectedMedDisplay)
        ? medicines
        : medicines.filter(
            (m) =>
              m.name.toLowerCase().includes(q) ||
              (m.kelas || '').toLowerCase().includes(q) ||
              (m.category || '').toLowerCase().includes(q) ||
              (m.kekuatan || '').toLowerCase().includes(q) ||
              (m.barcode || '').toLowerCase().includes(q)
          );
    return matched.slice(0, 50);
  }, [medicines, medSearchQuery, selectedNewMedId, selectedMedDisplay]);

  // Filtered records based on search term (defensively excludes deleted RME tombstones), sorted newest -> oldest by date & time
  const filteredRecords = useMemo(() => {
    const deletedSet = getDeletedIdsSet('rme_records');
    const activeRecords = deletedSet.size > 0
      ? rmeRecords.filter((rec) => rec?.id && !deletedSet.has(String(rec.id).trim()))
      : rmeRecords;
    const q = searchTerm.trim().toLowerCase();
    const matched = !q
      ? activeRecords
      : activeRecords.filter((rec) => {
          const staffNames = rec.assignedStaff
            ? rec.assignedStaff.map((s) => s.staffName.toLowerCase()).join(' ')
            : '';
          return (
            rec.patientName.toLowerCase().includes(q) ||
            rec.rmId.toLowerCase().includes(q) ||
            rec.soapA.toLowerCase().includes(q) ||
            rec.doctorName.toLowerCase().includes(q) ||
            rec.id.toLowerCase().includes(q) ||
            staffNames.includes(q)
          );
        });
    return [...matched].sort((a, b) =>
      compareTransactionDateTimeDesc(
        { date: a.date, time: a.time, tieBreaker: a.id },
        { date: b.date, time: b.time, tieBreaker: b.id }
      )
    );
  }, [rmeRecords, searchTerm]);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(25);

  useEffect(() => {
    setPage(1);
  }, [searchTerm]);

  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedRecords = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRecords.slice(start, start + pageSize);
  }, [filteredRecords, safePage, pageSize]);

  // Checkbox Selection Logic
  const isAllSelected =
    filteredRecords.length > 0 && selectedIds.length === filteredRecords.length;

  const toggleSelectAll = () => {
    if (isAllSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredRecords.map((r) => r.id));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  // Custom in-app Delete Confirmation Modal State (avoids sandboxed iframe window.confirm blocking)
  const [deleteConfirmState, setDeleteConfirmState] = useState<{
    isOpen: boolean;
    type: 'single' | 'bulk';
    id?: string;
    patientName?: string;
    count?: number;
  }>({
    isOpen: false,
    type: 'single'
  });

  const promptDeleteSingle = (id: string, patientName: string) => {
    setDeleteConfirmState({
      isOpen: true,
      type: 'single',
      id,
      patientName
    });
  };

  const promptBulkDelete = () => {
    if (selectedIds.length === 0) return;
    setDeleteConfirmState({
      isOpen: true,
      type: 'bulk',
      count: selectedIds.length
    });
  };

  const handleConfirmExecuteDelete = async () => {
    const targetState = { ...deleteConfirmState };
    const bulkIds = [...selectedIds];
    setDeleteConfirmState({ isOpen: false, type: 'single' });

    if (targetState.type === 'single' && targetState.id) {
      setSelectedIds((prev) => prev.filter((item) => item !== targetState.id));
      if (selectedRecord?.id === targetState.id) {
        setSelectedRecord(null);
      }
      if (onDeleteRecord) {
        const res = await Promise.resolve(onDeleteRecord(targetState.id));
        if (res && !res.success && !res.isDemo) {
          setSyncRmeNotice({
            type: 'info',
            message: res.needsTableSetup
              ? 'Catatan RME dihapus di aplikasi, namun tabel medical_records di Supabase perlu dijalankan ulang Skema SQL-nya.'
              : `Catatan RME dihapus secara lokal dan dijadwalkan untuk dihapus dari Supabase saat koneksi kembali stabil (${res.error || 'Menunggu sinkronisasi'}).`
          });
        }
      }
    } else if (targetState.type === 'bulk') {
      setSelectedIds([]);
      if (selectedRecord && bulkIds.includes(selectedRecord.id)) {
        setSelectedRecord(null);
      }
      if (onBulkDeleteRecords) {
        const res = await Promise.resolve(onBulkDeleteRecords(bulkIds));
        if (res && !res.success && !res.isDemo) {
          setSyncRmeNotice({
            type: 'info',
            message: res.needsTableSetup
              ? 'Data terpilih dihapus di aplikasi, namun tabel medical_records di Supabase perlu dijalankan ulang Skema SQL-nya.'
              : `${bulkIds.length} catatan RME dihapus secara lokal dan antre penghapusan otomatis ke Supabase (${res.error || 'Menunggu sinkronisasi'}).`
          });
        }
      } else if (onDeleteRecord) {
        for (const id of bulkIds) {
          await Promise.resolve(onDeleteRecord(id));
        }
      }
    }
  };

  // Open Edit Modal
  const handleOpenEdit = (rec: RMERecord) => {
    const matchedPat = findMatchingPatient(patients, rec.rmId, rec.patientName, rec.nik);
    const hasInvalidAge = !isValidHumanAge(rec.age) || Number(rec.age) <= 0;
    const hasPlaceholderNik = isPlaceholderNik(rec.nik);
    const resolvedAge =
      !hasInvalidAge && Number(rec.age) > 0
        ? Math.round(Number(rec.age))
        : resolveSafePatientAge(matchedPat, 0);
    const resolvedNik = resolveValidNik(rec.nik, matchedPat?.nik);
    const resolvedGender: 'Laki-laki' | 'Perempuan' =
      (matchedPat?.gender || rec.gender) === 'Perempuan' ? 'Perempuan' : 'Laki-laki';

    const anomalyReasons: string[] = [];
    if (!isValidHumanAge(rec.age)) {
      anomalyReasons.push(
        `Usia tercatat sebelumnya tidak valid (${rec.age} thn)${
          resolvedAge > 0 ? ` — otomatis disesuaikan ke ${resolvedAge} thn dari Master Pasien` : ''
        }`
      );
    }
    if (hasPlaceholderNik && matchedPat?.nik && !isPlaceholderNik(matchedPat.nik)) {
      anomalyReasons.push(`NIK placeholder diganti dengan NIK Master Pasien (${matchedPat.nik})`);
    }
    setEditPatientAnomalyNote(anomalyReasons.length > 0 ? anomalyReasons.join('. ') : null);

    setEditingRecord(rec);
    setEditPatientName(rec.patientName);
    setEditRmId(rec.rmId);
    setEditAge(resolvedAge);
    setEditGender(resolvedGender);
    setEditNik(resolvedNik);
    setIsEditPatientDropdownOpen(false);
    setHighlightedEditPatientIdx(0);
    setRemoteEditPatients([]);
    setEditDate(rec.date);
    setEditTime(rec.time);
    setEditDoctorName(rec.doctorName);
    setEditVital(rec.vitalSign || { td: '', suhu: 0, nadi: 0, spo2: 0, bb: undefined, tb: undefined });
    setEditSoapS(rec.soapS || '');
    setEditSoapO(rec.soapO || '');
    setEditSoapA(rec.soapA || '');
    setEditSoapP(rec.soapP || '');

    // Hydrate selected ICD-10 diagnoses from icdList or icdCode/icdName/soapA
    const initialIcds: ICD10Item[] = [];
    const seenCodes = new Set<string>();
    const pushUniqueIcd = (item: ICD10Item) => {
      const cleanCode = String(item.code || '').trim().toUpperCase();
      if (!cleanCode || seenCodes.has(cleanCode)) return;
      seenCodes.add(cleanCode);
      const fromMaster = effectiveIcd10Pool.find((m) => m.code.toUpperCase() === cleanCode);
      initialIcds.push(
        fromMaster || {
          code: cleanCode,
          name: String(item.name || '').trim() || cleanCode,
          category: String(item.category || 'Umum')
        }
      );
    };

    if (Array.isArray(rec.icdList) && rec.icdList.length > 0) {
      rec.icdList.forEach(pushUniqueIcd);
    } else if (rec.icdCode && rec.icdCode.trim() && rec.icdCode.trim() !== '-') {
      const codes = rec.icdCode
        .split(/[,;]+/)
        .map((c) => c.trim())
        .filter(Boolean);
      const names = (rec.icdName || '')
        .split(/[;]+/)
        .map((n) => n.trim())
        .filter(Boolean);
      codes.forEach((code, idx) => {
        pushUniqueIcd({
          code,
          name: names[idx] || (codes.length === 1 ? rec.icdName || rec.soapA || code : code),
          category: 'Umum'
        });
      });
    } else if (rec.soapA && rec.soapA.trim()) {
      const segments = rec.soapA.split(';').map((s) => s.trim()).filter(Boolean);
      segments.forEach((seg) => {
        const match = seg.match(/^([A-Za-z]\d{2}(?:\.\d{1,2})?)\s*[-–:]\s*(.+)$/);
        if (match) {
          pushUniqueIcd({ code: match[1].toUpperCase(), name: match[2].trim(), category: 'Umum' });
        }
      });
    }

    setEditSelectedIcds(initialIcds);
    setEditIcdQuery('');
    setIsEditIcdDropdownOpen(false);
    setHighlightedEditIcdIdx(0);
    const defaultDocFee = feeConfig?.doctorFee ?? 20000;
    const defaultSupportFee = feeConfig?.medicalSupportFee ?? 5000;
    const defaultAdminFee = feeConfig?.adminFee ?? 1000;

    const docFeeVal =
      rec.doctorFee !== undefined && rec.doctorFee !== null && rec.doctorFee > 0
        ? rec.doctorFee
        : defaultDocFee;
    const supportFeeVal =
      rec.medicalSupportFee !== undefined &&
      rec.medicalSupportFee !== null &&
      rec.medicalSupportFee > 0
        ? rec.medicalSupportFee
        : defaultSupportFee;
    const adminFeeVal =
      rec.adminFee !== undefined && rec.adminFee !== null && rec.adminFee > 0
        ? rec.adminFee
        : defaultAdminFee;

    const globalFeeActive = feeConfig ? feeConfig.rmeStaffFeeEnabled !== false : true;
    const hasActiveFee = feeConfig
      ? globalFeeActive
      : (rec.doctorFee || 0) > 0 ||
        (rec.medicalSupportFee || 0) > 0 ||
        (rec.adminFee || 0) > 0 ||
        (rec.assignedStaff || []).some((s) => (s.fee || 0) > 0);

    setEditStaffFeeEnabled(hasActiveFee);
    setEditDoctorFee(docFeeVal);
    setEditMedicalSupportFee(supportFeeVal);
    setEditAdminFee(adminFeeVal);

    // Populate assigned staff strictly from recorded Petugas Bertugas (tanpa otomatis memasukkan Dokter Pemeriksa)
    setEditAssignedStaff(Array.isArray(rec.assignedStaff) ? [...rec.assignedStaff] : []);

    setEditPrescription(
      rec.prescription ? rec.prescription.map((it) => normalizePrescriptionItemForRx(it)) : []
    );
    setIsEditRxModalOpen(false);
    setOpenRacikanInEditRxModal(false);
    setSelectedNewMedId('');
    setMedSearchQuery('');
    setIsMedDropdownOpen(false);
    setHighlightedMedIdx(0);
  };

  // ICD-10 diagnosis add/remove handlers in Edit Catatan e-RME modal
  const handleAddEditIcd = (item: ICD10Item) => {
    const cleanCode = String(item.code || '').trim().toUpperCase();
    if (!cleanCode) return;
    if (!editSelectedIcds.some((i) => i.code.toUpperCase() === cleanCode)) {
      const next = [...editSelectedIcds, item];
      setEditSelectedIcds(next);
      setEditSoapA(next.map((i) => `${i.code} - ${i.name}`).join('; '));
    }
    setEditIcdQuery('');
    setIsEditIcdDropdownOpen(false);
    setHighlightedEditIcdIdx(0);
  };

  const handleRemoveEditIcd = (code: string) => {
    const target = code.toUpperCase();
    const next = editSelectedIcds.filter((i) => i.code.toUpperCase() !== target);
    setEditSelectedIcds(next);
    setEditSoapA(next.length > 0 ? next.map((i) => `${i.code} - ${i.name}`).join('; ') : '');
  };

  const handleClearAllEditIcds = () => {
    setEditSelectedIcds([]);
    setEditSoapA('');
    setEditIcdQuery('');
    setForceRemoteIcdQuery('');
  };

  const handleAddCustomEditIcdFromSearch = () => {
    const raw = editIcdQuery.trim();
    if (!raw) return;
    const parts = raw.split(/\s*-\s*/);
    const customItem: ICD10Item =
      parts.length >= 2
        ? { code: parts[0].trim().toUpperCase(), name: parts.slice(1).join(' - ').trim(), category: 'Kustom' }
        : { code: `DIAG-${editSelectedIcds.length + 1}`, name: raw, category: 'Kustom' };
    handleAddEditIcd(customItem);
    onAddIcd10?.(customItem);
  };

  // Staff checklist toggle in edit form (tidak mengubah Dokter Pemeriksa)
  const handleToggleStaffInEdit = (staff: Staff) => {
    const exists = editAssignedStaff.find((s) => s.staffId === staff.id || s.staffName === staff.name);
    if (exists) {
      const nextStaff = editAssignedStaff.filter((s) => s.staffId !== staff.id && s.staffName !== staff.name);
      setEditAssignedStaff(nextStaff);
    } else {
      let defaultFee = 5000;
      if (staff.role === 'Dokter') {
        defaultFee = editDoctorFee || 20000;
      } else if (isClinicalSupportRole(staff.role)) defaultFee = editMedicalSupportFee || 5000;
      else if (staff.role === 'Kasir & Front Office') defaultFee = editAdminFee || 1000;

      setEditAssignedStaff([
        ...editAssignedStaff,
        {
          staffId: staff.id,
          staffName: staff.name,
          role: staff.role,
          fee: defaultFee
        }
      ]);
    }
  };

  const handleUpdateStaffFeeInEdit = (staffId: string, fee: number) => {
    setEditAssignedStaff(
      editAssignedStaff.map((s) => (s.staffId === staffId ? { ...s, fee: Math.max(0, fee) } : s))
    );
  };

  // Prescription item management in edit form
  const handleAddMedToEditPrescription = () => {
    if (!selectedNewMedId) return;
    const med = medicines.find((m) => m.id === selectedNewMedId);
    if (!med) return;

    const newItem: PrescriptionItem = {
      medicineId: med.id,
      name: med.name,
      qty: 10,
      unit: med.satuanKecil || med.unit || 'Tablet',
      price: med.sellPriceKlinik || med.sellPrice,
      dosage: '3x1 Tablet Sesudah Makan',
      notes: ''
    };

    setEditPrescription([...editPrescription, newItem]);
    setSelectedNewMedId('');
    setMedSearchQuery('');
    setIsMedDropdownOpen(false);
    setHighlightedMedIdx(0);
  };

  const handleRemoveMedFromEditPrescription = (idx: number) => {
    setEditPrescription(editPrescription.filter((_, i) => i !== idx));
  };

  const handleUpdatePresItem = (idx: number, field: keyof PrescriptionItem, value: any) => {
    setEditPrescription(
      editPrescription.map((item, i) => (i === idx ? { ...item, [field]: value } : item))
    );
  };

  const handleSelectEditPatient = (p: Patient) => {
    const resolvedRm = p.noRm || p.id;
    const safeAge = resolveSafePatientAge(p);
    const safeNik = resolveValidNik(p.nik, '');
    setEditPatientName(p.name);
    setEditRmId(resolvedRm);
    setEditAge(safeAge);
    setEditGender(p.gender === 'Perempuan' ? 'Perempuan' : 'Laki-laki');
    setEditNik(safeNik);
    setEditPatientAnomalyNote(null);
    setIsEditPatientDropdownOpen(false);
    setHighlightedEditPatientIdx(0);
  };

  const editingRecordWindow = useMemo(
    () =>
      editingRecord
        ? evaluate24HourEditWindow({
            date: editingRecord.date,
            time: editingRecord.time,
            id: editingRecord.id
          })
        : null,
    [editingRecord]
  );

  const commitSaveEditRecord = async (updatedRecord: RMERecord, approval?: ApjApprovalResult) => {
    const syncResult = onUpdateRecord ? await Promise.resolve(onUpdateRecord(updatedRecord)) : undefined;

    // Otomatis perbaharui format etiket lama agar sinkron dengan resep terbaru
    const rebuiltLabels = buildMedicationLabelItems(updatedRecord.prescription || [], medicines);
    syncStoredMedicationLabelWithPrescription({
      rxIds: [updatedRecord.id, `CRX/${updatedRecord.id}`],
      rmId: updatedRecord.rmId,
      patientName: updatedRecord.patientName,
      patientAge: updatedRecord.age ? String(updatedRecord.age) : undefined,
      patientGender: updatedRecord.gender,
      doctorName: updatedRecord.doctorName,
      date: updatedRecord.date,
      prescription: updatedRecord.prescription || [],
      medicines
    });
    if (selectedRecord && selectedRecord.id === updatedRecord.id) {
      setSelectedRecord(updatedRecord);
      setEtiketLabels(rebuiltLabels);
    }

    setPendingApjEditRecord(null);
    setEditingRecord(null);
    setIsEditPatientDropdownOpen(false);

    const apjNote = approval
      ? ` (Disetujui APJ/Owner: ${approval.approverName} — Alasan: ${approval.reason})`
      : '';

    if (syncResult && (syncResult.updatedPosIds?.length || syncResult.updatedFakturIds?.length)) {
      const posCount = syncResult.updatedPosIds?.length || 0;
      const fakturCount = syncResult.updatedFakturIds?.length || 0;
      const parts: string[] = [];
      if (posCount > 0) parts.push(`${posCount} transaksi POS Kasir (${syncResult.updatedPosIds!.join(', ')})`);
      if (fakturCount > 0) parts.push(`${fakturCount} Faktur Penjualan (${syncResult.updatedFakturIds!.join(', ')})`);
      setSyncRmeNotice({
        type: 'success',
        message: `Catatan RME ${updatedRecord.patientName} (${updatedRecord.rmId}) diperbarui & otomatis disesuaikan pada ${parts.join(' dan ')}${apjNote}.`
      });
    } else {
      setSyncRmeNotice({
        type: 'success',
        message: `Catatan RME ${updatedRecord.patientName} (${updatedRecord.rmId}) berhasil diperbarui${apjNote}.`
      });
    }
  };

  // Save Edit Form
  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord) return;

    const cleanPatientName = editPatientName.trim() || editingRecord.patientName;
    const cleanRmId = editRmId.trim() || editingRecord.rmId;
    const matchedPat = findMatchingPatient(
      combinedEditPatientPool,
      cleanRmId,
      cleanPatientName,
      editNik
    );

    const finalAge =
      isValidHumanAge(editAge) && Number(editAge) > 0
        ? Math.round(Number(editAge))
        : resolveSafePatientAge(matchedPat, editingRecord.age);
    const finalGender: 'Laki-laki' | 'Perempuan' =
      editGender === 'Perempuan' ? 'Perempuan' : 'Laki-laki';
    const finalNik = resolveValidNik(editNik, matchedPat?.nik);

    const syncedDoctorName = editDoctorName.trim() || editingRecord.doctorName;

    const effectiveDoctorFee = effectiveEditStaffFeeEnabled
      ? Math.max(0, Number(editDoctorFee) || 0)
      : 0;
    const effectiveSupportFee = effectiveEditStaffFeeEnabled
      ? Math.max(0, Number(editMedicalSupportFee) || 0)
      : 0;
    const effectiveAdminFee = effectiveEditStaffFeeEnabled
      ? Math.max(0, Number(editAdminFee) || 0)
      : 0;

    // Hanya catat petugas yang dipilih pada "Petugas Bertugas" (jangan otomatis memasukkan Dokter Pemeriksa)
    const finalAssignedStaff: StaffFeeItem[] = editAssignedStaff.map((item) => {
      if (!effectiveEditStaffFeeEnabled) {
        return { ...item, fee: 0 };
      }
      if (item.role === 'Dokter') {
        return { ...item, fee: effectiveDoctorFee };
      }
      if (isClinicalSupportRole(item.role)) {
        return { ...item, fee: effectiveSupportFee };
      }
      if (item.role === 'Kasir & Front Office') {
        return { ...item, fee: effectiveAdminFee };
      }
      return item;
    });

    const hasAssignedDoctor = finalAssignedStaff.some((s) => s.role === 'Dokter');
    const hasAssignedSupport = finalAssignedStaff.some((s) => isClinicalSupportRole(s.role));
    const hasAssignedAdmin = finalAssignedStaff.some((s) => s.role === 'Kasir & Front Office');

    const trimmedSoapA = editSoapA.trim();
    let finalIcdList: ICD10Item[] = editSelectedIcds;
    if (finalIcdList.length === 0 && trimmedSoapA) {
      const parsedFromText: ICD10Item[] = [];
      trimmedSoapA
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((seg) => {
          const m = seg.match(/^([A-Za-z]\d{2}(?:\.\d{1,2})?)\s*[-–:]\s*(.+)$/);
          if (m) {
            const code = m[1].toUpperCase();
            const master = effectiveIcd10Pool.find((i) => i.code.toUpperCase() === code);
            parsedFromText.push(master || { code, name: m[2].trim(), category: 'Umum' });
          }
        });
      if (parsedFromText.length > 0) {
        finalIcdList = parsedFromText;
      } else {
        finalIcdList = [
          {
            code: editingRecord.icdCode || 'Z00.0',
            name: trimmedSoapA,
            category: 'Umum'
          }
        ];
      }
    }

    const finalIcdCode =
      finalIcdList.length > 0
        ? finalIcdList.map((i) => i.code).join(', ')
        : editingRecord.icdCode || '';
    const finalIcdName =
      finalIcdList.length > 0
        ? finalIcdList.map((i) => i.name).join('; ')
        : trimmedSoapA || editingRecord.icdName || '';
    const finalSoapA =
      trimmedSoapA ||
      (finalIcdList.length > 0
        ? finalIcdList.map((i) => `${i.code} - ${i.name}`).join('; ')
        : editingRecord.soapA);

    const updatedRecord: RMERecord = {
      ...editingRecord,
      patientName: cleanPatientName,
      rmId: cleanRmId,
      age: finalAge,
      gender: finalGender,
      nik: finalNik,
      date: editDate,
      time: editTime,
      doctorName: syncedDoctorName,
      vitalSign: editVital,
      soapS: editSoapS,
      soapO: editSoapO,
      soapA: finalSoapA,
      soapP: editSoapP,
      icdCode: finalIcdCode,
      icdName: finalIcdName,
      icdList: finalIcdList,
      assignedStaff: finalAssignedStaff,
      prescription: editPrescription,
      doctorFee: hasAssignedDoctor ? effectiveDoctorFee : 0,
      medicalSupportFee: hasAssignedSupport ? effectiveSupportFee : 0,
      adminFee: hasAssignedAdmin ? effectiveAdminFee : 0
    };

    if (editingRecordWindow?.isOlderThan24h && !isOwnerAdmin) {
      setPendingApjEditRecord(updatedRecord);
      return;
    }

    await commitSaveEditRecord(updatedRecord);
  };

  return (
    <div className="space-y-4">
      {/* Search & Header */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-wrap justify-between items-center gap-3">
        <div>
          <h3 className="font-extrabold text-sm text-slate-900 flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-emerald-600" />
            Arsip e-RME (Rekam Medis Elektronik) Pasien
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Dokumentasi digital hasil pemeriksaan SOAP, data tim petugas medis bertugas, dan riwayat terapi obat.
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap w-full sm:w-auto">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-full text-[10px] font-bold border border-emerald-300">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              Supabase Live: medical_records
            </span>
            {isOwnerAdmin && (
              <button
                type="button"
                onClick={() => setShowRmeSqlModal(true)}
                className="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-[10px] font-bold flex items-center gap-1 shadow-xs transition-all cursor-pointer"
              >
                <Code className="w-3 h-3 text-emerald-600" />
                <span>Skema SQL e-RME</span>
              </button>
            )}
            <button
              type="button"
              disabled={syncRmeLoading}
              onClick={async () => {
                setSyncRmeLoading(true);
                setSyncRmeNotice(null);
                try {
                  if (onSyncRmeSupabase) {
                    const syncRes = await onSyncRmeSupabase();
                    if (syncRes.isDemo) {
                      setSyncRmeNotice({
                        type: 'info',
                        message: syncRes.error || 'Mode Demo / Sandbox aktif. Sinkronisasi Supabase dinonaktifkan.'
                      });
                    } else if (syncRes.needsTableSetup) {
                      setSyncRmeNotice({
                        type: 'error',
                        message: syncRes.error || 'Tabel medical_records belum siap di Supabase. Silakan jalankan Skema SQL e-RME.'
                      });
                    } else if (!syncRes.success) {
                      setSyncRmeNotice({
                        type: 'error',
                        message: `Gagal menyinkronkan data e-RME: ${syncRes.error || 'Kesalahan jaringan'}`
                      });
                    } else {
                      const flushedText =
                        syncRes.deletedFlushedCount && syncRes.deletedFlushedCount > 0
                          ? ` (${syncRes.deletedFlushedCount} penghapusan dibersihkan di cloud)`
                          : '';
                      setSyncRmeNotice({
                        type: 'success',
                        message: `Sinkronisasi 2-arah e-RME selesai: ${syncRes.count ?? rmeRecords.length} catatan aktif${flushedText}.`
                      });
                    }
                    return;
                  }

                  const fetchRes = await fetchRmeFromSupabase({ forceRefresh: true, forceFull: true });
                  if (fetchRes.error) {
                    setSyncRmeNotice({
                      type: 'error',
                      message: `Gagal mengambil data RME dari Supabase: ${fetchRes.error}`
                    });
                  } else {
                    const deletedSet = getDeletedIdsSet('rme_records');
                    const finalRecs = (fetchRes.data || []).filter(
                      (r) => r?.id && !isDemoRmeId(r.id) && !deletedSet.has(String(r.id).trim())
                    );
                    if (onSyncRmeFromSupabase) {
                      onSyncRmeFromSupabase(finalRecs);
                    }
                    demoSetItem('latisha_rme_records', JSON.stringify(finalRecs));
                    setSyncRmeNotice({
                      type: 'success',
                      message: `Berhasil menarik ${finalRecs.length} catatan e-RME aktif dari Supabase.`
                    });
                  }
                } catch (e: any) {
                  setSyncRmeNotice({
                    type: 'error',
                    message: `Gagal sinkronisasi: ${e?.message || String(e)}`
                  });
                } finally {
                  setSyncRmeLoading(false);
                }
              }}
              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-bold flex items-center gap-1 shadow-xs transition-all disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${syncRmeLoading ? 'animate-spin' : ''}`} />
              <span>{syncRmeLoading ? 'Menyinkronkan...' : 'Sinkronkan'}</span>
            </button>
            <button
              type="button"
              onClick={() => setIsInputRmeModalOpen(true)}
              className="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 active:scale-95 text-white rounded-xl text-[11px] font-extrabold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Input RME</span>
            </button>
          </div>

          <div className="relative w-full sm:w-56">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder="Cari pasien / RM..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-2 border rounded-xl text-xs font-semibold bg-slate-50 focus:bg-white focus:ring-2 focus:ring-sky-500 outline-none"
            />
          </div>

          <div className="bg-slate-100 text-slate-700 font-mono text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 shrink-0">
            {filteredRecords.length} Catatan
          </div>
        </div>
      </div>

      {/* Sync / Cloud Status Banner */}
      {(syncRmeNotice || needsTableSetup || isDemoSandbox) && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${
            syncRmeNotice?.type === 'error' || (!syncRmeNotice && needsTableSetup)
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : syncRmeNotice?.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-amber-50 border-amber-200 text-amber-800'
          }`}
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              {syncRmeNotice?.message ||
                (needsTableSetup
                  ? 'Tabel medical_records belum disiapkan atau terkendala izin RLS di Supabase. Klik "Skema SQL e-RME" untuk menjalankan skrip.'
                  : 'Mode Demo / Sandbox aktif — perubahan data RME tersimpan di ruang simulasi dan tidak mengubah database Supabase produksi.')}
            </span>
          </div>
          {syncRmeNotice && (
            <button
              type="button"
              onClick={() => setSyncRmeNotice(null)}
              className="p-1 rounded-lg hover:bg-black/5 transition cursor-pointer shrink-0"
              aria-label="Tutup notifikasi"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Bulk Action Strip when checkboxes are selected */}
      {selectedIds.length > 0 && (
        <div className="bg-sky-50 border border-sky-200 p-3 rounded-2xl flex flex-wrap items-center justify-between gap-3 animate-fadeIn">
          <div className="flex items-center gap-2">
            <div className="p-1.5 bg-sky-600 text-white rounded-lg">
              <CheckSquare className="w-4 h-4" />
            </div>
            <div>
              <span className="font-extrabold text-xs text-sky-950">
                {selectedIds.length} Catatan RME Dipilih
              </span>
              <p className="text-[11px] text-sky-700">
                Pilih tindakan massal yang ingin diterapkan ke catatan terpilih.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={promptBulkDelete}
              className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Hapus {selectedIds.length} Data Terpilih</span>
            </button>

            <button
              onClick={() => setSelectedIds([])}
              className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
            >
              Batal Pilihan
            </button>
          </div>
        </div>
      )}

      {/* RME Records Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 font-bold uppercase text-slate-600 text-[11px]">
              <tr>
                {/* 1. Checkbox Diawal Tabel */}
                <th className="p-3 w-10 text-center">
                  <input
                    type="checkbox"
                    checked={isAllSelected}
                    onChange={toggleSelectAll}
                    title="Pilih Semua Baris"
                    className="w-4 h-4 rounded text-sky-600 focus:ring-sky-500 border-slate-300 cursor-pointer"
                  />
                </th>

                {/* 2. Tombol Edit & Hapus Diawal Tabel */}
                <th className="p-3 w-32 text-center">Aksi (Edit / Hapus)</th>

                {/* 3. Tanggal & Waktu */}
                <th className="p-3 w-32">Waktu Layanan</th>

                {/* 4. No. RM & Pasien */}
                <th className="p-3 min-w-[150px]">No. RM & Pasien</th>

                {/* 5. Nama Petugas yang Bertugas Sesuai Input Form RME */}
                <th className="p-3 min-w-[200px]">Petugas yang Bertugas (Tim Medis)</th>

                {/* 6. Tanda Vital */}
                <th className="p-3 w-28">Tanda Vital</th>

                {/* 7. Diagnosis (ICD-10) */}
                <th className="p-3 min-w-[180px]">Diagnosis (ICD-10)</th>

                {/* 8. Cetak & Dokumen */}
                <th className="p-3 text-center w-48">Dokumen & Cetak</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
              {paginatedRecords.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-10 text-center text-slate-400 italic">
                    Belum ada catatan rekam medis yang sesuai pencarian.
                  </td>
                </tr>
              ) : (
                paginatedRecords.map((rec) => {
                  const isChecked = selectedIds.includes(rec.id);
                  const isDiagnosisExpanded = Boolean(expandedDiagnosisIds[rec.id]);
                  const icdDetails = extractRecordIcd10Details(rec);
                  const hiddenDiagnosisCount = Math.max(0, icdDetails.length - 1);
                  const primaryDiagnosisText =
                    (rec.soapA && rec.soapA.trim()) ||
                    (icdDetails.length > 0
                      ? icdDetails.map((d) => `${d.code} - ${d.name}`).join('; ')
                      : '-');

                  // Extract assigned staff strictly from Petugas Bertugas
                  const staffAssigned: StaffFeeItem[] = Array.isArray(rec.assignedStaff)
                    ? rec.assignedStaff
                    : [];

                  return (
                    <React.Fragment key={rec.id}>
                    <tr
                      className={`transition-colors ${
                        isChecked ? 'bg-sky-50/70' : isDiagnosisExpanded ? 'bg-emerald-50/30' : 'hover:bg-slate-50'
                      }`}
                    >
                      {/* Checkbox */}
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectOne(rec.id)}
                          className="w-4 h-4 rounded text-sky-600 focus:ring-sky-500 border-slate-300 cursor-pointer"
                        />
                      </td>

                      {/* Tombol Edit & Hapus Diawal Tabel */}
                      <td className="p-3 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(rec)}
                            title="Edit Catatan RME & Petugas"
                            className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 active:scale-95 text-white rounded-lg text-[10px] font-bold transition flex items-center gap-1 shadow-2xs cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Edit</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => promptDeleteSingle(rec.id, rec.patientName)}
                            title="Hapus Catatan RME"
                            className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white rounded-lg text-[10px] font-bold transition flex items-center gap-1 shadow-2xs cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Hapus</span>
                          </button>
                        </div>
                      </td>

                      {/* Tanggal & Waktu */}
                      <td className="p-3 font-mono">
                        <span className="font-bold text-slate-800 block">{rec.date}</span>
                        <span className="text-[10px] text-slate-400 flex items-center gap-0.5">
                          <Clock className="w-2.5 h-2.5" />
                          {rec.time} WIB
                        </span>
                      </td>

                      {/* No. RM & Pasien */}
                      <td className="p-3">
                        <strong className="text-slate-900 block">{rec.patientName}</strong>
                        <span className="text-[10px] font-mono text-sky-700 font-bold block">
                          {rec.rmId} · {rec.gender}, {rec.age} thn
                          {!isValidHumanAge(rec.age) && (
                            <span
                              title="Usia tidak wajar — klik Edit untuk menyesuaikan otomatis dari Master Pasien"
                              className="ml-1.5 inline-flex items-center px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[9px] font-bold"
                            >
                              Periksa Usia
                            </span>
                          )}
                        </span>
                      </td>

                      {/* Nama Petugas yang Bertugas Sesuai Input Form RME */}
                      <td className="p-3">
                        <div className="space-y-1">
                          {staffAssigned.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {staffAssigned.map((st, idx) => (
                                <span
                                  key={idx}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-950 text-[10px] font-medium"
                                >
                                  <Users className="w-2.5 h-2.5 text-indigo-600" />
                                  <span className="font-bold">{st.staffName}</span>
                                  <span className="text-[9px] text-indigo-600 font-semibold">
                                    ({st.role.split('/')[0].trim()})
                                  </span>
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[10px] text-slate-400 italic">
                              Belum ada petugas bertugas dipilih
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Tanda Vital */}
                      <td className="p-3 font-mono text-[11px]">
                        <div>TD: <strong>{rec.vitalSign?.td && rec.vitalSign.td !== '-' ? rec.vitalSign.td : '-'}</strong></div>
                        <div className="text-[10px] text-slate-500">
                          S: {rec.vitalSign?.suhu && rec.vitalSign.suhu > 0 ? `${rec.vitalSign.suhu}°C` : '-'} · N: {rec.vitalSign?.nadi && rec.vitalSign.nadi > 0 ? rec.vitalSign.nadi : '-'}
                        </div>
                      </td>

                      {/* Diagnosis ICD-10 */}
                      <td className="p-3">
                        <span
                          className="px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-800 font-bold border border-emerald-200 text-[11px] block truncate max-w-[220px]"
                          title={primaryDiagnosisText}
                        >
                          {primaryDiagnosisText}
                        </span>
                        {rec.soapS && (
                          <span
                            className="text-[10px] text-slate-400 italic block mt-0.5 truncate max-w-[220px]"
                            title={rec.soapS}
                          >
                            {rec.soapS}
                          </span>
                        )}
                        <div className="pt-1.5 flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedDiagnosisIds((prev) => ({
                                ...prev,
                                [rec.id]: !prev[rec.id]
                              }))
                            }
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold border transition-colors cursor-pointer ${
                              isDiagnosisExpanded
                                ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                                : hiddenDiagnosisCount > 0
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                            }`}
                            title={
                              isDiagnosisExpanded
                                ? 'Sembunyikan detail diagnosis & SOAP'
                                : 'Lihat rincian lengkap diagnosis (ICD-10) dan catatan klinis SOAP'
                            }
                          >
                            {isDiagnosisExpanded ? (
                              <>
                                <span>
                                  Tutup Detail
                                  {icdDetails.length > 0 ? ` (${icdDetails.length} ICD-10)` : ''}
                                </span>
                                <ChevronUp className="w-3 h-3" />
                              </>
                            ) : hiddenDiagnosisCount > 0 ? (
                              <>
                                <span>+{hiddenDiagnosisCount} diagnosis lainnya · Detail</span>
                                <ChevronDown className="w-3 h-3" />
                              </>
                            ) : (
                              <>
                                <span>
                                  Detail{icdDetails.length > 0 ? ` (${icdDetails.length})` : ''}
                                </span>
                                <ChevronDown className="w-3 h-3" />
                              </>
                            )}
                          </button>
                        </div>
                      </td>

                      {/* Dokumen & Cetak */}
                      <td className="p-3 text-center space-x-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openRmePrintModal(rec, 'rme')}
                          className="px-2.5 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-[10px] font-bold transition shadow-2xs inline-flex items-center gap-1 cursor-pointer"
                        >
                          <FileText className="w-3 h-3" />
                          <span>RME Lengkap</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => openRmePrintModal(rec, 'copy-resep')}
                          title="Cetak Salinan Resep (Copy Rx / Apograph) sesuai aturan penulisan resep baku"
                          className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[10px] font-bold transition shadow-2xs inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Pill className="w-3 h-3" />
                          <span>Copy Rx</span>
                        </button>

                        {rec.prescription && rec.prescription.length > 0 && (
                          <button
                            type="button"
                            onClick={() => openRmePrintModal(rec, 'etiket-obat')}
                            title="Cetak Label Instruksi Penggunaan Obat (Etiket Kemasan)"
                            className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-bold transition shadow-2xs inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Tag className="w-3 h-3" />
                            <span>Etiket</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => openRmePrintModal(rec, 'surat-sakit')}
                          className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-[10px] font-bold transition inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Printer className="w-3 h-3" />
                          <span>Surat Sakit</span>
                        </button>
                      </td>
                    </tr>
                    {isDiagnosisExpanded && (
                      <tr className="bg-emerald-50/40">
                        <td colSpan={8} className="p-3 sm:p-4 border-t border-emerald-100">
                          <div className="bg-white rounded-xl border border-emerald-200/80 shadow-xs overflow-hidden">
                            {/* Detail Header */}
                            <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 text-xs flex-wrap">
                                <Stethoscope className="w-4 h-4 text-emerald-600 shrink-0" />
                                <strong className="text-slate-800">
                                  Detail Diagnosis (ICD-10) &amp; Catatan Klinis —{' '}
                                  <span className="text-emerald-700">{rec.patientName}</span>{' '}
                                  <span className="font-mono text-slate-500 text-[11px]">
                                    ({rec.rmId})
                                  </span>
                                </strong>
                                {icdDetails.length > 0 && (
                                  <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                                    {icdDetails.length} Kode ICD-10
                                  </span>
                                )}
                                {rec.doctorName && (
                                  <span className="text-[10px] text-slate-500 font-medium">
                                    · Pemeriksa: <strong className="text-slate-700">{rec.doctorName}</strong>
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedDiagnosisIds((prev) => ({
                                    ...prev,
                                    [rec.id]: false
                                  }))
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold transition-colors cursor-pointer"
                              >
                                <span>Tutup</span>
                                <ChevronUp className="w-3 h-3" />
                              </button>
                            </div>

                            <div className="p-3.5 space-y-3">
                              {/* Daftar Kode ICD-10 Terstruktur */}
                              {icdDetails.length > 0 ? (
                                <div className="overflow-x-auto rounded-lg border border-slate-200">
                                  <table className="w-full text-left text-[11px] border-collapse">
                                    <thead className="bg-emerald-50/70 text-emerald-900 uppercase text-[10px] font-bold border-b border-emerald-100">
                                      <tr>
                                        <th className="py-2 px-3 w-10 text-center">No</th>
                                        <th className="py-2 px-3 w-28 whitespace-nowrap">Kode ICD-10</th>
                                        <th className="py-2 px-3">Nama Diagnosis</th>
                                        <th className="py-2 px-3 w-36 whitespace-nowrap">Kategori</th>
                                        <th className="py-2 px-3 w-32 text-center whitespace-nowrap">Status</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {icdDetails.map((icd, idx) => (
                                        <tr key={`${rec.id}-icd-${icd.code}-${idx}`} className="hover:bg-slate-50/70">
                                          <td className="py-2 px-3 text-center text-slate-500 font-mono">
                                            {idx + 1}
                                          </td>
                                          <td className="py-2 px-3 whitespace-nowrap">
                                            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-200 font-mono font-extrabold text-[11px]">
                                              {icd.code}
                                            </span>
                                          </td>
                                          <td className="py-2 px-3 font-bold text-slate-800 whitespace-normal break-words">
                                            {icd.name}
                                          </td>
                                          <td className="py-2 px-3 text-slate-600">
                                            {icd.category || 'Umum'}
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            <span
                                              className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${
                                                idx === 0
                                                  ? 'bg-emerald-600 text-white'
                                                  : 'bg-sky-50 text-sky-700 border border-sky-200'
                                              }`}
                                            >
                                              {idx === 0 ? 'Diagnosis Utama' : 'Diagnosis Sekunder'}
                                            </span>
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              ) : (
                                <div className="p-2.5 rounded-lg bg-emerald-50/60 border border-emerald-200 text-[11px]">
                                  <span className="font-bold text-emerald-900 uppercase text-[10px] block mb-0.5">
                                    Assessment / Diagnosis (A)
                                  </span>
                                  <p className="text-slate-800 font-semibold whitespace-pre-wrap break-words">
                                    {primaryDiagnosisText}
                                  </p>
                                </div>
                              )}

                              {/* Keterangan Assessment Lengkap jika berbeda atau ada tambahan catatan */}
                              {icdDetails.length > 0 && rec.soapA && rec.soapA.trim() && (
                                <div className="px-3 py-2 rounded-lg bg-emerald-50/50 border border-emerald-100 text-[11px]">
                                  <span className="font-bold text-emerald-800 text-[10px] uppercase tracking-wide">
                                    Assessment Lengkap (A):{' '}
                                  </span>
                                  <span className="text-slate-800 font-semibold whitespace-pre-wrap break-words">
                                    {rec.soapA}
                                  </span>
                                </div>
                              )}

                              {/* Ringkasan SOAP Lengkap (S, O, P) */}
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11px]">
                                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
                                  <span className="text-[10px] font-extrabold text-sky-700 uppercase tracking-wide block mb-1">
                                    Subjective (S) — Keluhan
                                  </span>
                                  <p className="text-slate-700 whitespace-pre-wrap break-words leading-relaxed">
                                    {rec.soapS && rec.soapS.trim() ? rec.soapS : '-'}
                                  </p>
                                </div>

                                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
                                  <span className="text-[10px] font-extrabold text-indigo-700 uppercase tracking-wide block mb-1">
                                    Objective (O) — Pemeriksaan
                                  </span>
                                  <p className="text-slate-700 whitespace-pre-wrap break-words leading-relaxed">
                                    {rec.soapO && rec.soapO.trim() ? rec.soapO : '-'}
                                  </p>
                                  {(rec.vitalSign?.spo2 || rec.vitalSign?.bb || rec.vitalSign?.tb) ? (
                                    <div className="mt-1.5 pt-1.5 border-t border-slate-200 text-[10px] font-mono text-slate-500 flex flex-wrap gap-x-2.5 gap-y-0.5">
                                      {rec.vitalSign?.spo2 ? <span>SpO2: {rec.vitalSign.spo2}%</span> : null}
                                      {rec.vitalSign?.bb ? <span>BB: {rec.vitalSign.bb} kg</span> : null}
                                      {rec.vitalSign?.tb ? <span>TB: {rec.vitalSign.tb} cm</span> : null}
                                    </div>
                                  ) : null}
                                </div>

                                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
                                  <span className="text-[10px] font-extrabold text-amber-700 uppercase tracking-wide block mb-1">
                                    Plan (P) — Terapi &amp; Edukasi
                                  </span>
                                  <p className="text-slate-700 whitespace-pre-wrap break-words leading-relaxed">
                                    {rec.soapP && rec.soapP.trim() ? rec.soapP : '-'}
                                  </p>
                                  {rec.notes && rec.notes.trim() && (
                                    <p className="mt-1.5 pt-1.5 border-t border-slate-200 text-[10px] text-slate-500 whitespace-pre-wrap break-words">
                                      <strong>Catatan:</strong> {rec.notes}
                                    </p>
                                  )}
                                  {Array.isArray(rec.prescription) && rec.prescription.length > 0 && (
                                    <div className="mt-1.5 pt-1.5 border-t border-slate-200 text-[10px] text-indigo-700 font-semibold">
                                      Resep terkait: {rec.prescription.length} item obat
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <PaginationControls
          currentPage={safePage}
          totalPages={totalPages}
          totalCount={filteredRecords.length}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(sz) => {
            setPageSize(sz);
            setPage(1);
          }}
          itemLabel="arsip RME"
        />
      </div>

      {/* Edit Record Modal Dialog */}
      {editingRecord && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-start sm:items-center justify-center z-50 p-2 sm:p-3 overflow-y-auto">
          <div className="bg-white rounded-3xl w-fit min-w-[min(96vw,900px)] max-w-[min(97vw,1240px)] shadow-2xl overflow-hidden border border-slate-200 my-auto">
            {/* Modal Header */}
            <div className="px-6 py-4 bg-slate-900 text-white flex justify-between items-center">
              <div>
                <h3 className="font-extrabold text-sm uppercase tracking-wide flex items-center gap-2">
                  <Pencil className="w-4 h-4 text-amber-400" />
                  Edit Catatan e-RME & Penugasan Petugas Medis
                </h3>
                <p className="text-[10px] text-sky-400">
                  ID Dokumen: {editingRecord.id} · Pasien: {editingRecord.patientName} ({editingRecord.rmId})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingRecord(null)}
                className="text-slate-400 hover:text-white transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleSaveEdit} className="p-6 space-y-5 text-xs text-slate-800 max-h-[80vh] overflow-y-auto">
              {editingRecordWindow?.isOlderThan24h && (
                <div
                  className={`p-3.5 rounded-2xl border flex items-start gap-2.5 text-xs ${
                    isOwnerAdmin
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      : 'bg-amber-50 border-amber-300 text-amber-950'
                  }`}
                >
                  <AlertCircle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      isOwnerAdmin ? 'text-emerald-600' : 'text-amber-600'
                    }`}
                  />
                  <div>
                    <div className="font-black text-xs uppercase tracking-wide">
                      {isOwnerAdmin
                        ? 'Proteksi Data > 24 Jam (Akses Langsung APJ / Owner Aktif)'
                        : 'Proteksi Data > 24 Jam — Wajib Persetujuan APJ / Owner'}
                    </div>
                    <p className="text-[11px] mt-0.5 leading-relaxed">
                      Catatan e-RME ini diinput pada{' '}
                      <strong className="font-mono">{editingRecordWindow.initialInputLabel}</strong> (
                      <strong>{editingRecordWindow.elapsedLabel} yang lalu</strong>).{' '}
                      {isOwnerAdmin
                        ? 'Karena Anda login sebagai APJ / Owner, perubahan akan langsung diotorisasi saat disimpan.'
                        : 'Saat menekan Simpan Perubahan e-RME, sistem akan meminta otorisasi persetujuan dari APJ / Owner.'}
                    </p>
                  </div>
                </div>
              )}
              {/* Section 1: Data Pasien & Waktu Layanan */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                <span className="font-black text-[11px] text-slate-700 uppercase tracking-wider block">
                  1. Informasi Pasien & Kunjungan
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div className="relative" ref={editPatientDropdownRef}>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      Nama Pasien (Cari Otomatis)
                    </label>
                    <input
                      type="text"
                      value={editPatientName}
                      onFocus={() => setIsEditPatientDropdownOpen(true)}
                      onChange={(e) => {
                        setEditPatientName(e.target.value);
                        setIsEditPatientDropdownOpen(true);
                        setHighlightedEditPatientIdx(0);
                      }}
                      onKeyDown={(e) => {
                        if (!isEditPatientDropdownOpen) {
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            setIsEditPatientDropdownOpen(true);
                          }
                          return;
                        }
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          setHighlightedEditPatientIdx((prev) =>
                            Math.min(prev + 1, Math.max(0, filteredEditPatients.length - 1))
                          );
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          setHighlightedEditPatientIdx((prev) => Math.max(prev - 1, 0));
                        } else if (e.key === 'Enter' && filteredEditPatients[highlightedEditPatientIdx]) {
                          e.preventDefault();
                          handleSelectEditPatient(filteredEditPatients[highlightedEditPatientIdx]);
                        } else if (e.key === 'Escape') {
                          setIsEditPatientDropdownOpen(false);
                        }
                      }}
                      placeholder="Ketik nama / No. RM / NIK..."
                      autoComplete="off"
                      required
                      className="w-full p-2 border rounded-xl font-bold bg-white text-slate-900"
                    />
                    {isEditPatientDropdownOpen && (
                      <div className="absolute z-50 left-0 sm:min-w-[360px] right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-2xl max-h-60 overflow-y-auto divide-y divide-slate-100">
                        {isSearchingEditPatients && (
                          <div className="px-3 py-1.5 bg-sky-50 text-[10px] font-semibold text-sky-700">
                            Mencari pasien di Master Pasien Supabase...
                          </div>
                        )}
                        {filteredEditPatients.length === 0 ? (
                          <div className="p-3 text-center text-[11px] text-slate-400 italic">
                            Pasien tidak ditemukan di daftar. Anda tetap dapat mengetik manual.
                          </div>
                        ) : (
                          filteredEditPatients.map((p, idx) => {
                            const pRm = p.noRm || p.id;
                            const pAge = resolveSafePatientAge(p);
                            const isActive = idx === highlightedEditPatientIdx;
                            return (
                              <button
                                key={p.dbId || p.id}
                                type="button"
                                onMouseEnter={() => setHighlightedEditPatientIdx(idx)}
                                onClick={() => handleSelectEditPatient(p)}
                                className={`w-full text-left px-3 py-2 transition flex items-start justify-between gap-2 cursor-pointer ${
                                  isActive ? 'bg-sky-50' : 'hover:bg-slate-50'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="font-extrabold text-[11px] text-slate-900 truncate">
                                    {p.name}
                                  </div>
                                  <div className="text-[10px] text-slate-500 truncate">
                                    {p.gender} · {pAge} thn · NIK: {p.nik || '-'}
                                  </div>
                                </div>
                                <span className="shrink-0 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-sky-100 text-sky-800">
                                  {pRm}
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">No. Rekam Medis (RM)</label>
                    <input
                      type="text"
                      value={editRmId}
                      onChange={(e) => setEditRmId(e.target.value)}
                      required
                      className="w-full p-2 border rounded-xl font-mono font-bold bg-white text-sky-800"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Tanggal</label>
                    <input
                      type="date"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      required
                      className="w-full p-2 border rounded-xl font-mono font-bold bg-white text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Waktu (WIB)</label>
                    <input
                      type="text"
                      value={editTime}
                      onChange={(e) => setEditTime(e.target.value)}
                      required
                      className="w-full p-2 border rounded-xl font-mono font-bold bg-white text-slate-800"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Usia Pasien (Thn)</label>
                    <input
                      type="number"
                      min={0}
                      max={120}
                      value={editAge}
                      onChange={(e) => setEditAge(Math.max(0, Math.min(120, parseInt(e.target.value, 10) || 0)))}
                      className="w-full p-2 border rounded-xl font-mono font-bold bg-white text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Jenis Kelamin</label>
                    <select
                      value={editGender}
                      onChange={(e) => setEditGender(e.target.value === 'Perempuan' ? 'Perempuan' : 'Laki-laki')}
                      className="w-full p-2 border rounded-xl font-bold bg-white text-slate-900"
                    >
                      <option value="Laki-laki">Laki-laki</option>
                      <option value="Perempuan">Perempuan</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">NIK Pasien</label>
                    <input
                      type="text"
                      value={editNik}
                      onChange={(e) => setEditNik(e.target.value)}
                      placeholder="16 digit NIK"
                      className="w-full p-2 border rounded-xl font-mono font-bold bg-white text-slate-900"
                    />
                  </div>
                  <div className="relative" ref={editDoctorDropdownRef}>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      Dokter/Petugas Pemeriksa
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        autoComplete="off"
                        value={editDoctorName}
                        onFocus={() => {
                          setIsEditDoctorDropdownOpen(true);
                          setIsEditDoctorFilterActive(false);
                          setHighlightedEditDoctorIdx(0);
                        }}
                        onChange={(e) => {
                          setEditDoctorName(e.target.value);
                          setIsEditDoctorDropdownOpen(true);
                          setIsEditDoctorFilterActive(true);
                          setHighlightedEditDoctorIdx(0);
                        }}
                        onKeyDown={(e) => {
                          if (!isEditDoctorDropdownOpen) {
                            if (e.key === 'ArrowDown') {
                              e.preventDefault();
                              setIsEditDoctorDropdownOpen(true);
                              setIsEditDoctorFilterActive(false);
                              setHighlightedEditDoctorIdx(0);
                            }
                            return;
                          }
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            setHighlightedEditDoctorIdx((prev) =>
                              Math.min(prev + 1, Math.max(0, filteredEditDoctorOptions.length - 1))
                            );
                          } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            setHighlightedEditDoctorIdx((prev) => Math.max(prev - 1, 0));
                          } else if (
                            e.key === 'Enter' &&
                            filteredEditDoctorOptions[highlightedEditDoctorIdx]
                          ) {
                            e.preventDefault();
                            setEditDoctorName(
                              filteredEditDoctorOptions[highlightedEditDoctorIdx].name
                            );
                            setIsEditDoctorDropdownOpen(false);
                            setIsEditDoctorFilterActive(false);
                          } else if (e.key === 'Escape') {
                            setIsEditDoctorDropdownOpen(false);
                            setIsEditDoctorFilterActive(false);
                          }
                        }}
                        placeholder="Pilih / ketik nama dokter pemeriksa..."
                        className="w-full p-2 pr-12 border rounded-xl font-bold bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500"
                      />
                      <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                        {editDoctorName && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditDoctorName('');
                              setIsEditDoctorDropdownOpen(true);
                              setIsEditDoctorFilterActive(false);
                              setHighlightedEditDoctorIdx(0);
                            }}
                            title="Kosongkan & pilih ulang Dokter Pemeriksa"
                            className="p-0.5 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setIsEditDoctorDropdownOpen((prev) => !prev);
                            setIsEditDoctorFilterActive(false);
                            setHighlightedEditDoctorIdx(0);
                          }}
                          title="Tampilkan daftar Dokter Pemeriksa (DPJP) & Tenaga Medis"
                          className="p-1 text-slate-500 hover:text-sky-700 rounded cursor-pointer"
                        >
                          <ChevronDown
                            className={`w-4 h-4 transition-transform ${
                              isEditDoctorDropdownOpen ? 'rotate-180 text-sky-600' : ''
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    {isEditDoctorDropdownOpen && (
                      <div className="absolute z-50 right-0 left-0 sm:min-w-[340px] mt-1 bg-white border border-slate-200 rounded-xl shadow-2xl max-h-64 overflow-y-auto divide-y divide-slate-100">
                        <div className="px-3 py-1.5 bg-slate-100/90 text-[9px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center justify-between">
                          <span>Daftar Dokter/Petugas Pemeriksa</span>
                          <span className="text-sky-700 font-mono">
                            {filteredEditDoctorOptions.length} opsi
                          </span>
                        </div>
                        {filteredEditDoctorOptions.length === 0 ? (
                          <div className="p-3 text-center text-[11px] text-slate-400 italic">
                            Tidak ada di daftar. Anda tetap dapat mengetik manual.
                          </div>
                        ) : (
                          filteredEditDoctorOptions.map((opt, idx) => {
                            const isSelected =
                              editDoctorName.trim().toLowerCase() === opt.name.toLowerCase();
                            const isActive = idx === highlightedEditDoctorIdx;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onMouseEnter={() => setHighlightedEditDoctorIdx(idx)}
                                onClick={() => {
                                  setEditDoctorName(opt.name);
                                  setIsEditDoctorDropdownOpen(false);
                                  setIsEditDoctorFilterActive(false);
                                }}
                                className={`w-full text-left px-3 py-2 transition flex items-start justify-between gap-2 cursor-pointer ${
                                  isSelected
                                    ? 'bg-emerald-50/90 hover:bg-emerald-100/80'
                                    : isActive
                                    ? 'bg-sky-50'
                                    : 'hover:bg-slate-50'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="font-extrabold text-[11px] text-slate-900 truncate flex items-center gap-1.5">
                                    <span className="truncate">{opt.name}</span>
                                    {isSelected && (
                                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    )}
                                  </div>
                                  <div className="text-[10px] text-slate-500 truncate">
                                    {opt.roleLabel}
                                    {opt.license ? ` · ${opt.licenseLabel}: ${opt.license}` : ''}
                                  </div>
                                </div>
                                <span
                                  className={`shrink-0 text-[9px] font-extrabold px-1.5 py-0.5 rounded ${
                                    opt.isApjOwner
                                      ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                      : opt.isDpj
                                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                      : opt.isDoctor
                                      ? 'bg-sky-100 text-sky-800 border border-sky-200'
                                      : 'bg-slate-100 text-slate-700 border border-slate-200'
                                  }`}
                                >
                                  {opt.badge}
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {editPatientAnomalyNote && (
                  <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>{editPatientAnomalyNote}. Klik Simpan untuk menerapkan koreksi ke RME & Riwayat Penjualan.</span>
                  </div>
                )}

                <p className="text-[10px] text-slate-500 flex items-center gap-1.5">
                  <RefreshCw className="w-3 h-3 text-sky-600 shrink-0" />
                  <span>
                    Perubahan identitas pasien / No. RM / dokter otomatis disinkronkan ke Antrean E-Resep serta Riwayat Penjualan (POS Kasir & Faktur Penjualan).
                  </span>
                </p>
              </div>

              {/* Section 2: Petugas yang Bertugas (Multi-Petugas Form RME) */}
              <div className="p-4 bg-indigo-50/50 rounded-2xl border border-indigo-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-black text-[11px] text-indigo-950 uppercase tracking-wider flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-indigo-600" />
                    2. Petugas yang Bertugas (Tim Medis)
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {isOwnerAdmin ? (
                      <label className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg border border-indigo-300 bg-white hover:bg-indigo-50/70 cursor-pointer select-none transition">
                        <input
                          type="checkbox"
                          checked={effectiveEditStaffFeeEnabled}
                          onChange={(e) => {
                            const enabled = e.target.checked;
                            setEditStaffFeeEnabled(enabled);
                            if (onToggleStaffFeeEnabled) {
                              Promise.resolve(onToggleStaffFeeEnabled(enabled)).catch((err) =>
                                console.warn('Gagal menyinkronkan status jasa petugas RME:', err)
                              );
                            }
                            if (enabled) {
                              const restoredDoc =
                                editDoctorFee > 0 ? editDoctorFee : feeConfig?.doctorFee ?? 20000;
                              const restoredSupport =
                                editMedicalSupportFee > 0
                                  ? editMedicalSupportFee
                                  : feeConfig?.medicalSupportFee ?? 5000;
                              const restoredAdmin =
                                editAdminFee > 0 ? editAdminFee : feeConfig?.adminFee ?? 1000;
                              if (editDoctorFee <= 0) setEditDoctorFee(restoredDoc);
                              if (editMedicalSupportFee <= 0) setEditMedicalSupportFee(restoredSupport);
                              if (editAdminFee <= 0) setEditAdminFee(restoredAdmin);
                              setEditAssignedStaff((prev) =>
                                prev.map((item) => {
                                  if (item.fee > 0) return item;
                                  if (item.role === 'Dokter') return { ...item, fee: restoredDoc };
                                  if (isClinicalSupportRole(item.role)) {
                                    return { ...item, fee: restoredSupport };
                                  }
                                  if (item.role === 'Kasir & Front Office') {
                                    return { ...item, fee: restoredAdmin };
                                  }
                                  return { ...item, fee: 5000 };
                                })
                              );
                            }
                          }}
                          className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                        />
                        <span className="text-[11px] font-bold text-indigo-950">
                          Aktifkan Jasa Petugas
                        </span>
                        <span
                          className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded-full ${
                            effectiveEditStaffFeeEnabled
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {effectiveEditStaffFeeEnabled ? 'Aktif' : 'Nonaktif (Rp 0)'}
                        </span>
                      </label>
                    ) : (
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[10px] font-extrabold ${
                          effectiveEditStaffFeeEnabled
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : 'bg-slate-100 border-slate-300 text-slate-600'
                        }`}
                      >
                        {effectiveEditStaffFeeEnabled
                          ? 'Jasa Petugas: Aktif'
                          : 'Jasa Petugas: Nonaktif oleh APJ / Owner (Rp 0)'}
                      </span>
                    )}
                    <span className="text-[10px] text-indigo-700 font-semibold">
                      Terpilih: {editAssignedStaff.length} pegawai
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {staffList.map((staff) => {
                    const assigned = editAssignedStaff.find(
                      (s) => s.staffId === staff.id || s.staffName === staff.name
                    );
                    const isAssigned = !!assigned;

                    return (
                      <div
                        key={staff.id}
                        className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 transition ${
                          isAssigned
                            ? 'bg-white border-indigo-400 shadow-2xs'
                            : 'bg-white/60 border-slate-200 opacity-70'
                        }`}
                      >
                        <label className="flex items-center gap-2 cursor-pointer flex-1">
                          <input
                            type="checkbox"
                            checked={isAssigned}
                            onChange={() => handleToggleStaffInEdit(staff)}
                            className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                          />
                          <div>
                            <span className="font-bold text-slate-900 block text-[11px]">
                              {staff.name}
                            </span>
                            <span className="text-[9px] text-slate-500">
                              {staff.role} ({staff.id})
                            </span>
                          </div>
                        </label>

                        {isAssigned && (
                          <span className="text-[9px] bg-indigo-100 text-indigo-800 font-bold px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                            <Check className="w-2.5 h-2.5 text-indigo-600" />
                            Bertugas
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className={`grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 ${!effectiveEditStaffFeeEnabled ? 'opacity-60' : ''}`}>
                  <div>
                    <label className="block text-[9px] font-bold text-indigo-900 mb-0.5">Jasa Dokter (Rp)</label>
                    <input
                      type="number"
                      min="0"
                      disabled={!effectiveEditStaffFeeEnabled}
                      value={effectiveEditStaffFeeEnabled ? editDoctorFee : 0}
                      onChange={(e) => setEditDoctorFee(parseInt(e.target.value, 10) || 0)}
                      className="w-full p-1.5 border border-indigo-200 rounded-lg font-mono font-bold bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-indigo-900 mb-0.5">Jasa Penunjang Medis (Bidan/Perawat) (Rp)</label>
                    <input
                      type="number"
                      min="0"
                      disabled={!effectiveEditStaffFeeEnabled}
                      value={effectiveEditStaffFeeEnabled ? editMedicalSupportFee : 0}
                      onChange={(e) => setEditMedicalSupportFee(parseInt(e.target.value, 10) || 0)}
                      className="w-full p-1.5 border border-indigo-200 rounded-lg font-mono font-bold bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-indigo-900 mb-0.5">Biaya Admin (Rp)</label>
                    <input
                      type="number"
                      min="0"
                      disabled={!effectiveEditStaffFeeEnabled}
                      value={effectiveEditStaffFeeEnabled ? editAdminFee : 0}
                      onChange={(e) => setEditAdminFee(parseInt(e.target.value, 10) || 0)}
                      className="w-full p-1.5 border border-indigo-200 rounded-lg font-mono font-bold bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                    />
                  </div>
                </div>

                {!effectiveEditStaffFeeEnabled && (
                  <p className="text-[10px] text-slate-500 italic">
                    Jasa petugas dinonaktifkan — nominal jasa dokter, penunjang medis, dan admin disimpan sebagai Rp 0.
                  </p>
                )}

                <div className="text-right text-[11px] font-bold text-indigo-900 pt-1">
                  Jumlah Petugas Bertugas:{' '}
                  <span className="font-mono text-indigo-800 font-black">
                    {editAssignedStaff.length} Pegawai
                  </span>
                </div>
              </div>

              {/* Section 3: Tanda Vital Pasien */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                <span className="font-black text-[11px] text-slate-700 uppercase tracking-wider block">
                  3. Tanda Vital (Vital Signs)
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">TD (mmHg)</label>
                    <input
                      type="text"
                      value={editVital.td}
                      onChange={(e) => setEditVital({ ...editVital, td: e.target.value })}
                      className="w-full p-2 border rounded-xl font-mono font-bold bg-white text-slate-900"
                      placeholder="120/80"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Suhu (°C)</label>
                    <input
                      type="number"
                      step="0.1"
                      value={editVital.suhu}
                      onChange={(e) => setEditVital({ ...editVital, suhu: parseFloat(e.target.value) || 36.5 })}
                      className="w-full p-2 border rounded-xl font-mono font-bold bg-white text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Nadi (bpm)</label>
                    <input
                      type="number"
                      value={editVital.nadi}
                      onChange={(e) => setEditVital({ ...editVital, nadi: parseInt(e.target.value) || 80 })}
                      className="w-full p-2 border rounded-xl font-mono font-bold bg-white text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">SpO2 (%)</label>
                    <input
                      type="number"
                      value={editVital.spo2}
                      onChange={(e) => setEditVital({ ...editVital, spo2: parseInt(e.target.value) || 98 })}
                      className="w-full p-2 border rounded-xl font-mono font-bold bg-white text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">BB (kg)</label>
                    <input
                      type="number"
                      value={editVital.bb || 0}
                      onChange={(e) => setEditVital({ ...editVital, bb: parseFloat(e.target.value) || 0 })}
                      className="w-full p-2 border rounded-xl font-mono font-bold bg-white text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">TB (cm)</label>
                    <input
                      type="number"
                      value={editVital.tb || 0}
                      onChange={(e) => setEditVital({ ...editVital, tb: parseFloat(e.target.value) || 0 })}
                      className="w-full p-2 border rounded-xl font-mono font-bold bg-white text-slate-900"
                    />
                  </div>
                </div>
              </div>

              {/* Section 4: SOAP Medis */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                <span className="font-black text-[11px] text-slate-700 uppercase tracking-wider block">
                  4. Rekam SOAP & Diagnosis ICD-10
                </span>
                <div className="space-y-3">
                  <div>
                    <label className="block text-[10px] font-bold text-sky-800 mb-1 uppercase">
                      S - Subjective (Keluhan Utama / Anamnesis)
                    </label>
                    <textarea
                      value={editSoapS}
                      onChange={(e) => setEditSoapS(e.target.value)}
                      rows={2}
                      className="w-full p-2.5 border rounded-xl font-medium bg-white text-slate-900 text-xs"
                      placeholder="Keluhan subjektif pasien..."
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-sky-800 mb-1 uppercase">
                      O - Objective (Pemeriksaan Fisik & Penunjang)
                    </label>
                    <textarea
                      value={editSoapO}
                      onChange={(e) => setEditSoapO(e.target.value)}
                      rows={2}
                      className="w-full p-2.5 border rounded-xl font-medium bg-white text-slate-900 text-xs"
                      placeholder="Hasil pemeriksaan objektif..."
                    />
                  </div>

                  <div ref={editIcdDropdownRef} className="relative space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-[10px] font-bold text-emerald-800 uppercase">
                        A - Assessment (Diagnosis ICD-10)
                      </label>
                      {editSelectedIcds.length > 0 && (
                        <button
                          type="button"
                          onClick={handleClearAllEditIcds}
                          className="text-[10px] font-bold text-rose-600 hover:text-rose-700 hover:underline cursor-pointer"
                        >
                          Bersihkan Diagnosis
                        </button>
                      )}
                    </div>

                    {/* Searchable ICD-10 Picker */}
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-emerald-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={editIcdQuery}
                        onFocus={() => {
                          setIsEditIcdDropdownOpen(true);
                          setHighlightedEditIcdIdx(0);
                        }}
                        onChange={(e) => {
                          setEditIcdQuery(e.target.value);
                          setIsEditIcdDropdownOpen(true);
                          setHighlightedEditIcdIdx(0);
                        }}
                        onKeyDown={(e) => {
                          if (!isEditIcdDropdownOpen) {
                            if (e.key === 'ArrowDown') {
                              e.preventDefault();
                              setIsEditIcdDropdownOpen(true);
                            }
                            return;
                          }
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            setHighlightedEditIcdIdx((prev) =>
                              Math.min(prev + 1, Math.max(0, filteredEditIcds.length - 1))
                            );
                          } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            setHighlightedEditIcdIdx((prev) => Math.max(prev - 1, 0));
                          } else if (e.key === 'Enter' && filteredEditIcds[highlightedEditIcdIdx]) {
                            e.preventDefault();
                            handleAddEditIcd(filteredEditIcds[highlightedEditIcdIdx]);
                          } else if (e.key === 'Escape') {
                            setIsEditIcdDropdownOpen(false);
                          }
                        }}
                        placeholder="Cari & tambah/ganti kode atau nama penyakit ICD-10 (contoh: J00, I10, demam)..."
                        autoComplete="off"
                        className="w-full pl-9 pr-3 py-2 border border-emerald-300 rounded-xl bg-white text-slate-800 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                      />
                      {isEditIcdDropdownOpen && (
                        <div className="absolute left-0 right-0 mt-1 bg-white border border-emerald-300 rounded-xl shadow-xl z-50 max-h-60 overflow-y-auto divide-y divide-slate-100">
                          {isSearchingRemoteIcd && (
                            <div className="px-3 py-2 bg-emerald-50 text-[11px] font-bold text-emerald-800 flex items-center gap-1.5">
                              <RefreshCw className="w-3 h-3 animate-spin" />
                              <span>Mencari diagnosa ICD-10 di Supabase...</span>
                            </div>
                          )}
                          {filteredEditIcds.length === 0 ? (
                            <div className="p-2.5 text-center text-[11px] text-slate-400 italic">
                              {isSearchingRemoteIcd
                                ? 'Memeriksa katalog ICD-10 Supabase...'
                                : 'Kode ICD-10 tidak ditemukan di katalog.'}
                            </div>
                          ) : (
                            filteredEditIcds.map((item, idx) => {
                              const alreadySelected = editSelectedIcds.some(
                                (sel) => sel.code.toUpperCase() === item.code.toUpperCase()
                              );
                              const isActive = idx === highlightedEditIcdIdx;
                              return (
                                <button
                                  key={item.code}
                                  type="button"
                                  onMouseEnter={() => setHighlightedEditIcdIdx(idx)}
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    handleAddEditIcd(item);
                                  }}
                                  className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 cursor-pointer transition ${
                                    isActive
                                      ? 'bg-emerald-50'
                                      : alreadySelected
                                      ? 'bg-emerald-50/50'
                                      : 'hover:bg-emerald-50'
                                  }`}
                                >
                                  <div className="truncate">
                                    <span className="font-mono font-extrabold text-emerald-800 mr-2">
                                      {item.code}
                                    </span>
                                    <span className="text-slate-800 font-medium">{item.name}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {alreadySelected && (
                                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-bold">
                                        <Check className="w-2.5 h-2.5" /> Dipilih
                                      </span>
                                    )}
                                    <span className="text-[10px] text-slate-400">{item.category}</span>
                                  </div>
                                </button>
                              );
                            })
                          )}
                          {editIcdQuery.trim().length >= 3 &&
                            !isSearchingRemoteIcd &&
                            localFilteredEditIcds.length > 0 &&
                            forceRemoteIcdQuery !== editIcdQuery.trim().toLowerCase() &&
                            !isDemoSandbox &&
                            !isDemoMode() && (
                              <button
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  setForceRemoteIcdQuery(editIcdQuery.trim().toLowerCase());
                                }}
                                className="w-full px-3 py-1.5 bg-slate-50 hover:bg-sky-50 text-[11px] font-bold text-sky-700 text-left flex items-center justify-between cursor-pointer"
                              >
                                <span>Cari kode lain untuk &ldquo;{editIcdQuery.trim()}&rdquo; di Supabase</span>
                                <span className="text-[10px] text-sky-600">Hemat Kuota</span>
                              </button>
                            )}
                          {editIcdQuery.trim() !== '' && (
                            <button
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                handleAddCustomEditIcdFromSearch();
                              }}
                              className="w-full px-3 py-2 bg-emerald-50/80 hover:bg-emerald-100 text-xs font-bold text-emerald-900 flex items-center justify-between cursor-pointer"
                            >
                              <span className="flex items-center gap-1.5 truncate">
                                <Plus className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                <span className="truncate">
                                  Tambahkan diagnosa manual: &ldquo;{editIcdQuery.trim()}&rdquo;
                                </span>
                              </span>
                              <span className="text-[10px] bg-emerald-600 text-white px-2 py-0.5 rounded font-extrabold shrink-0">
                                + Tambah
                              </span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Selected ICD-10 Diagnosis Chips */}
                    {editSelectedIcds.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {editSelectedIcds.map((item) => (
                          <span
                            key={item.code}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-lg text-[10px] font-bold"
                          >
                            <span>
                              <span className="font-mono font-extrabold">{item.code}</span> - {item.name}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveEditIcd(item.code)}
                              title={`Hapus diagnosis ${item.code}`}
                              className="text-emerald-700 hover:text-rose-600 cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}

                    <input
                      type="text"
                      value={editSoapA}
                      onChange={(e) => setEditSoapA(e.target.value)}
                      className="w-full p-2.5 border border-emerald-300 rounded-xl font-bold bg-emerald-50/50 text-emerald-950 text-xs"
                      placeholder="Contoh: J00 - Acute nasopharyngitis [common cold]"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-sky-800 mb-1 uppercase">
                      P - Plan (Rencana Terapi, Anjuran & Edukasi)
                    </label>
                    <textarea
                      value={editSoapP}
                      onChange={(e) => setEditSoapP(e.target.value)}
                      rows={2}
                      className="w-full p-2.5 border rounded-xl font-medium bg-white text-slate-900 text-xs"
                      placeholder="Rencana edukasi dan tindakan..."
                    />
                  </div>
                </div>
              </div>

              {/* Section 5: Resep Obat */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                <RmeRxSummarySection
                  items={editPrescription}
                  feeConfig={feeConfig}
                  onOpenRxModal={() => {
                    setOpenRacikanInEditRxModal(false);
                    setOpenAlkesInEditRxModal(false);
                    setIsEditRxModalOpen(true);
                  }}
                  onOpenRacikanModal={() => {
                    setOpenAlkesInEditRxModal(false);
                    setOpenRacikanInEditRxModal(true);
                    setIsEditRxModalOpen(true);
                  }}
                  onOpenAlkesModal={() => {
                    setOpenRacikanInEditRxModal(false);
                    setOpenAlkesInEditRxModal(true);
                    setIsEditRxModalOpen(true);
                  }}
                  onRemoveItem={handleRemoveMedFromEditPrescription}
                  title="5. Terapi Obat (Resep Dokter)"
                  subtitle="Klik tombol Input Rx untuk resep obat atau Input ALK/BMHP untuk alat kesehatan/bahan medis habis pakai"
                  badgeText="Auto-Update Etiket"
                />
              </div>

              <RmeRxInputModal
                isOpen={isEditRxModalOpen}
                onClose={() => {
                  setIsEditRxModalOpen(false);
                  setOpenRacikanInEditRxModal(false);
                  setOpenAlkesInEditRxModal(false);
                }}
                items={editPrescription}
                onSave={(updatedItems) => setEditPrescription(updatedItems)}
                medicines={medicines}
                patientName={editPatientName}
                rmId={editRmId}
                doctorName={editDoctorName}
                feeConfig={feeConfig}
                openRacikanOnMount={openRacikanInEditRxModal}
                openAlkesOnMount={openAlkesInEditRxModal}
              />

              {/* Action Buttons */}
              <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end items-center gap-2 rounded-2xl">
                <button
                  type="button"
                  onClick={() => setEditingRecord(null)}
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 font-bold rounded-xl text-xs text-slate-700 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-xl text-xs transition shadow-md flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>Simpan Perubahan e-RME</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RME Detail & Printable Sheet Modal */}
      {selectedRecord && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-50 p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl w-full max-w-3xl shadow-2xl overflow-hidden border border-slate-200 my-6 flex flex-col max-h-[90vh]">
            {/* Modal Header (Non-print) */}
            <div className="px-6 py-4 bg-slate-900 text-white flex flex-wrap justify-between items-center gap-3 no-print shrink-0">
              <div>
                <h3 className="font-extrabold text-sm uppercase tracking-wide">
                  {printType === 'rme'
                    ? 'Rekam Medis Elektronik (e-RME Pasien)'
                    : printType === 'copy-resep'
                    ? 'Salinan Resep (Copy Rx / Apograph) Baku'
                    : printType === 'etiket-obat'
                    ? 'Cetak Label Instruksi Penggunaan Obat (Etiket)'
                    : 'Surat Keterangan Sakit Dokter'}
                </h3>
                <p className="text-[10px] text-sky-400">ID Dokumen: {selectedRecord.id}</p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPrintType('rme')}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition cursor-pointer ${
                    printType === 'rme'
                      ? 'bg-sky-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  RME Lengkap
                </button>
                <button
                  type="button"
                  onClick={() => setPrintType('copy-resep')}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition cursor-pointer ${
                    printType === 'copy-resep'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  Copy Rx
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEtiketLabels(
                      buildMedicationLabelItems(selectedRecord.prescription || [], medicines)
                    );
                    setPrintType('etiket-obat');
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition cursor-pointer inline-flex items-center gap-1 ${
                    printType === 'etiket-obat'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  <Tag className="w-3 h-3" />
                  <span>Label Obat</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPrintType('surat-sakit')}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition cursor-pointer ${
                    printType === 'surat-sakit'
                      ? 'bg-amber-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  Surat Sakit
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedRecord(null)}
                  className="text-slate-400 hover:text-white transition cursor-pointer ml-2"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {printType === 'etiket-obat' ? (
              <div className="p-6 overflow-y-auto flex-1 bg-slate-100">
                <MedicationLabelConfigurator
                  labels={etiketLabels}
                  onChangeLabels={setEtiketLabels}
                  layout={etiketLayout}
                  onChangeLayout={setEtiketLayout}
                  rxId={`CRX/${selectedRecord.id}`}
                  rmId={selectedRecord.rmId}
                  patientName={selectedRecord.patientName}
                  patientAge={selectedRecord.age ? String(selectedRecord.age) : undefined}
                  date={selectedRecord.date}
                  pharmacyName={pharmacyProfile.name}
                  pharmacyAddress={pharmacyFullAddress}
                  pharmacyPhone={pharmacyProfile.phone}
                  pharmacySia={pharmacyProfile.sia}
                  apjName={apjProfile.name}
                  apjSipa={apjProfile.sipa}
                />
              </div>
            ) : (
              <>
                {/* Printable Content Body */}
                <div id="printable-section" className="p-8 space-y-6 text-xs text-slate-800 bg-white overflow-y-auto flex-1">
              {/* Clinic Letterhead Terintegrasi Profil Apotek, APJ, dan DPJ */}
              <div className="border-b-2 border-slate-900 pb-4">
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
                  <div className="flex-1 text-center">
                    <h2 className="text-base font-black tracking-wider text-slate-900 uppercase">
                      {pharmacyProfile.name}
                    </h2>
                    <p className="text-[11px] text-slate-600 mt-0.5">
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
                <div className="text-center">
                  <div className="mt-2 inline-block px-4 py-1 bg-sky-50 text-sky-900 rounded-full font-black text-xs uppercase border border-sky-200">
                    {printType === 'rme'
                      ? 'RESUME REKAM MEDIS PASIEN'
                      : printType === 'copy-resep'
                      ? 'SALINAN RESEP (COPY RESEP / APOGRAPH)'
                      : 'SURAT KETERANGAN ISTIRAHAT SAKIT'}
                  </div>
                </div>
              </div>

              {printType === 'rme' ? (
                <>
                  {/* Patient Info Strip */}
                  <div className="grid grid-cols-2 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs">
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold uppercase">Identitas Pasien</span>
                      <div className="font-bold text-sm text-slate-900 mt-0.5">{selectedRecord.patientName}</div>
                      <div className="font-mono text-slate-600 mt-0.5">
                        No. RM: <strong>{selectedRecord.rmId}</strong> · {selectedRecord.gender}, {selectedRecord.age} tahun
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="text-[10px] text-slate-400 font-bold uppercase">Waktu Pemeriksaan</span>
                      <div className="font-bold text-slate-800 mt-0.5">{selectedRecord.date} · {selectedRecord.time} WIB</div>
                      <div className="text-slate-600">Dokter/Petugas Pemeriksa: <strong>{selectedRecord.doctorName || dpjProfile.name}</strong></div>
                    </div>
                  </div>

                  {/* Petugas Bertugas Strip */}
                  {selectedRecord.assignedStaff && selectedRecord.assignedStaff.length > 0 && (
                    <div className="p-3 bg-indigo-50/60 rounded-xl border border-indigo-200 text-xs">
                      <span className="text-[10px] text-indigo-900 font-bold uppercase block mb-1">
                        Tim Petugas Medis Bertugas (Data Pegawai):
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {selectedRecord.assignedStaff.map((st, i) => (
                          <span
                            key={i}
                            className="bg-white px-2 py-1 rounded-md border border-indigo-200 text-indigo-950 text-[10px] font-medium"
                          >
                            <strong>{st.staffName}</strong> ({st.role})
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Tanda Vital */}
                  <div className="border border-slate-200 p-3 rounded-xl bg-slate-50 font-mono text-xs flex flex-wrap gap-4 justify-between">
                    <span>TD: <strong>{selectedRecord.vitalSign?.td && selectedRecord.vitalSign.td !== '-' ? `${selectedRecord.vitalSign.td} mmHg` : '-'}</strong></span>
                    <span>Suhu: <strong>{selectedRecord.vitalSign?.suhu && selectedRecord.vitalSign.suhu > 0 ? `${selectedRecord.vitalSign.suhu}°C` : '-'}</strong></span>
                    <span>Nadi: <strong>{selectedRecord.vitalSign?.nadi && selectedRecord.vitalSign.nadi > 0 ? `${selectedRecord.vitalSign.nadi} bpm` : '-'}</strong></span>
                    <span>SpO2: <strong>{selectedRecord.vitalSign?.spo2 && selectedRecord.vitalSign.spo2 > 0 ? `${selectedRecord.vitalSign.spo2}%` : '-'}</strong></span>
                    {selectedRecord.vitalSign?.bb ? <span>BB: <strong>{selectedRecord.vitalSign.bb} kg</strong></span> : null}
                  </div>

                  {/* SOAP Breakdown */}
                  <div className="space-y-3">
                    <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                      <strong className="text-sky-800 block text-[11px] mb-0.5 font-extrabold uppercase">
                        S - Subjective (Anamnesis):
                      </strong>
                      <p className="text-slate-700">{selectedRecord.soapS}</p>
                    </div>

                    <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                      <strong className="text-sky-800 block text-[11px] mb-0.5 font-extrabold uppercase">
                        O - Objective (Pemeriksaan Fisik):
                      </strong>
                      <p className="text-slate-700">{selectedRecord.soapO}</p>
                    </div>

                    <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200">
                      <strong className="text-emerald-900 block text-[11px] mb-0.5 font-extrabold uppercase">
                        A - Assessment (Diagnosis ICD-10):
                      </strong>
                      <p className="font-extrabold text-emerald-950 text-sm">{selectedRecord.soapA}</p>
                    </div>

                    <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                      <strong className="text-sky-800 block text-[11px] mb-0.5 font-extrabold uppercase">
                        P - Plan (Rencana Terapi & Edukasi):
                      </strong>
                      <p className="text-slate-700">{selectedRecord.soapP || 'Edukasi dan terapi farmakologis sesuai resep.'}</p>
                    </div>
                  </div>

                  {/* Therapy / Prescription Table */}
                  <div className="space-y-2">
                    <h5 className="font-black text-xs text-slate-800 uppercase tracking-wider">
                      Resep Obat yang Diterbitkan (Therapy):
                    </h5>
                    <table className="w-full text-left text-xs border border-collapse">
                      <thead className="bg-slate-100 font-bold text-slate-700">
                        <tr>
                          <th className="p-2 border">Nama Obat</th>
                          <th className="p-2 border w-16 text-center">Jumlah</th>
                          <th className="p-2 border">Signa / Aturan Minum</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedRecord.prescription && selectedRecord.prescription.length > 0 ? (
                          selectedRecord.prescription.map((item, idx) => {
                            const isRacik = isRacikanPrescriptionItem(item);
                            const bulletLines = isRacik ? getRacikanIngredientBulletLines(item) : [];
                            return (
                              <tr key={idx} className="border-b">
                                <td className="p-2 border font-bold">
                                  {isRacik && bulletLines.length > 0 ? (
                                    <div className="space-y-0.5">
                                      {bulletLines.map((line, i) => (
                                        <div key={i} className="leading-snug">
                                          • {line}
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    item.name
                                  )}
                                </td>
                                <td className="p-2 border text-center font-mono font-bold">{item.qty} {item.unit}</td>
                                <td className="p-2 border italic">
                                  {item.isAlkesBmhp
                                    ? item.dosage?.trim() || 'Pemakaian ALK / BMHP'
                                    : formatPrescriptionSignaAndWaktu(item)}
                                </td>
                              </tr>
                            );
                          })
                        ) : (
                          <tr>
                            <td colSpan={3} className="p-3 text-center text-slate-400 italic">
                              Tidak ada obat yang diresepkan pada kunjungan ini.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : printType === 'copy-resep' ? (
                /* FORMAT BAKU SALINAN RESEP (COPY RX / APOGRAPH) SESUAI ATURAN PENULISAN RESEP */
                (() => {
                  const patientInfo = lookupPatientForRx(selectedRecord.rmId, selectedRecord.patientName);
                  const patientAddress = patientInfo?.address || `${pharmacyProfile.city} (Sesuai Data Rekam Medis)`;
                  const patientPhone = patientInfo?.phone || '-';
                  const patientAllergy = patientInfo?.allergy || 'Tidak ada riwayat alergi obat';
                  const examinerCreds = resolveExaminerCredentials(selectedRecord.doctorName, {
                    staffList,
                    doctors,
                    dpjProfile
                  });

                  return (
                    <div className="space-y-4 text-xs text-slate-900">
                      {/* 1. INSCRIPTIO: Identitas Administratif Resep, Dokter & Pasien */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-300 text-[11px]">
                        <div className="space-y-1 border-b sm:border-b-0 sm:border-r border-slate-300 pb-2 sm:pb-0 sm:pr-3">
                          <div className="text-[10px] font-black uppercase tracking-wider text-indigo-900 mb-1">
                            I. Inscriptio (Asal Resep &amp; Dokter/Petugas Penulis)
                          </div>
                          <div className="grid grid-cols-12">
                            <span className="col-span-5 text-slate-600 font-semibold">No. Salinan Resep</span>
                            <span className="col-span-7 font-mono font-black text-slate-900">: CRX/{selectedRecord.id}</span>
                          </div>
                          <div className="grid grid-cols-12">
                            <span className="col-span-5 text-slate-600 font-semibold">Dari Pemeriksa</span>
                            <span className="col-span-7 font-bold text-slate-900">: {examinerCreds.name}</span>
                          </div>
                          <div className="grid grid-cols-12">
                            <span className="col-span-5 text-slate-600 font-semibold">No. {examinerCreds.regLabel}</span>
                            <span className="col-span-7 font-mono text-slate-800">: {examinerCreds.regNumber}</span>
                          </div>
                          <div className="grid grid-cols-12">
                            <span className="col-span-5 text-slate-600 font-semibold">Tertanggal Resep</span>
                            <span className="col-span-7 font-mono font-bold text-slate-900">: {selectedRecord.date} ({selectedRecord.time} WIB)</span>
                          </div>
                          <div className="grid grid-cols-12">
                            <span className="col-span-5 text-slate-600 font-semibold">Tgl. Copy Resep</span>
                            <span className="col-span-7 font-mono text-slate-800">: {selectedRecord.date}</span>
                          </div>
                        </div>

                        <div className="space-y-1 sm:pl-1">
                          <div className="text-[10px] font-black uppercase tracking-wider text-indigo-900 mb-1">
                            II. Identitas Lengkap Pasien (Pro)
                          </div>
                          <div className="grid grid-cols-12">
                            <span className="col-span-4 text-slate-600 font-semibold">Pro (Pasien)</span>
                            <span className="col-span-8 font-black text-slate-900">: {selectedRecord.patientName} ({selectedRecord.rmId})</span>
                          </div>
                          <div className="grid grid-cols-12">
                            <span className="col-span-4 text-slate-600 font-semibold">Umur / JK</span>
                            <span className="col-span-8 font-bold text-slate-800">
                              : {selectedRecord.age} Tahun / {selectedRecord.gender}
                              {selectedRecord.vitalSign?.bb ? ` · BB: ${selectedRecord.vitalSign.bb} kg` : ''}
                            </span>
                          </div>
                          <div className="grid grid-cols-12">
                            <span className="col-span-4 text-slate-600 font-semibold">Alamat</span>
                            <span className="col-span-8 text-slate-800 truncate" title={patientAddress}>: {patientAddress}</span>
                          </div>
                          <div className="grid grid-cols-12">
                            <span className="col-span-4 text-slate-600 font-semibold">No. Telp</span>
                            <span className="col-span-8 font-mono text-slate-800">: {patientPhone}</span>
                          </div>
                          <div className="grid grid-cols-12">
                            <span className="col-span-4 text-slate-600 font-semibold">Alergi Obat</span>
                            <span className="col-span-8 font-bold text-rose-700">: {patientAllergy}</span>
                          </div>
                        </div>
                      </div>

                      {/* 2. INVOCATIO (R/), PRAESCRIPTIO / ORDONATIO, SIGNATURA (S), & SUBSCRIPTIO (det) */}
                      <div className="border-2 border-slate-900 rounded-2xl p-5 bg-white space-y-4 min-h-[250px] flex flex-col justify-between">
                        <div className="space-y-4">
                          {selectedRecord.prescription && selectedRecord.prescription.length > 0 ? (
                            selectedRecord.prescription.map((item, idx) => {
                              const romanQty = toRomanNumeral(item.qty);
                              const combinedSignaInput = `${item.dosage || ''}${
                                item.waktuMinum ? ' ' + item.waktuMinum : ''
                              }`.trim();
                              const signa = item.isAlkesBmhp
                                ? {
                                    latin: 'S. u. c (Pemakaian ALK / BMHP)',
                                    clearText:
                                      item.dosage?.trim() ||
                                      'Digunakan sesuai kebutuhan tindakan / ALK-BMHP'
                                  }
                                : formatStandardSigna(combinedSignaInput, item.unit);
                              return (
                                <div key={idx} className="pb-3 border-b border-dashed border-slate-300 last:border-b-0">
                                  <div className="flex items-start justify-between gap-3">
                                    <div className="flex items-start gap-3 flex-1">
                                      {/* Invocatio: Tanda R/ */}
                                      <span className="font-serif italic font-black text-lg text-slate-900 leading-none select-none pt-0.5">
                                        R/
                                      </span>
                                      <div className="flex-1 space-y-1">
                                        {/* Praescriptio / Ordonatio: Nama Sediaan + Numero Angka Romawi */}
                                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                                          <div className="font-bold text-sm text-slate-900">
                                            {(() => {
                                              const isRacik = isRacikanPrescriptionItem(item);
                                              const bulletLines = isRacik ? getRacikanIngredientBulletLines(item) : [];
                                              if (isRacik && bulletLines.length > 0) {
                                                return (
                                                  <div className="space-y-0.5">
                                                    {bulletLines.map((line, i) => (
                                                      <div key={i} className="leading-snug">
                                                        • {line}
                                                      </div>
                                                    ))}
                                                  </div>
                                                );
                                              }
                                              return item.name;
                                            })()}
                                          </div>
                                          <span className="font-serif font-black text-sm text-slate-900 tracking-wide">
                                            No. {romanQty}{' '}
                                            <span className="font-sans font-normal text-[11px] text-slate-600">
                                              ({item.qty} {item.unit})
                                            </span>
                                          </span>
                                        </div>

                                        {/* Signatura: Simbol S + Aturan Pakai Latin & Indonesia */}
                                        <div className="pl-3 flex flex-wrap items-baseline gap-2 text-slate-800">
                                          <span className="font-serif italic font-black text-sm text-slate-900">
                                            ∫
                                          </span>
                                          <span className="font-mono font-bold text-xs text-indigo-950">
                                            {signa.latin}
                                          </span>
                                          <span className="text-[11px] text-slate-700 italic">
                                            — ({signa.clearText}{item.notes ? ` · ${item.notes}` : ''})
                                          </span>
                                        </div>

                                        {/* Garis Penutup Setiap R/ + Paraf */}
                                        <div className="pt-1.5 flex items-center gap-2">
                                          <div className="flex-1 border-b border-slate-400" />
                                          <span className="text-[9px] font-mono text-slate-500 italic">paraf</span>
                                        </div>
                                      </div>
                                    </div>

                                    {/* Keterangan Penyerahan Salinan Resep (det / nedet) */}
                                    <div className="shrink-0 text-right pl-2">
                                      <span className="inline-block px-2.5 py-1 rounded border border-slate-800 bg-slate-100 font-serif italic font-black text-xs text-slate-900">
                                        det orig
                                      </span>
                                      <span className="block text-[9px] text-slate-500 mt-0.5 font-mono">
                                        (Sudah diserahkan)
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              );
                            })
                          ) : (
                            <div className="py-12 text-center text-slate-400 italic">
                              Tidak ada item obat pada resep kunjungan ini.
                            </div>
                          )}
                        </div>

                        {/* Tanda Penutup Salinan Resep: p.c.c (Pro Copia Conform) */}
                        <div className="pt-4 border-t-2 border-slate-800 flex items-center justify-between text-xs">
                          <div className="text-[10px] text-slate-600">
                            <div>
                              <strong>Diagnosa Klinis (ICD-10):</strong> {selectedRecord.soapA}
                            </div>
                          </div>
                          <div className="text-right shrink-0 pl-4">
                            <span className="font-serif italic font-black text-base tracking-widest text-slate-900 border-2 border-slate-900 px-3 py-0.5 rounded">
                              p. c. c
                            </span>
                            <span className="block text-[9px] text-slate-600 font-semibold mt-0.5">
                              (Pro Copia Conform / Sesuai Aslinya)
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()
              ) : (
                /* Surat Sakit Format */
                (() => {
                  const examinerCreds = resolveExaminerCredentials(selectedRecord.doctorName, {
                    staffList,
                    doctors,
                    dpjProfile
                  });
                  return (
                    <div className="space-y-4 py-4 text-xs leading-relaxed">
                      <p>
                        Yang bertanda tangan di bawah ini, Dokter/Petugas Pemeriksa <strong>{pharmacyProfile.name}</strong> ({examinerCreds.name} · {examinerCreds.roleLabel}) menerangkan bahwa:
                      </p>
                      <div className="pl-6 space-y-1.5 font-medium">
                        <div className="grid grid-cols-4">
                          <span className="text-slate-500">Nama Pasien</span>
                          <span className="col-span-3 font-bold text-slate-900">: {selectedRecord.patientName}</span>
                        </div>
                        <div className="grid grid-cols-4">
                          <span className="text-slate-500">No. Rekam Medis</span>
                          <span className="col-span-3 font-mono font-bold">: {selectedRecord.rmId}</span>
                        </div>
                        <div className="grid grid-cols-4">
                          <span className="text-slate-500">Umur / Gender</span>
                          <span className="col-span-3">: {selectedRecord.age} tahun / {selectedRecord.gender}</span>
                        </div>
                        <div className="grid grid-cols-4">
                          <span className="text-slate-500">Diagnosis Medis</span>
                          <span className="col-span-3 font-bold text-emerald-800">: {selectedRecord.soapA}</span>
                        </div>
                      </div>

                      <p>
                        Berdasarkan hasil pemeriksaan klinis kami, yang bersangkutan dalam keadaan <strong>SAKIT</strong> dan memerlukan istirahat selama <strong>2 (dua) hari</strong> terhitung sejak tanggal <strong>{selectedRecord.date}</strong> sampai dengan <strong>{new Date(Date.now() + 86400000).toISOString().split('T')[0]}</strong>.
                      </p>
                      <p>Demikian surat keterangan ini dibuat dengan sebenarnya untuk dipergunakan sebagaimana mestinya.</p>
                    </div>
                  );
                })()
              )}

              {/* Signature Block: Copy Resep (APJ p.c.c only) vs RME / Surat Sakit */}
              {printType === 'copy-resep' ? (
                <div className="grid grid-cols-2 pt-4 text-xs gap-4">
                  <div />
                  <div className="text-center space-y-12">
                    <p className="font-semibold text-slate-700">
                      {pharmacyProfile.city}, {selectedRecord.date}<br />
                      Disalin Sesuai Aslinya (p.c.c) Oleh Apoteker (APJ),
                    </p>
                    <div>
                      <p className="font-extrabold underline text-slate-900">{apjProfile.name}</p>
                      <p className="text-[10px] text-slate-600 font-mono">SIPA: {apjProfile.sipa}</p>
                      <p className="text-[10px] text-slate-500 font-mono">STRA: {apjProfile.stra}</p>
                    </div>
                  </div>
                </div>
              ) : (
                (() => {
                  const examinerCreds = resolveExaminerCredentials(selectedRecord.doctorName, {
                    staffList,
                    doctors,
                    dpjProfile
                  });
                  return (
                    <div className="grid grid-cols-2 pt-6 text-xs">
                      <div />
                      <div className="text-center space-y-14">
                        <p className="font-semibold text-slate-700">
                          {pharmacyProfile.city}, {selectedRecord.date}<br />
                          Dokter/Petugas Pemeriksa,
                        </p>
                        <div>
                          <p className="font-extrabold underline text-slate-900">{examinerCreds.name}</p>
                          <p className="text-[10px] text-slate-600 font-mono">{examinerCreds.regLabel}: {examinerCreds.regNumber}</p>
                          {examinerCreds.orgLabel && (
                            <p className="text-[10px] text-slate-500 font-mono">{examinerCreds.orgLabel}</p>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()
              )}
            </div>
              </>
            )}

            {/* Modal Actions (Non-print) */}
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-wrap justify-between items-center gap-2 no-print shrink-0">
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 font-bold rounded-xl text-xs text-slate-700 cursor-pointer"
              >
                Tutup
              </button>
              <div className="flex flex-wrap items-center gap-2">
                {printType === 'etiket-obat' ? (
                  <button
                    type="button"
                    disabled={etiketLabels.filter((l) => l.selected).length === 0}
                    onClick={() => selectedRecord && handlePrintRmeEtiket(selectedRecord)}
                    className="px-6 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 active:scale-95 text-white font-bold rounded-xl text-xs transition shadow-md flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>
                      Cetak Label Obat (
                      {etiketLabels
                        .filter((l) => l.selected)
                        .reduce((s, l) => s + Math.max(1, l.copies || 1), 0)}{' '}
                      Etiket)
                    </span>
                  </button>
                ) : (
                  <>
                    {(selectedRecord.prescription?.length || 0) > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setEtiketLabels(
                            buildMedicationLabelItems(selectedRecord.prescription || [], medicines)
                          );
                          setPrintType('etiket-obat');
                        }}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs transition shadow-sm flex items-center gap-1.5 cursor-pointer"
                      >
                        <Tag className="w-4 h-4" />
                        <span>Cetak Label Obat (Etiket)</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedRecord) {
                          try {
                            demoSetItem('latisha_active_print_rme', JSON.stringify(selectedRecord));
                          } catch (e) {}
                          openPrintWindow(printType, { rmeId: selectedRecord.id });
                        }
                      }}
                      className="px-6 py-2 bg-sky-600 hover:bg-sky-700 active:scale-95 text-white font-bold rounded-xl text-xs transition shadow-md flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="w-4 h-4" />
                      <span>
                        {printType === 'copy-resep'
                          ? 'Cetak Salinan Resep / Copy Rx (Ctrl+P)'
                          : 'Cetak Dokumen Resmi (Ctrl+P)'}
                      </span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* In-App Delete Confirmation Modal Dialog */}
      {deleteConfirmState.isOpen && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden border border-slate-200">
            <div className="p-6 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shadow-inner">
                <Trash2 className="w-7 h-7" />
              </div>
              <div>
                <h4 className="text-base font-extrabold text-slate-900">
                  {deleteConfirmState.type === 'bulk'
                    ? `Hapus ${deleteConfirmState.count} Catatan RME?`
                    : 'Hapus Catatan Rekam Medis?'}
                </h4>
                <div className="text-xs text-slate-500 mt-2 leading-relaxed">
                  {deleteConfirmState.type === 'bulk' ? (
                    <p>
                      Apakah Anda yakin ingin menghapus <strong>{deleteConfirmState.count}</strong> catatan RME yang dipilih secara permanen?
                    </p>
                  ) : (
                    <p>
                      Apakah Anda yakin ingin menghapus catatan RME untuk pasien <strong>"{deleteConfirmState.patientName}"</strong> (ID: {deleteConfirmState.id})?
                    </p>
                  )}
                  <span className="text-rose-600 font-semibold mt-1 inline-block">
                    Data yang dihapus tidak dapat dipulihkan.
                  </span>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setDeleteConfirmState({ isOpen: false, type: 'single' })}
                  className="flex-1 py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleConfirmExecuteDelete}
                  className="flex-1 py-2.5 px-4 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white font-bold rounded-xl text-xs transition shadow-md flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Ya, Hapus Permanen</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Modal Skema SQL Tabel medical_records Supabase (APJ / Owner Only) */}
      {isOwnerAdmin && showRmeSqlModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-[100] flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full overflow-hidden shadow-2xl border border-slate-200 flex flex-col max-h-[85vh]">
            <div className="p-4 bg-slate-900 text-white flex justify-between items-center">
              <div className="flex items-center gap-2">
                <Code className="w-5 h-5 text-emerald-400" />
                <h3 className="font-extrabold text-sm tracking-wide">
                  Skema SQL Tabel medical_records (Arsip e-RME) Supabase
                </h3>
              </div>
              <button
                onClick={() => setShowRmeSqlModal(false)}
                className="p-1 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-3 font-mono text-xs bg-slate-950 text-emerald-400">
              <div className="flex justify-between items-center text-slate-400 text-[11px]">
                <span>-- Copy &amp; Paste ke SQL Editor Supabase</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(SUPABASE_RME_SQL_SCHEMA);
                    setCopiedRmeSql(true);
                    setTimeout(() => setCopiedRmeSql(false), 2000);
                  }}
                  className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-600 text-white font-bold rounded-lg text-[10px] flex items-center gap-1 font-sans transition-all cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>{copiedRmeSql ? 'Tersalin!' : 'Salin Skrip DDL SQL'}</span>
                </button>
              </div>
              <pre className="whitespace-pre-wrap leading-relaxed select-all">
                {SUPABASE_RME_SQL_SCHEMA}
              </pre>
            </div>
            <div className="p-3 bg-slate-100 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setShowRmeSqlModal(false)}
                className="px-4 py-1.5 bg-slate-800 text-white rounded-xl text-xs font-bold hover:bg-slate-900 cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Lazy-mounted Manual Input RME Modal */}
      {isInputRmeModalOpen && (
        <ManualRMEModal
          isOpen={isInputRmeModalOpen}
          onClose={() => setIsInputRmeModalOpen(false)}
          patients={patients}
          staffList={staffList}
          doctors={doctors}
          rmeRecords={rmeRecords}
          medicines={medicines}
          icd10List={icd10List}
          currentBranchId={currentBranchId}
          feeConfig={feeConfig}
          onToggleStaffFeeEnabled={onToggleStaffFeeEnabled}
          onAddIcd10={onAddIcd10}
          onSubmit={async (newRecord, optionalPrescription) => {
            if (!onAddRecord) {
              return { success: false, error: 'Handler Input RME belum tersedia.' };
            }
            const res = await Promise.resolve(onAddRecord(newRecord, optionalPrescription));
            if (res && typeof res === 'object') {
              if (res.isDemo) {
                setSyncRmeNotice({
                  type: 'info',
                  message: `RME manual ${newRecord.patientName} (${newRecord.rmId}) disimpan di sandbox Mode Demo.`
                });
              } else if (res.syncedToCloud) {
                setSyncRmeNotice({
                  type: 'success',
                  message: `RME manual ${newRecord.patientName} (${newRecord.rmId}) berhasil disimpan & disinkronkan ke Supabase.${optionalPrescription ? ' Resep otomatis masuk Antrean E-Resep.' : ''}`
                });
              } else if (res.needsTableSetup) {
                setSyncRmeNotice({
                  type: 'info',
                  message: `RME manual ${newRecord.patientName} disimpan lokal, namun tabel medical_records di Supabase perlu dijalankan Skema SQL-nya.`
                });
              } else {
                setSyncRmeNotice({
                  type: 'info',
                  message: `RME manual ${newRecord.patientName} disimpan lokal & dijadwalkan sinkronisasi ke Supabase (${res.error || 'menunggu koneksi'}).`
                });
              }
              return res;
            }
            setSyncRmeNotice({
              type: 'success',
              message: `RME manual ${newRecord.patientName} (${newRecord.rmId}) berhasil disimpan.`
            });
            return { success: true, syncedToCloud: true };
          }}
        />
      )}

      {/* Modal Persetujuan APJ / Owner untuk Edit e-RME > 24 Jam */}
      <ApjOver24hApprovalModal
        isOpen={Boolean(pendingApjEditRecord && editingRecord)}
        onClose={() => setPendingApjEditRecord(null)}
        moduleTitle="Edit Arsip e-RME (Rekam Medis Elektronik) Pasien"
        recordTitle={
          editingRecord
            ? `${editingRecord.patientName} (${editingRecord.rmId}) · #${editingRecord.id}`
            : '-'
        }
        initialInputLabel={editingRecordWindow?.initialInputLabel || '-'}
        elapsedLabel={editingRecordWindow?.elapsedLabel || '> 24 jam'}
        staffList={staffList}
        onApproved={(approval) => {
          if (pendingApjEditRecord) {
            void commitSaveEditRecord(pendingApjEditRecord, approval);
          }
        }}
      />
    </div>
  );
};
