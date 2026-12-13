import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Stethoscope,
  Send,
  AlertTriangle,
  Pill,
  Plus,
  Trash2,
  Search,
  CheckCircle,
  Clock,
  User,
  HeartPulse,
  Activity,
  FileText,
  Users,
  FlaskConical,
  Check,
  Edit2,
  Pencil,
  Sparkles,
  Save,
  X,
  AlertCircle,
  Database,
  RefreshCw,
  Code,
  Printer,
  ChevronDown,
  ClipboardCheck
} from 'lucide-react';
import { formatDateDDMMYYYY } from '../utils/racikanBudHelper';
import { useFacilityProfiles } from '../utils/facilityProfileHelper';
import { resolveMedicineUnitFactor } from '../utils/unitConversionHelper';
import {
  Patient,
  PatientQueue,
  Medicine,
  Doctor,
  RMERecord,
  EPrescription,
  PrescriptionItem,
  ICD10Item,
  Staff,
  StaffFeeItem,
  FeeConfig,
  DEFAULT_FEE_CONFIG,
  LabTestRecord,
  VitalSign,
  isOwnerAdminRole,
  isClinicalSupportRole,
  getStaffActiveRoles
} from '../types';
import {
  getSupabaseConfig,
  searchICD10InSupabase,
  SUPABASE_ICD10_SQL_SCHEMA
} from '../utils/supabaseClient';
import { useIsOwnerAdmin } from '../utils/roleAccess';
import { demoGetItem, demoSetItem, isDemoMode } from '../utils/demoSandbox';
import { mergeIcd10Catalog } from '../data/initialData';
import { openPrintWindow } from '../utils/printHelper';
import { MedicineCategorySymbol } from './MedicineCategorySymbol';
import { RacikanBuilderModal } from './RacikanBuilderModal';
import { RmeRxInputModal, RmeRxSummarySection } from './RmeRxInputModal';
import { resolveSafePatientAge, resolveValidNik } from '../utils/patientHelper';
import { getDefaultFeesForRxType, resolvePrescriptionItemFees } from '../utils/rxFeeHelper';

const DOCTOR_RME_DRAFTS_KEY = 'latisha_doctor_rme_drafts_v1';

interface DoctorRMEDraft {
  draftKey: string;
  draftRmeId: string;
  queueNomor: string;
  rmId: string;
  patientName: string;
  soapS: string;
  soapO: string;
  soapA: string;
  soapP: string;
  selectedIcds: ICD10Item[];
  presItems: PrescriptionItem[];
  editedVital: VitalSign;
  editedComplaint: string;
  selectedStaffIds: string[];
  savedAtLabel: string;
  updatedAtIso: string;
}

function getDoctorDraftKey(patient: Pick<PatientQueue, 'nomor' | 'rmId'>): string {
  return `${patient.nomor}::${patient.rmId}`;
}

