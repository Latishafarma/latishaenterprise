import React, { useState, useMemo } from 'react';
import { demoSetItem } from '../utils/demoSandbox';
import {
  FileSpreadsheet,
  Users,
  Activity,
  Baby,
  Printer,
  Search,
  Stethoscope,
  Database,
  RefreshCw,
  Code,
  Save,
  Trash2,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  X,
  TrendingUp,
  Archive,
  FlaskConical,
  BarChart3
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend
} from 'recharts';
import {
  RMERecord,
  LabTestRecord,
  MedicalMorbidityReportRecord,
  MorbidityTopDiagnosis
} from '../types';
import { openPrintWindow } from '../utils/printHelper';
import { useFacilityProfiles, formatPharmacyAddress } from '../utils/facilityProfileHelper';
import {
  SUPABASE_MORBIDITY_REPORT_SQL_SCHEMA,
  SUPABASE_RME_SQL_SCHEMA,
  DEFAULT_MORBIDITY_REPORT_TABLE,
  getSupabaseConfig,
  setSupabaseConfig
} from '../utils/supabaseClient';
import { useIsOwnerAdmin } from '../utils/roleAccess';
import { getDeletedIdsSet } from '../utils/deletionRegistry';

interface RMEReportsViewProps {
  rmeRecords: RMERecord[];
  labRecords?: LabTestRecord[];
  morbidityReports?: MedicalMorbidityReportRecord[];
  onSaveMorbidityReport?: (report: MedicalMorbidityReportRecord) => Promise<{
    success: boolean;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }>;
  onDeleteMorbidityReport?: (id: string) => Promise<{
    success: boolean;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }>;
  onSyncSupabase?: () => Promise<{
    success: boolean;
    rmeCount?: number;
    reportCount?: number;
    needsTableSetup?: boolean;
    needsRmeTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }>;
  needsTableSetup?: boolean;
  needsRmeTableSetup?: boolean;
  isDemoSandbox?: boolean;
  currentUserName?: string;
  currentBranchId?: string;
}

const RME_AREA_MARGIN = { top: 8, right: 12, left: -16, bottom: 0 };
const RME_SMALL_AREA_MARGIN = { top: 6, right: 10, left: -18, bottom: 0 };
const RME_VERT_BAR_MARGIN = { top: 4, right: 24, left: 10, bottom: 4 };
const RME_VERT_BAR_MARGIN_SM = { top: 4, right: 20, left: 8, bottom: 4 };
const RME_AXIS_TICK = { fontSize: 10, fill: '#475569' };
const RME_Y_AXIS_CAT_TICK_SLATE = { fontSize: 10, fill: '#334155', fontWeight: 600 };
const RME_Y_AXIS_CAT_TICK_DARK = { fontSize: 10, fill: '#1e293b', fontWeight: 600 };
const RME_TOOLTIP_STYLE = { fontSize: 11, borderRadius: 12, borderColor: '#cbd5e1' };
const RME_TOOLTIP_INDIGO_STYLE = { fontSize: 11, borderRadius: 12, borderColor: '#c7d2fe' };
const RME_TOOLTIP_PURPLE_STYLE = { fontSize: 11, borderRadius: 12, borderColor: '#d8b4fe' };
const RME_LEGEND_STYLE = { fontSize: 10 };
const RME_BAR_RADIUS_TOP: [number, number, number, number] = [8, 8, 0, 0];
const RME_BAR_RADIUS_TOP_SM: [number, number, number, number] = [6, 6, 0, 0];
const RME_BAR_RADIUS_RIGHT: [number, number, number, number] = [0, 8, 8, 0];

const fmtPasienKunjungan = (value: any) => [`${value} Pasien`, 'Kunjungan'];
const fmtPasienJumlah = (value: any) => [`${value} Pasien`, 'Jumlah'];
const fmtDoctorDilayani = (value: any) => [`${value} Pasien`, 'Dilayani'];
const fmtKasusFrekuensi = (value: any) => [`${value} Kasus`, 'Frekuensi'];
const fmtKasusOnly = (value: any) => [`${value} Kasus`, 'Kasus'];
const fmtKasusJumlah = (value: any) => [`${value} Kasus`, 'Jumlah'];
const fmtTesJumlah = (value: any) => [`${value} Tes`, 'Jumlah'];
const fmtLabFrekuensi = (value: any) => [`${value}x diperiksa`, 'Frekuensi'];
const fmtPayloadDate = (l: any, payload: any) => payload?.[0]?.payload?.date || l;
const fmtPayloadFullName = (l: any, payload: any) => payload?.[0]?.payload?.fullName || l;
const fmtPayloadFullLabel = (l: any, payload: any) => payload?.[0]?.payload?.fullLabel || l;

