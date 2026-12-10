import React, { useState, useMemo, useRef, useEffect, useDeferredValue } from 'react';
import {
  X,
  User,
  Search,
  Plus,
  Trash2,
  Save,
  Users,
  Check,
  HeartPulse,
  Pill,
  FilePlus2,
  ChevronDown,
  AlertCircle,
  Loader2
} from 'lucide-react';
import {
  RMERecord,
  EPrescription,
  Patient,
  Staff,
  Doctor,
  Medicine,
  ICD10Item,
  StaffFeeItem,
  PrescriptionItem,
  VitalSign,
  FeeConfig,
  isClinicalSupportRole
} from '../types';
import { useFacilityProfiles } from '../utils/facilityProfileHelper';
import { useIsOwnerAdmin } from '../utils/roleAccess';
import { RmeRxInputModal, RmeRxSummarySection } from './RmeRxInputModal';
import { buildRmeExaminerOptions } from '../utils/examinerHelper';
import { mergeIcd10Catalog } from '../data/initialData';
import { searchICD10InSupabase } from '../utils/supabaseClient';
import { isDemoMode } from '../utils/demoSandbox';

export interface ManualRmeSubmitResult {
  success: boolean;
  syncedToCloud?: boolean;
  needsTableSetup?: boolean;
  isDemo?: boolean;
  error?: string;
}

interface ManualRMEModalProps {
  isOpen: boolean;
  onClose: () => void;
  patients: Patient[];
  staffList: Staff[];
  doctors?: Doctor[];
  rmeRecords?: RMERecord[];
  medicines: Medicine[];
  icd10List: ICD10Item[];
  currentBranchId?: string;
  feeConfig?: FeeConfig;
  onToggleStaffFeeEnabled?: (enabled: boolean) => void | Promise<any>;
  onAddIcd10?: (item: ICD10Item) => void;
  onSubmit: (record: RMERecord, prescription?: EPrescription) => Promise<ManualRmeSubmitResult>;
}