function loadDoctorRmeDrafts(): Record<string, DoctorRMEDraft> {
  try {
    const raw = demoGetItem(DOCTOR_RME_DRAFTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveDoctorRmeDrafts(map: Record<string, DoctorRMEDraft>): void {
  try {
    demoSetItem(DOCTOR_RME_DRAFTS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota failures
  }
}

interface DoctorSOAPViewProps {
  queue: PatientQueue[];
  patients?: Patient[];
  medicines: Medicine[];
  activeDoctor: Doctor;
  doctors?: Doctor[];
  icd10List: ICD10Item[];
  onSaveRME: (record: RMERecord, prescription?: EPrescription) => void;
  onFinishQueue: (nomor: string) => void;
  patientAllergyMap?: Record<string, string>;
  staffList?: Staff[];
  feeConfig?: FeeConfig;
  labRecords?: LabTestRecord[];
  onUpdateQueuePatient?: (nomor: string, updatedData: Partial<PatientQueue>) => void;
  onAddIcd10?: (item: ICD10Item) => void;
  onReloadIcd10FromSupabase?: () => Promise<{ success: boolean; count?: number; error?: string }>;
}

export const DoctorSOAPView: React.FC<DoctorSOAPViewProps> = ({
  queue,
  patients = [],
  medicines,
  activeDoctor,
  doctors = [],
  icd10List,
  onSaveRME,
  onFinishQueue,
  staffList = [],
  feeConfig,
  labRecords = [],
  onUpdateQueuePatient,
  onAddIcd10,
  onReloadIcd10FromSupabase
}) => {
  const { pharmacyProfile } = useFacilityProfiles();
  const allowZeroOrNegativeStock = Boolean(pharmacyProfile.allowPosZeroOrNegativeStock);

  const activeQueue = useMemo(
    () =>
      (queue || []).filter(
        (q) => q.status !== 'Selesai' && q.status !== 'Batal' && q.status !== 'Farmasi'
      ),
    [queue]
  );

  const [selectedQueueNomor, setSelectedQueueNomor] = useState<string>(
    activeQueue.find((q) => q.status === 'Diperiksa')?.nomor || activeQueue[0]?.nomor || ''
  );

  const activeRegisteredStaff = useMemo(() => {
    const explicitlyActive = (staffList || []).filter((s) => s.status === 'Aktif');
    if (explicitlyActive.length > 0) return explicitlyActive;
    return (staffList || []).filter(
      (s) => s.status !== 'Non-Aktif' && s.status !== 'Menunggu Validasi'
    );
  }, [staffList]);

  const registeredExaminers = useMemo(() => {
    const getPriority = (roles: string[]) => {
      if (roles.includes('Dokter')) return 1;
      if (roles.some((r) => r === 'Bidan' || r === 'Perawat' || r === 'Perawat / Nakes Lapangan')) return 2;
      if (roles.some((r) => r === 'Apoteker' || r === 'APJ / Owner')) return 3;
      return 4;
    };

    if (activeRegisteredStaff.length > 0) {
      return activeRegisteredStaff
        .filter((st) => String(st.name || '').trim().length > 0)
        .map((st) => {
          const roles = getStaffActiveRoles(st, st.role);
          const matchedDoc = (doctors || []).find(
            (d) =>
              d.name.trim().toLowerCase() === st.name.trim().toLowerCase() ||
              d.id === st.id ||
              d.id === `DOC-${st.id}`
          );
          const roleText = roles.join(', ');
          const badgeText = st.isDpj && roles.includes('Dokter') ? `${roleText} · DPJ` : roleText;
          return {
            id: st.id,
            staffId: st.id,
            doctorId: matchedDoc?.id || st.id,
            name: st.name.trim(),
            roleLabel: badgeText,
            license: st.sipNumber?.trim() || st.sipbNumber?.trim() || st.estrNumber?.trim() || matchedDoc?.sip || '',
            specialization: matchedDoc?.specialization || badgeText,
            isDoctor: roles.includes('Dokter'),
            priority: st.isDpj && roles.includes('Dokter') ? 0 : getPriority(roles)
          };
        })
        .sort((a, b) => {
          if (a.priority !== b.priority) return a.priority - b.priority;
          return a.name.localeCompare(b.name, 'id');
        });
    }

    const fallbackDocs = doctors.length > 0 ? doctors : [activeDoctor];
    return fallbackDocs.map((d) => ({
      id: d.id,
      staffId: undefined as string | undefined,
      doctorId: d.id,
      name: d.name,
      roleLabel: d.specialization || 'Dokter',
      license: d.sip || '',
      specialization: d.specialization || 'Dokter Umum',
      isDoctor: true,
      priority: 1
    }));
  }, [activeRegisteredStaff, doctors, activeDoctor]);

  // Multi-select Petugas Bertugas (hanya petugas yang dipilih yang dicatat jasanya)
  const [selectedStaffIds, setSelectedStaffIds] = useState<string[]>([]);

  // Helper to calculate fee rate per staff role based on feeConfig
  const getStaffFee = (staff: Staff): number => {
    const config = feeConfig || DEFAULT_FEE_CONFIG;
    if (staff.role === 'Dokter') {
      return activeDoctor?.feePerPatient || config.doctorFee || 20000;
    }
    if (staff.role === 'Apoteker' || isOwnerAdminRole(staff.role)) {
      return config.pharmacistFee || 10000;
    }
    if (isClinicalSupportRole(staff.role)) {
      return config.medicalSupportFee || 5000;
    }
    if (staff.role === 'Kasir & Front Office') {
      return config.adminFee || 1000;
    }
    return 5000;
  };

  const toggleStaffSelection = (staffId: string) => {
    setSelectedStaffIds((prev) =>
      prev.includes(staffId) ? prev.filter((id) => id !== staffId) : [...prev, staffId]
    );
  };

  // Compute staff fee items
  const assignedStaffItems: StaffFeeItem[] = useMemo(() => {
    return selectedStaffIds
      .map((id) => {
        const s = activeRegisteredStaff.find((item) => item.id === id) || staffList.find((item) => item.id === id);
        if (!s) return null;
        return {
          staffId: s.id,
          staffName: s.name,
          role: s.role,
          fee: getStaffFee(s)
        };
      })
      .filter(Boolean) as StaffFeeItem[];
  }, [selectedStaffIds, activeRegisteredStaff, staffList, feeConfig, activeDoctor]);

  const totalAssignedStaffFee = useMemo(() => {
    return assignedStaffItems.reduce((acc, it) => acc + it.fee, 0);
  }, [assignedStaffItems]);

  const [rmeDraftsMap, setRmeDraftsMap] = useState<Record<string, DoctorRMEDraft>>(() =>
    loadDoctorRmeDrafts()
  );
  const [rmeActionToast, setRmeActionToast] = useState<{
    type: 'draft' | 'published' | 'warning';
    message: string;
  } | null>(null);

  const currentPatient =
    activeQueue.find((q) => q.nomor === selectedQueueNomor) || activeQueue[0] || null;
  const currentDraftKey = currentPatient ? getDoctorDraftKey(currentPatient) : '';
  const currentPatientDraft = currentDraftKey ? rmeDraftsMap[currentDraftKey] : undefined;

  const resolvedExaminer = useMemo(() => {
    const qDocName = (currentPatient?.doctorName || '').trim();
    const qExaminerStaffId = (currentPatient?.examinerStaffId || '').trim();
    const qDocId = (currentPatient?.doctorId || '').trim();

    const matchedExaminer =
      (qExaminerStaffId && registeredExaminers.find((ex) => ex.staffId === qExaminerStaffId || ex.id === qExaminerStaffId)) ||
      (qDocId && registeredExaminers.find((ex) => ex.doctorId === qDocId || ex.id === qDocId)) ||
      (qDocName && registeredExaminers.find((ex) => ex.name.toLowerCase() === qDocName.toLowerCase())) ||
      null;

    const fallbackDoc =
      (qDocId && doctors.find((d) => d.id === qDocId)) ||
      (qDocName && doctors.find((d) => d.name.trim().toLowerCase() === qDocName.toLowerCase())) ||
      null;

    return {
      selectedOptionId: matchedExaminer?.id || '',
      doctorId: matchedExaminer?.doctorId || fallbackDoc?.id || qDocId || activeDoctor.id,
      name: qDocName || matchedExaminer?.name || fallbackDoc?.name || registeredExaminers[0]?.name || activeDoctor.name,
      sip: matchedExaminer?.license || fallbackDoc?.sip || activeDoctor.sip || '-',
      specialization:
        matchedExaminer?.roleLabel ||
        currentPatient?.examinerRole ||
        fallbackDoc?.specialization ||
        activeDoctor.specialization ||
        'Tenaga Kesehatan'
    };
  }, [currentPatient, registeredExaminers, doctors, activeDoctor]);

  // Keep selectedQueueNomor synced when activeQueue updates (e.g., after finishing a patient)
  useEffect(() => {
    if (activeQueue.length === 0) {
      if (selectedQueueNomor !== '') setSelectedQueueNomor('');
      return;
    }
    const stillExists = activeQueue.some((q) => q.nomor === selectedQueueNomor);
    if (!stillExists) {
      const nextTarget =
        activeQueue.find((q) => q.status === 'Diperiksa')?.nomor || activeQueue[0].nomor;
      setSelectedQueueNomor(nextTarget);
    }
  }, [activeQueue, selectedQueueNomor]);

  // Editable Vital Signs & Patient Data state for Column 1
  const [isEditingVital, setIsEditingVital] = useState(false);
  const [editedVital, setEditedVital] = useState<VitalSign>({
    td: currentPatient?.vital.td && currentPatient.vital.td !== '-' ? currentPatient.vital.td : '',
    suhu: currentPatient?.vital.suhu ?? 0,
    nadi: currentPatient?.vital.nadi ?? 0,
    spo2: currentPatient?.vital.spo2 ?? 0,
    bb: currentPatient?.vital.bb,
    tb: currentPatient?.vital.tb
  });
  const [editedComplaint, setEditedComplaint] = useState(currentPatient?.complaint || '');
  const [saveVitalToast, setSaveVitalToast] = useState<string | null>(null);

  const isOwnerAdmin = useIsOwnerAdmin();
  const [showIcdSqlModal, setShowIcdSqlModal] = useState(false);
  const [showMorePrintMenu, setShowMorePrintMenu] = useState(false);
  const morePrintMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showMorePrintMenu) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (morePrintMenuRef.current && !morePrintMenuRef.current.contains(event.target as Node)) {
        setShowMorePrintMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [showMorePrintMenu]);
  const [isIcdSyncing, setIsIcdSyncing] = useState(false);
  const [icdSyncMsg, setIcdSyncMsg] = useState<{ text: string; isError?: boolean } | null>(null);
  const [copiedIcdSchema, setCopiedIcdSchema] = useState(false);

  const handleManualIcdSync = async () => {
    if (!onReloadIcd10FromSupabase) return;
    setIsIcdSyncing(true);
    setIcdSyncMsg(null);
    try {
      const res = await onReloadIcd10FromSupabase();
      if (res.success) {
        setIcdSyncMsg({ text: `Sinkronisasi ICD-10 berhasil! Memuat ${res.count ?? icd10List.length} kode diagnosa dari Supabase.` });
      } else {
        setIcdSyncMsg({ text: res.error || 'Gagal memuat data ICD-10 dari Supabase', isError: true });
      }
    } catch (err: any) {
      setIcdSyncMsg({ text: err?.message || 'Gagal koneksi ke Supabase ICD-10', isError: true });
    } finally {
      setIsIcdSyncing(false);
      setTimeout(() => setIcdSyncMsg(null), 4000);
    }
  };

  const handleCopyIcdSchema = () => {
    navigator.clipboard.writeText(SUPABASE_ICD10_SQL_SCHEMA);
    setCopiedIcdSchema(true);
    setTimeout(() => setCopiedIcdSchema(false), 2500);
  };

  const lastAppliedCloudTsRef = useRef<Record<string, string>>({});

  const handleSaveVitalChanges = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!currentPatient) return;

    const key = getDoctorDraftKey(currentPatient);
    const nowIso = new Date().toISOString();
    const savedAtLabel = new Date().toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit'
    });
    const existingDraft = rmeDraftsMap[key] || currentPatient.rmeDraft;
    const draftRmeId = existingDraft?.draftRmeId || `RME-${Date.now().toString().slice(-6)}`;

    const nextDraft: DoctorRMEDraft = {
      draftKey: key,
      draftRmeId,
      queueNomor: currentPatient.nomor,
      rmId: currentPatient.rmId,
      patientName: currentPatient.name,
      soapS,
      soapO,
      soapA,
      soapP,
      selectedIcds,
      presItems,
      editedVital,
      editedComplaint,
      selectedStaffIds,
      savedAtLabel,
      updatedAtIso: nowIso
    };

    lastAppliedCloudTsRef.current[key] = nowIso;
    const nextMap = {
      ...rmeDraftsMap,
      [key]: nextDraft
    };
    setRmeDraftsMap(nextMap);
    saveDoctorRmeDrafts(nextMap);

    if (onUpdateQueuePatient) {
      onUpdateQueuePatient(currentPatient.nomor, {
        vital: editedVital,
        complaint: editedComplaint,
        updatedAtIso: nowIso,
        rmeDraft: nextDraft
      });
    }

    setIsEditingVital(false);
    setSaveVitalToast(`Tanda-tanda vital ${currentPatient.name} berhasil disimpan & disinkronkan!`);
    setTimeout(() => setSaveVitalToast(null), 3000);
  };

  // SOAP Inputs & Templates for Column 2
  const [soapS, setSoapS] = useState('');
  const [soapO, setSoapO] = useState('');
  const [soapA, setSoapA] = useState('');
  const [soapP, setSoapP] = useState('');
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [selectedIcds, setSelectedIcds] = useState<ICD10Item[]>([]);
  const [isRxInputModalOpen, setIsRxInputModalOpen] = useState(false);
  const [openAlkesInRxModal, setOpenAlkesInRxModal] = useState(false);

  // Standard clinical presets for quick SOAP editing
  const SOAP_TEMPLATES = [
    {
      title: 'ISPA / Batuk Pilek (Common Cold)',
      code: 'J00',
      name: 'Acute nasopharyngitis [common cold]',
      s: 'Pasien mengeluh batuk berdahak, pilek, hidung tersumbat sejak 3 hari lalu. Badan meriang, tenggorokan gatal.',
      o: `Keadaan umum baik, TD: ${editedVital.td}, Suhu: ${editedVital.suhu}°C, Nadi: ${editedVital.nadi}x/mnt. Faring hiperemis ringan (+), sekret hidung serosa (+), ronki (-/-), wheezing (-/-).`,
      a: 'J00 - Acute nasopharyngitis [common cold] (ISPA Ringan)',
      p: 'Edukasi istirahat cukup, perbanyak cairan hangat, hindari gorengan. Terapi obat analgetik-antipiretik, dekongestan, dan multivitamin.'
    },
    {
      title: 'Dispepsia / Sakit Maag & Mual',
      code: 'K30',
      name: 'Dyspepsia',
      s: 'Pasien mengeluh nyeri ulu hati perih/terbakar, mual, perut begah kembung, sering bersendawa sejak 2 hari.',
      o: `Keadaan umum cukup, TD: ${editedVital.td}, Suhu: ${editedVital.suhu}°C, SpO2: ${editedVital.spo2}%. Nyeri tekan epigastrium (+), bising usus normal (+), pembesaran hepar/lien (-).`,
      a: 'K30 - Dyspepsia / Sindrom Dispepsia Fungsional',
      p: 'Edukasi pola makan porsi kecil sering, kurangi makanan pedas/asam, kurangi kopi. Berikan antasida/PPI dan prokinetik.'
    },
    {
      title: 'Hipertensi Primer / Kontrol Tekanan Darah',
      code: 'I10',
      name: 'Essential (primary) hypertension',
      s: 'Pasien kontrol rutin tensi darah tinggi. Terkadang merasa tengkuk kaku, pusing cenat-cenut saat lelah.',
      o: `Keadaan umum baik, TD: ${editedVital.td} mmHg, Nadi: ${editedVital.nadi}x/mnt. Cor: S1-S2 reguler tunggal, murmur (-). Pulmo: vesikuler normal. Edema ekstremitas (-).`,
      a: 'I10 - Essential (primary) hypertension',
      p: 'Diet rendah garam (DASH), olahraga aerobik teratur 30 menit. Kepatuhan minum obat antihipertensi teratur dan pantau tensi mandiri.'
    },
    {
      title: 'Diabetes Melitus Tipe 2 / Kontrol Gula',
      code: 'E11',
      name: 'Type 2 diabetes mellitus',
      s: 'Pasien kontrol rutin gula darah bulanan. Keluhan lemas (-), sering haus (-), kesemutan ringan pada telapak kaki.',
      o: `Keadaan umum compos mentis, TD: ${editedVital.td}, Nadi: ${editedVital.nadi}x/mnt. CRT < 2 dtk, sensibilitas kaki baik, luka/ulkus diabetik (-).`,
      a: 'E11 - Type 2 diabetes mellitus tanpa komplikasi',
      p: 'Edukasi diet 3J (Jadwal, Jumlah, Jenis karbohidrat), senam kaki diabetes. Terapi OAD (oral antidiabetic) sesuai anjuran.'
    },
    {
      title: 'Pemeriksaan Kesehatan Rutin / Surat Sehat',
      code: 'Z00.0',
      name: 'General medical examination',
      s: 'Pasien datang dalam kondisi sehat untuk keperluan pemeriksaan kesehatan berkala / check-up.',
      o: `Keadaan umum baik, gizi cukup, TD: ${editedVital.td}, Suhu: ${editedVital.suhu}°C, Nadi: ${editedVital.nadi}x/mnt, SpO2: ${editedVital.spo2}%. Pemeriksaan fisik head-to-toe dalam batas normal.`,
      a: 'Z00.0 - General medical examination (Kondisi Fisik Baik / Sehat)',
      p: 'Pertahankan gaya hidup sehat, konsumsi gizi seimbang, tidur cukup 7-8 jam/hari, olahraga teratur.'
    }
  ];

  const formatIcdsToAssessment = (list: ICD10Item[]): string => {
    return list.map((item) => `${item.code} - ${item.name}`).join('; ');
  };

  const handleApplySoapTemplate = (tmpl: typeof SOAP_TEMPLATES[0]) => {
    setSoapS(tmpl.s);
    setSoapO(tmpl.o);
    setSoapP(tmpl.p);
    const exists = selectedIcds.some((item) => item.code === tmpl.code);
    const nextIcds = exists
      ? selectedIcds
      : [...selectedIcds, { code: tmpl.code, name: tmpl.name }];
    setSelectedIcds(nextIcds);
    setSoapA(formatIcdsToAssessment(nextIcds));
    setIcdSearch('');
    setShowTemplateModal(false);
  };

  // ICD Search
  const [icdSearch, setIcdSearch] = useState('');
  const [showIcdDropdown, setShowIcdDropdown] = useState(false);

  // E-Prescription items
  const [presItems, setPresItems] = useState<PrescriptionItem[]>([]);
  const [medSearch, setMedSearch] = useState('');
  const [showMedDropdown, setShowMedDropdown] = useState(false);
  const [showRacikanModal, setShowRacikanModal] = useState(false);
  const [editingRacikanIdx, setEditingRacikanIdx] = useState<number | null>(null);

  const activeLoadedNomorRef = useRef<string>('');

  // Restore saved RME draft or apply incoming cloud RME draft/vital update from another computer/account
  useEffect(() => {
    if (!currentPatient) return;
    const key = getDoctorDraftKey(currentPatient);
    const isSwitchingPatient = activeLoadedNomorRef.current !== currentPatient.nomor;
    const localDraft = loadDoctorRmeDrafts()[key];
    const remoteDraft = currentPatient.rmeDraft;

    // Pick whichever draft snapshot is newer (cloud vs local storage)
    const winningDraft: DoctorRMEDraft | undefined =
      remoteDraft && localDraft
        ? (remoteDraft.updatedAtIso || '') >= (localDraft.updatedAtIso || '')
          ? remoteDraft
          : localDraft
        : remoteDraft || localDraft;

    const incomingCloudTs =
      remoteDraft?.updatedAtIso ||
      currentPatient.updatedAtIso ||
      winningDraft?.updatedAtIso ||
      '';
    const lastAppliedTs = lastAppliedCloudTsRef.current[key] || '';
    const hasNewerCloudUpdate = Boolean(incomingCloudTs && incomingCloudTs > lastAppliedTs);

    if (!isSwitchingPatient && !hasNewerCloudUpdate) {
      return;
    }

    activeLoadedNomorRef.current = currentPatient.nomor;
    if (incomingCloudTs) {
      lastAppliedCloudTsRef.current[key] = incomingCloudTs;
    }

    if (winningDraft) {
      const draftTd = winningDraft.editedVital?.td ?? currentPatient.vital.td ?? '';
      setEditedVital({
        td: draftTd === '-' ? '' : draftTd,
        suhu: winningDraft.editedVital?.suhu ?? currentPatient.vital.suhu ?? 0,
        nadi: winningDraft.editedVital?.nadi ?? currentPatient.vital.nadi ?? 0,
        spo2: winningDraft.editedVital?.spo2 ?? currentPatient.vital.spo2 ?? 0,
        bb: winningDraft.editedVital?.bb ?? currentPatient.vital.bb,
        tb: winningDraft.editedVital?.tb ?? currentPatient.vital.tb
      });
      setEditedComplaint(winningDraft.editedComplaint ?? currentPatient.complaint ?? '');
      setSoapS(winningDraft.soapS || '');
      setSoapO(winningDraft.soapO || '');
      setSoapA(winningDraft.soapA || '');
      setSoapP(winningDraft.soapP || '');
      setSelectedIcds(Array.isArray(winningDraft.selectedIcds) ? winningDraft.selectedIcds : []);
      setPresItems(Array.isArray(winningDraft.presItems) ? winningDraft.presItems : []);
      setSelectedStaffIds(
        Array.isArray(winningDraft.selectedStaffIds) ? winningDraft.selectedStaffIds : []
      );
      setRmeDraftsMap((prev) => {
        if (prev[key]?.updatedAtIso === winningDraft.updatedAtIso) return prev;
        const next = { ...prev, [key]: winningDraft };
        saveDoctorRmeDrafts(next);
        return next;
      });
    } else {
      const initialTd = currentPatient.vital.td ?? '';
      setEditedVital({
        td: initialTd === '-' ? '' : initialTd,
        suhu: currentPatient.vital.suhu ?? 0,
        nadi: currentPatient.vital.nadi ?? 0,
        spo2: currentPatient.vital.spo2 ?? 0,
        bb: currentPatient.vital.bb,
        tb: currentPatient.vital.tb
      });
      setEditedComplaint(currentPatient.complaint || '');
      if (isSwitchingPatient) {
        setSoapS('');
        setSoapO('');
        setSoapA('');
        setSoapP('');
        setSelectedIcds([]);
        setPresItems([]);
        const initialAssigned: string[] = [];
        const matchedExaminerStaff = activeRegisteredStaff.find(
          (st) =>
            (currentPatient.examinerStaffId && st.id === currentPatient.examinerStaffId) ||
            (currentPatient.doctorId && (st.id === currentPatient.doctorId || `DOC-${st.id}` === currentPatient.doctorId)) ||
            (currentPatient.doctorName && st.name.trim().toLowerCase() === currentPatient.doctorName.trim().toLowerCase())
        );
        if (matchedExaminerStaff) {
          initialAssigned.push(matchedExaminerStaff.id);
        }
        const matchedScreeningStaff = activeRegisteredStaff.find(
          (st) =>
            (currentPatient.screeningStaffId && st.id === currentPatient.screeningStaffId) ||
            (currentPatient.screeningStaffName &&
              st.name.trim().toLowerCase() === currentPatient.screeningStaffName.trim().toLowerCase())
        );
        if (matchedScreeningStaff && !initialAssigned.includes(matchedScreeningStaff.id)) {
          initialAssigned.push(matchedScreeningStaff.id);
        }
        setSelectedStaffIds(initialAssigned);
      }
    }

    if (isSwitchingPatient) {
      setIcdSearch('');
      setMedSearch('');
      setShowIcdDropdown(false);
      setShowMedDropdown(false);
      setIsEditingVital(false);
    }
  }, [
    currentPatient?.nomor,
    currentPatient?.updatedAtIso,
    currentPatient?.rmeDraft?.updatedAtIso,
    currentPatient?.complaint,
    currentPatient?.vital?.td,
    currentPatient?.vital?.suhu,
    currentPatient?.vital?.nadi,
    currentPatient?.vital?.spo2,
    currentPatient?.vital?.bb,
    currentPatient?.vital?.tb
  ]);

  // Resolve full master Patient record for current queue patient
  const matchedPatient = useMemo(() => {
    if (!currentPatient || patients.length === 0) return null;
    const patRm = (currentPatient.rmId || '').trim().toLowerCase();
    const patName = (currentPatient.name || '').trim().toLowerCase();
    return (
      patients.find((p) => {
        const idMatch = patRm && ((p.id || '').trim().toLowerCase() === patRm || (p.noRm || '').trim().toLowerCase() === patRm);
        if (idMatch) return true;
        return Boolean(patName && (p.name || '').trim().toLowerCase() === patName);
      }) || null
    );
  }, [patients, currentPatient]);

  // Active Allergy Warning (prioritize real patient master record so screen & printed manual RM form match identically)
  const patientAllergy = currentPatient?.rmId
    ? matchedPatient?.allergy?.trim()
      ? matchedPatient.allergy.trim()
      : (editedComplaint || currentPatient.complaint || '').includes('Alergi')
      ? editedComplaint || currentPatient.complaint
      : 'Tidak Ada Riwayat Alergi'
    : '';

  // Lab Records integration for current patient (Strict Matching on RM, NIK, or Name)
  const patientLabRecords = useMemo(() => {
    if (!currentPatient) return [];

    const patRm = (currentPatient.rmId || '').trim().toLowerCase();
    const patName = (currentPatient.name || '').trim().toLowerCase();
    const patNik = ((currentPatient as any).nik || '').trim();

    const stripTitle = (nameStr: string) =>
      nameStr
        .toLowerCase()
        .replace(/\b(tn|ny|an|sdr|sdri|apt|dr|drg|ns|h|hj)\b\.?\s*/gi, '')
        .replace(/[^a-z0-9]/g, '')
        .trim();

    const patCleanName = stripTitle(patName);

    return labRecords.filter((lab) => {
      const labRm = (lab.rmId || '').trim().toLowerCase();
      const labName = (lab.patientName || '').trim().toLowerCase();
      const labCleanName = stripTitle(labName);
      const labNik = (lab.nik || '').trim();

      // 1. Match by No. RM
      const isRmMatch = Boolean(patRm && labRm && patRm === labRm);

      // 2. Match by NIK if available
      const isNikMatch = Boolean(patNik && labNik && patNik === labNik);

      // 3. Match by Normalized Patient Name
      const isNameMatch = Boolean(
        patCleanName &&
          labCleanName &&
          (patCleanName === labCleanName ||
            patCleanName.includes(labCleanName) ||
            labCleanName.includes(patCleanName))
      );

      return isRmMatch || isNikMatch || isNameMatch;
    });
  }, [labRecords, currentPatient]);

  const [labToastMessage, setLabToastMessage] = useState<string | null>(null);
  const [showLabSelectorModal, setShowLabSelectorModal] = useState(false);

  const handleApplyLabToObjective = (lab: LabTestRecord) => {
    const paramsFormatted = lab.items
      .map((it) => `${it.parameter}: ${it.result} ${it.unit} (${it.status}${it.referenceRange ? `, Ruj: ${it.referenceRange}` : ''})`)
      .join('; ');

    const labText = `[HASIL LAB ${lab.date} ${lab.time || ''}]: ${paramsFormatted}.${lab.conclusion ? ` Kesimpulan: ${lab.conclusion}.` : ''}`;

    setSoapO((prev) => {
      if (!prev || prev.trim() === '') return labText;
      if (prev.includes(lab.id) || prev.includes(`[HASIL LAB ${lab.date}`)) {
        return prev;
      }
      return `${prev.trim()}\n${labText}`;
    });

    setShowLabSelectorModal(false);
    setLabToastMessage(`Hasil Lab (${lab.items.length} parameter) untuk ${lab.patientName} berhasil dicatat ke Objektif!`);
    setTimeout(() => setLabToastMessage(null), 3500);
  };

  const handleFetchLabResults = () => {
    if (!currentPatient) {
      alert('Pilih pasien antrean terlebih dahulu.');
      return;
    }

    if (patientLabRecords.length === 0) {
      setLabToastMessage(`Belum ada dokumen cek lab tercatat untuk ${currentPatient.name} (${currentPatient.rmId}).`);
      setTimeout(() => setLabToastMessage(null), 3500);
      return;
    }

    if (patientLabRecords.length === 1) {
      handleApplyLabToObjective(patientLabRecords[0]);
    } else {
      setShowLabSelectorModal(true);
    }
  };

  // Dynamic Supabase ICD-10 Search & Autocomplete (Ultra-Low Egress)
  const [supabaseIcdResults, setSupabaseIcdResults] = useState<ICD10Item[]>([]);
  const [isSearchingSupabaseIcd, setIsSearchingSupabaseIcd] = useState(false);
  const [forceSupabaseIcdQuery, setForceSupabaseIcdQuery] = useState('');

  const effectiveIcd10Pool = useMemo(() => mergeIcd10Catalog(icd10List), [icd10List]);

  const localFilteredIcd = useMemo(() => {
    const q = icdSearch.trim().toLowerCase();
    if (!q) return effectiveIcd10Pool.slice(0, 15);
    return effectiveIcd10Pool
      .filter(
        (item) =>
          item.code.toLowerCase().includes(q) ||
          item.name.toLowerCase().includes(q) ||
          (item.category || '').toLowerCase().includes(q)
      )
      .slice(0, 50);
  }, [effectiveIcd10Pool, icdSearch]);

  useEffect(() => {
    let isSubscribed = true;
    const term = icdSearch.trim();
    const termLower = term.toLowerCase();
    if (term.length < 3 || isDemoMode()) {
      setSupabaseIcdResults([]);
      setIsSearchingSupabaseIcd(false);
      return;
    }

    const shouldQueryCloud =
      localFilteredIcd.length === 0 || forceSupabaseIcdQuery === termLower;
    if (!shouldQueryCloud) {
      setSupabaseIcdResults([]);
      setIsSearchingSupabaseIcd(false);
      return;
    }

    setIsSearchingSupabaseIcd(true);
    const timer = setTimeout(() => {
      searchICD10InSupabase(term)
        .then((results) => {
          if (isSubscribed) {
            setSupabaseIcdResults(results);
            setIsSearchingSupabaseIcd(false);
          }
        })
        .catch(() => {
          if (isSubscribed) {
            setSupabaseIcdResults([]);
            setIsSearchingSupabaseIcd(false);
          }
        });
    }, 380);

    return () => {
      isSubscribed = false;
      clearTimeout(timer);
    };
  }, [icdSearch, localFilteredIcd.length, forceSupabaseIcdQuery]);

  // Combined Filtered ICD List (Local + Conditional Supabase fallback)
  const filteredIcd = useMemo(() => {
    if (supabaseIcdResults.length === 0) return localFilteredIcd;
    const map = new Map<string, ICD10Item>();
    localFilteredIcd.forEach((item) => map.set(item.code.toUpperCase(), item));
    supabaseIcdResults.forEach((item) => {
      const code = String(item.code || '').trim().toUpperCase();
      if (code && !map.has(code)) {
        map.set(code, item);
      }
    });
    return Array.from(map.values()).slice(0, 50);
  }, [localFilteredIcd, supabaseIcdResults]);

  // Filter Medicines for Prescription (capped at 50 for instant dropdown render)
  const filteredMeds = useMemo(() => {
    if (!medSearch.trim()) return medicines.slice(0, 6);
    const q = medSearch.toLowerCase();
    return medicines
      .filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          (m.kekuatan || '').toLowerCase().includes(q) ||
          m.id.toLowerCase().includes(q)
      )
      .slice(0, 50);
  }, [medicines, medSearch]);

  const handleToggleIcd = (icd: ICD10Item) => {
    const exists = selectedIcds.some((item) => item.code === icd.code);
    const nextList = exists
      ? selectedIcds.filter((item) => item.code !== icd.code)
      : [...selectedIcds, icd];
    setSelectedIcds(nextList);
    setSoapA(formatIcdsToAssessment(nextList));
  };

  const handleRemoveSelectedIcd = (code: string) => {
    const nextList = selectedIcds.filter((item) => item.code !== code);
    setSelectedIcds(nextList);
    setSoapA(formatIcdsToAssessment(nextList));
  };

  const handleAddCustomIcdFromSearch = () => {
    const raw = icdSearch.trim();
    if (!raw) return;
    const parts = raw.split(/\s*-\s*/);
    const customItem: ICD10Item =
      parts.length >= 2
        ? { code: parts[0].toUpperCase(), name: parts.slice(1).join(' - ') }
        : { code: `DIAG-${selectedIcds.length + 1}`, name: raw };
    if (!selectedIcds.some((i) => i.code.toLowerCase() === customItem.code.toLowerCase() && i.name.toLowerCase() === customItem.name.toLowerCase())) {
      const nextList = [...selectedIcds, customItem];
      setSelectedIcds(nextList);
      setSoapA(formatIcdsToAssessment(nextList));
    }
    if (onAddIcd10) {
      onAddIcd10(customItem);
    }
    setIcdSearch('');
    setShowIcdDropdown(false);
  };

  const handleAddMedToPrescription = (med: Medicine) => {
    if (!allowZeroOrNegativeStock) {
      const liveMed = medicines.find((m) => m.id === med.id) || med;
      const avail = Number(liveMed.stock) || 0;
      const unitLabel = liveMed.satuanKecil || liveMed.unit || 'Tablet';
      if (avail <= 0) {
        showRmeToast(
          'warning',
          `Obat "${liveMed.name}" diblokir: stok saat ini ${avail} ${unitLabel}. Pengaturan Transaksi Stok 0 / Minus sedang OFF.`
        );
        return;
      }
    }
    // Check allergy contraindication
    if (
      patientAllergy &&
      patientAllergy !== 'Tidak Ada' &&
      med.name.toLowerCase().includes(patientAllergy.toLowerCase())
    ) {
      const confirmAdd = window.confirm(
        `PERINGATAN KRITIS: Pasien ini memiliki riwayat alergi terhadap '${patientAllergy}'!\nApakah Anda tetap ingin meresepkan ${med.name}?`
      );
      if (!confirmAdd) return;
    }

    const defFees = getDefaultFeesForRxType(false, feeConfig);
    const newItem: PrescriptionItem = {
      medicineId: med.id,
      name: med.name,
      qty: 0,
      unit: med.satuanKecil || med.unit || 'Tablet',
      price: med.sellPriceKlinik || med.sellPrice,
      dosage: '',
      notes: '',
      tuslah: defFees.tuslah,
      embalase: defFees.embalase
    };

    setPresItems((prev) => [...prev, newItem]);
    setMedSearch('');
    setShowMedDropdown(false);
  };

  const handleRemovePresItem = (idx: number) => {
    setPresItems(presItems.filter((_, i) => i !== idx));
  };

  const handleSaveRacikanItem = (racikanItem: PrescriptionItem) => {
    setPresItems((prev) => {
      if (editingRacikanIdx !== null && editingRacikanIdx >= 0 && editingRacikanIdx < prev.length) {
        return prev.map((it, idx) => (idx === editingRacikanIdx ? racikanItem : it));
      }
      return [...prev, racikanItem];
    });
    setEditingRacikanIdx(null);
  };

  const showRmeToast = (type: 'draft' | 'published' | 'warning', message: string) => {
    setRmeActionToast({ type, message });
    setTimeout(() => {
      setRmeActionToast((prev) => (prev?.message === message ? null : prev));
    }, 5500);
  };

  // Tombol 1: SIMPAN RME (Simpan data sementara & sinkronkan otomatis ke komputer/akun lain saat tombol diklik)
  const handleSaveTemporaryRME = () => {
    if (!currentPatient) {
      showRmeToast('warning', 'Pilih pasien dari antrean terlebih dahulu!');
      return;
    }

    const key = getDoctorDraftKey(currentPatient);
    const nowIso = new Date().toISOString();
    const savedAtLabel = new Date().toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit'
    });
    const existingDraft = rmeDraftsMap[key] || currentPatient.rmeDraft;
    const draftRmeId = existingDraft?.draftRmeId || `RME-${Date.now().toString().slice(-6)}`;

    const nextDraft: DoctorRMEDraft = {
      draftKey: key,
      draftRmeId,
      queueNomor: currentPatient.nomor,
      rmId: currentPatient.rmId,
      patientName: currentPatient.name,
      soapS,
      soapO,
      soapA,
      soapP,
      selectedIcds,
      presItems,
      editedVital,
      editedComplaint,
      selectedStaffIds,
      savedAtLabel,
      updatedAtIso: nowIso
    };

    lastAppliedCloudTsRef.current[key] = nowIso;
    const nextMap = {
      ...rmeDraftsMap,
      [key]: nextDraft
    };
    setRmeDraftsMap(nextMap);
    saveDoctorRmeDrafts(nextMap);
    setIsEditingVital(false);

    if (onUpdateQueuePatient) {
      onUpdateQueuePatient(currentPatient.nomor, {
        vital: editedVital,
        complaint: editedComplaint,
        status: 'Diperiksa',
        updatedAtIso: nowIso,
        rmeDraft: nextDraft
      });
    }

    showRmeToast(
      'draft',
      `Data RME ${currentPatient.name} (${currentPatient.nomor}) tersimpan pukul ${savedAtLabel} & otomatis tersinkron ke perangkat/akun lain.`
    );
  };

  // Tombol 2: TERBITKAN E-RESEP (Selesaikan semua aktivitas penginputan RME, tampilkan form baru/kosong, dan kirim resep otomatis ke Antrean Resep)
  const handlePublishEPrescription = () => {
    if (!currentPatient) {
      showRmeToast('warning', 'Pilih pasien dari antrean terlebih dahulu!');
      return;
    }

    const incompleteQtyItems = presItems.filter((it) => !it.qty || it.qty <= 0);
    if (incompleteQtyItems.length > 0) {
      showRmeToast(
        'warning',
        `Isi kolom Jumlah (> 0) terlebih dahulu untuk obat: ${incompleteQtyItems
          .map((it) => (it.isRacikan ? it.racikanName || it.name : it.name))
          .join(', ')}.`
      );
      return;
    }

    const incompleteSignaItems = presItems.filter(
      (it) => !it.isAlkesBmhp && !String(it.dosage || '').trim()
    );
    if (incompleteSignaItems.length > 0) {
      showRmeToast(
        'warning',
        `Isi kolom Signa / Aturan Minum terlebih dahulu untuk obat: ${incompleteSignaItems
          .map((it) => (it.isRacikan ? it.racikanName || it.name : it.name))
          .join(', ')}.`
      );
      return;
    }

    if (!allowZeroOrNegativeStock && presItems.length > 0) {
      const requestedByMed = new Map<string, { med: Medicine; requested: number }>();
      const addReq = (med: Medicine | undefined, reqQty: number, reqUnit?: string) => {
        if (!med || reqQty <= 0) return;
        const factor = Math.max(1, resolveMedicineUnitFactor(med, reqUnit));
        const prev = requestedByMed.get(med.id);
        requestedByMed.set(med.id, {
          med,
          requested: (prev?.requested || 0) + reqQty * factor
        });
      };

      presItems.forEach((item) => {
        if (item.isRacikan && Array.isArray(item.racikanIngredients) && item.racikanIngredients.length > 0) {
          item.racikanIngredients.forEach((ing) => {
            const matchedIng = medicines.find(
              (m) =>
                (ing.medicineId && m.id === ing.medicineId) ||
                m.name.toLowerCase().trim() === (ing.name || '').toLowerCase().trim()
            );
            addReq(matchedIng, Math.max(0, Number(ing.totalQty) || 0), ing.unit);
          });
          return;
        }
        const matchedMed = medicines.find(
          (m) =>
            (item.medicineId && m.id === item.medicineId) ||
            m.name.toLowerCase().trim() === (item.name || '').toLowerCase().trim()
        );
        addReq(matchedMed, Math.max(0, Number(item.qty) || 0), item.unit);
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
        showRmeToast(
          'warning',
          `Terbitkan E-Resep diblokir (Stok 0/Minus OFF): ${insufficient.join('; ')}.`
        );
        return;
      }
    }

    const key = getDoctorDraftKey(currentPatient);
    const existingDraft = rmeDraftsMap[key];
    const recordId = existingDraft?.draftRmeId || `RME-${Date.now().toString().slice(-6)}`;
    const rxId = `RX-${Math.floor(1000 + Math.random() * 9000)}`;
    const now = new Date();
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    const timeNow = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

    const effectiveIcds: ICD10Item[] =
      selectedIcds.length > 0
        ? selectedIcds
        : [{ code: 'J00', name: 'Nasofaringitis Akut / Common Cold (Batuk Pilek)', category: 'Respirasi' }];
    const joinedCodes = effectiveIcds.map((i) => i.code).join(', ');
    const joinedNames = effectiveIcds.map((i) => i.name).join('; ');
    const defaultAssessment = formatIcdsToAssessment(effectiveIcds);

    const resolvedNik = resolveValidNik(matchedPatient?.nik, currentPatient.nik);
    const resolvedAge = resolveSafePatientAge(matchedPatient, currentPatient.age);

    const resolvedPrescriptionItems: PrescriptionItem[] = presItems.map((it) => {
      const fees = resolvePrescriptionItemFees(it, feeConfig);
      return {
        ...it,
        tuslah: fees.tuslah,
        embalase: fees.embalase
      };
    });

    const newRecord: RMERecord = {
      id: recordId,
      date: today,
      time: timeNow,
      rmId: currentPatient.rmId,
      patientName: currentPatient.name,
      nik: resolvedNik,
      age: resolvedAge,
      gender: matchedPatient?.gender || currentPatient.gender,
      doctorName: resolvedExaminer.name,
      doctorId: resolvedExaminer.doctorId,
      vitalSign: {
        ...editedVital,
        td: editedVital.td.trim() || '-'
      },
      soapS: soapS.trim() || editedComplaint.trim() || '',
      soapO:
        soapO.trim() ||
        [
          editedVital.td && editedVital.td !== '-' ? `TD: ${editedVital.td} mmHg` : '',
          editedVital.suhu > 0 ? `Suhu: ${editedVital.suhu}°C` : '',
          editedVital.nadi > 0 ? `Nadi: ${editedVital.nadi} bpm` : '',
          editedVital.spo2 > 0 ? `SpO2: ${editedVital.spo2}%` : ''
        ]
          .filter(Boolean)
          .join(', '),
      soapA: soapA.trim() || defaultAssessment,
      soapP: soapP.trim() || '',
      icdCode: joinedCodes,
      icdName: joinedNames,
      icdList: effectiveIcds,
      prescription: resolvedPrescriptionItems,
      doctorFee: assignedStaffItems.some((s) => s.role === 'Dokter')
        ? activeDoctor.feePerPatient || (feeConfig?.doctorFee ?? 20000)
        : 0,
      medicalSupportFee: assignedStaffItems.some((s) => isClinicalSupportRole(s.role))
        ? feeConfig?.medicalSupportFee ?? 5000
        : 0,
      adminFee: assignedStaffItems.some((s) => s.role === 'Kasir & Front Office')
        ? feeConfig?.adminFee ?? 1000
        : 0,
      assignedStaff: assignedStaffItems,
      branchId: currentPatient.branchId || 'BR-01'
    };

    const finalStaff = newRecord.assignedStaff || [];

    let newPrescription: EPrescription | undefined = undefined;
    if (resolvedPrescriptionItems.length > 0) {
      newPrescription = {
        id: rxId,
        rmeRecordId: recordId,
        rmId: currentPatient.rmId,
        patientName: currentPatient.name,
        doctorName: resolvedExaminer.name,
        items: resolvedPrescriptionItems,
        status: 'Pending Skrining',
        timestamp: `${today} ${timeNow}`,
        createdAt: now.toISOString(),
        assignedStaff: finalStaff,
        screeningChecks: {
          admin: { namaDokter: true, sip: true, tglResep: true, paraf: true },
          farmasetik: { bentukSediaan: true, dosis: true, stabilitas: true, kompatibilitas: true },
          klinis: { tepatDosis: true, tepatWaktu: true, kontraIndikasi: true, interaksi: true }
        },
        branchId: 'BR-01'
      };
    }

    onSaveRME(newRecord, newPrescription);

    if (existingDraft) {
      const nextMap = { ...rmeDraftsMap };
      delete nextMap[key];
      setRmeDraftsMap(nextMap);
      saveDoctorRmeDrafts(nextMap);
    }

    onFinishQueue(currentPatient.nomor);

    // Reset seluruh form ke kondisi baru/kosong
    setSoapS('');
    setSoapO('');
    setSoapA('');
    setSoapP('');
    setSelectedIcds([]);
    setIcdSearch('');
    setMedSearch('');
    setPresItems([]);
    setSelectedStaffIds([]);
    setShowIcdDropdown(false);
    setShowMedDropdown(false);
    setIsEditingVital(false);

    showRmeToast(
      'published',
      `Pemeriksaan RME (${recordId}) selesai & form telah dikosongkan.${
        newPrescription
          ? ` E-Resep (${rxId}) otomatis masuk ke submenu Antrean Resep.`
          : ''
      }`
    );
  };

  // Helper payload lengkap pasien & Ruang Periksa Dokter untuk dokumen cetak (Form RM & Form Informed Consent)
  const buildActiveRoomPrintPayload = () => {
    if (!currentPatient) return null;
    const now = new Date();
    const todayIso = now.toISOString().split('T')[0];
    const timeNow = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

    return {
      printedDate: todayIso,
      printedTime: timeNow,
      queueNomor: currentPatient.nomor,
      queueStatus: currentPatient.status,
      checkinTime: currentPatient.checkinTime || timeNow,
      source: currentPatient.source || 'Pendaftaran Langsung (Walk-in)',
      serviceType: currentPatient.serviceType || 'Poli Umum',
      patient: {
        rmId: currentPatient.rmId,
        name: currentPatient.name,
        husbandName: matchedPatient?.husbandName || '',
        nik: matchedPatient?.nik || (currentPatient as any).nik || '',
        age: currentPatient.age,
        gender: currentPatient.gender,
        birthDate: matchedPatient?.birthDate || '',
        phone: matchedPatient?.phone || '',
        address: matchedPatient?.address || '',
        category: matchedPatient?.category || 'Pasien Praktik',
        bpjsNo: matchedPatient?.bpjsNo || '',
        ihsNumber: matchedPatient?.ihsNumber || '',
        allergy: patientAllergy || 'Tidak Ada Riwayat Alergi'
      },
      vital: {
        td: editedVital.td || currentPatient.vital?.td || '',
        suhu: editedVital.suhu ?? currentPatient.vital?.suhu,
        nadi: editedVital.nadi ?? currentPatient.vital?.nadi,
        spo2: editedVital.spo2 ?? currentPatient.vital?.spo2,
        bb: editedVital.bb ?? currentPatient.vital?.bb,
        tb: editedVital.tb ?? currentPatient.vital?.tb,
        respirasi: editedVital.respirasi ?? currentPatient.vital?.respirasi
      },
      initialComplaint: editedComplaint || currentPatient.complaint || '',
      doctor: {
        id: resolvedExaminer.doctorId,
        name: resolvedExaminer.name,
        sip: resolvedExaminer.sip,
        specialization: resolvedExaminer.specialization
      },
      assignedStaff: assignedStaffItems.map((st) => ({
        staffId: st.staffId,
        staffName: st.staffName,
        role: st.role
      })),
      soap: {
        s: soapS,
        o: soapO,
        a: soapA,
        p: soapP,
        selectedIcds
      },
      prescription: presItems,
      labRecords: patientLabRecords.slice(0, 2).map((lab) => ({
        id: lab.id,
        date: lab.date,
        time: lab.time,
        conclusion: lab.conclusion || '',
        items: lab.items.map((it) => ({
          parameter: it.parameter,
          result: it.result,
          unit: it.unit,
          referenceRange: it.referenceRange,
          status: it.status
        }))
      }))
    };
  };

  // Cetak Form RM Manual (Lembar Pemeriksaan RME - SOAP tulis tangan lengkap dengan data pasien & kolom resep)
  const handlePrintManualRMForm = () => {
    setShowMorePrintMenu(false);
    const manualPayload = buildActiveRoomPrintPayload();
    if (!manualPayload || !currentPatient) {
      showRmeToast('warning', 'Pilih pasien dari antrean terlebih dahulu untuk mencetak Form RM.');
      return;
    }

    try {
      const serialized = JSON.stringify(manualPayload);
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem('latisha_active_print_rme_manual', serialized);
      }
      demoSetItem('latisha_active_print_rme_manual', serialized);
    } catch {
      // ignore storage errors
    }

    openPrintWindow('rme-manual', {
      nomor: currentPatient.nomor,
      rmId: currentPatient.rmId
    });
  };

  // Cetak Form Informed Consent (Formulir Persetujuan / Penolakan Tindakan Medis)
  const handlePrintInformedConsent = () => {
    setShowMorePrintMenu(false);
    const consentPayload = buildActiveRoomPrintPayload();
    if (!consentPayload || !currentPatient) {
      showRmeToast('warning', 'Pilih pasien dari antrean terlebih dahulu untuk mencetak Form Informed Consent.');
      return;
    }

    try {
      const serialized = JSON.stringify(consentPayload);
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem('latisha_active_print_informed_consent', serialized);
      }
      demoSetItem('latisha_active_print_informed_consent', serialized);
    } catch {
      // ignore storage errors
    }

    openPrintWindow('informed-consent', {
      nomor: currentPatient.nomor,
      rmId: currentPatient.rmId
    });
  };

  return (
    <div className="space-y-4">
      {/* Top Banner: Active Examiner & Patient Queue Info */}
      <div className="bg-slate-900 text-white p-4 rounded-2xl flex flex-wrap justify-between items-center gap-3 border border-slate-800 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-600 text-white flex items-center justify-center font-black">
            <Stethoscope className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] uppercase tracking-wider font-black text-sky-300 bg-sky-500/15 border border-sky-400/30 px-2 py-0.5 rounded-md">
                Dokter/Petugas Pemeriksa
              </span>
              <h3 className="font-extrabold text-sm text-white">{resolvedExaminer.name}</h3>
            </div>
            <p className="text-xs text-sky-400 font-medium mt-0.5">
              {resolvedExaminer.sip && resolvedExaminer.sip !== '-' ? `SIP/STR: ${resolvedExaminer.sip} · ` : ''}
              {resolvedExaminer.specialization}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {currentPatient && registeredExaminers.length > 0 && onUpdateQueuePatient && (
            <select
              value={resolvedExaminer.selectedOptionId}
              onChange={(e) => {
                const picked = registeredExaminers.find((ex) => ex.id === e.target.value);
                if (!picked) return;
                onUpdateQueuePatient(currentPatient.nomor, {
                  doctorId: picked.doctorId,
                  doctorName: picked.name,
                  examinerStaffId: picked.staffId,
                  examinerRole: picked.roleLabel
                });
                if (picked.staffId) {
                  setSelectedStaffIds((prev) =>
                    prev.includes(picked.staffId!) ? prev : [picked.staffId!, ...prev]
                  );
                }
              }}
              title="Ubah Dokter/Petugas Pemeriksa untuk pasien ini"
              className="p-2 rounded-xl bg-slate-800 text-sky-200 font-bold border border-slate-700 outline-none max-w-[220px]"
            >
              <option value="">-- Ganti Pemeriksa --</option>
              {registeredExaminers.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.name} ({ex.roleLabel})
                </option>
              ))}
            </select>
          )}
          <span className="text-slate-400 font-medium">Antrean Pasien:</span>
          <select
            value={selectedQueueNomor}
            onChange={(e) => setSelectedQueueNomor(e.target.value)}
            className="p-2 rounded-xl bg-slate-800 text-white font-bold border border-slate-700 outline-none"
          >
            {activeQueue.length === 0 ? (
              <option value="">-- Tidak ada antrean aktif --</option>
            ) : (
              activeQueue.map((q) => {
                const hasDraft = Boolean(rmeDraftsMap[getDoctorDraftKey(q)]);
                return (
                  <option key={q.nomor} value={q.nomor}>
                    {q.nomor} - {q.name} ({q.status}){hasDraft ? ' · [Draft RME]' : ''}
                  </option>
                );
              })
            )}
          </select>
          {currentPatient && (
            <button
              type="button"
              onClick={() => {
                const removedName = currentPatient.name;
                const removedNomor = currentPatient.nomor;
                const key = getDoctorDraftKey(currentPatient);
                if (rmeDraftsMap[key]) {
                  const nextMap = { ...rmeDraftsMap };
                  delete nextMap[key];
                  setRmeDraftsMap(nextMap);
                  saveDoctorRmeDrafts(nextMap);
                }
                onFinishQueue(removedNomor);
                showRmeToast(
                  'published',
                  `Pasien ${removedName} (${removedNomor}) telah dikeluarkan dari daftar Ruang Periksa.`
                );
              }}
              title="Keluarkan pasien ini dari daftar Ruang Periksa Dokter (misal bila pemeriksaan sudah selesai / sudah masuk Riwayat RME)"
              className="px-2.5 py-2 rounded-xl bg-rose-600/90 hover:bg-rose-600 text-white font-bold text-[11px] flex items-center gap-1 transition cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Keluarkan</span>
            </button>
          )}
        </div>
      </div>

      {rmeActionToast && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-3 shadow-xs animate-fade-in ${
            rmeActionToast.type === 'published'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : rmeActionToast.type === 'draft'
              ? 'bg-sky-50 border-sky-200 text-sky-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <span className="flex items-center gap-2">
            {rmeActionToast.type === 'published' ? (
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : rmeActionToast.type === 'draft' ? (
              <Save className="w-4 h-4 text-sky-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <span>{rmeActionToast.message}</span>
          </span>
          <button
            type="button"
            onClick={() => setRmeActionToast(null)}
            className="p-1 rounded-lg hover:bg-black/5 text-slate-500 hover:text-slate-800 transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {currentPatient ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Patient Overview Card (4 cols) */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-3">
              <div className="flex justify-between items-start border-b border-slate-200 pb-3">
                <div>
                  <span className="font-mono font-black text-sky-700 text-base">
                    {currentPatient.nomor}
                  </span>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <h4 className="font-extrabold text-slate-800 text-sm">
                      {currentPatient.name}
                    </h4>
                    <button
                      type="button"
                      onClick={() => setIsEditingVital(!isEditingVital)}
                      className="p-1 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-50 transition cursor-pointer"
                      title="Edit Tanda Vital & Info Pasien"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-xs text-slate-500">
                    RM: <strong className="font-mono text-slate-700">{currentPatient.rmId}</strong> · {currentPatient.gender}, {currentPatient.age} thn
                  </p>
                  <p className="text-[11px] text-sky-700 font-bold mt-1">
                    Pemeriksa: {resolvedExaminer.name}
                    {currentPatient.screeningStaffName ? (
                      <span className="text-slate-500 font-medium">
                        {' '}· Skrining: {currentPatient.screeningStaffName}
                      </span>
                    ) : null}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="px-2.5 py-1 bg-amber-100 text-amber-800 font-bold text-[10px] rounded-full">
                    {currentPatient.status}
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsEditingVital(!isEditingVital)}
                    className="p-1.5 bg-slate-100 hover:bg-sky-100 text-slate-600 hover:text-sky-700 rounded-lg transition cursor-pointer"
                    title="Edit Tanda-Tanda Vital & Data Pasien"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Toast Notifikasi Simpan Vital */}
              {saveVitalToast && (
                <div className="p-2 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900 text-xs font-bold flex items-center justify-between animate-in fade-in">
                  <span className="flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>{saveVitalToast}</span>
                  </span>
                  <button onClick={() => setSaveVitalToast(null)} className="text-emerald-500 hover:text-emerald-800">
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}

              {/* Tanda Vital Box dengan Tombol Icon Edit */}
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-700 text-[11px] uppercase tracking-wider block">
                    Hasil Tanda-Tanda Vital:
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsEditingVital(!isEditingVital)}
                    className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-sky-600 hover:bg-sky-50 transition cursor-pointer flex items-center gap-1 text-[11px] font-bold shadow-2xs"
                    title="Edit Nilai Tanda-Tanda Vital Pasien"
                  >
                    <Pencil className="w-3 h-3 text-sky-600" />
                    <span>{isEditingVital ? 'Tutup' : 'Edit Vital'}</span>
                  </button>
                </div>

                {isEditingVital ? (
                  <form onSubmit={handleSaveVitalChanges} className="space-y-2.5 pt-1">
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div>
                        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">TD (mmHg)</label>
                        <input
                          type="text"
                          value={editedVital.td === '-' ? '' : editedVital.td}
                          onChange={(e) => setEditedVital({ ...editedVital, td: e.target.value })}
                          className="w-full p-1.5 border rounded-lg font-mono font-bold bg-white text-slate-900 outline-none focus:ring-1 focus:ring-sky-500"
                          placeholder="120/80"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Suhu (°C)</label>
                        <input
                          type="number"
                          step="0.1"
                          value={editedVital.suhu > 0 ? editedVital.suhu : ''}
                          onChange={(e) => setEditedVital({ ...editedVital, suhu: parseFloat(e.target.value) || 0 })}
                          className="w-full p-1.5 border rounded-lg font-mono font-bold bg-white text-slate-900 outline-none focus:ring-1 focus:ring-sky-500"
                          placeholder="36.5"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Nadi (bpm)</label>
                        <input
                          type="number"
                          value={editedVital.nadi > 0 ? editedVital.nadi : ''}
                          onChange={(e) => setEditedVital({ ...editedVital, nadi: parseInt(e.target.value, 10) || 0 })}
                          className="w-full p-1.5 border rounded-lg font-mono font-bold bg-white text-slate-900 outline-none focus:ring-1 focus:ring-sky-500"
                          placeholder="80"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">SpO2 (%)</label>
                        <input
                          type="number"
                          value={editedVital.spo2 > 0 ? editedVital.spo2 : ''}
                          onChange={(e) => setEditedVital({ ...editedVital, spo2: parseInt(e.target.value, 10) || 0 })}
                          className="w-full p-1.5 border rounded-lg font-mono font-bold bg-white text-slate-900 outline-none focus:ring-1 focus:ring-sky-500"
                          placeholder="98"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">BB (kg)</label>
                        <input
                          type="number"
                          step="0.5"
                          value={editedVital.bb ?? ''}
                          onChange={(e) => setEditedVital({ ...editedVital, bb: parseFloat(e.target.value) || undefined })}
                          className="w-full p-1.5 border rounded-lg font-mono font-bold bg-white text-slate-900 outline-none focus:ring-1 focus:ring-sky-500"
                          placeholder="60"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">TB (cm)</label>
                        <input
                          type="number"
                          value={editedVital.tb ?? ''}
                          onChange={(e) => setEditedVital({ ...editedVital, tb: parseFloat(e.target.value) || undefined })}
                          className="w-full p-1.5 border rounded-lg font-mono font-bold bg-white text-slate-900 outline-none focus:ring-1 focus:ring-sky-500"
                          placeholder="165"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setIsEditingVital(false)}
                        className="px-2.5 py-1 text-slate-500 hover:bg-slate-200 rounded-lg text-[11px] font-bold transition cursor-pointer"
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        className="px-3 py-1 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-[11px] font-extrabold flex items-center gap-1 shadow-xs transition cursor-pointer"
                      >
                        <Save className="w-3 h-3" />
                        <span>Simpan Perubahan</span>
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                    <div>TD: <strong className="text-slate-900">{editedVital.td && editedVital.td !== '-' ? `${editedVital.td} mmHg` : '-'}</strong></div>
                    <div>Suhu: <strong className="text-slate-900">{editedVital.suhu > 0 ? `${editedVital.suhu}°C` : '-'}</strong></div>
                    <div>Nadi: <strong className="text-slate-900">{editedVital.nadi > 0 ? `${editedVital.nadi} bpm` : '-'}</strong></div>
                    <div>SpO2: <strong className="text-slate-900">{editedVital.spo2 > 0 ? `${editedVital.spo2}%` : '-'}</strong></div>
                    {editedVital.bb ? <div>BB: <strong className="text-slate-900">{editedVital.bb} kg</strong></div> : null}
                    {editedVital.tb ? <div>TB: <strong className="text-slate-900">{editedVital.tb} cm</strong></div> : null}
                  </div>
                )}
              </div>

              {/* Keluhan Awal */}
              <div className="p-3 bg-sky-50 rounded-xl border border-sky-100 text-xs">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-bold text-sky-900 block">Keluhan Awal Pasien:</span>
                  <button
                    type="button"
                    onClick={() => setIsEditingVital(!isEditingVital)}
                    className="p-1 rounded text-sky-700 hover:bg-sky-100 transition cursor-pointer"
                    title="Edit Keluhan Awal"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                </div>
                {isEditingVital ? (
                  <textarea
                    rows={2}
                    value={editedComplaint}
                    onChange={(e) => setEditedComplaint(e.target.value)}
                    className="w-full p-2 border border-sky-200 rounded-lg text-xs bg-white text-slate-800 outline-none"
                    placeholder="Tuliskan keluhan awal pasien..."
                  />
                ) : (
                  <p className="text-slate-700 italic">{editedComplaint || currentPatient.complaint}</p>
                )}
              </div>

              {/* Allergy Warning */}
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs space-y-1">
                <span className="font-bold text-rose-800 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-rose-600" />
                  Peringatan Alergi Pasien:
                </span>
                <p className="font-bold text-rose-900">
                  {patientAllergy || 'Tidak Ada Riwayat Alergi'}
                </p>
              </div>

              {/* Petugas yang Bertugas (Multi-Pilih Data Pegawai) */}
              <div className="p-3 bg-gradient-to-br from-indigo-50/70 to-slate-50 rounded-xl border border-indigo-200 text-xs space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-black text-indigo-950 flex items-center gap-1.5 uppercase text-[10px] tracking-wider">
                    <Users className="w-3.5 h-3.5 text-indigo-600" />
                    Petugas / Pegawai Bertugas:
                  </span>
                  <span className="text-[10px] bg-indigo-100 text-indigo-800 font-bold px-2 py-0.5 rounded-full">
                    {assignedStaffItems.length} Petugas Dipilih
                  </span>
                </div>

                <p className="text-[10px] text-slate-500 leading-tight">
                  Pilih nama petugas/tim medis yang menangani pasien (bisa pilih lebih dari satu petugas).
                </p>

                {/* List Pegawai Aktif Terdaftar dari Data Pegawai */}
                <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1 custom-scrollbar">
                  {activeRegisteredStaff.length === 0 ? (
                    <div className="p-3 rounded-xl bg-white border border-dashed border-slate-300 text-center text-[11px] text-slate-500">
                      Belum ada petugas aktif terdaftar di menu Data Pegawai.
                    </div>
                  ) : (
                    activeRegisteredStaff.map((st) => {
                    const isChecked = selectedStaffIds.includes(st.id);
                    const staffRolesText = getStaffActiveRoles(st, st.role).join(', ');
                    return (
                      <label
                        key={st.id}
                        className={`flex items-center justify-between p-2.5 rounded-xl border cursor-pointer transition select-none ${
                          isChecked
                            ? 'bg-white border-indigo-500 shadow-xs ring-1 ring-indigo-400'
                            : 'bg-white/60 border-slate-200 hover:bg-white text-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleStaffSelection(st.id)}
                            className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                          />
                          <div>
                            <span className="font-bold text-slate-900 block text-[11px] leading-tight">
                              {st.name}
                            </span>
                            <span className="text-[9px] text-slate-500 block font-medium">
                              {staffRolesText}
                            </span>
                          </div>
                        </div>

                        {isChecked && (
                          <span className="text-[9px] bg-indigo-100 text-indigo-800 font-bold px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                            <CheckCircle className="w-2.5 h-2.5 text-indigo-600" />
                            Bertugas
                          </span>
                        )}
                      </label>
                    );
                  })
                  )}
                </div>

                {/* Ringkasan Tim Petugas Bertugas */}
                <div className="pt-2 border-t border-indigo-200 flex justify-between items-center text-xs">
                  <span className="font-bold text-slate-700 text-[11px]">
                    Status Tim Petugas:
                  </span>
                  <span className="font-bold text-indigo-700 text-xs">
                    {assignedStaffItems.length > 0 ? `${assignedStaffItems.length} Pegawai Bertugas` : 'Belum Dipilih'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Clinical SOAP & E-Prescribing Workspace (8 cols) */}
          <div className="lg:col-span-8 bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
            <div className="border-b border-slate-200 pb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-extrabold text-sm text-slate-900 uppercase tracking-wide">
                  Lembar Pemeriksaan Rekam Medis Elektronik (RME - SOAP)
                </h3>
                <p className="text-[11px] text-slate-500 font-medium">
                  Dokumentasi rekam medis terstandar & peresepan elektronik langsung terhubung farmasi
                </p>
              </div>

              {/* Edit Icon Button, More Print Dropdown & Draft Status Badge for SOAP workspace */}
              <div className="flex items-center gap-2 flex-wrap justify-end">
                {currentPatientDraft && (
                  <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold flex items-center gap-1">
                    <Clock className="w-3 h-3 text-amber-600" />
                    <span>Draft RME ({currentPatientDraft.savedAtLabel})</span>
                  </span>
                )}
                <div className="relative" ref={morePrintMenuRef}>
                  <button
                    type="button"
                    onClick={() => setShowMorePrintMenu((prev) => !prev)}
                    className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-white border border-slate-800 rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition shadow-xs cursor-pointer active:scale-95"
                    title="Pilihan dokumen cetak medis (Form RM & Form Informed Consent)"
                  >
                    <Printer className="w-3.5 h-3.5 text-sky-300" />
                    <span>More</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-slate-300 transition-transform ${
                        showMorePrintMenu ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {showMorePrintMenu && (
                    <div className="absolute right-0 mt-1.5 w-60 bg-white border border-slate-200 rounded-xl shadow-xl z-40 overflow-hidden py-1 animate-fade-in">
                      <div className="px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400 border-b border-slate-100">
                        Pilihan Dokumen Cetak
                      </div>
                      <button
                        type="button"
                        onClick={handlePrintManualRMForm}
                        className="w-full text-left px-3 py-2.5 hover:bg-sky-50 transition flex items-start gap-2.5 cursor-pointer"
                      >
                        <div className="p-1.5 rounded-lg bg-sky-100 text-sky-700 shrink-0 mt-0.5">
                          <FileText className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <div className="text-xs font-extrabold text-slate-900">Form RM</div>
                          <div className="text-[10px] text-slate-500 leading-tight">
                            Lembar Pemeriksaan RME - SOAP Manual &amp; Kolom Resep
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={handlePrintInformedConsent}
                        className="w-full text-left px-3 py-2.5 hover:bg-emerald-50 transition flex items-start gap-2.5 border-t border-slate-100 cursor-pointer"
                      >
                        <div className="p-1.5 rounded-lg bg-emerald-100 text-emerald-700 shrink-0 mt-0.5">
                          <ClipboardCheck className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <div className="text-xs font-extrabold text-slate-900">Form Informed Consent</div>
                          <div className="text-[10px] text-slate-500 leading-tight">
                            Formulir Pemberian Informasi &amp; Persetujuan Tindakan Medis
                          </div>
                        </div>
                      </button>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setShowTemplateModal(true)}
                  className="px-2.5 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition shadow-xs cursor-pointer"
                  title="Pilih atau sesuaikan template klinis SOAP siap pakai"
                >
                  <Edit2 className="w-3.5 h-3.5 text-sky-600" />
                  <span>Template & Edit SOAP</span>
                </button>
              </div>
            </div>

            {/* Subjective */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-bold text-slate-700">
                  S - Subjective (Anamnesis & Keluhan Pasien) *
                </label>
                <button
                  type="button"
                  onClick={() => setShowTemplateModal(true)}
                  className="text-[10px] text-sky-600 hover:text-sky-800 font-semibold flex items-center gap-1 hover:underline cursor-pointer"
                  title="Edit anamnesis dengan template klinis"
                >
                  <Pencil className="w-2.5 h-2.5" />
                  <span>Edit/Template</span>
                </button>
              </div>
              <textarea
                rows={2}
                placeholder="Deskripsi keluhan pasien, riwayat penyakit sekarang, onset, dan gejala yang dirasakan..."
                value={soapS}
                onChange={(e) => setSoapS(e.target.value)}
                className="w-full p-2.5 border rounded-xl text-xs bg-slate-50 focus:bg-white focus:ring-2 focus:ring-sky-500 outline-none"
              />
            </div>

            {/* Objective with Ambil Hasil Lab Button */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-bold text-slate-700">
                  O - Objective (Pemeriksaan Fisik & Penunjang) *
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowTemplateModal(true)}
                    className="text-[10px] text-sky-600 hover:text-sky-800 font-semibold flex items-center gap-1 hover:underline cursor-pointer"
                    title="Gunakan format template pemeriksaan fisik"
                  >
                    <Pencil className="w-2.5 h-2.5" />
                    <span>Template Fisik</span>
                  </button>

                  {/* Tombol Ambil Hasil Lab: Hanya muncul jika ada data hasil lab yang cocok dengan nama dan No. RM / NIK pasien */}
                  {patientLabRecords.length > 0 && (
                    <button
                      type="button"
                      onClick={handleFetchLabResults}
                      className="px-2.5 py-1 bg-purple-100 hover:bg-purple-200 text-purple-800 border border-purple-300 rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition shadow-xs cursor-pointer"
                      title="Ambil hasil lab dan catat otomatis ke kolom Objektif"
                    >
                      <FlaskConical className="w-3.5 h-3.5 text-purple-700" />
                      <span>Ambil Hasil Lab</span>
                      <span className="bg-purple-700 text-white text-[9px] px-1.5 py-0.2 rounded-full font-mono font-bold">
                        {patientLabRecords.length}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {labToastMessage && (
                <div className="mb-2 p-2 bg-purple-50 border border-purple-200 rounded-xl text-purple-800 text-[11px] font-bold flex items-center justify-between animate-fade-in">
                  <span className="flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-purple-600" />
                    <span>{labToastMessage}</span>
                  </span>
                  <button onClick={() => setLabToastMessage(null)} className="text-purple-400 hover:text-purple-700">
                    ✕
                  </button>
                </div>
              )}

              <textarea
                rows={3}
                placeholder="Keadaan umum, kepala/leher, thoraks, cor/pulmo, abdomen, ekstremitas, hasil lab/alat..."
                value={soapO}
                onChange={(e) => setSoapO(e.target.value)}
                className="w-full p-2.5 border rounded-xl text-xs bg-slate-50 focus:bg-white focus:ring-2 focus:ring-sky-500 outline-none leading-relaxed font-sans"
              />

              {/* Lab Selector Modal if multiple lab documents exist for this patient */}
              {showLabSelectorModal && (
                <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
                  <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 shadow-2xl border border-slate-200">
                    <div className="flex items-center justify-between border-b pb-2">
                      <div className="flex items-center gap-2">
                        <FlaskConical className="w-4 h-4 text-purple-600" />
                        <h4 className="font-extrabold text-slate-900 text-xs">
                          Pilih Hasil Lab Pasien: {currentPatient?.name}
                        </h4>
                      </div>
                      <button
                        onClick={() => setShowLabSelectorModal(false)}
                        className="text-slate-400 hover:text-slate-700 text-sm font-bold"
                      >
                        ✕
                      </button>
                    </div>

                    <p className="text-[11px] text-slate-500">
                      Ditemukan {patientLabRecords.length} dokumen hasil lab untuk pasien ini. Pilih dokumen yang ingin dicatat ke kolom Objektif:
                    </p>

                    <div className="space-y-2 max-h-60 overflow-y-auto">
                      {patientLabRecords.map((lab) => (
                        <div
                          key={lab.id}
                          className="p-3 bg-slate-50 hover:bg-purple-50/60 border border-slate-200 rounded-xl transition space-y-1.5"
                        >
                          <div className="flex justify-between items-start">
                            <span className="font-mono font-bold text-purple-700 text-[10px]">
                              {lab.id} · {lab.date} ({lab.time} WIB)
                            </span>
                            <button
                              type="button"
                              onClick={() => handleApplyLabToObjective(lab)}
                              className="px-2.5 py-1 bg-purple-600 hover:bg-purple-700 text-white font-extrabold text-[10px] rounded-lg transition"
                            >
                              Catat ke Objektif
                            </button>
                          </div>
                          <div className="text-[11px] text-slate-700 font-medium">
                            {lab.items.map((it) => `${it.parameter}: ${it.result} ${it.unit}`).join(', ')}
                          </div>
                          {lab.conclusion && (
                            <div className="text-[10px] text-slate-500 italic">
                              "{lab.conclusion}"
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="pt-2 border-t flex justify-end">
                      <button
                        type="button"
                        onClick={() => setShowLabSelectorModal(false)}
                        className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg text-xs"
                      >
                        Tutup
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Assessment & Multi-Select ICD-10 Search */}
            <div className="relative space-y-2">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <label className="block text-xs font-bold text-slate-700">
                  A - Assessment (Diagnosis &amp; Kode ICD-10 — Sourced from Supabase) *
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  {/* Supabase ICD-10 Live Badge */}
                  <div className="flex items-center gap-1 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full text-[10px] font-bold text-emerald-800">
                    <span className="flex h-2 w-2 relative">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                    </span>
                    <span>Supabase Live ({icd10List.length} ICD-10)</span>
                    {onReloadIcd10FromSupabase && (
                      <button
                        type="button"
                        onClick={handleManualIcdSync}
                        disabled={isIcdSyncing}
                        title="Tarik data ICD-10 terbaru dari Supabase"
                        className={`p-0.5 hover:bg-emerald-100 rounded text-emerald-700 transition ${isIcdSyncing ? 'animate-spin' : ''}`}
                      >
                        <RefreshCw className="w-3 h-3" />
                      </button>
                    )}
                    {isOwnerAdmin && (
                      <button
                        type="button"
                        onClick={() => setShowIcdSqlModal(true)}
                        title="Lihat Skema SQL Tabel ICD-10 Supabase"
                        className="p-0.5 hover:bg-emerald-100 rounded text-emerald-700 transition"
                      >
                        <Database className="w-3 h-3" />
                      </button>
                    )}
                  </div>

                  <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 font-extrabold text-[10px] border border-sky-200">
                    {selectedIcds.length} Diagnosa Dipilih
                  </span>
                  {selectedIcds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedIcds([]);
                        setSoapA('');
                      }}
                      className="text-[10px] font-bold text-rose-600 hover:underline cursor-pointer"
                    >
                      Reset Diagnosa
                    </button>
                  )}
                </div>
              </div>

              {/* Toast for ICD-10 Sync */}
              {icdSyncMsg && (
                <div
                  className={`p-2 rounded-xl text-[11px] font-bold flex items-center justify-between transition ${
                    icdSyncMsg.isError
                      ? 'bg-rose-50 text-rose-700 border border-rose-200'
                      : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  }`}
                >
                  <span>{icdSyncMsg.text}</span>
                  <button onClick={() => setIcdSyncMsg(null)} className="text-slate-400 hover:text-slate-700">✕</button>
                </div>
              )}

              {/* Selected ICD-10 Badges (Multi-Diagnosis List) */}
              {selectedIcds.length > 0 && (
                <div className="flex flex-wrap gap-1.5 p-2.5 bg-sky-50/70 border border-sky-200 rounded-xl">
                  {selectedIcds.map((icd, idx) => (
                    <div
                      key={`${icd.code}-${idx}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-sky-300 shadow-2xs text-xs"
                    >
                      <span
                        className={`px-1.5 py-0.2 rounded text-[9px] font-extrabold uppercase ${
                          idx === 0
                            ? 'bg-sky-600 text-white'
                            : 'bg-indigo-100 text-indigo-800'
                        }`}
                      >
                        {idx === 0 ? 'Utama' : `Sekunder ${idx}`}
                      </span>
                      <span className="font-mono font-black text-sky-800 text-[11px]">
                        {icd.code}
                      </span>
                      <span className="font-bold text-slate-800 text-[11px]">
                        {icd.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveSelectedIcd(icd.code)}
                        className="ml-0.5 p-0.5 text-slate-400 hover:text-rose-600 rounded transition cursor-pointer"
                        title={`Hapus diagnosa ${icd.code}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Search & Multi-Select Dropdown Input */}
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Cari & pilih satu atau lebih kode penyakit / diagnosis ICD-10..."
                  value={icdSearch}
                  onChange={(e) => {
                    setIcdSearch(e.target.value);
                    setShowIcdDropdown(true);
                  }}
                  onFocus={() => setShowIcdDropdown(true)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && icdSearch.trim()) {
                      e.preventDefault();
                      if (filteredIcd.length === 1) {
                        handleToggleIcd(filteredIcd[0]);
                        setIcdSearch('');
                      } else {
                        handleAddCustomIcdFromSearch();
                      }
                    }
                  }}
                  className="w-full pl-9 pr-24 py-2 border rounded-xl text-xs font-bold bg-white focus:ring-2 focus:ring-sky-500 outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowIcdDropdown(!showIcdDropdown)}
                  className="absolute right-2 top-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[10px] cursor-pointer transition"
                >
                  {showIcdDropdown ? 'Tutup List' : 'Pilih ICD-10'}
                </button>
              </div>

              {showIcdDropdown && (
                <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
                  <div className="px-3 py-2 bg-slate-900 text-white flex items-center justify-between text-[11px]">
                    <span className="font-bold flex items-center gap-1.5">
                      {isSearchingSupabaseIcd ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 text-sky-400 animate-spin" />
                          <span>Mencari ICD-10 di Supabase...</span>
                        </>
                      ) : (
                        <span>
                          Centang / Klik untuk memilih Diagnosa ICD-10 ({selectedIcds.length} dipilih)
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowIcdDropdown(false)}
                      className="px-2 py-0.5 rounded bg-sky-600 hover:bg-sky-500 text-white font-extrabold text-[10px] cursor-pointer"
                    >
                      Selesai Pilih
                    </button>
                  </div>

                  <div className="max-h-52 overflow-y-auto divide-y divide-slate-100">
                    {filteredIcd.map((icd) => {
                      const isSelected = selectedIcds.some((item) => item.code === icd.code);
                      return (
                        <div
                          key={icd.code}
                          onClick={() => handleToggleIcd(icd)}
                          className={`p-2.5 cursor-pointer text-xs font-medium transition-colors flex justify-between items-center ${
                            isSelected ? 'bg-sky-50/90 hover:bg-sky-100/80' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-2.5">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => {}}
                              className="w-4 h-4 accent-sky-600 rounded cursor-pointer pointer-events-none"
                            />
                            <span className={isSelected ? 'font-extrabold text-sky-950' : 'text-slate-800'}>
                              {icd.name}
                            </span>
                          </div>
                          <span
                            className={`font-mono font-bold px-2 py-0.5 rounded border ${
                              isSelected
                                ? 'bg-sky-600 text-white border-sky-700'
                                : 'text-sky-700 bg-sky-50 border-sky-200'
                            }`}
                          >
                            {icd.code}
                          </span>
                        </div>
                      );
                    })}

                    {icdSearch.trim().length >= 3 &&
                      !isSearchingSupabaseIcd &&
                      localFilteredIcd.length > 0 &&
                      forceSupabaseIcdQuery !== icdSearch.trim().toLowerCase() &&
                      !isDemoMode() && (
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setForceSupabaseIcdQuery(icdSearch.trim().toLowerCase());
                          }}
                          className="w-full px-3 py-1.5 bg-slate-50 hover:bg-sky-50 text-[11px] font-bold text-sky-700 text-left flex items-center justify-between cursor-pointer border-t border-slate-100"
                        >
                          <span>Cari kode lain untuk &ldquo;{icdSearch.trim()}&rdquo; di Supabase</span>
                          <span className="text-[10px] text-sky-600">Hemat Kuota</span>
                        </button>
                      )}

                    {icdSearch.trim() !== '' && (
                      <div
                        onClick={handleAddCustomIcdFromSearch}
                        className="p-2.5 bg-emerald-50/70 hover:bg-emerald-100/80 cursor-pointer text-xs font-bold text-emerald-900 flex items-center justify-between"
                      >
                        <span className="flex items-center gap-1.5">
                          <Plus className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Tambahkan diagnosa manual: "{icdSearch.trim()}"</span>
                        </span>
                        <span className="text-[10px] bg-emerald-600 text-white px-2 py-0.5 rounded font-extrabold">
                          + Tambah
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Ringkasan Assessment / Catatan Diagnosa Tambahan */}
              <div>
                <input
                  type="text"
                  placeholder="Ringkasan diagnosis utama & sekunder (otomatis terisi dari pilihan ICD-10 di atas, dapat disunting)..."
                  value={soapA}
                  onChange={(e) => setSoapA(e.target.value)}
                  className="w-full p-2 border border-slate-200 rounded-xl text-xs font-semibold bg-slate-50 focus:bg-white focus:ring-2 focus:ring-sky-500 outline-none text-slate-800"
                />
              </div>
            </div>

            {/* Plan */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                P - Plan (Rencana Terapi Non-Farmakologis & Edukasi Pasien)
              </label>
              <input
                type="text"
                placeholder="Edukasi diet, istirahat cukup, jadwal kontrol ulang bila keluhan berlanjut..."
                value={soapP}
                onChange={(e) => setSoapP(e.target.value)}
                className="w-full p-2.5 border rounded-xl text-xs bg-slate-50 focus:bg-white outline-none"
              />
            </div>

            {/* Digital E-Prescribing Section */}
            <div className="pt-3 border-t border-slate-200 space-y-3">
              <RmeRxSummarySection
                items={presItems}
                feeConfig={feeConfig}
                onOpenRxModal={() => {
                  setOpenAlkesInRxModal(false);
                  setIsRxInputModalOpen(true);
                }}
                onOpenRacikanModal={() => {
                  setEditingRacikanIdx(null);
                  setShowRacikanModal(true);
                }}
                onOpenAlkesModal={() => {
                  setOpenAlkesInRxModal(true);
                  setIsRxInputModalOpen(true);
                }}
                onRemoveItem={handleRemovePresItem}
                title="Resep Obat Elektronik (E-Prescription Terpadu)"
                subtitle="Klik tombol Input Rx untuk resep obat atau Input ALK/BMHP untuk alat kesehatan/bahan medis habis pakai"
              />
            </div>

            <RmeRxInputModal
              isOpen={isRxInputModalOpen}
              onClose={() => {
                setIsRxInputModalOpen(false);
                setOpenAlkesInRxModal(false);
              }}
              items={presItems}
              onSave={(updatedItems) => setPresItems(updatedItems)}
              medicines={medicines}
              patientName={currentPatient.name}
              rmId={currentPatient.rmId}
              doctorName={resolvedExaminer.name}
              patientAllergy={patientAllergy}
              feeConfig={feeConfig}
              openAlkesOnMount={openAlkesInRxModal}
            />

            {/* Action Buttons: Simpan RME (Sementara) & Terbitkan E-Resep (Selesai) */}
            <div className="pt-3 border-t border-slate-200 flex flex-wrap justify-end items-center gap-3">
              <button
                type="button"
                onClick={handleSaveTemporaryRME}
                title="Simpan data RME sementara ketika pengisian belum lengkap agar dapat dilanjutkan kembali di Ruang Periksa Dokter"
                className="py-3 px-5 bg-sky-600 hover:bg-sky-700 text-white font-extrabold rounded-xl text-xs uppercase tracking-wider shadow-sm transition-all flex items-center gap-2 cursor-pointer active:scale-95"
              >
                <Save className="w-4 h-4" />
                <span>Simpan RME</span>
              </button>
              <button
                type="button"
                onClick={handlePublishEPrescription}
                title="Selesaikan seluruh aktivitas penginputan RME, kosongkan form untuk pasien berikutnya, dan kirim resep otomatis ke Antrean Resep"
                className="py-3 px-6 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-extrabold rounded-xl text-xs uppercase tracking-wider shadow-md transition-all flex items-center gap-2 cursor-pointer active:scale-95"
              >
                <Send className="w-4 h-4" />
                <span>Terbitkan E-Resep</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white p-12 rounded-3xl border border-slate-200 text-center text-slate-400 space-y-2">
          <User className="w-10 h-10 mx-auto text-slate-300" />
          <h4 className="font-extrabold text-slate-700 text-sm">
            Tidak Ada Antrean Pasien Aktif
          </h4>
          <p className="text-xs">Silakan check-in pasien baru melalui modul Front Office.</p>
        </div>
      )}

      {/* Modal Template & Editor SOAP Klinis */}
      {showTemplateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full border border-slate-200 overflow-hidden flex flex-col max-h-[90vh] animate-fade-in">
            {/* Modal Header */}
            <div className="p-4 bg-gradient-to-r from-sky-700 to-indigo-800 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-white/10 rounded-xl">
                  <Sparkles className="w-5 h-5 text-sky-200" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm tracking-wide">
                    Pilih & Sunting Template SOAP Klinis
                  </h3>
                  <p className="text-[11px] text-sky-100 font-medium">
                    Template standar mempercepat input rekam medis dengan format anamnesis dan fisik lengkap
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowTemplateModal(false)}
                className="p-1.5 hover:bg-white/20 rounded-lg text-white/80 hover:text-white transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4">
              <p className="text-xs text-slate-600">
                Pilih salah satu template di bawah untuk otomatis mengisi formulir SOAP (Subjective, Objective, Assessment ICD-10, & Plan Edukasi):
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {SOAP_TEMPLATES.map((tmpl) => (
                  <button
                    key={tmpl.code}
                    type="button"
                    onClick={() => handleApplySoapTemplate(tmpl)}
                    className="text-left p-3.5 border border-slate-200 hover:border-sky-500 hover:bg-sky-50/50 rounded-xl transition group flex flex-col justify-between cursor-pointer"
                  >
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="font-extrabold text-xs text-slate-900 group-hover:text-sky-700">
                          {tmpl.title}
                        </span>
                        <span className="text-[10px] bg-sky-100 text-sky-800 font-mono font-bold px-1.5 py-0.5 rounded">
                          {tmpl.code}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 line-clamp-2 leading-relaxed mb-2">
                        {tmpl.s}
                      </p>
                    </div>

                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[10px] text-sky-600 font-bold">
                      <span>Terapkan ke Formulir</span>
                      <Edit2 className="w-3 h-3 group-hover:translate-x-0.5 transition" />
                    </div>
                  </button>
                ))}
              </div>

              {/* Quick Preset for General Checkup */}
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="text-[11px] text-amber-900">
                  <span className="font-bold">Tips Pengisian:</span> Memilih template tidak akan menghapus resep obat yang sudah dimasukkan. Anda dapat tetap menyesuaikan kembali rincian teks setelah diterapkan.
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-3.5 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setShowTemplateModal(false)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl font-bold text-xs transition cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Supabase ICD-10 SQL DDL Schema Modal */}
      {isOwnerAdmin && showIcdSqlModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl w-full max-w-2xl shadow-2xl overflow-hidden border border-slate-200 max-h-[90vh] flex flex-col">
            <div className="p-5 border-b border-slate-200 flex items-center justify-between bg-slate-900 text-white">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-emerald-500/20 text-emerald-400 rounded-xl">
                  <Database className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm">Integrasi Database Supabase — Master ICD-10</h3>
                  <p className="text-[11px] text-slate-400">Skema SQL DDL untuk Tabel Diagnosa Penyakit (icd10)</p>
                </div>
              </div>
              <button
                onClick={() => setShowIcdSqlModal(false)}
                className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-xs">
              <div className="bg-sky-50 border border-sky-200 rounded-2xl p-4 text-sky-900 space-y-1.5">
                <p className="font-bold flex items-center gap-1.5 text-xs">
                  <CheckCircle className="w-4 h-4 text-sky-600" />
                  Sinkronisasi Real-Time Master ICD-10
                </p>
                <p className="text-[11px] text-sky-800 leading-relaxed">
                  Seluruh data diagnosa ICD-10 pada modul RME Dokter bersumber langsung dari tabel <code>icd10</code> di Supabase. Jika tabel belum dibuat di Supabase, jalankan skrip SQL di bawah ini pada SQL Editor Supabase Anda. Aplikasi juga menyediakan fitur auto-seed data awal ICD-10 secara otomatis.
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Code className="w-4 h-4 text-slate-600" />
                    <h4 className="font-bold text-slate-800 text-xs">Skema DDL SQL Tabel icd10</h4>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyIcdSchema}
                    className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-lg text-[11px] font-bold transition flex items-center gap-1 cursor-pointer"
                  >
                    {copiedIcdSchema ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="text-emerald-700">Tersalin!</span>
                      </>
                    ) : (
                      <>
                        <Code className="w-3.5 h-3.5" />
                        <span>Salin Skrip SQL</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="bg-slate-900 rounded-2xl p-3.5 border border-slate-800 text-[11px] font-mono text-emerald-400 overflow-x-auto max-h-56">
                  <pre>{SUPABASE_ICD10_SQL_SCHEMA}</pre>
                </div>
              </div>

              <div className="flex justify-between items-center pt-2 border-t">
                <span className="text-[11px] text-slate-500 font-semibold">
                  Jumlah Kode ICD-10 Tersedia: <strong>{icd10List.length} Kode</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setShowIcdSqlModal(false)}
                  className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs"
                >
                  Selesai / Tutup
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Pembuat Puyer / Racikan Obat */}
      <RacikanBuilderModal
        isOpen={showRacikanModal}
        onClose={() => {
          setShowRacikanModal(false);
          setEditingRacikanIdx(null);
        }}
        medicines={medicines}
        patientAllergy={patientAllergy}
        feeConfig={feeConfig}
        initialItem={
          editingRacikanIdx !== null && presItems[editingRacikanIdx]
            ? presItems[editingRacikanIdx]
            : null
        }
        onSaveRacikan={handleSaveRacikanItem}
      />
    </div>
  );
};