export const RMEReportsView: React.FC<RMEReportsViewProps> = ({
  rmeRecords,
  labRecords = [],
  morbidityReports = [],
  onSaveMorbidityReport,
  onDeleteMorbidityReport,
  onSyncSupabase,
  needsTableSetup = false,
  needsRmeTableSetup = false,
  isDemoSandbox = false,
  currentUserName = 'Petugas Klinik',
  currentBranchId = 'BR-01'
}) => {
  const { pharmacyProfile, apjProfile, dpjProfile } = useFacilityProfiles();
  const isOwnerAdmin = useIsOwnerAdmin();
  const pharmacyFullAddress = formatPharmacyAddress(pharmacyProfile);

  const [reportType, setReportType] = useState<'KUNJUNGAN' | 'KASUS' | 'KUNJUNGAN_LAB'>('KUNJUNGAN');
  const [searchQuery, setSearchQuery] = useState('');
  const [startDate, setStartDate] = useState('2026-10-01');
  const [endDate, setEndDate] = useState(new Date().toISOString().split('T')[0]);
  const [minAge, setMinAge] = useState<string>('');
  const [maxAge, setMaxAge] = useState<string>('');

  // Supabase sync & archive state
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSavingArchive, setIsSavingArchive] = useState(false);
  const [syncToast, setSyncToast] = useState<{
    type: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);

  // Archive modal state
  const [showSaveArchiveModal, setShowSaveArchiveModal] = useState(false);
  const [archiveTitle, setArchiveTitle] = useState('');
  const [archiveNotes, setArchiveNotes] = useState('');
  const [confirmDeleteReport, setConfirmDeleteReport] =
    useState<MedicalMorbidityReportRecord | null>(null);

  // SQL Schema modal state
  const [showSchemaModal, setShowSchemaModal] = useState(false);
  const [copiedSchema, setCopiedSchema] = useState(false);
  const [morbidityTableInput, setMorbidityTableInput] = useState(
    () => getSupabaseConfig().morbidityReportTable || DEFAULT_MORBIDITY_REPORT_TABLE
  );

  // Filter Kunjungan (kecualikan RME yang sudah dihapus)
  const filteredKunjungan = useMemo(() => {
    const deletedRmeIds = getDeletedIdsSet('rme_records');
    return rmeRecords.filter((ex) => {
      if (!ex?.id || deletedRmeIds.has(String(ex.id).trim())) return false;
      const matchDate = (!startDate || ex.date >= startDate) && (!endDate || ex.date <= endDate);
      const min = minAge !== '' ? parseInt(minAge, 10) : null;
      const max = maxAge !== '' ? parseInt(maxAge, 10) : null;
      const matchAge = (min === null || ex.age >= min) && (max === null || ex.age <= max);

      const q = searchQuery.toLowerCase();
      const matchSearch =
        !searchQuery ||
        ex.patientName.toLowerCase().includes(q) ||
        ex.rmId.toLowerCase().includes(q) ||
        ex.soapA.toLowerCase().includes(q);
      return matchDate && matchAge && matchSearch;
    });
  }, [rmeRecords, startDate, endDate, minAge, maxAge, searchQuery]);

  // Filter Kasus (kecualikan RME yang sudah dihapus)
  const filteredKasus = useMemo(() => {
    const deletedRmeIds = getDeletedIdsSet('rme_records');
    return rmeRecords.filter((ex) => {
      if (!ex?.id || deletedRmeIds.has(String(ex.id).trim())) return false;
      const matchDate = (!startDate || ex.date >= startDate) && (!endDate || ex.date <= endDate);
      const min = minAge !== '' ? parseInt(minAge, 10) : null;
      const max = maxAge !== '' ? parseInt(maxAge, 10) : null;
      const matchAge = (min === null || ex.age >= min) && (max === null || ex.age <= max);

      const q = searchQuery.toLowerCase();
      const matchSearch =
        !searchQuery ||
        ex.soapA.toLowerCase().includes(q) ||
        ex.icdCode.toLowerCase().includes(q) ||
        (ex.icdName || '').toLowerCase().includes(q);
      return matchDate && matchAge && matchSearch;
    });
  }, [rmeRecords, startDate, endDate, minAge, maxAge, searchQuery]);

  // Filter Anak (Pediatrik 0-18 tahun, kecualikan RME yang sudah dihapus)
  const filteredAnak = useMemo(() => {
    const deletedRmeIds = getDeletedIdsSet('rme_records');
    return rmeRecords.filter((ex) => {
      if (!ex?.id || deletedRmeIds.has(String(ex.id).trim())) return false;
      const isPediatric = ex.age >= 0 && ex.age <= 18;
      const matchDate = (!startDate || ex.date >= startDate) && (!endDate || ex.date <= endDate);
      const q = searchQuery.toLowerCase();
      const matchSearch =
        !searchQuery ||
        ex.patientName.toLowerCase().includes(q) ||
        ex.rmId.toLowerCase().includes(q) ||
        ex.soapA.toLowerCase().includes(q) ||
        ex.icdCode.toLowerCase().includes(q);
      return isPediatric && matchDate && matchSearch;
    });
  }, [rmeRecords, startDate, endDate, searchQuery]);

  // Filter Kunjungan Lab (terintegrasi dengan Cek Lab & Diagnostik, kecualikan data terhapus)
  const filteredLabKunjungan = useMemo(() => {
    const deletedLabIds = getDeletedIdsSet('lab_records');
    const min = minAge !== '' ? parseInt(minAge, 10) : null;
    const max = maxAge !== '' ? parseInt(maxAge, 10) : null;
    const q = searchQuery.trim().toLowerCase();

    return (labRecords || [])
      .filter((rec) => {
        if (!rec?.id || deletedLabIds.has(String(rec.id).trim())) return false;
        const recDate = String(rec.date || '').split('T')[0];
        const matchDate = (!startDate || recDate >= startDate) && (!endDate || recDate <= endDate);
        const hasAge = typeof rec.age === 'number' && !Number.isNaN(rec.age);
        const matchAge =
          (min === null || (hasAge && rec.age! >= min)) &&
          (max === null || (hasAge && rec.age! <= max));
        const matchSearch =
          !q ||
          (rec.patientName || '').toLowerCase().includes(q) ||
          (rec.rmId || '').toLowerCase().includes(q) ||
          (rec.analystName || '').toLowerCase().includes(q) ||
          (rec.doctorName || '').toLowerCase().includes(q) ||
          (rec.clinicalDiagnosis || '').toLowerCase().includes(q) ||
          (rec.conclusion || '').toLowerCase().includes(q) ||
          (rec.items || []).some((it) => (it.parameter || '').toLowerCase().includes(q));
        return matchDate && matchAge && matchSearch;
      })
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.time || '').localeCompare(a.time || ''));
  }, [labRecords, startDate, endDate, minAge, maxAge, searchQuery]);

  // Morbidity Top Diagnoses aggregation (berdasarkan data kasus terfilter)
  const topDiagnoses: MorbidityTopDiagnosis[] = useMemo(() => {
    const counts = new Map<string, MorbidityTopDiagnosis>();
    filteredKasus.forEach((item) => {
      const code = (item.icdCode || '-').trim() || '-';
      const diag = (item.icdName || item.soapA || 'Diagnosa Belum Tercatat').trim();
      const key = `${code}::${diag.toLowerCase()}`;
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, {
          icdCode: code,
          diagnosis: diag,
          count: 1
        });
      }
    });
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);
  }, [filteredKasus]);

  // Ringkasan & Statistik Kunjungan Lab
  const labSummary = useMemo(() => {
    let totalParameters = 0;
    let totalCost = 0;
    let normalCount = 0;
    let abnormalCount = 0;
    const statusMap = new Map<string, number>();
    const paramMap = new Map<string, number>();

    filteredLabKunjungan.forEach((rec) => {
      totalCost += Number(rec.cost) || 0;
      (rec.items || []).forEach((it) => {
        totalParameters += 1;
        const st = it.status || 'Normal';
        statusMap.set(st, (statusMap.get(st) || 0) + 1);
        if (st === 'Normal') normalCount += 1;
        else abnormalCount += 1;

        const paramName = (it.parameter || 'Parameter Lain').trim();
        paramMap.set(paramName, (paramMap.get(paramName) || 0) + 1);
      });
    });

    const topParameters = Array.from(paramMap.entries())
      .map(([name, count]) => ({
        name: name.length > 26 ? `${name.slice(0, 24)}…` : name,
        fullName: name,
        count
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const statusPalette: Record<string, string> = {
      Normal: '#10b981',
      Tinggi: '#f59e0b',
      Rendah: '#3b82f6',
      Abnormal: '#8b5cf6',
      Kritis: '#ef4444'
    };
    const statusDistribution = Array.from(statusMap.entries())
      .map(([name, value]) => ({
        name,
        value,
        color: statusPalette[name] || '#64748b'
      }))
      .sort((a, b) => b.value - a.value);

    return {
      totalParameters,
      totalCost,
      normalCount,
      abnormalCount,
      topParameters,
      statusDistribution
    };
  }, [filteredLabKunjungan]);

  // =========================================================================
  // CHART DATASETS (Computed lazily per active tab for optimal performance)
  // =========================================================================
  const formatShortDate = (ymd: string) => {
    const parts = String(ymd || '').split('T')[0].split('-');
    if (parts.length === 3) return `${parts[2]}/${parts[1]}`;
    return ymd;
  };

  const kunjunganChartsData = useMemo(() => {
    if (reportType !== 'KUNJUNGAN') {
      return { dailyTrend: [], ageGroups: [], doctorBreakdown: [] };
    }
    const dailyMap = new Map<string, number>();
    const ageBuckets = [
      { label: 'Balita (0-5)', count: 0, color: '#06b6d4' },
      { label: 'Anak (6-18)', count: 0, color: '#10b981' },
      { label: 'Dewasa (19-59)', count: 0, color: '#0284c7' },
      { label: 'Lansia (60+)', count: 0, color: '#6366f1' }
    ];
    const doctorMap = new Map<string, number>();

    filteredKunjungan.forEach((ex) => {
      const d = String(ex.date || '').split('T')[0];
      if (d) dailyMap.set(d, (dailyMap.get(d) || 0) + 1);

      const age = Number(ex.age) || 0;
      if (age <= 5) ageBuckets[0].count += 1;
      else if (age <= 18) ageBuckets[1].count += 1;
      else if (age <= 59) ageBuckets[2].count += 1;
      else ageBuckets[3].count += 1;

      const doc = (ex.doctorName || dpjProfile.name || 'Dokter Klinik').trim();
      doctorMap.set(doc, (doctorMap.get(doc) || 0) + 1);
    });

    const dailyTrend = Array.from(dailyMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, total]) => ({ date, label: formatShortDate(date), kunjungan: total }));

    const doctorBreakdown = Array.from(doctorMap.entries())
      .map(([name, kunjungan]) => ({
        name: name.length > 24 ? `${name.slice(0, 22)}…` : name,
        fullName: name,
        kunjungan
      }))
      .sort((a, b) => b.kunjungan - a.kunjungan)
      .slice(0, 6);

    return { dailyTrend, ageGroups: ageBuckets, doctorBreakdown };
  }, [reportType, filteredKunjungan, dpjProfile.name]);

  const kasusChartsData = useMemo(() => {
    if (reportType !== 'KASUS') {
      return { topDiagChart: [], dailyTrend: [], ageDistribution: [] };
    }
    const topDiagChart = topDiagnoses.map((td) => {
      const shortDiag =
        td.diagnosis.length > 24 ? `${td.diagnosis.slice(0, 22)}…` : td.diagnosis;
      return {
        label: td.icdCode && td.icdCode !== '-' ? `${td.icdCode} · ${shortDiag}` : shortDiag,
        fullLabel: `${td.icdCode} - ${td.diagnosis}`,
        kasus: td.count
      };
    });

    const dailyMap = new Map<string, number>();
    const ageBuckets = [
      { name: 'Balita (0-5 th)', value: 0, color: '#06b6d4' },
      { name: 'Anak/Remaja (6-18 th)', value: 0, color: '#10b981' },
      { name: 'Dewasa (19-59 th)', value: 0, color: '#6366f1' },
      { name: 'Lansia (60+ th)', value: 0, color: '#f59e0b' }
    ];

    filteredKasus.forEach((ex) => {
      const d = String(ex.date || '').split('T')[0];
      if (d) dailyMap.set(d, (dailyMap.get(d) || 0) + 1);
      const age = Number(ex.age) || 0;
      if (age <= 5) ageBuckets[0].value += 1;
      else if (age <= 18) ageBuckets[1].value += 1;
      else if (age <= 59) ageBuckets[2].value += 1;
      else ageBuckets[3].value += 1;
    });

    const dailyTrend = Array.from(dailyMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, kasus]) => ({ date, label: formatShortDate(date), kasus }));

    const ageDistribution = ageBuckets.filter((b) => b.value > 0);
    return { topDiagChart, dailyTrend, ageDistribution };
  }, [reportType, topDiagnoses, filteredKasus]);

  const labChartsData = useMemo(() => {
    if (reportType !== 'KUNJUNGAN_LAB') {
      return { dailyTrend: [] };
    }
    const dailyMap = new Map<string, { kunjungan: number; parameter: number }>();
    filteredLabKunjungan.forEach((rec) => {
      const d = String(rec.date || '').split('T')[0];
      if (!d) return;
      const prev = dailyMap.get(d) || { kunjungan: 0, parameter: 0 };
      prev.kunjungan += 1;
      prev.parameter += Array.isArray(rec.items) ? rec.items.length : 0;
      dailyMap.set(d, prev);
    });
    const dailyTrend = Array.from(dailyMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, v]) => ({
        date,
        label: formatShortDate(date),
        kunjungan: v.kunjungan,
        parameter: v.parameter
      }));
    return { dailyTrend };
  }, [reportType, filteredLabKunjungan]);

  const handleRunSupabaseSync = async () => {
    if (!onSyncSupabase) return;
    setIsSyncing(true);
    setSyncToast(null);
    try {
      const res = await onSyncSupabase();
      if (res.isDemo) {
        setSyncToast({
          type: 'warning',
          message: 'Mode Demo / Sandbox aktif. Sinkronisasi Supabase produksi dinonaktifkan otomatis.'
        });
      } else if (res.success) {
        setSyncToast({
          type: 'success',
          message: `Sinkronisasi 2-arah berhasil! ${res.rmeCount ?? rmeRecords.length} e-RME & ${res.reportCount ?? morbidityReports.length} arsip laporan morbiditas tersinkron dengan Supabase.`
        });
      } else if (res.needsTableSetup || res.needsRmeTableSetup) {
        setSyncToast({
          type: 'warning',
          message: `Tabel Supabase (${res.needsTableSetup ? morbidityTableInput : ''}${res.needsTableSetup && res.needsRmeTableSetup ? ' & ' : ''}${res.needsRmeTableSetup ? 'medical_records' : ''}) belum dibuat. Salin skrip pada modal Skema SQL.`
        });
        setShowSchemaModal(true);
      } else {
        setSyncToast({
          type: 'error',
          message: res.error || 'Gagal menyinkronkan data laporan medis & morbiditas ke Supabase.'
        });
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleOpenSaveArchive = () => {
    const labelType =
      reportType === 'KUNJUNGAN'
        ? 'Rekap Kunjungan'
        : reportType === 'KASUS'
        ? 'Distribusi Morbiditas ICD-10'
        : 'Kunjungan Lab & Diagnostik';
    setArchiveTitle(`Laporan ${labelType} (${startDate || 'Awal'} s.d. ${endDate || 'Sekarang'})`);
    setArchiveNotes('');
    setShowSaveArchiveModal(true);
  };

  const handleConfirmSaveArchive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveMorbidityReport) return;

    setIsSavingArchive(true);
    setSyncToast(null);

    const activeRecords = reportType === 'KUNJUNGAN' ? filteredKunjungan : filteredKasus;
    const nowIso = new Date().toISOString();
    const newReport: MedicalMorbidityReportRecord = {
      id: `LPM-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`,
      title:
        archiveTitle.trim() ||
        `Laporan ${
          reportType === 'KUNJUNGAN'
            ? 'Kunjungan'
            : reportType === 'KASUS'
            ? 'Morbiditas'
            : 'Kunjungan Lab'
        } (${startDate} s.d. ${endDate})`,
      reportType,
      startDate,
      endDate,
      minAge: minAge !== '' ? parseInt(minAge, 10) : null,
      maxAge: maxAge !== '' ? parseInt(maxAge, 10) : null,
      searchQuery: searchQuery.trim(),
      totalVisits: reportType === 'KUNJUNGAN_LAB' ? filteredLabKunjungan.length : filteredKunjungan.length,
      totalCases: reportType === 'KUNJUNGAN_LAB' ? labSummary.totalParameters : filteredKasus.length,
      totalLabVisits: filteredLabKunjungan.length,
      pediatricCount: filteredAnak.length,
      topDiagnoses:
        reportType === 'KUNJUNGAN_LAB'
          ? labSummary.topParameters.slice(0, 5).map((p) => ({
              icdCode: 'LAB',
              diagnosis: p.fullName,
              count: p.count
            }))
          : topDiagnoses,
      notes: archiveNotes.trim(),
      createdBy: currentUserName,
      dpjName: dpjProfile.name,
      apjName: apjProfile.name,
      branchId: currentBranchId,
      createdAt: nowIso,
      updatedAt: nowIso,
      recordsSnapshot:
        reportType === 'KUNJUNGAN_LAB'
          ? (filteredLabKunjungan.slice(0, 250) as unknown as RMERecord[])
          : activeRecords.slice(0, 250),
      labRecordsSnapshot:
        reportType === 'KUNJUNGAN_LAB' ? filteredLabKunjungan.slice(0, 250) : undefined
    };

    try {
      const res = await onSaveMorbidityReport(newReport);
      setShowSaveArchiveModal(false);
      if (res.isDemo) {
        setSyncToast({
          type: 'success',
          message: `Arsip "${newReport.title}" tersimpan di penyimpanan lokal Demo Sandbox.`
        });
      } else if (res.success) {
        setSyncToast({
          type: 'success',
          message: `Arsip "${newReport.title}" berhasil disimpan ke lokal & tabel Supabase (${morbidityTableInput}).`
        });
      } else if (res.needsTableSetup) {
        setSyncToast({
          type: 'warning',
          message: `Arsip tersimpan lokal, namun tabel "${morbidityTableInput}" belum ada di Supabase. Buka Skema SQL untuk membuatnya.`
        });
      } else {
        setSyncToast({
          type: 'error',
          message: res.error || 'Arsip tersimpan lokal, namun gagal sinkron ke Supabase.'
        });
      }
    } finally {
      setIsSavingArchive(false);
    }
  };

  const handleConfirmDeleteArchive = async () => {
    if (!confirmDeleteReport || !onDeleteMorbidityReport) return;
    const target = confirmDeleteReport;
    setConfirmDeleteReport(null);
    const res = await onDeleteMorbidityReport(target.id);
    if (res.isDemo || res.success) {
      setSyncToast({
        type: 'success',
        message: `Arsip "${target.title}" berhasil dihapus.`
      });
    } else if (res.error) {
      setSyncToast({
        type: 'warning',
        message: `Arsip dihapus dari tampilan lokal (${res.error}).`
      });
    }
  };

  const handleApplyArchivedFilter = (rep: MedicalMorbidityReportRecord) => {
    setReportType(rep.reportType);
    if (rep.startDate) setStartDate(rep.startDate);
    if (rep.endDate) setEndDate(rep.endDate);
    setMinAge(rep.minAge !== null && rep.minAge !== undefined ? String(rep.minAge) : '');
    setMaxAge(rep.maxAge !== null && rep.maxAge !== undefined ? String(rep.maxAge) : '');
    setSearchQuery(rep.searchQuery || '');
    setSyncToast({
      type: 'success',
      message: `Filter dari arsip "${rep.title}" diterapkan.`
    });
  };

  const handlePrintArchive = (rep: MedicalMorbidityReportRecord) => {
    const isLab = rep.reportType === 'KUNJUNGAN_LAB';
    const records =
      !isLab && rep.recordsSnapshot && rep.recordsSnapshot.length > 0
        ? rep.recordsSnapshot
        : rmeRecords.filter(
            (ex) => (!rep.startDate || ex.date >= rep.startDate) && (!rep.endDate || ex.date <= rep.endDate)
          );
    const labSnap =
      isLab && rep.labRecordsSnapshot && rep.labRecordsSnapshot.length > 0
        ? rep.labRecordsSnapshot
        : (labRecords || []).filter((rec) => {
            const d = String(rec.date || '').split('T')[0];
            return (!rep.startDate || d >= rep.startDate) && (!rep.endDate || d <= rep.endDate);
          });
    try {
      demoSetItem(
        'latisha_active_print_morbiditas',
        JSON.stringify({
          reportType: rep.reportType,
          startDate: rep.startDate,
          endDate: rep.endDate,
          kunjungan: records,
          kasus: records,
          kunjunganLab: labSnap,
          anak: records.filter((ex) => ex.age >= 0 && ex.age <= 18)
        })
      );
    } catch {}
    openPrintWindow('laporan-morbiditas', {
      reportType: rep.reportType,
      startDate: rep.startDate,
      endDate: rep.endDate
    });
  };

  const handleSaveTableName = (e: React.FormEvent) => {
    e.preventDefault();
    if (isDemoSandbox) return;
    const cleaned = morbidityTableInput.trim() || DEFAULT_MORBIDITY_REPORT_TABLE;
    setMorbidityTableInput(cleaned);
    setSupabaseConfig({ morbidityReportTable: cleaned });
    handleRunSupabaseSync();
  };

  const combinedSqlSchema = `${SUPABASE_MORBIDITY_REPORT_SQL_SCHEMA}\n\n${SUPABASE_RME_SQL_SCHEMA}`;

  const handleCopySchema = () => {
    navigator.clipboard
      ?.writeText(combinedSqlSchema)
      .then(() => {
        setCopiedSchema(true);
        setTimeout(() => setCopiedSchema(false), 2500);
      })
      .catch(() => {});
  };

  const anyNeedsTableSetup = needsTableSetup || needsRmeTableSetup;

  return (
    <div className="space-y-4">
      {/* Top Header, Status Badge, Tabs & Supabase Controls */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-extrabold text-sm sm:text-base text-slate-900 flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-amber-500 shrink-0" />
                Laporan Medis
              </h3>
              {isDemoSandbox ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-bold">
                  <Database className="w-3 h-3" />
                  Mode Demo Sandbox
                </span>
              ) : anyNeedsTableSetup ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[10px] font-bold">
                  <AlertCircle className="w-3 h-3" />
                  Tabel Supabase Perlu Setup
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                  <CheckCircle2 className="w-3 h-3" />
                  Supabase Live: medical_records &amp; {morbidityTableInput}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Rekapitulasi kunjungan pasien, distribusi kasus &amp; morbiditas ICD-10, kunjungan lab &amp; diagnostik, serta grafik analitik terintegrasi Supabase.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onSaveMorbidityReport && (
              <button
                type="button"
                onClick={handleOpenSaveArchive}
                className="px-3 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Simpan Arsip</span>
              </button>
            )}

            {onSyncSupabase && (
              <button
                type="button"
                onClick={handleRunSupabaseSync}
                disabled={isSyncing}
                className="px-3 py-2 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white shadow-xs transition flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>{isSyncing ? 'Menyinkronkan...' : 'Sinkronkan Supabase'}</span>
              </button>
            )}

            {isOwnerAdmin && (
              <button
                type="button"
                onClick={() => setShowSchemaModal(true)}
                className="px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 transition flex items-center gap-1.5 cursor-pointer"
              >
                <Code className="w-3.5 h-3.5" />
                <span>Skema SQL</span>
              </button>
            )}
          </div>
        </div>

        {/* Mode Switcher Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setReportType('KUNJUNGAN')}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer ${
                reportType === 'KUNJUNGAN'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>1. Rekap Kunjungan</span>
            </button>

            <button
              type="button"
              onClick={() => setReportType('KASUS')}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer ${
                reportType === 'KASUS'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              <span>2. Kasus &amp; Morbiditas ICD-10</span>
            </button>

            <button
              type="button"
              onClick={() => setReportType('KUNJUNGAN_LAB')}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer ${
                reportType === 'KUNJUNGAN_LAB'
                  ? 'bg-purple-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <FlaskConical className="w-3.5 h-3.5" />
              <span>3. Kunjungan Lab</span>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono ${
                  reportType === 'KUNJUNGAN_LAB'
                    ? 'bg-purple-700 text-white'
                    : 'bg-white text-purple-700'
                }`}
              >
                {filteredLabKunjungan.length}
              </span>
            </button>
          </div>

          <div className="text-[11px] font-semibold text-slate-500">
            e-RME: <strong className="text-slate-900">{rmeRecords.length}</strong> · Cek Lab:{' '}
            <strong className="text-purple-700">{labRecords.length}</strong> catatan
          </div>
        </div>
      </div>

      {/* Warning banner when Supabase table needs creation (APJ / Owner Only) */}
      {isOwnerAdmin && anyNeedsTableSetup && !isDemoSandbox && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Tabel Supabase Laporan Medis &amp; Morbiditas belum aktif:</p>
              <p className="text-[11px] text-amber-800 mt-0.5">
                {needsTableSetup && `• Tabel arsip "${morbidityTableInput}" belum ditemukan. `}
                {needsRmeTableSetup && '• Tabel sumber "medical_records" belum ditemukan. '}
                Jalankan skrip SQL di Dashboard Supabase agar data tersinkronisasi 2-arah tanpa error 404.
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

      {/* Non-blocking Toast Banner */}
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

      {/* Date Range & Search Controls */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end text-xs">
        <div className="sm:col-span-2 lg:col-span-4">
          <label className="block font-bold text-slate-700 mb-1">Pencarian Otomatis</label>
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder={
                reportType === 'KASUS'
                  ? 'Ketik nama penyakit atau kode ICD-10...'
                  : reportType === 'KUNJUNGAN_LAB'
                  ? 'Ketik nama pasien, no RM, parameter lab, analis...'
                  : 'Ketik nama pasien atau no RM...'
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 border rounded-xl font-semibold bg-slate-50 focus:bg-white outline-none"
            />
          </div>
        </div>

        <div className="lg:col-span-1">
          <label className="block font-bold text-slate-700 mb-1">Min Umur</label>
          <input
            type="number"
            placeholder="Min"
            value={minAge}
            onChange={(e) => setMinAge(e.target.value)}
            className="w-full p-2 border rounded-xl font-mono font-bold bg-slate-50"
          />
        </div>

        <div className="lg:col-span-1">
          <label className="block font-bold text-slate-700 mb-1">Max Umur</label>
          <input
            type="number"
            placeholder="Max"
            value={maxAge}
            onChange={(e) => setMaxAge(e.target.value)}
            className="w-full p-2 border rounded-xl font-mono font-bold bg-slate-50"
          />
        </div>

        <div className="lg:col-span-2">
          <label className="block font-bold text-slate-700 mb-1">Dari Tanggal</label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="w-full p-2 border rounded-xl font-bold bg-slate-50"
          />
        </div>

        <div className="lg:col-span-2">
          <label className="block font-bold text-slate-700 mb-1">Sampai Tanggal</label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="w-full p-2 border rounded-xl font-bold bg-slate-50"
          />
        </div>

        <div className="sm:col-span-2 lg:col-span-2">
          <button
            type="button"
            onClick={() => {
              try {
                demoSetItem(
                  'latisha_active_print_morbiditas',
                  JSON.stringify({
                    reportType,
                    startDate,
                    endDate,
                    kunjungan: filteredKunjungan,
                    kasus: filteredKasus,
                    kunjunganLab: filteredLabKunjungan,
                    anak: filteredAnak
                  })
                );
              } catch {}
              openPrintWindow('laporan-morbiditas', {
                reportType,
                startDate,
                endDate
              });
            }}
            className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white rounded-xl font-bold transition shadow-sm flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>Cetak Laporan</span>
          </button>
        </div>
      </div>

      {/* Ringkasan KPI Laporan Medis */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Kunjungan Pasien</span>
            <Users className="w-4 h-4 text-sky-600" />
          </div>
          <p className="text-xl font-black text-slate-900 mt-1">
            {filteredKunjungan.length} <span className="text-xs font-semibold text-slate-500">Pasien</span>
          </p>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Kasus ICD-10</span>
            <Activity className="w-4 h-4 text-indigo-600" />
          </div>
          <p className="text-xl font-black text-slate-900 mt-1">
            {filteredKasus.length} <span className="text-xs font-semibold text-slate-500">Kasus</span>
          </p>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-purple-200 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-purple-700">
            <span>Kunjungan Lab</span>
            <FlaskConical className="w-4 h-4 text-purple-600" />
          </div>
          <p className="text-xl font-black text-purple-900 mt-1">
            {filteredLabKunjungan.length} <span className="text-xs font-semibold text-purple-600">Pasien</span>
          </p>
          <p className="text-[10px] font-semibold text-slate-500 mt-0.5">
            {labSummary.totalParameters} Parameter Tes
          </p>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Pasien Anak (0-18 Th)</span>
            <Baby className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-xl font-black text-slate-900 mt-1">
            {filteredAnak.length} <span className="text-xs font-semibold text-slate-500">Anak</span>
          </p>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>{reportType === 'KUNJUNGAN_LAB' ? 'Tes Lab Terbanyak' : 'Diagnosa Terbanyak'}</span>
            <TrendingUp className="w-4 h-4 text-amber-600" />
          </div>
          {reportType === 'KUNJUNGAN_LAB' ? (
            <>
              <p
                className="text-xs font-black text-slate-900 mt-1.5 truncate"
                title={labSummary.topParameters[0]?.fullName}
              >
                {labSummary.topParameters[0]?.fullName || 'Belum ada data'}
              </p>
              {labSummary.topParameters[0] && (
                <p className="text-[10px] font-bold text-purple-700 mt-0.5">
                  {labSummary.topParameters[0].count}x diperiksa
                </p>
              )}
            </>
          ) : (
            <>
              <p className="text-xs font-black text-slate-900 mt-1.5 truncate" title={topDiagnoses[0]?.diagnosis}>
                {topDiagnoses[0] ? `${topDiagnoses[0].icdCode} · ${topDiagnoses[0].diagnosis}` : 'Belum ada data'}
              </p>
              {topDiagnoses[0] && (
                <p className="text-[10px] font-bold text-amber-700 mt-0.5">{topDiagnoses[0].count} kasus</p>
              )}
            </>
          )}
        </div>
      </div>

      {/* Printable Report Output */}
      <div
        id="printable-section"
        className="bg-white p-4 sm:p-8 rounded-3xl border border-slate-200 shadow-sm space-y-6 text-slate-900"
      >
        {/* Kop Surat Terintegrasi Profil Apotek, APJ, dan DPJ */}
        <div className="border-b-2 border-slate-900 pb-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 sm:gap-4">
            {pharmacyProfile.logoUrl ? (
              <div className="w-16 h-16 shrink-0 flex items-center justify-center">
                <img
                  src={pharmacyProfile.logoUrl}
                  alt="Logo Faskes"
                  className="w-16 h-16 object-contain"
                />
              </div>
            ) : (
              <div className="hidden sm:block w-16 shrink-0" />
            )}
            <div className="flex-1 text-center">
              <h2 className="font-black text-sm sm:text-base text-slate-900 uppercase tracking-wider">
                {pharmacyProfile.name}
              </h2>
              <p className="text-[11px] text-slate-700 font-medium mt-0.5">
                {pharmacyFullAddress} · Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
              </p>
              <p className="text-[10px] text-slate-600 font-mono mt-0.5 flex flex-wrap justify-center gap-x-2">
                {pharmacyProfile.sia && <span>SIA: <strong>{pharmacyProfile.sia}</strong></span>}
                {pharmacyProfile.nib && <span>· NIB: <strong>{pharmacyProfile.nib}</strong></span>}
                {pharmacyProfile.npwp && <span>· NPWP: <strong>{pharmacyProfile.npwp}</strong></span>}
              </p>
            </div>
            <div className="hidden sm:block w-16 shrink-0" />
          </div>
          <div className="text-center">
            <div className="mt-3 inline-block px-4 py-1 bg-sky-100 text-sky-900 rounded-md font-black text-xs uppercase">
              {reportType === 'KUNJUNGAN' && 'LAPORAN MEDIS — REKAPITULASI KUNJUNGAN PASIEN'}
              {reportType === 'KASUS' && 'LAPORAN MEDIS — DISTRIBUSI KASUS & MORBIDITAS PENYAKIT (ICD-10)'}
              {reportType === 'KUNJUNGAN_LAB' && 'LAPORAN MEDIS — REKAPITULASI KUNJUNGAN LAB & DIAGNOSTIK'}
            </div>
            <p className="text-[10px] text-slate-500 font-bold mt-1">
              Periode: {startDate || '-'} s.d. {endDate || '-'}
            </p>
          </div>
        </div>

        {/* Kartu Profil DPJ (Dokter Penanggung Jawab) untuk Dokumen Laporan Medis */}
        <div className="p-3.5 bg-emerald-50/70 rounded-2xl border border-emerald-200 flex flex-wrap justify-between items-center gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <div className="p-2 bg-emerald-600 text-white rounded-xl shrink-0">
              <Stethoscope className="w-4 h-4" />
            </div>
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-emerald-800 block">
                Dokter Penanggung Jawab (DPJ) Layanan Medis
              </span>
              <div className="font-black text-slate-900 text-xs mt-0.5">
                {dpjProfile.name}{' '}
                <span className="font-semibold text-emerald-800">({dpjProfile.specialization})</span>
              </div>
              <div className="font-mono text-[10px] text-slate-700 mt-0.5">
                SIP: <strong>{dpjProfile.sip}</strong> · {dpjProfile.idi} · Telp: {dpjProfile.phone}
              </div>
            </div>
          </div>
        </div>

        {/* Ranking 10 Besar Penyakit / Morbiditas (ditampilkan otomatis di tab Kasus atau saat ada data) */}
        {topDiagnoses.length > 0 && reportType === 'KASUS' && (
          <div className="p-3.5 rounded-2xl border border-indigo-200 bg-indigo-50/40 space-y-2">
            <h4 className="text-xs font-black text-indigo-950 flex items-center gap-1.5 uppercase tracking-wide">
              <TrendingUp className="w-3.5 h-3.5 text-indigo-600" />
              Pola Morbiditas Teratas ({topDiagnoses.length} Diagnosa Dominan)
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              {topDiagnoses.slice(0, 5).map((td, index) => (
                <div
                  key={`${td.icdCode}-${index}`}
                  className="bg-white p-2.5 rounded-xl border border-indigo-100 text-xs"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono font-black text-indigo-700 text-[11px]">
                      #{index + 1} · {td.icdCode}
                    </span>
                    <span className="font-black text-slate-900 text-[11px]">{td.count}x</span>
                  </div>
                  <p className="text-[11px] font-semibold text-slate-700 mt-1 line-clamp-2">
                    {td.diagnosis}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab 1: Kunjungan */}
        {reportType === 'KUNJUNGAN' && (
          <div className="space-y-5">
            {/* Grafik Analitik Kunjungan Pasien */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/60 space-y-2">
                <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5 uppercase tracking-wide">
                  <BarChart3 className="w-3.5 h-3.5 text-sky-600" />
                  Tren Kunjungan Pasien Harian
                </h4>
                {kunjunganChartsData.dailyTrend.length === 0 ? (
                  <div className="h-[220px] flex items-center justify-center text-xs text-slate-400 italic">
                    Belum ada data kunjungan untuk ditampilkan pada grafik.
                  </div>
                ) : (
                  <div className="w-full h-[220px]">
                    <ResponsiveContainer width="100%" height={220} minWidth={0} debounce={80}>
                      <AreaChart data={kunjunganChartsData.dailyTrend} margin={RME_AREA_MARGIN}>
                        <defs>
                          <linearGradient id="kunjunganAreaFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#0284c7" stopOpacity={0.35} />
                            <stop offset="95%" stopColor="#0284c7" stopOpacity={0.03} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="label" tick={RME_AXIS_TICK} />
                        <YAxis allowDecimals={false} tick={RME_AXIS_TICK} />
                        <Tooltip
                          contentStyle={RME_TOOLTIP_STYLE}
                          formatter={fmtPasienKunjungan}
                          labelFormatter={fmtPayloadDate}
                          isAnimationActive={false}
                        />
                        <Area
                          type="monotone"
                          dataKey="kunjungan"
                          stroke="#0284c7"
                          strokeWidth={2.5}
                          fill="url(#kunjunganAreaFill)"
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/60 space-y-2">
                <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5 uppercase tracking-wide">
                  <Users className="w-3.5 h-3.5 text-emerald-600" />
                  Distribusi Kelompok Usia Pasien
                </h4>
                {filteredKunjungan.length === 0 ? (
                  <div className="h-[220px] flex items-center justify-center text-xs text-slate-400 italic">
                    Belum ada data kelompok usia pasien.
                  </div>
                ) : (
                  <div className="w-full h-[220px]">
                    <ResponsiveContainer width="100%" height={220} minWidth={0} debounce={80}>
                      <BarChart data={kunjunganChartsData.ageGroups} margin={RME_AREA_MARGIN}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="label" tick={RME_AXIS_TICK} />
                        <YAxis allowDecimals={false} tick={RME_AXIS_TICK} />
                        <Tooltip
                          contentStyle={RME_TOOLTIP_STYLE}
                          formatter={fmtPasienJumlah}
                          isAnimationActive={false}
                        />
                        <Bar dataKey="count" radius={RME_BAR_RADIUS_TOP} isAnimationActive={false}>
                          {kunjunganChartsData.ageGroups.map((entry, idx) => (
                            <Cell key={`age-cell-${idx}`} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </div>

            {kunjunganChartsData.doctorBreakdown.length > 0 && (
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/60 space-y-2">
                <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5 uppercase tracking-wide">
                  <Stethoscope className="w-3.5 h-3.5 text-indigo-600" />
                  Sebaran Kunjungan per Dokter/Petugas Pemeriksa
                </h4>
                <div className="w-full" style={{ height: Math.max(150, kunjunganChartsData.doctorBreakdown.length * 36 + 32) }}>
                  <ResponsiveContainer width="100%" height={Math.max(150, kunjunganChartsData.doctorBreakdown.length * 36 + 32)} minWidth={0} debounce={80}>
                    <BarChart
                      layout="vertical"
                      data={kunjunganChartsData.doctorBreakdown}
                      margin={RME_VERT_BAR_MARGIN}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis type="number" allowDecimals={false} tick={RME_AXIS_TICK} />
                      <YAxis type="category" dataKey="name" width={150} tick={RME_Y_AXIS_CAT_TICK_SLATE} />
                      <Tooltip
                        contentStyle={RME_TOOLTIP_STYLE}
                        formatter={fmtDoctorDilayani}
                        labelFormatter={fmtPayloadFullName}
                        isAnimationActive={false}
                      />
                      <Bar dataKey="kunjungan" fill="#4f46e5" radius={RME_BAR_RADIUS_RIGHT} barSize={20} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            <div className="overflow-x-auto w-full custom-scrollbar">
              <table className="w-full min-w-[680px] text-left text-xs border border-collapse">
                <thead>
                  <tr className="bg-slate-100 font-bold border">
                    <th className="p-2 border text-center w-10">No</th>
                    <th className="p-2 border w-24">Tanggal</th>
                    <th className="p-2 border w-24">No. RM</th>
                    <th className="p-2 border">Nama Pasien</th>
                    <th className="p-2 border text-center w-16">Umur</th>
                    <th className="p-2 border">Diagnosa Utama</th>
                    <th className="p-2 border w-36">Dokter/Petugas Pemeriksa</th>
                  </tr>
                </thead>
                <tbody className="divide-y font-medium text-slate-700">
                  {filteredKunjungan.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-slate-400 italic">
                        Tidak ada data kunjungan pada periode ini.
                      </td>
                    </tr>
                  ) : (
                    filteredKunjungan.map((item, idx) => (
                      <tr key={item.id} className="border-b">
                        <td className="p-2 border text-center">{idx + 1}</td>
                        <td className="p-2 border font-mono">{item.date}</td>
                        <td className="p-2 border font-mono font-bold text-sky-700">{item.rmId}</td>
                        <td className="p-2 border font-bold text-slate-900">{item.patientName}</td>
                        <td className="p-2 border text-center">{item.age} thn</td>
                        <td className="p-2 border font-semibold">{item.soapA}</td>
                        <td className="p-2 border">{item.doctorName || dpjProfile.name}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="text-right text-xs font-bold text-slate-700 pt-2">
              Total Pasien Terlayani:{' '}
              <span className="text-sky-700 font-black">{filteredKunjungan.length} Orang</span>
            </div>
          </div>
        )}

        {/* Tab 2: Kasus & Morbiditas ICD-10 */}
        {reportType === 'KASUS' && (
          <div className="space-y-5">
            {/* Grafik Analitik Morbiditas ICD-10 */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 p-4 rounded-2xl border border-indigo-200/80 bg-indigo-50/30 space-y-2">
                <h4 className="text-xs font-black text-indigo-950 flex items-center gap-1.5 uppercase tracking-wide">
                  <BarChart3 className="w-3.5 h-3.5 text-indigo-600" />
                  Grafik Top 10 Penyakit / Diagnosa ICD-10
                </h4>
                {kasusChartsData.topDiagChart.length === 0 ? (
                  <div className="h-[260px] flex items-center justify-center text-xs text-slate-400 italic">
                    Belum ada data diagnosa ICD-10 pada periode ini.
                  </div>
                ) : (
                  <div className="w-full" style={{ height: Math.max(240, kasusChartsData.topDiagChart.length * 32 + 30) }}>
                    <ResponsiveContainer width="100%" height={Math.max(240, kasusChartsData.topDiagChart.length * 32 + 30)} minWidth={0} debounce={80}>
                      <BarChart
                        layout="vertical"
                        data={kasusChartsData.topDiagChart}
                        margin={RME_VERT_BAR_MARGIN_SM}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis type="number" allowDecimals={false} tick={RME_AXIS_TICK} />
                        <YAxis type="category" dataKey="label" width={165} tick={RME_Y_AXIS_CAT_TICK_DARK} />
                        <Tooltip
                          contentStyle={RME_TOOLTIP_INDIGO_STYLE}
                          formatter={fmtKasusFrekuensi}
                          labelFormatter={fmtPayloadFullLabel}
                          isAnimationActive={false}
                        />
                        <Bar dataKey="kasus" fill="#4f46e5" radius={RME_BAR_RADIUS_RIGHT} barSize={18} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 space-y-4">
                <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/60 space-y-2">
                  <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5 uppercase tracking-wide">
                    <Activity className="w-3.5 h-3.5 text-sky-600" />
                    Tren Kasus Morbiditas Harian
                  </h4>
                  {kasusChartsData.dailyTrend.length === 0 ? (
                    <div className="h-[150px] flex items-center justify-center text-xs text-slate-400 italic">
                      Belum ada data tren harian.
                    </div>
                  ) : (
                    <div className="w-full h-[150px]">
                      <ResponsiveContainer width="100%" height={150} minWidth={0} debounce={80}>
                        <AreaChart data={kasusChartsData.dailyTrend} margin={RME_SMALL_AREA_MARGIN}>
                          <defs>
                            <linearGradient id="kasusAreaFill" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#6366f1" stopOpacity={0.35} />
                              <stop offset="95%" stopColor="#6366f1" stopOpacity={0.03} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                          <XAxis dataKey="label" tick={RME_AXIS_TICK} />
                          <YAxis allowDecimals={false} tick={RME_AXIS_TICK} />
                          <Tooltip
                            contentStyle={RME_TOOLTIP_STYLE}
                            formatter={fmtKasusOnly}
                            labelFormatter={fmtPayloadDate}
                            isAnimationActive={false}
                          />
                          <Area
                            type="monotone"
                            dataKey="kasus"
                            stroke="#4f46e5"
                            strokeWidth={2}
                            fill="url(#kasusAreaFill)"
                            isAnimationActive={false}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>

                <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/60 space-y-2">
                  <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5 uppercase tracking-wide">
                    <Baby className="w-3.5 h-3.5 text-emerald-600" />
                    Proporsi Usia Kasus Penyakit
                  </h4>
                  {kasusChartsData.ageDistribution.length === 0 ? (
                    <div className="h-[165px] flex items-center justify-center text-xs text-slate-400 italic">
                      Belum ada data proporsi usia.
                    </div>
                  ) : (
                    <div className="w-full h-[165px]">
                      <ResponsiveContainer width="100%" height={165} minWidth={0} debounce={80}>
                        <PieChart>
                          <Pie
                            data={kasusChartsData.ageDistribution}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={36}
                            outerRadius={58}
                            paddingAngle={3}
                            isAnimationActive={false}
                          >
                            {kasusChartsData.ageDistribution.map((entry, idx) => (
                              <Cell key={`kasus-age-${idx}`} fill={entry.color} />
                            ))}
                          </Pie>
                          <Tooltip
                            contentStyle={RME_TOOLTIP_STYLE}
                            formatter={fmtKasusJumlah}
                            isAnimationActive={false}
                          />
                          <Legend wrapperStyle={RME_LEGEND_STYLE} />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto w-full custom-scrollbar">
              <table className="w-full min-w-[700px] text-left text-xs border border-collapse">
                <thead>
                  <tr className="bg-slate-100 font-bold border">
                    <th className="p-2 border text-center w-10">No</th>
                    <th className="p-2 border w-24 text-center">Kode ICD-10</th>
                    <th className="p-2 border">Deskripsi Diagnosis Penyakit</th>
                    <th className="p-2 border w-24 text-center">Tanggal</th>
                    <th className="p-2 border">Pasien</th>
                    <th className="p-2 border">Terapi yang Diberikan</th>
                  </tr>
                </thead>
                <tbody className="divide-y font-medium text-slate-700">
                  {filteredKasus.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-slate-400 italic">
                        Tidak ditemukan kasus penyakit sesuai kriteria filter.
                      </td>
                    </tr>
                  ) : (
                    filteredKasus.map((item, idx) => (
                      <tr key={item.id} className="border-b">
                        <td className="p-2 border text-center">{idx + 1}</td>
                        <td className="p-2 border text-center font-mono font-black text-indigo-700">
                          {item.icdCode || '-'}
                        </td>
                        <td className="p-2 border font-bold">{item.soapA}</td>
                        <td className="p-2 border text-center font-mono">{item.date}</td>
                        <td className="p-2 border">
                          {item.patientName} ({item.rmId})
                        </td>
                        <td className="p-2 border text-[11px]">
                          {item.prescription?.map((p) => `${p.name} (${p.qty})`).join(', ') || '-'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="text-right text-xs font-bold text-slate-700 pt-2">
              Total Kasus: <span className="text-sky-700 font-black">{filteredKasus.length} Kasus</span>
            </div>
          </div>
        )}

        {/* Tab 3: Kunjungan Lab (Terintegrasi Cek Lab & Diagnostik) */}
        {reportType === 'KUNJUNGAN_LAB' && (
          <div className="space-y-5">
            {/* Ringkasan Cepat Kunjungan Lab */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-2xl bg-purple-50/70 border border-purple-200">
                <span className="text-[10px] font-bold uppercase text-purple-700 block">
                  Total Kunjungan Lab
                </span>
                <span className="text-base font-black font-mono text-purple-950 mt-0.5 block">
                  {filteredLabKunjungan.length} Pasien
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                <span className="text-[10px] font-bold uppercase text-slate-500 block">
                  Total Parameter Diperiksa
                </span>
                <span className="text-base font-black font-mono text-slate-900 mt-0.5 block">
                  {labSummary.totalParameters} Tes
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200">
                <span className="text-[10px] font-bold uppercase text-emerald-700 block">
                  Hasil Normal vs Perlu Perhatian
                </span>
                <span className="text-sm font-black font-mono text-emerald-800 mt-0.5 block">
                  {labSummary.normalCount} Normal{' '}
                  <span className="text-rose-600">/ {labSummary.abnormalCount} Non-Normal</span>
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-sky-50/70 border border-sky-200">
                <span className="text-[10px] font-bold uppercase text-sky-700 block">
                  Total Nilai Layanan Lab
                </span>
                <span className="text-base font-black font-mono text-sky-900 mt-0.5 block">
                  Rp {labSummary.totalCost.toLocaleString('id-ID')}
                </span>
              </div>
            </div>

            {/* Grafik Analitik Kunjungan Lab */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-6 p-4 rounded-2xl border border-purple-200/80 bg-purple-50/30 space-y-2">
                <h4 className="text-xs font-black text-purple-950 flex items-center gap-1.5 uppercase tracking-wide">
                  <BarChart3 className="w-3.5 h-3.5 text-purple-600" />
                  Tren Kunjungan Lab &amp; Parameter Harian
                </h4>
                {labChartsData.dailyTrend.length === 0 ? (
                  <div className="h-[220px] flex items-center justify-center text-xs text-slate-400 italic">
                    Belum ada data kunjungan lab pada periode ini.
                  </div>
                ) : (
                  <div className="w-full h-[220px]">
                    <ResponsiveContainer width="100%" height={220} minWidth={0} debounce={80}>
                      <BarChart data={labChartsData.dailyTrend} margin={RME_AREA_MARGIN}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="label" tick={RME_AXIS_TICK} />
                        <YAxis allowDecimals={false} tick={RME_AXIS_TICK} />
                        <Tooltip
                          contentStyle={RME_TOOLTIP_PURPLE_STYLE}
                          labelFormatter={fmtPayloadDate}
                          isAnimationActive={false}
                        />
                        <Legend wrapperStyle={RME_LEGEND_STYLE} />
                        <Bar dataKey="kunjungan" name="Kunjungan Lab" fill="#7c3aed" radius={RME_BAR_RADIUS_TOP_SM} isAnimationActive={false} />
                        <Bar dataKey="parameter" name="Parameter Tes" fill="#0ea5e9" radius={RME_BAR_RADIUS_TOP_SM} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              <div className="lg:col-span-6 p-4 rounded-2xl border border-slate-200 bg-slate-50/60 space-y-2">
                <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5 uppercase tracking-wide">
                  <FlaskConical className="w-3.5 h-3.5 text-emerald-600" />
                  Distribusi Status Hasil Pemeriksaan Lab
                </h4>
                {labSummary.statusDistribution.length === 0 ? (
                  <div className="h-[220px] flex items-center justify-center text-xs text-slate-400 italic">
                    Belum ada parameter hasil lab pada periode ini.
                  </div>
                ) : (
                  <div className="w-full h-[220px]">
                    <ResponsiveContainer width="100%" height={220} minWidth={0} debounce={80}>
                      <PieChart>
                        <Pie
                          data={labSummary.statusDistribution}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={45}
                          outerRadius={76}
                          paddingAngle={3}
                          isAnimationActive={false}
                        >
                          {labSummary.statusDistribution.map((entry, idx) => (
                            <Cell key={`lab-status-${idx}`} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          contentStyle={RME_TOOLTIP_STYLE}
                          formatter={fmtTesJumlah}
                          isAnimationActive={false}
                        />
                        <Legend wrapperStyle={RME_LEGEND_STYLE} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </div>

            {labSummary.topParameters.length > 0 && (
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/60 space-y-2">
                <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5 uppercase tracking-wide">
                  <TrendingUp className="w-3.5 h-3.5 text-purple-600" />
                  Top Parameter Lab Paling Sering Diperiksa
                </h4>
                <div className="w-full" style={{ height: Math.max(180, labSummary.topParameters.length * 32 + 30) }}>
                  <ResponsiveContainer width="100%" height={Math.max(180, labSummary.topParameters.length * 32 + 30)} minWidth={0} debounce={80}>
                    <BarChart
                      layout="vertical"
                      data={labSummary.topParameters}
                      margin={RME_VERT_BAR_MARGIN_SM}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis type="number" allowDecimals={false} tick={RME_AXIS_TICK} />
                      <YAxis type="category" dataKey="name" width={160} tick={RME_Y_AXIS_CAT_TICK_DARK} />
                      <Tooltip
                        contentStyle={RME_TOOLTIP_PURPLE_STYLE}
                        formatter={fmtLabFrekuensi}
                        labelFormatter={fmtPayloadFullName}
                        isAnimationActive={false}
                      />
                      <Bar dataKey="count" fill="#9333ea" radius={RME_BAR_RADIUS_RIGHT} barSize={18} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* Tabel Rekap Kunjungan Lab */}
            <div className="overflow-x-auto w-full custom-scrollbar">
              <table className="w-full min-w-[780px] text-left text-xs border border-collapse">
                <thead>
                  <tr className="bg-slate-100 font-bold border">
                    <th className="p-2 border text-center w-10">No</th>
                    <th className="p-2 border w-24">Tanggal</th>
                    <th className="p-2 border w-24">No. RM</th>
                    <th className="p-2 border">Nama Pasien</th>
                    <th className="p-2 border">Parameter &amp; Hasil Pemeriksaan</th>
                    <th className="p-2 border">Kesimpulan / Diagnosa</th>
                    <th className="p-2 border w-28">Pemeriksa</th>
                    <th className="p-2 border text-right w-24">Biaya</th>
                  </tr>
                </thead>
                <tbody className="divide-y font-medium text-slate-700">
                  {filteredLabKunjungan.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-6 text-center text-slate-400 italic">
                        Tidak ada data kunjungan laboratorium (Cek Lab &amp; Diagnostik) pada periode ini.
                      </td>
                    </tr>
                  ) : (
                    filteredLabKunjungan.map((rec, idx) => (
                      <tr key={rec.id} className="border-b align-top">
                        <td className="p-2 border text-center font-mono">{idx + 1}</td>
                        <td className="p-2 border font-mono">
                          <div>{rec.date}</div>
                          {rec.time && <div className="text-[10px] text-slate-400">{rec.time}</div>}
                        </td>
                        <td className="p-2 border font-mono font-bold text-purple-700">{rec.rmId || '-'}</td>
                        <td className="p-2 border">
                          <div className="font-bold text-slate-900">{rec.patientName}</div>
                          {(rec.age !== undefined || rec.gender) && (
                            <div className="text-[10px] text-slate-500">
                              {rec.age !== undefined ? `${rec.age} thn` : ''}
                              {rec.age !== undefined && rec.gender ? ' · ' : ''}
                              {rec.gender || ''}
                            </div>
                          )}
                        </td>
                        <td className="p-2 border">
                          <div className="flex flex-wrap gap-1">
                            {(rec.items || []).length === 0 ? (
                              <span className="text-slate-400 italic">-</span>
                            ) : (
                              rec.items.map((it) => {
                                const badgeClass =
                                  it.status === 'Normal'
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : it.status === 'Kritis'
                                    ? 'bg-rose-100 text-rose-800 border-rose-300'
                                    : it.status === 'Tinggi'
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : it.status === 'Rendah'
                                    ? 'bg-sky-50 text-sky-800 border-sky-200'
                                    : 'bg-purple-50 text-purple-800 border-purple-200';
                                return (
                                  <span
                                    key={it.id}
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${badgeClass}`}
                                  >
                                    <span>{it.parameter}:</span>
                                    <strong className="font-mono">
                                      {it.result}
                                      {it.unit ? ` ${it.unit}` : ''}
                                    </strong>
                                    <span className="opacity-75">({it.status})</span>
                                  </span>
                                );
                              })
                            )}
                          </div>
                        </td>
                        <td className="p-2 border text-[11px]">
                          {rec.conclusion || rec.clinicalDiagnosis || '-'}
                        </td>
                        <td className="p-2 border text-[11px]">{rec.analystName || rec.doctorName || '-'}</td>
                        <td className="p-2 border text-right font-mono font-bold text-slate-900">
                          Rp {(Number(rec.cost) || 0).toLocaleString('id-ID')}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap justify-between items-center text-xs font-bold text-slate-700 pt-2 gap-2">
              <span>
                Total Kunjungan Lab:{' '}
                <span className="text-purple-700 font-black">{filteredLabKunjungan.length} Pasien</span> ({labSummary.totalParameters} Parameter)
              </span>
              <span>
                Total Biaya Layanan Lab:{' '}
                <span className="font-mono text-emerald-700 font-black">
                  Rp {labSummary.totalCost.toLocaleString('id-ID')}
                </span>
              </span>
            </div>
          </div>
        )}

        {/* Signature Area Terintegrasi Profil DPJ */}
        <div className="flex justify-center sm:justify-end pt-6 sm:pt-8 text-xs">
          <div className="text-center space-y-10 sm:space-y-12 sm:w-1/2">
            <p className="font-semibold text-slate-700">
              {pharmacyProfile.city},{' '}
              {new Date().toLocaleDateString('id-ID', {
                day: 'numeric',
                month: 'long',
                year: 'numeric'
              })}
              <br />
              Dokter Penanggung Jawab Klinis (DPJ),
            </p>
            <div>
              <p className="font-extrabold underline text-slate-900">{dpjProfile.name}</p>
              <p className="text-[10px] text-slate-600 font-mono">SIP: {dpjProfile.sip}</p>
              <p className="text-[10px] text-slate-500 font-mono">{dpjProfile.idi}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Arsip Laporan Morbiditas Tersimpan di Supabase */}
      <div className="bg-white p-4 sm:p-6 rounded-3xl border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-extrabold text-sm text-slate-900 flex items-center gap-2">
              <Archive className="w-4 h-4 text-emerald-600" />
              Arsip Laporan Medis &amp; Morbiditas ({morbidityReports.length})
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Snapshot laporan periode yang disimpan dan disinkronkan 2-arah ke tabel Supabase{' '}
              <span className="font-mono font-semibold">{morbidityTableInput}</span>.
            </p>
          </div>
          {onSaveMorbidityReport && (
            <button
              type="button"
              onClick={handleOpenSaveArchive}
              className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Arsipkan Laporan Aktif</span>
            </button>
          )}
        </div>

        {morbidityReports.length === 0 ? (
          <div className="p-6 rounded-2xl border border-dashed border-slate-200 text-center text-xs text-slate-500">
            Belum ada arsip laporan tersimpan. Klik <strong>Simpan Arsip</strong> di atas untuk menyimpan rekap periode aktif ke Supabase.
          </div>
        ) : (
          <div className="space-y-2.5">
            {morbidityReports.map((rep) => (
              <div
                key={rep.id}
                className="p-3.5 rounded-2xl border border-slate-200 hover:border-slate-300 bg-slate-50/60 flex flex-col md:flex-row md:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 font-bold text-[10px]">
                      {rep.reportType}
                    </span>
                    <h5 className="font-extrabold text-xs sm:text-sm text-slate-900 truncate">
                      {rep.title}
                    </h5>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
                    <span>
                      Periode: <strong className="font-mono">{rep.startDate || '-'}</strong> s.d.{' '}
                      <strong className="font-mono">{rep.endDate || '-'}</strong>
                    </span>
                    <span>
                      Kunjungan: <strong>{rep.totalVisits}</strong>
                    </span>
                    <span>
                      Kasus ICD-10: <strong>{rep.totalCases}</strong>
                    </span>
                    <span>
                      Anak: <strong>{rep.pediatricCount}</strong>
                    </span>
                    <span>Oleh: {rep.createdBy || 'Petugas'}</span>
                  </div>
                  {rep.topDiagnoses && rep.topDiagnoses.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {rep.topDiagnoses.slice(0, 3).map((td, idx) => (
                        <span
                          key={`${rep.id}-diag-${idx}`}
                          className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-semibold text-slate-700"
                        >
                          <strong className="font-mono text-indigo-700">{td.icdCode}</strong> {td.diagnosis} ({td.count}x)
                        </span>
                      ))}
                    </div>
                  )}
                  {rep.notes && (
                    <p className="text-[11px] text-slate-500 italic">Catatan: {rep.notes}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleApplyArchivedFilter(rep)}
                    className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Muat Filter</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePrintArchive(rep)}
                    className="px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-xs font-bold text-indigo-800 flex items-center gap-1 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Cetak</span>
                  </button>
                  {onDeleteMorbidityReport && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteReport(rep)}
                      className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs font-bold text-rose-700 flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Hapus</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal Simpan Arsip Laporan ke Supabase */}
      {showSaveArchiveModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl w-fit min-w-[min(95vw,580px)] max-w-[min(96vw,920px)] p-6 shadow-2xl border border-slate-200 space-y-4 my-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-black text-base text-slate-900 flex items-center gap-2">
                <Save className="w-4 h-4 text-emerald-600" />
                Simpan Arsip Laporan ke Supabase
              </h3>
              <button
                type="button"
                onClick={() => setShowSaveArchiveModal(false)}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmSaveArchive} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Judul Arsip Laporan</label>
                <input
                  type="text"
                  required
                  value={archiveTitle}
                  onChange={(e) => setArchiveTitle(e.target.value)}
                  className="w-full p-2.5 border rounded-xl font-semibold bg-slate-50 focus:bg-white outline-none"
                />
              </div>

              <div className="grid grid-cols-4 gap-2 p-3 rounded-2xl bg-slate-50 border border-slate-200 text-center">
                <div>
                  <span className="text-[10px] text-slate-500 font-bold block">Kunjungan</span>
                  <strong className="text-sm font-black text-sky-700">{filteredKunjungan.length}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 font-bold block">Kasus ICD-10</span>
                  <strong className="text-sm font-black text-indigo-700">{filteredKasus.length}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 font-bold block">Kunjungan Lab</span>
                  <strong className="text-sm font-black text-purple-700">{filteredLabKunjungan.length}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 font-bold block">Pediatrik</span>
                  <strong className="text-sm font-black text-emerald-700">{filteredAnak.length}</strong>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Catatan Evaluasi / KLB (Opsional)
                </label>
                <textarea
                  rows={3}
                  value={archiveNotes}
                  onChange={(e) => setArchiveNotes(e.target.value)}
                  placeholder="Contoh: Peningkatan kasus ISPA bulan ini, verifikasi DPJ & APJ selesai."
                  className="w-full p-2.5 border rounded-xl font-medium bg-slate-50 focus:bg-white outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSaveArchiveModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 font-bold text-slate-700 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingArchive}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 font-bold text-white cursor-pointer"
                >
                  {isSavingArchive ? 'Menyimpan...' : 'Simpan & Sinkronkan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Arsip */}
      {confirmDeleteReport && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <h3 className="font-black text-base text-slate-900 flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-rose-600" />
              Hapus Arsip Laporan?
            </h3>
            <p className="text-xs text-slate-600">
              Anda yakin ingin menghapus arsip <strong>{confirmDeleteReport.title}</strong>? Data ini juga akan dihapus dari tabel Supabase.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteReport(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteArchive}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-xs font-bold text-white cursor-pointer"
              >
                Ya, Hapus
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Skema SQL & Pengaturan Tabel Supabase (APJ / Owner Only) */}
      {isOwnerAdmin && showSchemaModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            <div className="p-5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-black text-base text-slate-900 flex items-center gap-2">
                  <Database className="w-4 h-4 text-sky-600" />
                  Skema SQL Supabase — Laporan Medis &amp; Morbiditas
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Mencakup tabel arsip <strong>laporan_morbiditas</strong> dan tabel sumber{' '}
                  <strong>medical_records</strong> lengkap dengan Realtime &amp; RLS.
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
                    Nama Tabel Arsip Morbiditas di Supabase
                  </label>
                  <input
                    type="text"
                    value={morbidityTableInput}
                    onChange={(e) => setMorbidityTableInput(e.target.value)}
                    disabled={isDemoSandbox}
                    className="w-full p-2 border rounded-xl font-mono font-bold bg-white"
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
                    className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedSchema ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedSchema ? 'SQL Tersalin!' : 'Salin Semua SQL'}</span>
                  </button>
                </div>
                <pre className="p-4 rounded-2xl bg-slate-950 text-emerald-300 font-mono text-[11px] overflow-x-auto max-h-80 leading-relaxed">
                  {combinedSqlSchema}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