export const ManualRMEModal: React.FC<ManualRMEModalProps> = ({
  isOpen,
  onClose,
  patients,
  staffList,
  doctors,
  rmeRecords,
  medicines,
  icd10List,
  currentBranchId = 'BR-01',
  feeConfig,
  onToggleStaffFeeEnabled,
  onAddIcd10,
  onSubmit
}) => {
  const { dpjProfile, apjProfile } = useFacilityProfiles();
  const isOwnerAdmin = useIsOwnerAdmin();

  const todayStr = useMemo(() => new Date().toISOString().split('T')[0], []);
  const nowTimeStr = useMemo(
    () => new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
    []
  );

  // Basic Patient & Visit Info (Starts clean/empty for new manual RME entry)
  const [patientQuery, setPatientQuery] = useState('');
  const deferredPatientQuery = useDeferredValue(patientQuery);
  const [isPatientDropdownOpen, setIsPatientDropdownOpen] = useState(false);
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const patientDropdownRef = useRef<HTMLDivElement | null>(null);

  const [patientName, setPatientName] = useState('');
  const [rmId, setRmId] = useState('');
  const [nik, setNik] = useState('');
  const [age, setAge] = useState<string>('');
  const [gender, setGender] = useState<'Laki-laki' | 'Perempuan'>('Laki-laki');
  const [visitDate, setVisitDate] = useState(todayStr);
  const [visitTime, setVisitTime] = useState(nowTimeStr);
  const [doctorId, setDoctorId] = useState('');
  const [doctorName, setDoctorName] = useState('');
  const [isDoctorDropdownOpen, setIsDoctorDropdownOpen] = useState(false);
  const [isDoctorFilterActive, setIsDoctorFilterActive] = useState(false);
  const [highlightedDoctorIdx, setHighlightedDoctorIdx] = useState(0);
  const doctorDropdownRef = useRef<HTMLDivElement | null>(null);

  // Assigned Staff & Fees
  const [assignedStaff, setAssignedStaff] = useState<StaffFeeItem[]>([]);
  const [doctorFee, setDoctorFee] = useState<number>(feeConfig?.doctorFee ?? 20000);
  const [medicalSupportFee, setMedicalSupportFee] = useState<number>(
    feeConfig?.medicalSupportFee ?? 5000
  );
  const [adminFee, setAdminFee] = useState<number>(feeConfig?.adminFee ?? 1000);
  const [localStaffFeeEnabled, setLocalStaffFeeEnabled] = useState<boolean>(
    feeConfig ? feeConfig.rmeStaffFeeEnabled !== false : true
  );
  const staffFeeEnabled = feeConfig ? feeConfig.rmeStaffFeeEnabled !== false : localStaffFeeEnabled;

  const handleToggleGlobalStaffFee = (enabled: boolean) => {
    if (!isOwnerAdmin) return;
    setLocalStaffFeeEnabled(enabled);
    if (onToggleStaffFeeEnabled) {
      Promise.resolve(onToggleStaffFeeEnabled(enabled)).catch((err) =>
        console.warn('Gagal menyinkronkan status jasa petugas RME:', err)
      );
    }
  };

  // Vital Signs (Starts empty for clean manual input)
  const [vital, setVital] = useState<{
    td: string;
    suhu: string;
    nadi: string;
    spo2: string;
    bb: string;
    tb: string;
  }>({
    td: '',
    suhu: '',
    nadi: '',
    spo2: '',
    bb: '',
    tb: ''
  });

  // SOAP & ICD-10
  const [soapS, setSoapS] = useState('');
  const [soapO, setSoapO] = useState('');
  const [soapA, setSoapA] = useState('');
  const [soapP, setSoapP] = useState('');
  const [notes, setNotes] = useState('');
  const [selectedIcds, setSelectedIcds] = useState<ICD10Item[]>([]);
  const [icdQuery, setIcdQuery] = useState('');
  const deferredIcdQuery = useDeferredValue(icdQuery);
  const [isIcdDropdownOpen, setIsIcdDropdownOpen] = useState(false);
  const [remoteIcds, setRemoteIcds] = useState<ICD10Item[]>([]);
  const [isSearchingRemoteIcd, setIsSearchingRemoteIcd] = useState(false);
  const [forceRemoteIcdQuery, setForceRemoteIcdQuery] = useState('');
  const icdDropdownRef = useRef<HTMLDivElement | null>(null);

  // Prescription
  const [presItems, setPresItems] = useState<PrescriptionItem[]>([]);
  const [isRxInputModalOpen, setIsRxInputModalOpen] = useState(false);
  const [openRacikanInRxModal, setOpenRacikanInRxModal] = useState(false);
  const [openAlkesInRxModal, setOpenAlkesInRxModal] = useState(false);
  const [medQuery, setMedQuery] = useState('');
  const deferredMedQuery = useDeferredValue(medQuery);
  const [selectedMedId, setSelectedMedId] = useState('');
  const [isMedDropdownOpen, setIsMedDropdownOpen] = useState(false);
  const [highlightedMedIdx, setHighlightedMedIdx] = useState(0);
  const [dispatchToRxQueue, setDispatchToRxQueue] = useState(true);
  const medDropdownRef = useRef<HTMLDivElement | null>(null);

  // Submit state
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Click outside listeners for dropdowns
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (patientDropdownRef.current && !patientDropdownRef.current.contains(target)) {
        setIsPatientDropdownOpen(false);
      }
      if (icdDropdownRef.current && !icdDropdownRef.current.contains(target)) {
        setIsIcdDropdownOpen(false);
      }
      if (medDropdownRef.current && !medDropdownRef.current.contains(target)) {
        setIsMedDropdownOpen(false);
      }
      if (doctorDropdownRef.current && !doctorDropdownRef.current.contains(target)) {
        setIsDoctorDropdownOpen(false);
        setIsDoctorFilterActive(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Synchronized Dokter/Petugas Pemeriksa dropdown list (identical to Form Edit RME)
  const examinerOptions = useMemo(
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

  const filteredExaminerOptions = useMemo(() => {
    if (!isDoctorFilterActive) return examinerOptions;
    const q = doctorName.trim().toLowerCase();
    if (!q) return examinerOptions;
    const matched = examinerOptions.filter(
      (opt) =>
        opt.name.toLowerCase().includes(q) ||
        opt.roleLabel.toLowerCase().includes(q) ||
        opt.badge.toLowerCase().includes(q) ||
        opt.license.toLowerCase().includes(q)
    );
    return matched.length > 0 ? matched : examinerOptions;
  }, [examinerOptions, doctorName, isDoctorFilterActive]);

  // Performance: Capped filtered patient suggestions (max 30 rows)
  const filteredPatients = useMemo(() => {
    const q = deferredPatientQuery.trim().toLowerCase();
    if (!q) return patients.slice(0, 30);
    const matches: Patient[] = [];
    for (let i = 0; i < patients.length; i++) {
      const p = patients[i];
      if (
        p.name.toLowerCase().includes(q) ||
        (p.noRm || '').toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (p.nik || '').toLowerCase().includes(q) ||
        (p.phone || '').toLowerCase().includes(q)
      ) {
        matches.push(p);
        if (matches.length >= 30) break;
      }
    }
    return matches;
  }, [patients, deferredPatientQuery]);

  // Gabungkan katalog ICD-10 bawaan + master lokal/Supabase + diagnosa yang sudah tersimpan di arsip RME
  const effectiveIcd10Pool = useMemo(
    () => mergeIcd10Catalog(icd10List, rmeRecords || []),
    [icd10List, rmeRecords]
  );

  // Performance: Capped local ICD-10 suggestions (max 35 rows)
  const localFilteredIcds = useMemo(() => {
    const q = deferredIcdQuery.trim().toLowerCase();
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
  }, [effectiveIcd10Pool, deferredIcdQuery]);

  // Low-egress cloud fallback: hanya query Supabase jika minimal 3 huruf DAN hasil lokal kosong (atau diminta manual)
  useEffect(() => {
    if (!isOpen || !isIcdDropdownOpen) return;
    const term = deferredIcdQuery.trim();
    const termLower = term.toLowerCase();
    if (term.length < 3 || isDemoMode()) {
      setRemoteIcds([]);
      setIsSearchingRemoteIcd(false);
      return;
    }
    const shouldQueryCloud =
      localFilteredIcds.length === 0 || forceRemoteIcdQuery === termLower;
    if (!shouldQueryCloud) {
      setRemoteIcds([]);
      setIsSearchingRemoteIcd(false);
      return;
    }

    let cancelled = false;
    setIsSearchingRemoteIcd(true);
    const timer = setTimeout(() => {
      searchICD10InSupabase(term)
        .then((results) => {
          if (!cancelled) {
            setRemoteIcds(results);
            setIsSearchingRemoteIcd(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setRemoteIcds([]);
            setIsSearchingRemoteIcd(false);
          }
        });
    }, 380);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    isOpen,
    isIcdDropdownOpen,
    deferredIcdQuery,
    localFilteredIcds.length,
    forceRemoteIcdQuery
  ]);

  const filteredIcds = useMemo(() => {
    if (remoteIcds.length === 0) return localFilteredIcds;
    const map = new Map<string, ICD10Item>();
    localFilteredIcds.forEach((item) => map.set(item.code.toUpperCase(), item));
    remoteIcds.forEach((item) => {
      const code = String(item.code || '').trim().toUpperCase();
      if (code && !map.has(code)) map.set(code, item);
    });
    return Array.from(map.values()).slice(0, 35);
  }, [localFilteredIcds, remoteIcds]);

  // Performance: Capped Medicine suggestions (max 40 rows)
  const selectedMedObj = useMemo(
    () => medicines.find((m) => m.id === selectedMedId),
    [medicines, selectedMedId]
  );
  const selectedMedDisplay = selectedMedObj
    ? `${selectedMedObj.name} (${selectedMedObj.satuanKecil || selectedMedObj.unit}) - Stok: ${selectedMedObj.stock}`
    : '';

  const filteredMedOptions = useMemo(() => {
    const q = deferredMedQuery.trim().toLowerCase();
    if (!q || (selectedMedId && deferredMedQuery === selectedMedDisplay)) {
      return medicines.slice(0, 40);
    }
    const matches: Medicine[] = [];
    for (let i = 0; i < medicines.length; i++) {
      const m = medicines[i];
      if (
        m.name.toLowerCase().includes(q) ||
        (m.kelas || '').toLowerCase().includes(q) ||
        (m.category || '').toLowerCase().includes(q) ||
        (m.kekuatan || '').toLowerCase().includes(q) ||
        (m.barcode || '').toLowerCase().includes(q)
      ) {
        matches.push(m);
        if (matches.length >= 40) break;
      }
    }
    return matches;
  }, [medicines, deferredMedQuery, selectedMedId, selectedMedDisplay]);

  if (!isOpen) return null;

  const handleSelectPatient = (p: Patient) => {
    const resolvedRm = p.noRm || p.id;
    setSelectedPatientId(p.id);
    setPatientQuery(`${p.name} (${resolvedRm})`);
    setPatientName(p.name);
    setRmId(resolvedRm);
    setNik(p.nik || '');
    setAge(p.age !== undefined && p.age !== null && Number(p.age) > 0 ? String(p.age) : '');
    setGender(p.gender === 'Perempuan' ? 'Perempuan' : 'Laki-laki');
    setIsPatientDropdownOpen(false);
    setFormError(null);
  };

  const handlePickExaminer = (opt: { id: string; name: string }) => {
    setDoctorId(opt.id);
    setDoctorName(opt.name);
    setIsDoctorDropdownOpen(false);
    setIsDoctorFilterActive(false);
  };

  const handleToggleStaff = (staff: Staff) => {
    const exists = assignedStaff.some((s) => s.staffId === staff.id || s.staffName === staff.name);
    if (exists) {
      const next = assignedStaff.filter((s) => s.staffId !== staff.id && s.staffName !== staff.name);
      setAssignedStaff(next);
    } else {
      let fee = staffFeeEnabled ? 5000 : 0;
      if (staff.role === 'Dokter') {
        fee = staffFeeEnabled ? doctorFee || 20000 : 0;
      } else if (isClinicalSupportRole(staff.role)) {
        fee = staffFeeEnabled ? medicalSupportFee || 5000 : 0;
      } else if (staff.role === 'Kasir & Front Office') {
        fee = staffFeeEnabled ? adminFee || 1000 : 0;
      }
      setAssignedStaff((prev) => [
        ...prev,
        {
          staffId: staff.id,
          staffName: staff.name,
          role: staff.role,
          fee
        }
      ]);
    }
  };

  const handleAddIcd = (item: ICD10Item) => {
    const cleanCode = String(item.code || '').trim().toUpperCase();
    if (!cleanCode) return;
    if (!selectedIcds.some((i) => i.code.toUpperCase() === cleanCode)) {
      const next = [...selectedIcds, item];
      setSelectedIcds(next);
      const formatted = next.map((i) => `${i.code} - ${i.name}`).join('; ');
      setSoapA(formatted);
    }
    setIcdQuery('');
    setIsIcdDropdownOpen(false);
  };

  const handleRemoveIcd = (code: string) => {
    const target = code.toUpperCase();
    const next = selectedIcds.filter((i) => i.code.toUpperCase() !== target);
    setSelectedIcds(next);
    if (next.length > 0) {
      setSoapA(next.map((i) => `${i.code} - ${i.name}`).join('; '));
    }
  };

  const handleAddCustomIcdFromSearch = () => {
    const raw = icdQuery.trim();
    if (!raw) return;
    const parts = raw.split(/\s*-\s*/);
    const customItem: ICD10Item =
      parts.length >= 2
        ? { code: parts[0].trim().toUpperCase(), name: parts.slice(1).join(' - ').trim(), category: 'Kustom' }
        : { code: `DIAG-${selectedIcds.length + 1}`, name: raw, category: 'Kustom' };
    handleAddIcd(customItem);
    onAddIcd10?.(customItem);
  };

  const handleAddMed = () => {
    if (!selectedMedId) return;
    const med = medicines.find((m) => m.id === selectedMedId);
    if (!med) return;

    const newItem: PrescriptionItem = {
      medicineId: med.id,
      name: med.name,
      qty: 0,
      unit: med.satuanKecil || med.unit || 'Tablet',
      price: med.sellPriceKlinik || med.sellPrice || 0,
      dosage: '',
      notes: ''
    };
    setPresItems((prev) => [...prev, newItem]);
    setSelectedMedId('');
    setMedQuery('');
    setIsMedDropdownOpen(false);
    setHighlightedMedIdx(0);
  };

  const handleUpdatePresItem = (idx: number, field: keyof PrescriptionItem, value: any) => {
    setPresItems((prev) => prev.map((item, i) => (i === idx ? { ...item, [field]: value } : item)));
  };

  const handleRemovePresItem = (idx: number) => {
    setPresItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanName = patientName.trim();
    if (!cleanName) {
      setFormError('Nama pasien wajib diisi.');
      return;
    }

    const cleanDoctor = doctorName.trim() || dpjProfile.name || 'dr. Anis Prima Dewi';
    const cleanRm =
      rmId.trim() || `RM-MNL-${Date.now().toString().slice(-6)}`;
    const recordId = `RME-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;

    const effectiveIcds: ICD10Item[] =
      selectedIcds.length > 0
        ? selectedIcds
        : soapA.trim()
        ? [{ code: 'Z00.0', name: soapA.trim(), category: 'Pemeriksaan Umum' }]
        : [{ code: 'J00', name: 'Pemeriksaan Klinis Manual', category: 'Umum' }];

    const joinedCodes = effectiveIcds.map((i) => i.code).join(', ');
    const joinedNames = effectiveIcds.map((i) => i.name).join('; ');

    const effectiveDoctorFee = staffFeeEnabled ? Math.max(0, Number(doctorFee) || 0) : 0;
    const effectiveSupportFee = staffFeeEnabled ? Math.max(0, Number(medicalSupportFee) || 0) : 0;
    const effectiveAdminFee = staffFeeEnabled ? Math.max(0, Number(adminFee) || 0) : 0;

    // Hanya gunakan petugas yang dipilih pada "Petugas Bertugas" (jangan masukkan dokter pemeriksa secara otomatis)
    const finalAssignedStaff: StaffFeeItem[] = assignedStaff.map((item) => {
      if (!staffFeeEnabled) {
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

    const resolvedVital: VitalSign = {
      td: vital.td.trim() || '-',
      suhu: parseFloat(vital.suhu) || 0,
      nadi: parseInt(vital.nadi, 10) || 0,
      spo2: parseInt(vital.spo2, 10) || 0,
      bb: parseFloat(vital.bb) || 0,
      tb: parseFloat(vital.tb) || 0
    };

    const vitalSummaryParts = [
      vital.td.trim() ? `TD: ${vital.td.trim()} mmHg` : '',
      vital.suhu.trim() ? `Suhu: ${vital.suhu.trim()}°C` : '',
      vital.nadi.trim() ? `Nadi: ${vital.nadi.trim()} bpm` : '',
      vital.spo2.trim() ? `SpO2: ${vital.spo2.trim()}%` : ''
    ].filter(Boolean);

    const newRecord: RMERecord = {
      id: recordId,
      date: visitDate || todayStr,
      time: visitTime || nowTimeStr,
      rmId: cleanRm,
      patientName: cleanName,
      nik: nik.trim(),
      age: Math.min(120, Math.max(0, parseInt(age, 10) || 0)),
      gender,
      doctorName: cleanDoctor,
      doctorId: doctorId || 'STF-02',
      vitalSign: resolvedVital,
      soapS: soapS.trim() || '-',
      soapO:
        soapO.trim() ||
        (vitalSummaryParts.length > 0 ? vitalSummaryParts.join(', ') : '-'),
      soapA: soapA.trim() || effectiveIcds.map((i) => `${i.code} - ${i.name}`).join('; '),
      soapP: soapP.trim() || 'Edukasi pasien dan terapi sesuai anjuran dokter.',
      icdCode: joinedCodes,
      icdName: joinedNames,
      icdList: effectiveIcds,
      prescription: presItems,
      doctorFee: hasAssignedDoctor ? effectiveDoctorFee : 0,
      medicalSupportFee: hasAssignedSupport ? effectiveSupportFee : 0,
      adminFee: hasAssignedAdmin ? effectiveAdminFee : 0,
      assignedStaff: finalAssignedStaff,
      notes: notes.trim(),
      branchId: currentBranchId || 'BR-01'
    };

    let newPrescription: EPrescription | undefined = undefined;
    if (presItems.length > 0 && dispatchToRxQueue) {
      newPrescription = {
        id: `RX-${Date.now().toString().slice(-6)}`,
        rmeRecordId: recordId,
        rmId: cleanRm,
        patientName: cleanName,
        patientAge: newRecord.age,
        doctorName: newRecord.doctorName,
        items: presItems,
        status: 'Pending Skrining',
        timestamp: `${newRecord.date} ${newRecord.time}`.trim(),
        assignedStaff: finalAssignedStaff,
        screeningChecks: {
          admin: { namaDokter: true, sip: true, tglResep: true, paraf: true },
          farmasetik: { bentukSediaan: true, dosis: true, stabilitas: true, kompatibilitas: true },
          klinis: { tepatDosis: true, tepatWaktu: true, kontraIndikasi: true, interaksi: true }
        },
        branchId: currentBranchId || 'BR-01'
      };
    }

    setIsSubmitting(true);
    try {
      const res = await onSubmit(newRecord, newPrescription);
      if (res && res.success === false && !res.isDemo && res.error && !res.syncedToCloud) {
        // Record saved locally & queued for cloud sync; parent banner will show notice
        onClose();
        return;
      }
      onClose();
    } catch (err: any) {
      setFormError(err?.message || 'Gagal menyimpan catatan RME manual.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-start sm:items-center justify-center z-50 p-2 sm:p-3 overflow-y-auto">
      <div className="bg-white rounded-3xl w-fit min-w-[min(97vw,980px)] max-w-[97vw] shadow-2xl overflow-hidden border border-slate-200 my-auto flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex justify-between items-center shrink-0">
          <div>
            <h3 className="font-extrabold text-sm uppercase tracking-wide flex items-center gap-2">
              <FilePlus2 className="w-4 h-4 text-sky-400" />
              Input RME Manual (Rekam Medis Elektronik)
            </h3>
            <p className="text-[10px] text-sky-300 mt-0.5">
              Catat rekam medis pasien secara langsung — otomatis tersimpan & sinkron dua arah dengan Supabase.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="text-slate-400 hover:text-white transition cursor-pointer p-1"
            title="Tutup form"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleFormSubmit} className="p-5 sm:p-6 space-y-5 text-xs text-slate-800 overflow-y-auto flex-1">
          {formError && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl flex items-center gap-2 font-semibold">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{formError}</span>
            </div>
          )}

          {/* Section 1: Pilih Pasien & Info Kunjungan */}
          <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-black text-[11px] text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-sky-600" />
                1. Identitas Pasien & Waktu Kunjungan
              </span>
              <span className="text-[10px] text-slate-500">
                Pilih dari database pasien ({patients.length.toLocaleString('id-ID')}) atau ketik manual
              </span>
            </div>

            {/* Autocomplete Patient Lookup */}
            <div ref={patientDropdownRef} className="relative">
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                Cari Pasien Terdaftar (Opsional - Otomatis Isi Data Pasien)
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={patientQuery}
                  onFocus={() => setIsPatientDropdownOpen(true)}
                  onChange={(e) => {
                    setPatientQuery(e.target.value);
                    setSelectedPatientId('');
                    setIsPatientDropdownOpen(true);
                  }}
                  placeholder="Ketik nama pasien, No. RM, NIK, atau No. HP..."
                  className="w-full pl-9 pr-9 py-2 border border-sky-300 rounded-xl bg-white text-slate-900 font-semibold focus:ring-2 focus:ring-sky-500 outline-none"
                />
                {patientQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setPatientQuery('');
                      setSelectedPatientId('');
                      setIsPatientDropdownOpen(true);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    title="Reset pencarian pasien"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {isPatientDropdownOpen && (
                <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-300 rounded-xl shadow-xl z-40 max-h-56 overflow-y-auto divide-y divide-slate-100">
                  {filteredPatients.length === 0 ? (
                    <div className="p-3 text-center text-[11px] text-slate-400 italic">
                      Pasien tidak ditemukan di database — silakan isi nama pasien secara manual di kolom bawah.
                    </div>
                  ) : (
                    filteredPatients.map((p) => {
                      const pRm = p.noRm || p.id;
                      const isSel = selectedPatientId === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSelectPatient(p);
                          }}
                          className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 transition cursor-pointer ${
                            isSel ? 'bg-sky-50 text-sky-950 font-bold' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-slate-900 truncate">{p.name}</div>
                            <div className="text-[10px] text-slate-500 truncate">
                              {p.gender} · {p.age} th {p.nik ? `· NIK: ${p.nik}` : ''}
                            </div>
                          </div>
                          <span className="shrink-0 px-2 py-0.5 rounded-md bg-sky-100 text-sky-800 font-mono text-[10px] font-bold">
                            {pRm}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Patient Detail Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-1">
              <div className="sm:col-span-2">
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  Nama Pasien <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={patientName}
                  onChange={(e) => setPatientName(e.target.value)}
                  required
                  placeholder="Contoh: Tn. Budi Santoso"
                  className="w-full p-2 border border-slate-300 rounded-xl font-bold bg-white text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">No. Rekam Medis (RM)</label>
                <input
                  type="text"
                  value={rmId}
                  onChange={(e) => setRmId(e.target.value)}
                  placeholder="Otomatis jika kosong"
                  className="w-full p-2 border border-slate-300 rounded-xl font-mono font-bold bg-white text-sky-800"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">NIK (Opsional)</label>
                <input
                  type="text"
                  value={nik}
                  onChange={(e) => setNik(e.target.value)}
                  placeholder="16 digit NIK"
                  className="w-full p-2 border border-slate-300 rounded-xl font-mono bg-white text-slate-800"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">Umur (Tahun)</label>
                <input
                  type="number"
                  min="0"
                  max="150"
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  placeholder="Contoh: 25"
                  className="w-full p-2 border border-slate-300 rounded-xl font-mono font-bold bg-white text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">Jenis Kelamin</label>
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value as 'Laki-laki' | 'Perempuan')}
                  className="w-full p-2 border border-slate-300 rounded-xl font-bold bg-white text-slate-900"
                >
                  <option value="Laki-laki">Laki-laki</option>
                  <option value="Perempuan">Perempuan</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">Tanggal</label>
                <input
                  type="date"
                  value={visitDate}
                  onChange={(e) => setVisitDate(e.target.value)}
                  required
                  className="w-full p-2 border border-slate-300 rounded-xl font-mono font-bold bg-white text-slate-800"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">Waktu (WIB)</label>
                <input
                  type="text"
                  value={visitTime}
                  onChange={(e) => setVisitTime(e.target.value)}
                  required
                  placeholder="08:30"
                  className="w-full p-2 border border-slate-300 rounded-xl font-mono font-bold bg-white text-slate-800"
                />
              </div>
            </div>

            {/* Dokter/Petugas Pemeriksa (Sinkron dengan Form Edit RME) */}
            <div className="pt-1">
              <div className="relative" ref={doctorDropdownRef}>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  Dokter/Petugas Pemeriksa <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    autoComplete="off"
                    required
                    value={doctorName}
                    onFocus={() => {
                      setIsDoctorDropdownOpen(true);
                      setIsDoctorFilterActive(false);
                      setHighlightedDoctorIdx(0);
                    }}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDoctorName(val);
                      const exact = examinerOptions.find(
                        (o) => o.name.toLowerCase() === val.trim().toLowerCase()
                      );
                      setDoctorId(exact ? exact.id : '');
                      setIsDoctorDropdownOpen(true);
                      setIsDoctorFilterActive(true);
                      setHighlightedDoctorIdx(0);
                    }}
                    onKeyDown={(e) => {
                      if (!isDoctorDropdownOpen) {
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          setIsDoctorDropdownOpen(true);
                          setIsDoctorFilterActive(false);
                          setHighlightedDoctorIdx(0);
                        }
                        return;
                      }
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setHighlightedDoctorIdx((prev) =>
                          Math.min(prev + 1, Math.max(0, filteredExaminerOptions.length - 1))
                        );
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setHighlightedDoctorIdx((prev) => Math.max(prev - 1, 0));
                      } else if (
                        e.key === 'Enter' &&
                        filteredExaminerOptions[highlightedDoctorIdx]
                      ) {
                        e.preventDefault();
                        handlePickExaminer(filteredExaminerOptions[highlightedDoctorIdx]);
                      } else if (e.key === 'Escape') {
                        setIsDoctorDropdownOpen(false);
                        setIsDoctorFilterActive(false);
                      }
                    }}
                    placeholder="Pilih / ketik nama dokter atau petugas pemeriksa..."
                    className="w-full p-2 pr-12 border border-slate-300 rounded-xl font-bold bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                  <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                    {doctorName && (
                      <button
                        type="button"
                        onClick={() => {
                          setDoctorId('');
                          setDoctorName('');
                          setIsDoctorDropdownOpen(true);
                          setIsDoctorFilterActive(false);
                          setHighlightedDoctorIdx(0);
                        }}
                        title="Kosongkan & pilih ulang Dokter/Petugas Pemeriksa"
                        className="p-0.5 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setIsDoctorDropdownOpen((prev) => !prev);
                        setIsDoctorFilterActive(false);
                        setHighlightedDoctorIdx(0);
                      }}
                      title="Tampilkan daftar Dokter/Petugas Pemeriksa"
                      className="p-1 text-slate-500 hover:text-sky-700 rounded cursor-pointer"
                    >
                      <ChevronDown
                        className={`w-4 h-4 transition-transform ${
                          isDoctorDropdownOpen ? 'rotate-180 text-sky-600' : ''
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {isDoctorDropdownOpen && (
                  <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-2xl max-h-64 overflow-y-auto divide-y divide-slate-100">
                    <div className="px-3 py-1.5 bg-slate-100/90 text-[9px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center justify-between">
                      <span>Daftar Dokter/Petugas Pemeriksa</span>
                      <span className="text-sky-700 font-mono">
                        {filteredExaminerOptions.length} opsi
                      </span>
                    </div>
                    {filteredExaminerOptions.length === 0 ? (
                      <div className="p-3 text-center text-[11px] text-slate-400 italic">
                        Tidak ada di daftar. Anda tetap dapat mengetik manual.
                      </div>
                    ) : (
                      filteredExaminerOptions.map((opt, idx) => {
                        const isSelected =
                          doctorName.trim().toLowerCase() === opt.name.toLowerCase();
                        const isActive = idx === highlightedDoctorIdx;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onMouseEnter={() => setHighlightedDoctorIdx(idx)}
                            onClick={() => handlePickExaminer(opt)}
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
          </div>

          {/* Section 2: Tim Petugas Medis Bertugas & Jasa Petugas */}
          <div className="p-4 bg-indigo-50/50 rounded-2xl border border-indigo-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-black text-[11px] text-indigo-950 uppercase tracking-wider flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-indigo-600" />
                2. Tim Petugas Medis Bertugas
              </span>

              <div className="flex flex-wrap items-center gap-2">
                {isOwnerAdmin ? (
                  <label className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg border border-indigo-300 bg-white hover:bg-indigo-50/70 cursor-pointer select-none transition">
                    <input
                      type="checkbox"
                      checked={staffFeeEnabled}
                      onChange={(e) => handleToggleGlobalStaffFee(e.target.checked)}
                      className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    />
                    <span className="text-[11px] font-bold text-indigo-950">
                      Aktifkan Jasa Petugas
                    </span>
                    <span
                      className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded-full ${
                        staffFeeEnabled
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {staffFeeEnabled ? 'Aktif' : 'Nonaktif (Rp 0)'}
                    </span>
                  </label>
                ) : (
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[10px] font-extrabold ${
                      staffFeeEnabled
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-slate-100 border-slate-300 text-slate-600'
                    }`}
                  >
                    {staffFeeEnabled
                      ? 'Jasa Petugas: Aktif'
                      : 'Jasa Petugas: Nonaktif oleh APJ / Owner (Rp 0)'}
                  </span>
                )}

                {staffList.length > 0 && (
                  <span className="text-[10px] text-indigo-700 font-semibold">
                    Terpilih: {assignedStaff.length} pegawai
                  </span>
                )}
              </div>
            </div>

            {staffList.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-44 overflow-y-auto pr-1">
                {staffList.map((staff) => {
                  const isAssigned = assignedStaff.some(
                    (s) => s.staffId === staff.id || s.staffName === staff.name
                  );
                  return (
                    <label
                      key={staff.id}
                      className={`p-2 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition ${
                        isAssigned
                          ? 'bg-white border-indigo-400 shadow-2xs'
                          : 'bg-white/60 border-slate-200 opacity-75 hover:opacity-100'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={isAssigned}
                          onChange={() => handleToggleStaff(staff)}
                          className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer shrink-0"
                        />
                        <div className="min-w-0">
                          <span className="font-bold text-slate-900 block text-[11px] truncate">
                            {staff.name}
                          </span>
                          <span className="text-[9px] text-slate-500 block truncate">
                            {staff.role}
                          </span>
                        </div>
                      </div>
                      {isAssigned && <Check className="w-3.5 h-3.5 text-indigo-600 shrink-0" />}
                    </label>
                  );
                })}
              </div>
            )}

            <div className={`grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 ${!staffFeeEnabled ? 'opacity-60' : ''}`}>
              <div>
                <label className="block text-[9px] font-bold text-indigo-900 mb-0.5">Jasa Dokter (Rp)</label>
                <input
                  type="number"
                  min="0"
                  disabled={!staffFeeEnabled}
                  value={staffFeeEnabled ? doctorFee : 0}
                  onChange={(e) => setDoctorFee(parseInt(e.target.value, 10) || 0)}
                  className="w-full p-1.5 border border-indigo-200 rounded-lg font-mono font-bold bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-[9px] font-bold text-indigo-900 mb-0.5">Jasa Penunjang Medis (Bidan/Perawat) (Rp)</label>
                <input
                  type="number"
                  min="0"
                  disabled={!staffFeeEnabled}
                  value={staffFeeEnabled ? medicalSupportFee : 0}
                  onChange={(e) => setMedicalSupportFee(parseInt(e.target.value, 10) || 0)}
                  className="w-full p-1.5 border border-indigo-200 rounded-lg font-mono font-bold bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-[9px] font-bold text-indigo-900 mb-0.5">Biaya Admin (Rp)</label>
                <input
                  type="number"
                  min="0"
                  disabled={!staffFeeEnabled}
                  value={staffFeeEnabled ? adminFee : 0}
                  onChange={(e) => setAdminFee(parseInt(e.target.value, 10) || 0)}
                  className="w-full p-1.5 border border-indigo-200 rounded-lg font-mono font-bold bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                />
              </div>
            </div>
            {!staffFeeEnabled && (
              <p className="text-[10px] text-slate-500 italic">
                Jasa petugas dinonaktifkan — nominal jasa dokter, penunjang medis, dan admin disimpan sebagai Rp 0.
              </p>
            )}
          </div>

          {/* Section 3: Tanda Vital */}
          <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
            <span className="font-black text-[11px] text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <HeartPulse className="w-3.5 h-3.5 text-rose-500" />
              3. Tanda Vital (Vital Signs)
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-1">TD (mmHg)</label>
                <input
                  type="text"
                  value={vital.td}
                  onChange={(e) => setVital({ ...vital, td: e.target.value })}
                  className="w-full p-2 border border-slate-300 rounded-xl font-mono font-bold bg-white text-slate-900"
                  placeholder="120/80"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-1">Suhu (°C)</label>
                <input
                  type="number"
                  step="0.1"
                  value={vital.suhu}
                  onChange={(e) => setVital({ ...vital, suhu: e.target.value })}
                  placeholder="36.5"
                  className="w-full p-2 border border-slate-300 rounded-xl font-mono font-bold bg-white text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-1">Nadi (bpm)</label>
                <input
                  type="number"
                  value={vital.nadi}
                  onChange={(e) => setVital({ ...vital, nadi: e.target.value })}
                  placeholder="80"
                  className="w-full p-2 border border-slate-300 rounded-xl font-mono font-bold bg-white text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-1">SpO2 (%)</label>
                <input
                  type="number"
                  value={vital.spo2}
                  onChange={(e) => setVital({ ...vital, spo2: e.target.value })}
                  placeholder="98"
                  className="w-full p-2 border border-slate-300 rounded-xl font-mono font-bold bg-white text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-1">BB (kg)</label>
                <input
                  type="number"
                  step="0.1"
                  value={vital.bb}
                  onChange={(e) => setVital({ ...vital, bb: e.target.value })}
                  placeholder="60"
                  className="w-full p-2 border border-slate-300 rounded-xl font-mono font-bold bg-white text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-1">TB (cm)</label>
                <input
                  type="number"
                  value={vital.tb}
                  onChange={(e) => setVital({ ...vital, tb: e.target.value })}
                  placeholder="165"
                  className="w-full p-2 border border-slate-300 rounded-xl font-mono font-bold bg-white text-slate-900"
                />
              </div>
            </div>
          </div>

          {/* Section 4: SOAP Medis & Diagnosis ICD-10 */}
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
                  value={soapS}
                  onChange={(e) => setSoapS(e.target.value)}
                  rows={2}
                  className="w-full p-2.5 border border-slate-300 rounded-xl font-medium bg-white text-slate-900 text-xs"
                  placeholder="Keluhan subjektif pasien..."
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-sky-800 mb-1 uppercase">
                  O - Objective (Pemeriksaan Fisik & Penunjang)
                </label>
                <textarea
                  value={soapO}
                  onChange={(e) => setSoapO(e.target.value)}
                  rows={2}
                  className="w-full p-2.5 border border-slate-300 rounded-xl font-medium bg-white text-slate-900 text-xs"
                  placeholder="Hasil pemeriksaan fisik objektif (otomatis terisi ringkasan tanda vital jika dikosongkan)..."
                />
              </div>

              {/* ICD-10 Picker */}
              <div ref={icdDropdownRef} className="relative space-y-2">
                <label className="block text-[10px] font-bold text-emerald-800 uppercase">
                  A - Assessment (Diagnosis ICD-10)
                </label>
                {effectiveIcd10Pool.length > 0 && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-emerald-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={icdQuery}
                      onFocus={() => setIsIcdDropdownOpen(true)}
                      onChange={(e) => {
                        setIcdQuery(e.target.value);
                        setIsIcdDropdownOpen(true);
                      }}
                      placeholder="Cari kode/nama penyakit ICD-10 (contoh: J00, I10, kontrasepsi, neuropati)..."
                      className="w-full pl-9 pr-3 py-1.5 border border-emerald-300 rounded-xl bg-white text-slate-800 text-xs font-medium"
                    />
                    {isIcdDropdownOpen && (
                      <div className="absolute left-0 right-0 mt-1 bg-white border border-emerald-300 rounded-xl shadow-xl z-40 max-h-56 overflow-y-auto divide-y divide-slate-100">
                        {isSearchingRemoteIcd && (
                          <div className="px-3 py-2 bg-emerald-50 text-[11px] font-bold text-emerald-800 flex items-center gap-1.5">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            <span>Mencari diagnosa ICD-10 di Supabase...</span>
                          </div>
                        )}
                        {filteredIcds.length === 0 ? (
                          <div className="p-2.5 text-center text-[11px] text-slate-400 italic">
                            {isSearchingRemoteIcd
                              ? 'Memeriksa katalog ICD-10 Supabase...'
                              : 'Kode ICD-10 tidak ditemukan di katalog.'}
                          </div>
                        ) : (
                          filteredIcds.map((item) => (
                            <button
                              key={item.code}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                handleAddIcd(item);
                              }}
                              className="w-full text-left px-3 py-1.5 hover:bg-emerald-50 text-xs flex items-center justify-between gap-2 cursor-pointer"
                            >
                              <div className="truncate">
                                <span className="font-mono font-extrabold text-emerald-800 mr-2">
                                  {item.code}
                                </span>
                                <span className="text-slate-800 font-medium">{item.name}</span>
                              </div>
                              <span className="text-[10px] text-slate-400 shrink-0">{item.category}</span>
                            </button>
                          ))
                        )}
                        {icdQuery.trim().length >= 3 &&
                          !isSearchingRemoteIcd &&
                          localFilteredIcds.length > 0 &&
                          forceRemoteIcdQuery !== icdQuery.trim().toLowerCase() &&
                          !isDemoMode() && (
                            <button
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setForceRemoteIcdQuery(icdQuery.trim().toLowerCase());
                              }}
                              className="w-full px-3 py-1.5 bg-slate-50 hover:bg-sky-50 text-[11px] font-bold text-sky-700 text-left flex items-center justify-between cursor-pointer"
                            >
                              <span>Cari kode lain untuk &ldquo;{icdQuery.trim()}&rdquo; di Supabase</span>
                              <span className="text-[10px] text-sky-600">Hemat Kuota</span>
                            </button>
                          )}
                        {icdQuery.trim() !== '' && (
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleAddCustomIcdFromSearch();
                            }}
                            className="w-full px-3 py-2 bg-emerald-50/80 hover:bg-emerald-100 text-xs font-bold text-emerald-900 flex items-center justify-between cursor-pointer"
                          >
                            <span className="flex items-center gap-1.5 truncate">
                              <Plus className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                              <span className="truncate">
                                Tambahkan diagnosa manual: &ldquo;{icdQuery.trim()}&rdquo;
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
                )}

                {selectedIcds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedIcds.map((item) => (
                      <span
                        key={item.code}
                        className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-lg text-[10px] font-bold"
                      >
                        <span>
                          {item.code} - {item.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveIcd(item.code)}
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
                  value={soapA}
                  onChange={(e) => setSoapA(e.target.value)}
                  className="w-full p-2.5 border border-emerald-300 rounded-xl font-bold bg-emerald-50/50 text-emerald-950 text-xs"
                  placeholder="Contoh: J00 - Nasofaringitis Akut / Common Cold"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-sky-800 mb-1 uppercase">
                  P - Plan (Rencana Terapi, Anjuran & Edukasi)
                </label>
                <textarea
                  value={soapP}
                  onChange={(e) => setSoapP(e.target.value)}
                  rows={2}
                  className="w-full p-2.5 border border-slate-300 rounded-xl font-medium bg-white text-slate-900 text-xs"
                  placeholder="Rencana terapi, tindakan medis, dan edukasi pasien..."
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1 uppercase">
                  Catatan Tambahan (Opsional)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-xl font-medium bg-white text-slate-900 text-xs"
                  placeholder="Catatan khusus kunjungan atau keterangan kontrol..."
                />
              </div>
            </div>
          </div>

          {/* Section 5: Terapi Obat / Resep (Opsional) */}
          <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
            <RmeRxSummarySection
              items={presItems}
              feeConfig={feeConfig}
              onOpenRxModal={() => {
                setOpenRacikanInRxModal(false);
                setOpenAlkesInRxModal(false);
                setIsRxInputModalOpen(true);
              }}
              onOpenRacikanModal={() => {
                setOpenAlkesInRxModal(false);
                setOpenRacikanInRxModal(true);
                setIsRxInputModalOpen(true);
              }}
              onOpenAlkesModal={() => {
                setOpenRacikanInRxModal(false);
                setOpenAlkesInRxModal(true);
                setIsRxInputModalOpen(true);
              }}
              onRemoveItem={handleRemovePresItem}
              title="5. Terapi Obat / Resep (Opsional)"
              subtitle="Klik tombol Input Rx untuk resep obat atau Input ALK/BMHP untuk alat kesehatan/bahan medis habis pakai"
            />

            {presItems.length > 0 && (
              <label className="flex items-center gap-2 pt-1 text-[11px] font-semibold text-emerald-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={dispatchToRxQueue}
                  onChange={(e) => setDispatchToRxQueue(e.target.checked)}
                  className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                />
                <span>Terbitkan juga daftar obat ini ke Antrean E-Resep Farmasi</span>
              </label>
            )}
          </div>

          <RmeRxInputModal
            isOpen={isRxInputModalOpen}
            onClose={() => {
              setIsRxInputModalOpen(false);
              setOpenRacikanInRxModal(false);
              setOpenAlkesInRxModal(false);
            }}
            items={presItems}
            onSave={(updatedItems) => setPresItems(updatedItems)}
            medicines={medicines}
            patientName={patientName}
            rmId={rmId}
            doctorName={doctorName}
            feeConfig={feeConfig}
            openRacikanOnMount={openRacikanInRxModal}
            openAlkesOnMount={openAlkesInRxModal}
          />

          {/* Modal Footer */}
          <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end items-center gap-2 rounded-2xl">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 bg-slate-200 hover:bg-slate-300 font-bold rounded-xl text-xs text-slate-700 transition cursor-pointer disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-xl text-xs transition shadow-md flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Menyimpan & Sinkronkan...</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  <span>Simpan RME Manual</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
