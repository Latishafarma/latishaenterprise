import React, { useState, useEffect, useMemo, useRef, useDeferredValue, lazy, Suspense } from 'react';
import { demoGetItem, demoSetItem } from '../utils/demoSandbox';
import { summarizeTransactionForDocument } from '../utils/transactionPrintHelper';
import { computeConsignmentSaleSplit } from '../utils/consignmentService';
import { resolveMedicineItemUnitHpp } from '../utils/hppConversionGuard';
import { getMedicineUnitOptions, resolveMedicineUnitFactor } from '../utils/unitConversionHelper';
import { resolveMitraPriceForUnit } from '../utils/batchHelper';
import {
  Receipt,
  Search,
  Plus,
  Trash2,
  CreditCard,
  Printer,
  X,
  CheckCircle,
  FileCheck,
  User,
  ShoppingBag,
  Stethoscope,
  Users,
  FlaskConical,
  Play,
  Square,
  Wallet,
  Calculator,
  AlertTriangle,
  ShieldCheck,
  Clock,
  History,
  Check,
  Ban,
  Banknote,
  Database,
  RefreshCw,
  Code,
  Copy,
  AlertCircle,
  TicketPercent,
  ChevronDown,
  Camera,
  ScanBarcode,
  ClipboardList,
  Pill,
  Edit,
  Calendar,
  Download
} from 'lucide-react';
import {
  Medicine,
  Supplier,
  Patient,
  Doctor,
  Transaction,
  CartItem,
  LabConsumedProduct,
  EPrescription,
  PrescriptionItem,
  StockMutation,
  isConsignmentMedicine,
  FeeConfig,
  DEFAULT_FEE_CONFIG,
  Mitra,
  Staff,
  DutySchedule,
  StaffFeeItem,
  LabTestRecord,
  CashierShiftSession,
  CashDenominationItem,
  CASH_DENOMINATIONS_LIST,
  SalesDiscount,
  ServiceFeeRole,
  ServiceFeeType,
  CartServiceFeeAllocation,
  PaymentMethodConfig,
  AccountingEntry,
  isOwnerAdminRole,
  isClinicalSupportRole,
  getStaffActiveRoles
} from '../types';
import { openPrintWindow } from '../utils/printHelper';
import {
  getRacikanIngredientBulletLines,
  isRacikanPrescriptionItem
} from '../utils/medicationLabelHelper';
import { resolvePrescriptionItemFees } from '../utils/rxFeeHelper';
import { findBestCartDiscount } from '../utils/discountHelper';
import { validateCartItemsBelowHpp } from '../utils/salesHppGuard';
import { RupiahInput } from './RupiahInput';
import { useFacilityProfiles, formatPharmacyAddress } from '../utils/facilityProfileHelper';
import {
  buildOpenShiftDropdownOptions,
  findMatchingSchedulesForCashierOnDate,
  formatDutyScheduleShiftLabel,
  getDefaultOpenShiftOption,
  resolveCashierShiftScheduleMeta
} from '../utils/cashierShiftScheduleHelper';
import {
  getPosPaymentMethods,
  isTempoPaymentMethodConfig,
  formatTransactionPaymentLabel,
  PAYMENT_METHOD_CATEGORY_META,
  PAYMENT_TERM_PRESETS,
  resolvePaymentMethodTerm,
  parsePaymentTermDays,
  formatPaymentTermLabel,
  calculateDueDateFromTermDays
} from '../utils/paymentMethodHelper';
import { playBarcodeBeep } from '../utils/barcodeBeep';
import { getRecordedLabMutationsByMedId } from '../utils/labStockSyncHelper';
const CameraBarcodeScannerModal = lazy(() =>
  import('./CameraBarcodeScannerModal').then((m) => ({ default: m.CameraBarcodeScannerModal }))
);
const MasterMedicineFormModal = lazy(() =>
  import('./MasterMedicineFormModal').then((m) => ({ default: m.MasterMedicineFormModal }))
);
const RmeRxInputModal = lazy(() =>
  import('./RmeRxInputModal').then((m) => ({ default: m.RmeRxInputModal }))
);
import {
  SUPABASE_CASHIER_SHIFT_SQL_SCHEMA,
  DEFAULT_CASHIER_SHIFT_TABLE,
  getSupabaseConfig,
  setSupabaseConfig,
  fetchPatientsPaginatedFromSupabase,
  fetchMedicineByBarcodeOrIdFromSupabase,
  deduplicatePatients
} from '../utils/supabaseClient';
import { isDemoMode } from '../utils/demoSandbox';
import {
  ResolvedTariffItem,
  calculateDiscountedServiceFee,
  calculateFacilityShareForCartItem,
  calculateTotalServiceFee,
  calculateUnitServiceFee,
  filterEligibleStaffForService,
  getServiceFeeRoleMeta,
  isFixedAdminTariff,
  normalizeServiceFeeRole,
  normalizeServiceFeeType,
  resolveAllTariffsWithRules,
  syncJasaCartItemWithAssignedStaff
} from '../utils/serviceFeeHelper';
import { isJasaCartItem } from '../utils/transactionPrintHelper';
import { isPrescriptionInPosQueue } from '../utils/prescriptionQueueHelper';
import {
  isCashierShiftFinalApproved,
  isCashierShiftPendingApproval
} from '../utils/cashierShiftApprovalHelper';
import {
  ACCOUNTING_ENTRIES_STORAGE_KEY,
  ACCOUNTING_ENTRIES_UPDATED_EVENT,
  loadLocalAccountingEntries
} from '../utils/accountingEntryService';
import {
  computeSalesCashProcurementDeductionForShift,
  resolveShiftProcurementDeduction
} from '../utils/cashierProcurementSyncHelper';

const normalizeTrxDateToYMD = (dateStr: string): string => {
  if (!dateStr) return '';
  const clean = dateStr.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(clean)) return clean.slice(0, 10);
  const idMatch = clean.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (idMatch) {
    const [, d, m, y] = idMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return clean.slice(0, 10);
};

interface POSCashierViewProps {
  medicines: Medicine[];
  suppliers?: Supplier[];
  patients: Patient[];
  doctors: Doctor[];
  mitraList: Mitra[];
  staffList?: Staff[];
  schedules?: DutySchedule[];
  transactions: Transaction[];
  onSaveTransaction: (trx: Transaction, mutations: StockMutation[]) => void;
  onAddMedicine?: (med: Medicine, options?: { recordInitialStock?: boolean }) => Promise<any> | void;
  activePrescription: EPrescription | null;
  onClearActivePrescription: () => void;
  currentCashierName?: string;
  activeRole?: string;
  branchId?: string;
  feeConfig?: FeeConfig;
  labRecords?: LabTestRecord[];
  stockMutations?: StockMutation[];
  cashierShifts?: CashierShiftSession[];
  onOpenShift?: (shift: CashierShiftSession) => void;
  onCloseShift?: (shift: CashierShiftSession) => void;
  onApproveRejectShift?: (shiftId: string, action: 'APPROVE' | 'REJECT', notes: string) => void;
  onDeleteShift?: (shiftId: string) => Promise<{
    success?: boolean;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> | void;
  onClearShiftHistory?: () => Promise<{
    success?: boolean;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> | void;
  onSyncShiftsSupabase?: () => Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }>;
  shiftsNeedsTableSetup?: boolean;
  isDemoSandbox?: boolean;
  salesDiscounts?: SalesDiscount[];
  prescriptions?: EPrescription[];
  onSelectPrescriptionFromQueue?: (rx: EPrescription) => void;
  onUpdatePrescriptionInQueue?: (updatedRx: EPrescription) => Promise<{
    success: boolean;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }>;
  onDeletePrescriptionFromQueue?: (rxId: string) => Promise<{
    success?: boolean;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }>;
  onSyncPrescriptionsSupabase?: () => Promise<{
    success: boolean;
    count?: number;
    uploadedCount?: number;
    deletedFlushedCount?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }>;
  onSyncLabRecordsSupabase?: () => Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }>;
  accountingEntries?: AccountingEntry[];
}

export const POSCashierView: React.FC<POSCashierViewProps> = ({
  medicines,
  suppliers = [],
  patients,
  doctors,
  mitraList,
  staffList = [],
  schedules = [],
  transactions,
  onSaveTransaction,
  onAddMedicine,
  activePrescription,
  onClearActivePrescription,
  currentCashierName = 'apt. Mardin, S.Farm',
  activeRole = 'APJ / Owner',
  branchId = 'BR-01',
  feeConfig,
  labRecords = [],
  stockMutations = [],
  cashierShifts = [],
  onOpenShift,
  onCloseShift,
  onApproveRejectShift,
  onDeleteShift,
  onClearShiftHistory,
  onSyncShiftsSupabase,
  shiftsNeedsTableSetup = false,
  isDemoSandbox = false,
  salesDiscounts = [],
  prescriptions = [],
  onSelectPrescriptionFromQueue,
  onUpdatePrescriptionInQueue,
  onDeletePrescriptionFromQueue,
  onSyncPrescriptionsSupabase,
  onSyncLabRecordsSupabase,
  accountingEntries: externalAccountingEntries
}) => {
  const { pharmacyProfile } = useFacilityProfiles();
  const [posJalur, setPosJalur] = useState<'REGULER' | 'KLINIK' | 'MITRA'>('REGULER');
  const [customer, setCustomer] = useState('');
  const [selectedCustomerRmId, setSelectedCustomerRmId] = useState('');
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [remoteCustomerPatients, setRemoteCustomerPatients] = useState<Patient[]>([]);
  const customerDropdownRef = useRef<HTMLDivElement>(null);
  const [doctor, setDoctor] = useState('Internal');
  const [assignedStaff, setAssignedStaff] = useState<StaffFeeItem[]>([]);

  useEffect(() => {
    const q = customer.trim();
    if (posJalur === 'MITRA' || q.length < 2 || q.toLowerCase() === 'pelanggan umum' || isDemoMode()) {
      setRemoteCustomerPatients([]);
      return;
    }
    const cfg = getSupabaseConfig();
    if (!cfg.url || !cfg.key) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      fetchPatientsPaginatedFromSupabase({
        page: 1,
        pageSize: 15,
        searchQuery: q
      }).then((res) => {
        if (!cancelled && res.data) {
          setRemoteCustomerPatients(res.data);
        }
      });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [customer, posJalur]);

  // Cashier Shift Management States
  const [showOpenShiftModal, setShowOpenShiftModal] = useState(false);
  const [showCloseShiftModal, setShowCloseShiftModal] = useState(false);
  const [showShiftHistoryModal, setShowShiftHistoryModal] = useState(false);
  const [shiftHistoryTab, setShiftHistoryTab] = useState<'SESSIONS' | 'RECAP'>('SESSIONS');
  const [shiftRecapFilter, setShiftRecapFilter] = useState<'TODAY' | 'THIS_MONTH' | 'RANGE'>('THIS_MONTH');
  const [shiftRecapStartDate, setShiftRecapStartDate] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [shiftRecapEndDate, setShiftRecapEndDate] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });

  // Supabase Riwayat Shift Sync & Schema States
  const [isSyncingShifts, setIsSyncingShifts] = useState(false);
  const [shiftSyncToast, setShiftSyncToast] = useState<{
    type: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);
  const [showShiftSchemaModal, setShowShiftSchemaModal] = useState(false);
  const [copiedShiftSchema, setCopiedShiftSchema] = useState(false);
  const [shiftTableInput, setShiftTableInput] = useState(
    () => getSupabaseConfig().cashierShiftTable || DEFAULT_CASHIER_SHIFT_TABLE
  );
  const [confirmClearShifts, setConfirmClearShifts] = useState(false);
  const [deletingShiftId, setDeletingShiftId] = useState<string | null>(null);

  const [selectedShiftCashier, setSelectedShiftCashier] = useState(currentCashierName);
  const [openShiftName, setOpenShiftName] = useState(() => {
    const now = new Date();
    const todayYMD = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return getDefaultOpenShiftOption({
      cashierName: currentCashierName,
      isoDate: todayYMD,
      staffList,
      schedules,
      now
    });
  });
  const [openingFloatInput, setOpeningFloatInput] = useState<number>(200000);
  const [openingNotesInput, setOpeningNotesInput] = useState('');

  useEffect(() => {
    setSelectedShiftCashier(currentCashierName);
  }, [currentCashierName]);

  const todayShiftYMD = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }, [showOpenShiftModal]);

  const matchedTodayCashierSchedules = useMemo(
    () =>
      findMatchingSchedulesForCashierOnDate({
        cashierName: selectedShiftCashier || currentCashierName,
        isoDate: todayShiftYMD,
        staffList,
        schedules
      }),
    [selectedShiftCashier, currentCashierName, todayShiftYMD, staffList, schedules]
  );

  const openShiftDropdownOptions = useMemo(
    () =>
      buildOpenShiftDropdownOptions({
        cashierName: selectedShiftCashier || currentCashierName,
        isoDate: todayShiftYMD,
        staffList,
        schedules
      }),
    [selectedShiftCashier, currentCashierName, todayShiftYMD, staffList, schedules]
  );

  useEffect(() => {
    const targetCashier = selectedShiftCashier || currentCashierName;
    const defaultVal = getDefaultOpenShiftOption({
      cashierName: targetCashier,
      isoDate: todayShiftYMD,
      staffList,
      schedules
    });
    setOpenShiftName(defaultVal);
  }, [selectedShiftCashier, currentCashierName, todayShiftYMD, staffList, schedules, showOpenShiftModal]);

  // Physical Denomination Input State (Lembar/Keping per Nominal: 1.000 s/d 100.000)
  const [denominationSheets, setDenominationSheets] = useState<Record<number, number>>({
    1000: 0,
    2000: 0,
    5000: 0,
    10000: 0,
    20000: 0,
    50000: 0,
    100000: 0
  });
  const [closingNotesInput, setClosingNotesInput] = useState('');
  const [approvalNotesInput, setApprovalNotesInput] = useState<Record<string, string>>({});

  const isSuperAdmin = isOwnerAdminRole(activeRole);

  // Active Shift (Status: 'Aktif' or 'Ditolak (Hitung Ulang)', tidak pernah shift yang sudah approved)
  const activeShift = useMemo(() => {
    return cashierShifts.find(
      (s) =>
        !isCashierShiftFinalApproved(s) &&
        (s.status === 'Aktif' || s.status === 'Ditolak (Hitung Ulang)')
    );
  }, [cashierShifts]);

  // Shifts waiting for Super Admin Approval (hanya yang benar-benar belum pernah di-approve)
  const pendingApprovalShifts = useMemo(() => {
    return cashierShifts.filter((s) => isCashierShiftPendingApproval(s));
  }, [cashierShifts]);

  // Group Riwayat Shift Kasir per tanggal untuk menghitung Subtotal Kas Fisik pada semua shift di tanggal yang sama
  const groupedCashierShiftsByDate = useMemo(() => {
    const groupsMap = new Map<string, CashierShiftSession[]>();
    cashierShifts.forEach((sh) => {
      const dateKey = String(sh.openDate || '').trim().slice(0, 10) || 'Tanpa Tanggal';
      const arr = groupsMap.get(dateKey);
      if (arr) {
        arr.push(sh);
      } else {
        groupsMap.set(dateKey, [sh]);
      }
    });

    const formatDateLabel = (dateKey: string): string => {
      const m = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) return dateKey;
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
      try {
        return d.toLocaleDateString('id-ID', {
          weekday: 'long',
          day: '2-digit',
          month: 'short',
          year: 'numeric'
        });
      } catch {
        return dateKey;
      }
    };

    return Array.from(groupsMap.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([dateKey, list]) => {
        const sortedShifts = [...list].sort(
          (a, b) => (Number(b.openTimestamp) || 0) - (Number(a.openTimestamp) || 0)
        );
        const subtotalPhysicalCash = sortedShifts.reduce(
          (sum, s) => sum + (Number(s.physicalCashInDrawer) || 0),
          0
        );
        const subtotalSystemCash = sortedShifts.reduce(
          (sum, s) => sum + (Number(s.systemCashSales) || 0),
          0
        );
        const subtotalOpeningFloat = sortedShifts.reduce(
          (sum, s) => sum + (Number(s.openingFloat) || 0),
          0
        );
        return {
          dateKey,
          dateLabel: formatDateLabel(dateKey),
          shifts: sortedShifts,
          subtotalPhysicalCash,
          subtotalSystemCash,
          subtotalOpeningFloat
        };
      });
  }, [cashierShifts]);

  // 100% Client-side In-Memory Aggregation for Tab "Rekap Kas Faktual" (0 Supabase queries)
  const factualCashRecapData = useMemo(() => {
    const now = new Date();
    const todayLocal = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const currentMonthPrefix = todayLocal.slice(0, 7);

    const rawStart = (shiftRecapStartDate || '').trim().slice(0, 10);
    const rawEnd = (shiftRecapEndDate || '').trim().slice(0, 10);
    const rangeStart = rawStart && rawEnd ? (rawStart <= rawEnd ? rawStart : rawEnd) : rawStart || '0000-01-01';
    const rangeEnd = rawStart && rawEnd ? (rawStart <= rawEnd ? rawEnd : rawStart) : rawEnd || '9999-12-31';

    const parseOpenMinutes = (openTime?: string): number | null => {
      const m = String(openTime || '').trim().match(/(\d{1,2})[:.](\d{2})/);
      if (!m) return null;
      const hh = Number(m[1]);
      const mm = Number(m[2]);
      if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
      return hh * 60 + mm;
    };

    const filteredGroups = groupedCashierShiftsByDate.filter((g) => {
      if (shiftRecapFilter === 'TODAY') return g.dateKey === todayLocal;
      if (shiftRecapFilter === 'THIS_MONTH') return g.dateKey.slice(0, 7) === currentMonthPrefix;
      return g.dateKey >= rangeStart && g.dateKey <= rangeEnd;
    });

    const rows = filteredGroups.map((g) => {
      const chronological = [...g.shifts].sort(
        (a, b) => (Number(a.openTimestamp) || 0) - (Number(b.openTimestamp) || 0)
      );

      const shift1List: CashierShiftSession[] = [];
      const shift2List: CashierShiftSession[] = [];

      if (chronological.length === 1) {
        const only = chronological[0];
        const meta = resolveCashierShiftScheduleMeta(only, staffList, schedules);
        const lowLabel = `${meta.resolvedShiftName} ${only.shiftName || ''}`.toLowerCase();
        const openMins = parseOpenMinutes(only.openTime);
        const isAfternoon =
          lowLabel.includes('siang') ||
          lowLabel.includes('sore') ||
          lowLabel.includes('malam') ||
          lowLabel.includes('shift 2') ||
          (openMins !== null && openMins >= 13 * 60);
        if (isAfternoon) {
          shift2List.push(only);
        } else {
          shift1List.push(only);
        }
      } else if (chronological.length >= 2) {
        shift1List.push(chronological[0]);
        shift2List.push(...chronological.slice(1));
      }

      const sumPhysical = (arr: CashierShiftSession[]) =>
        arr.reduce((sum, s) => sum + (Number(s.physicalCashInDrawer) || 0), 0);

      const shift1PhysicalCash = sumPhysical(shift1List);
      const shift2PhysicalCash = sumPhysical(shift2List);
      const subtotalPhysicalCash = shift1PhysicalCash + shift2PhysicalCash;
      const subtotalDifference = chronological.reduce(
        (sum, s) => sum + (Number(s.difference) || 0),
        0
      );
      const totalTxCount = chronological.reduce(
        (sum, s) => sum + (Number(s.transactionCount) || 0),
        0
      );

      const hasActiveOpen = chronological.some((s) => s.status === 'Aktif');
      const hasRejected = chronological.some((s) => s.status === 'Ditolak (Hitung Ulang)');
      const hasPending = chronological.some((s) => isCashierShiftPendingApproval(s));
      const allApproved =
        chronological.length > 0 && chronological.every((s) => isCashierShiftFinalApproved(s));

      const verificationStatus: 'APPROVED' | 'PENDING' | 'REJECTED' | 'ACTIVE' = hasRejected
        ? 'REJECTED'
        : hasPending
        ? 'PENDING'
        : hasActiveOpen
        ? 'ACTIVE'
        : allApproved
        ? 'APPROVED'
        : 'ACTIVE';

      return {
        dateKey: g.dateKey,
        dateLabel: g.dateLabel,
        shiftsCount: chronological.length,
        shift1List,
        shift2List,
        shift1PhysicalCash,
        shift2PhysicalCash,
        subtotalPhysicalCash,
        subtotalSystemCash: g.subtotalSystemCash,
        subtotalOpeningFloat: g.subtotalOpeningFloat,
        subtotalDifference,
        totalTxCount,
        verificationStatus
      };
    });

    const grandTotals = rows.reduce(
      (acc, r) => {
        acc.totalDays += 1;
        acc.totalShifts += r.shiftsCount;
        acc.totalShift1Physical += r.shift1PhysicalCash;
        acc.totalShift2Physical += r.shift2PhysicalCash;
        acc.totalPhysicalCash += r.subtotalPhysicalCash;
        acc.totalSystemCash += r.subtotalSystemCash;
        acc.totalOpeningFloat += r.subtotalOpeningFloat;
        acc.totalDifference += r.subtotalDifference;
        acc.totalTxCount += r.totalTxCount;
        return acc;
      },
      {
        totalDays: 0,
        totalShifts: 0,
        totalShift1Physical: 0,
        totalShift2Physical: 0,
        totalPhysicalCash: 0,
        totalSystemCash: 0,
        totalOpeningFloat: 0,
        totalDifference: 0,
        totalTxCount: 0
      }
    );

    const avgDailyPhysicalCash =
      grandTotals.totalDays > 0
        ? Math.round(grandTotals.totalPhysicalCash / grandTotals.totalDays)
        : 0;

    return {
      todayLocal,
      currentMonthPrefix,
      rangeStart,
      rangeEnd,
      rows,
      grandTotals: {
        ...grandTotals,
        avgDailyPhysicalCash
      }
    };
  }, [
    groupedCashierShiftsByDate,
    shiftRecapFilter,
    shiftRecapStartDate,
    shiftRecapEndDate,
    staffList,
    schedules
  ]);

  const handleExportFactualCashRecapCsv = () => {
    const { rows, grandTotals } = factualCashRecapData;
    if (rows.length === 0) return;

    const escapeCsv = (val: string | number) => {
      const str = String(val ?? '');
      return `"${str.replace(/"/g, '""')}"`;
    };

    const headers = [
      'Tanggal',
      'Hari',
      'Jumlah Shift',
      'Kasir Shift 1',
      'Kas Fisik Shift 1 (Rp)',
      'Kasir Shift 2',
      'Kas Fisik Shift 2 (Rp)',
      'Subtotal Kas Fisik Harian (Rp)',
      'Omset Tunai Sistem (Rp)',
      'Modal Awal (Rp)',
      'Selisih (Rp)',
      'Status Verifikasi'
    ];

    const verificationText = (st: 'APPROVED' | 'PENDING' | 'REJECTED' | 'ACTIVE') => {
      if (st === 'APPROVED') return 'Disetujui';
      if (st === 'PENDING') return 'Menunggu Approval';
      if (st === 'REJECTED') return 'Hitung Ulang';
      return 'Shift Berjalan';
    };

    const csvLines = [
      headers.map(escapeCsv).join(','),
      ...rows.map((r) =>
        [
          r.dateKey,
          r.dateLabel,
          r.shiftsCount,
          r.shift1List.map((s) => s.cashierName).join(' / ') || '-',
          r.shift1PhysicalCash,
          r.shift2List.map((s) => s.cashierName).join(' / ') || '-',
          r.shift2PhysicalCash,
          r.subtotalPhysicalCash,
          r.subtotalSystemCash,
          r.subtotalOpeningFloat,
          r.subtotalDifference,
          verificationText(r.verificationStatus)
        ]
          .map(escapeCsv)
          .join(',')
      ),
      [
        'TOTAL KESELURUHAN',
        `${grandTotals.totalDays} Hari`,
        grandTotals.totalShifts,
        '-',
        grandTotals.totalShift1Physical,
        '-',
        grandTotals.totalShift2Physical,
        grandTotals.totalPhysicalCash,
        grandTotals.totalSystemCash,
        grandTotals.totalOpeningFloat,
        grandTotals.totalDifference,
        '-'
      ]
        .map(escapeCsv)
        .join(',')
    ];

    const blob = new Blob([`\uFEFF${csvLines.join('\n')}`], {
      type: 'text/csv;charset=utf-8;'
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `rekap-kas-faktual-${shiftRecapFilter.toLowerCase()}-${factualCashRecapData.todayLocal}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const generateUniqueShiftId = (todayYMD: string): string => {
    const prefix = `SHIFT-${todayYMD.replace(/-/g, '')}-`;
    const existingIds = new Set(cashierShifts.map((s) => String(s.id || '').trim()));
    let maxSeq = 0;
    cashierShifts.forEach((s) => {
      const idStr = String(s.id || '').trim();
      if (idStr.startsWith(prefix)) {
        const seqPart = Number.parseInt(idStr.slice(prefix.length), 10);
        if (Number.isFinite(seqPart) && seqPart > maxSeq) {
          maxSeq = seqPart;
        }
      }
    });
    let seq = maxSeq + 1;
    let candidate = `${prefix}${String(seq).padStart(2, '0')}`;
    while (existingIds.has(candidate)) {
      seq += 1;
      candidate = `${prefix}${String(seq).padStart(2, '0')}`;
    }
    return candidate;
  };

  // Local reactive mirror of Accounting Entries (0 extra Supabase queries — reads local cache & live events)
  const [localAccountingEntries, setLocalAccountingEntries] = useState<AccountingEntry[]>(() =>
    loadLocalAccountingEntries()
  );

  useEffect(() => {
    const syncLocal = () => {
      setLocalAccountingEntries(loadLocalAccountingEntries());
    };
    const handleStorage = (e: StorageEvent) => {
      if (!e.key || e.key.includes(ACCOUNTING_ENTRIES_STORAGE_KEY)) {
        syncLocal();
      }
    };
    syncLocal();
    window.addEventListener(ACCOUNTING_ENTRIES_UPDATED_EVENT, syncLocal);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(ACCOUNTING_ENTRIES_UPDATED_EVENT, syncLocal);
      window.removeEventListener('storage', handleStorage);
    };
  }, [isDemoSandbox]);

  const effectiveAccountingEntries = useMemo<AccountingEntry[]>(() => {
    if (externalAccountingEntries && externalAccountingEntries.length > 0) {
      return externalAccountingEntries;
    }
    return localAccountingEntries;
  }, [externalAccountingEntries, localAccountingEntries]);

  // Calculate Today's / Active Shift's Cash & Non-Cash Sales + Approved Kas Penjualan Procurement Deductions
  const shiftSalesSummary = useMemo(() => {
    const now = new Date();
    const todayYMD = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    // Valid transactions from today
    const validTodayTrx = transactions.filter(
      (t) =>
        t.status !== 'Dibatalkan' &&
        t.status !== 'Diretur' &&
        normalizeTrxDateToYMD(t.date) === todayYMD
    );

    let cashSales = 0;
    let nonCashSales = 0;

    validTodayTrx.forEach((t) => {
      const pm = (t.paymentMethod || '').toLowerCase();
      if (pm.includes('tunai')) {
        cashSales += t.total;
      } else {
        nonCashSales += t.total;
      }
    });

    // Deduct cash sales & procurement deductions already accounted for in closed/pending shifts from today
    const closedTodayShifts = cashierShifts.filter(
      (s) =>
        s.openDate === todayYMD &&
        s.id !== activeShift?.id &&
        (s.status === 'Ditutup (Sesuai)' ||
          s.status === 'Ditutup (Approved APJ / Owner)' ||
          s.status === 'Ditutup (Approved Super Admin)' ||
          s.status === 'Menunggu Approval Tutup Kasir')
    );

    const alreadyAccountedCash = closedTodayShifts.reduce(
      (acc, s) => acc + (s.systemCashSales || 0),
      0
    );

    const procurementDeductionSummary = computeSalesCashProcurementDeductionForShift({
      accountingEntries: effectiveAccountingEntries,
      closedTodayShifts,
      todayYMD,
      branchId
    });

    const currentShiftCashSales = Math.max(0, cashSales - alreadyAccountedCash);
    const openingFloat = activeShift ? activeShift.openingFloat : openingFloatInput;
    const salesCashProcurementDeduction = procurementDeductionSummary.currentShiftDeduction;
    const expectedCashInDrawer = Math.max(
      0,
      openingFloat + currentShiftCashSales - salesCashProcurementDeduction
    );

    return {
      cashSales: currentShiftCashSales,
      nonCashSales,
      openingFloat,
      salesCashProcurementDeduction,
      salesCashProcurementItems: procurementDeductionSummary.approvedItems,
      todayTotalProcurementDeduction: procurementDeductionSummary.todayTotalDeduction,
      alreadyAccountedProcurementDeduction: procurementDeductionSummary.alreadyAccountedDeduction,
      pendingSalesCashProcurements: procurementDeductionSummary.pendingItems,
      pendingSalesCashProcurementTotal: procurementDeductionSummary.pendingTotalAmount,
      expectedCashInDrawer,
      trxCount: validTodayTrx.length
    };
  }, [transactions, cashierShifts, activeShift, openingFloatInput, effectiveAccountingEntries, branchId]);

  // Denomination rows calculation
  const denominationRows = useMemo<CashDenominationItem[]>(() => {
    return CASH_DENOMINATIONS_LIST.map((d) => {
      const sheets = Math.max(0, Number(denominationSheets[d.nominal]) || 0);
      return {
        nominal: d.nominal,
        label: d.label,
        sheets,
        subtotal: d.nominal * sheets
      };
    });
  }, [denominationSheets]);

  const totalPhysicalCash = useMemo(() => {
    return denominationRows.reduce((acc, row) => acc + row.subtotal, 0);
  }, [denominationRows]);

  const cashDifference = useMemo(() => {
    return totalPhysicalCash - shiftSalesSummary.expectedCashInDrawer;
  }, [totalPhysicalCash, shiftSalesSummary.expectedCashInDrawer]);

  const cashDifferenceStatus = useMemo<'Sesuai' | 'Surplus (Lebih)' | 'Defisit (Kurang)'>(() => {
    if (cashDifference === 0) return 'Sesuai';
    if (cashDifference > 0) return 'Surplus (Lebih)';
    return 'Defisit (Kurang)';
  }, [cashDifference]);

  const handleConfirmOpenShift = (e: React.FormEvent) => {
    e.preventDefault();
    const now = new Date();
    const todayYMD = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const timeStr = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

    const newShift: CashierShiftSession = {
      id: generateUniqueShiftId(todayYMD),
      branchId,
      cashierName: selectedShiftCashier || currentCashierName,
      shiftName: openShiftName,
      openDate: todayYMD,
      openTime: `${timeStr} WIB`,
      openTimestamp: Date.now(),
      openingFloat: Math.max(0, Number(openingFloatInput) || 0),
      openingNotes: openingNotesInput.trim() || 'Pembukaan kasir normal',
      systemCashSales: 0,
      systemNonCashSales: 0,
      expectedCashInDrawer: Math.max(0, Number(openingFloatInput) || 0),
      physicalCashInDrawer: 0,
      difference: 0,
      differenceStatus: 'Sesuai',
      denominations: CASH_DENOMINATIONS_LIST.map((d) => ({
        nominal: d.nominal,
        label: d.label,
        sheets: 0,
        subtotal: 0
      })),
      status: 'Aktif',
      transactionCount: 0
    };

    onOpenShift?.(newShift);
    setShowOpenShiftModal(false);
    setOpeningNotesInput('');
  };

  const handleOpenCloseShiftModal = () => {
    if (activeShift && activeShift.denominations && activeShift.status === 'Ditolak (Hitung Ulang)') {
      const nextMap: Record<number, number> = {
        1000: 0,
        2000: 0,
        5000: 0,
        10000: 0,
        20000: 0,
        50000: 0,
        100000: 0
      };
      activeShift.denominations.forEach((d) => {
        nextMap[d.nominal] = d.sheets;
      });
      setDenominationSheets(nextMap);
      setClosingNotesInput(activeShift.closingNotes || '');
    } else {
      setDenominationSheets({
        1000: 0,
        2000: 0,
        5000: 0,
        10000: 0,
        20000: 0,
        50000: 0,
        100000: 0
      });
      setClosingNotesInput('');
    }
    setShowCloseShiftModal(true);
  };

  const handleConfirmCloseShift = (e: React.FormEvent) => {
    e.preventDefault();
    const now = new Date();
    const todayYMD = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const timeStr = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

    const baseShift: CashierShiftSession = activeShift || {
      id: generateUniqueShiftId(todayYMD),
      branchId,
      cashierName: currentCashierName,
      shiftName: openShiftName,
      openDate: todayYMD,
      openTime: `${timeStr} WIB`,
      openTimestamp: Date.now(),
      openingFloat: shiftSalesSummary.openingFloat,
      openingNotes: 'Auto-buka saat tutup kasir',
      systemCashSales: shiftSalesSummary.cashSales,
      systemNonCashSales: shiftSalesSummary.nonCashSales,
      salesCashProcurementDeduction: shiftSalesSummary.salesCashProcurementDeduction,
      expectedCashInDrawer: shiftSalesSummary.expectedCashInDrawer,
      physicalCashInDrawer: totalPhysicalCash,
      difference: cashDifference,
      differenceStatus: cashDifferenceStatus,
      denominations: denominationRows,
      status: 'Aktif',
      transactionCount: shiftSalesSummary.trxCount
    };

    const hasDiscrepancy = cashDifference !== 0;

    const closedShift: CashierShiftSession = {
      ...baseShift,
      closeDate: todayYMD,
      closeTime: `${timeStr} WIB`,
      systemCashSales: shiftSalesSummary.cashSales,
      systemNonCashSales: shiftSalesSummary.nonCashSales,
      salesCashProcurementDeduction: shiftSalesSummary.salesCashProcurementDeduction,
      expectedCashInDrawer: shiftSalesSummary.expectedCashInDrawer,
      physicalCashInDrawer: totalPhysicalCash,
      difference: cashDifference,
      differenceStatus: cashDifferenceStatus,
      closingNotes:
        closingNotesInput.trim() ||
        (hasDiscrepancy
          ? `Terdapat selisih ${cashDifferenceStatus} Rp ${Math.abs(cashDifference).toLocaleString('id-ID')}`
          : shiftSalesSummary.salesCashProcurementDeduction > 0
          ? `Kas fisik sesuai sistem (termasuk pengadaan Kas Penjualan -Rp ${shiftSalesSummary.salesCashProcurementDeduction.toLocaleString('id-ID')})`
          : 'Kas fisik sesuai dengan sistem'),
      denominations: denominationRows,
      status: hasDiscrepancy ? 'Menunggu Approval Tutup Kasir' : 'Ditutup (Sesuai)',
      transactionCount: shiftSalesSummary.trxCount
    };

    onCloseShift?.(closedShift);
    setShowCloseShiftModal(false);
  };

  const handleRunShiftSupabaseSync = async () => {
    if (!onSyncShiftsSupabase) return;
    setIsSyncingShifts(true);
    setShiftSyncToast(null);
    try {
      const res = await onSyncShiftsSupabase();
      if (res.isDemo) {
        setShiftSyncToast({
          type: 'warning',
          message:
            'Mode Demo / Sandbox aktif. Sinkronisasi Riwayat Shift ke Supabase produksi dinonaktifkan otomatis untuk menjaga isolasi data demo.'
        });
      } else if (res.success) {
        setShiftSyncToast({
          type: 'success',
          message: `Sinkronisasi 2-arah berhasil! Total ${res.count ?? cashierShifts.length} riwayat sesi shift kasir tersinkron dengan tabel "${shiftTableInput || DEFAULT_CASHIER_SHIFT_TABLE}" di Supabase.`
        });
      } else if (res.needsTableSetup) {
        setShiftSyncToast({
          type: 'warning',
          message: `Tabel "${shiftTableInput || DEFAULT_CASHIER_SHIFT_TABLE}" belum dibuat di Supabase. Silakan salin skrip SQL pada modal Skema SQL.`
        });
      } else {
        setShiftSyncToast({
          type: 'error',
          message: res.error || 'Gagal melakukan sinkronisasi Riwayat Shift ke Supabase.'
        });
      }
    } finally {
      setIsSyncingShifts(false);
    }
  };

  const handleSaveShiftTableName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isDemoSandbox) {
      setShiftSyncToast({
        type: 'warning',
        message: 'Konfigurasi tabel Supabase tidak dapat diubah saat Mode Demo Sandbox aktif.'
      });
      return;
    }
    const cleaned = shiftTableInput.trim() || DEFAULT_CASHIER_SHIFT_TABLE;
    setShiftTableInput(cleaned);
    setSupabaseConfig({ cashierShiftTable: cleaned });
    await handleRunShiftSupabaseSync();
  };

  const handleCopyShiftSchema = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_CASHIER_SHIFT_SQL_SCHEMA);
      setCopiedShiftSchema(true);
      setTimeout(() => setCopiedShiftSchema(false), 2500);
    } catch {
      setShiftSyncToast({
        type: 'warning',
        message: 'Gagal menyalin otomatis. Silakan blok dan salin teks SQL secara manual.'
      });
    }
  };

  // Helper: check if a LabTestRecord has already been paid/transacted in POS Kasir
  const isLabRecordPaidInPOS = useMemo(() => {
    const activeTrxs = (transactions || []).filter(
      (t) => t.status !== 'Dibatalkan' && t.status !== 'Diretur'
    );

    return (rec: LabTestRecord) => {
      const targetCartItemId = `LAB-FEE-${rec.id}`;
      const recPatientLower = (rec.patientName || '').trim().toLowerCase();

      return activeTrxs.some((trx) => {
        // 1. Exact match by LAB-FEE-{rec.id} item ID in transaction items
        const hasExactId = (trx.items || []).some((item) => item.id === targetCartItemId);
        if (hasExactId) return true;

        // 2. Fallback match: if transaction belongs to the same patient and contains a 'Biaya Cek Lab' item
        const trxCustLower = (trx.customerName || '').trim().toLowerCase();
        const isSamePatient =
          recPatientLower &&
          (trxCustLower === recPatientLower ||
            trxCustLower.includes(recPatientLower) ||
            recPatientLower.includes(trxCustLower));

        if (isSamePatient) {
          const hasLabFeeItem = (trx.items || []).some(
            (item) =>
              item.id === targetCartItemId ||
              (item.name &&
                item.name.toLowerCase().includes('biaya cek lab') &&
                (!item.id.startsWith('LAB-FEE-') ? trx.date === rec.date : item.id === targetCartItemId))
          );
          if (hasLabFeeItem) return true;
        }
        return false;
      });
    };
  }, [transactions]);

  const lastSilentLabSyncAtRef = useRef<number>(0);
  const triggerSilentLabSync = () => {
    if (!onSyncLabRecordsSupabase || isDemoSandbox || isDemoMode()) return;
    const now = Date.now();
    if (now - lastSilentLabSyncAtRef.current < 8000) return;
    lastSilentLabSyncAtRef.current = now;
    void onSyncLabRecordsSupabase().catch(() => {});
  };

  useEffect(() => {
    triggerSilentLabSync();
  }, [activePrescription?.id]);

  // All unpaid lab test records (ordered newest first)
  const allUnpaidLabRecords = useMemo(() => {
    if (!labRecords || labRecords.length === 0) return [];
    return labRecords.filter((rec) => !isLabRecordPaidInPOS(rec));
  }, [labRecords, isLabRecordPaidInPOS]);

  // Match only UNPAID lab test records for the currently selected customer / patient
  const matchingCustomerLabRecords = useMemo(() => {
    if (!allUnpaidLabRecords || allUnpaidLabRecords.length === 0) return [];
    const q = customer.trim().toLowerCase();
    const rmTarget = (selectedCustomerRmId || '').trim().toLowerCase();
    if ((!q || q === 'pelanggan umum' || q === 'reguler') && !rmTarget) return [];

    return allUnpaidLabRecords.filter((rec) => {
      const pName = (rec.patientName || '').trim().toLowerCase();
      const rm = (rec.rmId || '').trim().toLowerCase();
      if (rm && rmTarget && rm === rmTarget) return true;
      if (!q || q === 'pelanggan umum' || q === 'reguler') return false;
      const matchesCustomer =
        pName === q ||
        (rm && rm === q) ||
        (pName && pName.includes(q)) ||
        (pName && q.length >= 3 && q.includes(pName)) ||
        (rm && q.includes(rm));
      return Boolean(matchesCustomer);
    });
  }, [allUnpaidLabRecords, customer, selectedCustomerRmId]);

  const [pluInput, setPluInput] = useState('');
  const deferredPluInput = useDeferredValue(pluInput);
  const [selectedMed, setSelectedMed] = useState<Medicine | null>(null);
  const [showMedDropdown, setShowMedDropdown] = useState(false);
  const medDropdownRef = useRef<HTMLDivElement>(null);
  const [showPosBarcodeScanner, setShowPosBarcodeScanner] = useState(false);
  const [showNewMasterMedModal, setShowNewMasterMedModal] = useState(false);
  const [posScanNotice, setPosScanNotice] = useState<{
    type: 'success' | 'warning';
    text: string;
  } | null>(null);
  const [extraScannedPosMeds, setExtraScannedPosMeds] = useState<Medicine[]>([]);

  const [staffSearchQuery, setStaffSearchQuery] = useState('');
  const staffDropdownRef = useRef<HTMLDivElement>(null);

  const [serviceSearchQuery, setServiceSearchQuery] = useState('');
  const [showServiceDropdown, setShowServiceDropdown] = useState(false);
  const serviceDropdownRef = useRef<HTMLDivElement>(null);

  // Close customer, medicine, staff, and service dropdowns on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent | TouchEvent) {
      const target = event.target as Node;
      if (customerDropdownRef.current && !customerDropdownRef.current.contains(target)) {
        setShowCustomerDropdown(false);
      }
      if (medDropdownRef.current && !medDropdownRef.current.contains(target)) {
        setShowMedDropdown(false);
      }
      if (staffDropdownRef.current && !staffDropdownRef.current.contains(target)) {
        setShowStaffSelector(false);
      }
      if (serviceDropdownRef.current && !serviceDropdownRef.current.contains(target)) {
        setShowServiceDropdown(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, []);

  const [tuslah, setTuslah] = useState(0);
  const [embalase, setEmbalase] = useState(0);
  const [qty, setQty] = useState(1);
  const [unit, setUnit] = useState('Strip');
  const [choosePrice, setChoosePrice] = useState<'Harga Jual 1' | 'Harga Jual 2' | 'Harga Jual 3'>('Harga Jual 1');
  const [price, setPrice] = useState(0);
  const [itemDiscount, setItemDiscount] = useState(0);

  const [cart, setCart] = useState<CartItem[]>([]);
  const [description, setDescription] = useState('');
  const [posVoucherCode, setPosVoucherCode] = useState('');
  const [invoiceNo, setInvoiceNo] = useState(`INV-${Date.now().toString().slice(-6)}`);
  const [overallDiscount, setOverallDiscount] = useState(0);
  const [serviceCharge, setServiceCharge] = useState(0);
  const [chargeCC, setChargeCC] = useState(0);

  const isLabFeeAlreadyInCart = useMemo(() => {
    if (matchingCustomerLabRecords.length === 0) return false;
    return matchingCustomerLabRecords.every((rec) =>
      cart.some((c) => c.id === `LAB-FEE-${rec.id}`)
    );
  }, [cart, matchingCustomerLabRecords]);

  const buildLabCartItemFromRecord = (rec: LabTestRecord): CartItem => {
    const feeAmount =
      rec.cost && rec.cost > 0
        ? rec.cost
        : rec.items.reduce((s, it) => s + (Number(it.price) || 0), 0) +
            (rec.bhpItems || []).reduce(
              (s, b) => s + (b.includedInPackage ? 0 : Number(b.price) || 0),
              0
            ) ||
          50000;

    const consumedMap = new Map<string, LabConsumedProduct>();
    const addConsumedEntry = (
      medId: string | undefined,
      prodName: string | undefined,
      qtyVal: number | undefined,
      unitVal: string | undefined,
      unitPriceVal: number | undefined
    ) => {
      if (!medId) return;
      const med = medicines.find((m) => m.id === medId);
      const resolvedUnit = unitVal || med?.satuanKecil || med?.unit || 'Pcs';
      const factor = med ? Math.max(1, resolveMedicineUnitFactor(med, resolvedUnit)) : 1;
      const baseQty = Math.max(1, Math.round(Math.max(1, Number(qtyVal) || 1) * factor));
      const baseUnitLabel = med?.satuanKecil || med?.unit || resolvedUnit;
      const existing = consumedMap.get(medId);
      if (existing) {
        existing.qty += baseQty;
      } else {
        consumedMap.set(medId, {
          medicineId: medId,
          medicineName: prodName || med?.name || 'Produk Lab',
          qty: baseQty,
          unit: baseUnitLabel,
          unitPrice:
            unitPriceVal !== undefined && unitPriceVal > 0
              ? Math.round(unitPriceVal / factor)
              : Number(med?.sellPriceKlinik) || Number(med?.sellPrice) || 0,
          hpp: resolveMedicineItemUnitHpp(med, baseUnitLabel, 0)
        });
      }
    };

    rec.items.forEach((it) => {
      addConsumedEntry(it.productId, it.productName, it.productQty, it.productUnit, it.productUnitPrice);
    });
    (rec.bhpItems || []).forEach((bhp) => {
      addConsumedEntry(bhp.productId, bhp.productName, bhp.qty, bhp.unit, bhp.unitPrice);
    });

    const rawLabConsumedProducts = Array.from(consumedMap.values());
    const totalLabHpp = rawLabConsumedProducts.reduce(
      (sum, lp) => sum + (Number(lp.hpp) || 0) * (Number(lp.qty) || 0),
      0
    );

    const recordedByMed = getRecordedLabMutationsByMedId(rec.id, stockMutations);
    const labConsumedProducts: LabConsumedProduct[] = [];
    rawLabConsumedProducts.forEach((lp) => {
      const med = medicines.find((m) => m.id === lp.medicineId);
      const factor = med ? Math.max(1, resolveMedicineUnitFactor(med, lp.unit)) : 1;
      const expectedBase = Math.max(1, Number(lp.qty) || 1) * factor;
      const alreadyMutatedBase = recordedByMed.get(lp.medicineId) || 0;
      const remainingBase = Math.max(0, expectedBase - alreadyMutatedBase);
      if (remainingBase > 0) {
        labConsumedProducts.push({
          ...lp,
          qty: remainingBase,
          unit: med?.satuanKecil || med?.unit || lp.unit
        });
      }
    });

    const paramSummary = rec.items
      .map((i) => i.parameter)
      .filter(Boolean)
      .slice(0, 3)
      .join(', ');
    const itemName = `Biaya Cek Lab: ${paramSummary || 'Pemeriksaan POCT'}${
      rec.items.length > 3 ? '...' : ''
    } (${rec.patientName})`;

    return {
      id: `LAB-FEE-${rec.id}`,
      name: itemName,
      qty: 1,
      unit: 'Pemeriksaan',
      tuslah: 0,
      price: feeAmount,
      discount: 0,
      subtotal: feeAmount,
      hpp: totalLabHpp,
      labConsumedProducts: labConsumedProducts.length > 0 ? labConsumedProducts : undefined
    };
  };

  const handleAddLabFeeToCart = () => {
    if (matchingCustomerLabRecords.length === 0) {
      return;
    }

    const unpaidNotInCart = matchingCustomerLabRecords.filter(
      (rec) => !cart.some((c) => c.id === `LAB-FEE-${rec.id}`)
    );

    if (unpaidNotInCart.length === 0) {
      return;
    }

    const newLabCartItems: CartItem[] = unpaidNotInCart.map(buildLabCartItemFromRecord);
    setCart((prev) => [...prev, ...newLabCartItems]);
  };

  const handleQuickPickUnpaidLabRecord = (rec: LabTestRecord) => {
    if (rec.patientName) {
      setCustomer(rec.patientName);
    }
    if (rec.rmId) {
      setSelectedCustomerRmId(rec.rmId);
    }
    if (rec.doctorName && rec.doctorName.trim()) {
      setDoctor(rec.doctorName.trim());
    }
    setShowCustomerDropdown(false);
    setCart((prev) => {
      if (prev.some((c) => c.id === `LAB-FEE-${rec.id}`)) return prev;
      return [...prev, buildLabCartItemFromRecord(rec)];
    });
  };

  const posPaymentMethods = useMemo(
    () => getPosPaymentMethods(pharmacyProfile),
    [pharmacyProfile]
  );

  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [selectedPaymentMethodId, setSelectedPaymentMethodId] = useState<string>(
    () => getPosPaymentMethods(pharmacyProfile)[0]?.id || ''
  );
  const [paymentMethod, setPaymentMethod] = useState(
    () => getPosPaymentMethods(pharmacyProfile)[0]?.name || ''
  );
  const [subMethod, setSubMethod] = useState(
    () => {
      const first = getPosPaymentMethods(pharmacyProfile)[0];
      return first ? first.subLabel || first.name : '';
    }
  );
  const [payAmount, setPayAmount] = useState(0);
  const [posTermDays, setPosTermDays] = useState<number>(() =>
    resolvePaymentMethodTerm(getPosPaymentMethods(pharmacyProfile)[0]).days
  );
  const [posTermLabel, setPosTermLabel] = useState<string>(() =>
    resolvePaymentMethodTerm(getPosPaymentMethods(pharmacyProfile)[0]).termLabel
  );
  const [posDueDate, setPosDueDate] = useState<string>(() =>
    calculateDueDateFromTermDays(
      undefined,
      resolvePaymentMethodTerm(getPosPaymentMethods(pharmacyProfile)[0]).days
    )
  );
  const [lastFinishedTrx, setLastFinishedTrx] = useState<Transaction | null>(null);

  const selectedPaymentMethodConfig = useMemo<PaymentMethodConfig | undefined>(() => {
    return (
      posPaymentMethods.find((m) => m.id === selectedPaymentMethodId) ||
      posPaymentMethods.find((m) => m.name === paymentMethod) ||
      posPaymentMethods[0]
    );
  }, [posPaymentMethods, selectedPaymentMethodId, paymentMethod]);

  useEffect(() => {
    if (posPaymentMethods.length === 0) {
      if (selectedPaymentMethodId) setSelectedPaymentMethodId('');
      if (paymentMethod) setPaymentMethod('');
      if (subMethod) setSubMethod('');
      return;
    }
    const matched = posPaymentMethods.find((m) => m.id === selectedPaymentMethodId);
    if (!matched) {
      const first = posPaymentMethods[0];
      const firstTerm = resolvePaymentMethodTerm(first);
      setSelectedPaymentMethodId(first.id);
      setPaymentMethod(first.name);
      setSubMethod(first.subLabel || first.name);
      setPosTermDays(firstTerm.days);
      setPosTermLabel(firstTerm.termLabel);
      setPosDueDate(calculateDueDateFromTermDays(undefined, firstTerm.days));
      return;
    }
    const nextSub = matched.subLabel || matched.name;
    if (paymentMethod !== matched.name) {
      setPaymentMethod(matched.name);
    }
    if (subMethod !== nextSub) {
      setSubMethod(nextSub);
    }
  }, [posPaymentMethods, selectedPaymentMethodId, paymentMethod, subMethod]);

  const handlePrintReceipt = () => {
    if (lastFinishedTrx) {
      openPrintWindow('struk-pos', { trxId: lastFinishedTrx.id }, lastFinishedTrx);
    } else {
      openPrintWindow('struk-pos');
    }
  };

  // Fee configuration from Settings Submenu (or localStorage fallback)
  const currentFees = useMemo<FeeConfig>(() => {
    if (feeConfig) return feeConfig;
    const saved = demoGetItem('latisha_fee_config');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        return DEFAULT_FEE_CONFIG;
      }
    }
    return DEFAULT_FEE_CONFIG;
  }, [feeConfig]);

  // Filtered customer/mitra for autocomplete based on path (bounded to max 25 items to keep DOM fast)
  const filteredCustomers = useMemo(() => {
    const q = customer.trim().toLowerCase();
    if (!q || q === 'pelanggan umum') return [];
    if (posJalur === 'MITRA') {
      return mitraList
        .filter((m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q))
        .slice(0, 25);
    } else {
      const cleanTrim = customer.trim();
      const localMatches: Patient[] = [];
      for (const p of patients) {
        if (
          p.name.toLowerCase().includes(q) ||
          p.id.toLowerCase().includes(q) ||
          (p.noRm || '').toLowerCase().includes(q) ||
          p.nik?.includes(cleanTrim)
        ) {
          localMatches.push(p);
          if (localMatches.length >= 25 && remoteCustomerPatients.length === 0) break;
        }
      }
      const labWalkInMatches: Patient[] = [];
      for (const rec of labRecords) {
        const pName = (rec.patientName || '').trim();
        const rm = (rec.rmId || '').trim();
        if (!pName) continue;
        if (pName.toLowerCase().includes(q) || rm.toLowerCase().includes(q)) {
          const alreadyExists =
            localMatches.some((p) => p.name.toLowerCase() === pName.toLowerCase()) ||
            remoteCustomerPatients.some((p) => p.name.toLowerCase() === pName.toLowerCase()) ||
            labWalkInMatches.some((p) => p.name.toLowerCase() === pName.toLowerCase());
          if (!alreadyExists) {
            labWalkInMatches.push({
              id: rm || `LAB-PT-${rec.id}`,
              noRm: rm || undefined,
              nik: '-',
              name: pName,
              age: 30,
              gender: 'Laki-laki',
              birthDate: rec.date || '-',
              phone: '-',
              address: 'Pasien Pemeriksaan Cek Lab',
              allergy: 'Tidak Ada',
              category: 'Pasien Umum',
              registrationDate: rec.date || '-'
            });
          }
        }
      }
      if (remoteCustomerPatients.length === 0 && labWalkInMatches.length === 0) {
        return localMatches.slice(0, 25);
      }
      return deduplicatePatients([...remoteCustomerPatients, ...localMatches, ...labWalkInMatches]).slice(0, 25);
    }
  }, [posJalur, customer, mitraList, patients, remoteCustomerPatients, labRecords]);

  // List of medical services corresponding to Submenu Pengaturan Jasa Medis & Fee Layanan
  const availableServices: ResolvedTariffItem[] = useMemo(
    () => resolveAllTariffsWithRules(currentFees),
    [currentFees]
  );

  const [checkoutValidationError, setCheckoutValidationError] = useState<string | null>(null);

  // State Modal Antrian E-Resep di POS Kasir (Terintegrasi 2-arah dengan Supabase)
  const [showPrescriptionQueueModal, setShowPrescriptionQueueModal] = useState(false);
  const [rxQueueSearch, setRxQueueSearch] = useState('');
  const [isSyncingRxQueue, setIsSyncingRxQueue] = useState(false);
  const [rxQueueSyncNotice, setRxQueueSyncNotice] = useState<string | null>(null);
  const [pendingConfirmLoadRx, setPendingConfirmLoadRx] = useState<EPrescription | null>(null);
  const [editingQueueRx, setEditingQueueRx] = useState<EPrescription | null>(null);
  const [confirmDeleteQueueRxId, setConfirmDeleteQueueRxId] = useState<string | null>(null);
  const [isMutatingRxQueue, setIsMutatingRxQueue] = useState(false);

  const posPrescriptionQueue = useMemo(
    () => prescriptions.filter((rx) => isPrescriptionInPosQueue(rx)),
    [prescriptions]
  );

  const filteredPosPrescriptionQueue = useMemo(() => {
    const q = rxQueueSearch.trim().toLowerCase();
    if (!q) return posPrescriptionQueue;
    return posPrescriptionQueue.filter(
      (rx) =>
        rx.id.toLowerCase().includes(q) ||
        rx.patientName.toLowerCase().includes(q) ||
        (rx.rmId || '').toLowerCase().includes(q) ||
        (rx.doctorName || '').toLowerCase().includes(q) ||
        (rx.originFacility || '').toLowerCase().includes(q) ||
        rx.items.some((it) => it.name.toLowerCase().includes(q))
    );
  }, [posPrescriptionQueue, rxQueueSearch]);

  const handleSyncRxQueueFromSupabase = async (silent = false) => {
    if (!onSyncPrescriptionsSupabase) return;
    if (isDemoSandbox || isDemoMode()) {
      if (!silent) {
        setRxQueueSyncNotice('Mode Demo aktif: antrian E-Resep menggunakan data sandbox lokal.');
      }
      return;
    }
    setIsSyncingRxQueue(true);
    try {
      const res = await onSyncPrescriptionsSupabase();
      if (!silent) {
        if (res.needsTableSetup) {
          setRxQueueSyncNotice('Tabel riwayat_skrining_resep belum siap di Supabase.');
        } else if (!res.success) {
          setRxQueueSyncNotice(`Gagal sinkronisasi Supabase: ${res.error || 'Koneksi terganggu'}`);
        } else {
          setRxQueueSyncNotice(
            `Tersinkron dengan Supabase (${posPrescriptionQueue.length} resep siap diproses di POS).`
          );
        }
      }
    } finally {
      setIsSyncingRxQueue(false);
    }
  };

  const lastRxModalAutoSyncAtRef = useRef<number>(0);

  const handleOpenPrescriptionQueueModal = () => {
    setPendingConfirmLoadRx(null);
    setConfirmDeleteQueueRxId(null);
    setRxQueueSyncNotice(null);
    setShowPrescriptionQueueModal(true);
    const now = Date.now();
    if (now - lastRxModalAutoSyncAtRef.current >= 30000) {
      lastRxModalAutoSyncAtRef.current = now;
      void handleSyncRxQueueFromSupabase(true);
      triggerSilentLabSync();
    }
  };

  const handlePickRxFromQueue = (rx: EPrescription, forceReplace = false) => {
    if (!forceReplace && cart.length > 0 && activePrescription?.id !== rx.id) {
      setPendingConfirmLoadRx(rx);
      return;
    }
    lastLoadedPrescriptionSigRef.current = null;
    lastLoadedPrescriptionIdRef.current = null;
    setPendingConfirmLoadRx(null);
    setConfirmDeleteQueueRxId(null);
    setShowPrescriptionQueueModal(false);
    onSelectPrescriptionFromQueue?.(rx);
  };

  const handleSaveEditedQueueRx = async (updatedItems: PrescriptionItem[]) => {
    if (!editingQueueRx || !onUpdatePrescriptionInQueue) {
      setEditingQueueRx(null);
      return;
    }
    const targetRx = editingQueueRx;
    const updatedRx: EPrescription = {
      ...targetRx,
      items: updatedItems
    };
    setEditingQueueRx(null);
    setIsMutatingRxQueue(true);
    try {
      const res = await onUpdatePrescriptionInQueue(updatedRx);
      let noticeMsg = `Item obat E-Resep #${updatedRx.id} berhasil diperbarui (${updatedItems.length} item) & tersinkron ke POS, e-RME, Etiket, serta Supabase.`;
      let noticeType: 'success' | 'warning' = 'success';
      if (res?.isDemo) {
        noticeMsg = `Item obat E-Resep #${updatedRx.id} diperbarui (${updatedItems.length} item) & disinkronkan lokal (Mode Demo).`;
      } else if (res?.needsTableSetup) {
        noticeMsg = `Item obat E-Resep #${updatedRx.id} diperbarui secara lokal & tersinkron ke POS/e-RME (tabel riwayat_skrining_resep Supabase belum siap).`;
        noticeType = 'warning';
      } else if (res && !res.success) {
        noticeMsg = `Item obat E-Resep #${updatedRx.id} diperbarui di lokal & POS/e-RME, namun gagal sync cloud: ${res.error || 'Koneksi terganggu'}.`;
        noticeType = 'warning';
      }
      setRxQueueSyncNotice(noticeMsg);
      if (!showPrescriptionQueueModal) {
        setPosScanNotice({ type: noticeType, text: noticeMsg });
      }
    } finally {
      setIsMutatingRxQueue(false);
    }
  };

  const handleConfirmDeleteQueueRx = async (rx: EPrescription) => {
    if (!onDeletePrescriptionFromQueue) return;
    setIsMutatingRxQueue(true);
    try {
      const wasActiveInPos = activePrescription?.id === rx.id;
      const res = await onDeletePrescriptionFromQueue(rx.id);
      if (wasActiveInPos) {
        lastLoadedPrescriptionSigRef.current = null;
        lastLoadedPrescriptionIdRef.current = null;
        const remainingCart = cart.filter(
          (c) => c.id !== `ERESEP-${rx.id}` && c.prescriptionId !== rx.id
        );
        setCart(remainingCart);
        if (remainingCart.length === 0) {
          setPosJalur('REGULER');
          setCustomer('');
          setSelectedCustomerRmId('');
          setDoctor('Internal');
          setAssignedStaff([]);
          setDescription('');
        }
      }
      if (pendingConfirmLoadRx?.id === rx.id) {
        setPendingConfirmLoadRx(null);
      }
      setConfirmDeleteQueueRxId(null);

      if (res?.isDemo) {
        setRxQueueSyncNotice(
          `E-Resep #${rx.id} (${rx.patientName}) dihapus dari Antrian POS & disinkronkan lokal (Mode Demo).`
        );
      } else if (res?.needsTableSetup) {
        setRxQueueSyncNotice(
          `E-Resep #${rx.id} dihapus dari antrian lokal & disinkronkan ke POS/e-RME (tabel Supabase belum siap).`
        );
      } else if (res && !res.success) {
        setRxQueueSyncNotice(
          `E-Resep #${rx.id} dihapus lokal & di POS/e-RME, namun penghapusan cloud tertunda: ${res.error || 'Koneksi terganggu'}.`
        );
      } else {
        setRxQueueSyncNotice(
          `E-Resep #${rx.id} (${rx.patientName}) berhasil dihapus & disinkronkan ke Antrean Skrining, POS, e-RME, Etiket, dan Supabase.`
        );
      }
    } finally {
      setIsMutatingRxQueue(false);
    }
  };

  const allowZeroOrNegativeStock = Boolean(pharmacyProfile.allowPosZeroOrNegativeStock);

  const getMedUnitMultiplier = (med: Medicine, targetUnit?: string): number => {
    return resolveMedicineUnitFactor(med, targetUnit);
  };

  const getCartRequestedSmallQty = (medId: string, cartList: CartItem[]): number => {
    const med = posMedPoolMap.get(medId) || medicines.find((m) => m.id === medId);
    const directQty = cartList
      .filter((c) => c.id === medId && !c.id.startsWith('JASA-') && !c.id.startsWith('LAB-FEE-') && !c.isRacikan)
      .reduce((sum, c) => {
        const mult = med ? getMedUnitMultiplier(med, c.unit) : 1;
        return sum + Math.max(0, Number(c.qty) || 0) * mult;
      }, 0);
    const racikanQty = cartList.reduce((sum, c) => {
      if (!c.racikanConsumedProducts || c.racikanConsumedProducts.length === 0) return sum;
      const matched = c.racikanConsumedProducts
        .filter((rc) => rc.medicineId === medId)
        .reduce((s, rc) => {
          const mult = med ? getMedUnitMultiplier(med, rc.unit) : 1;
          return s + Math.max(0, Number(rc.qty) || 0) * Math.max(1, Number(c.qty) || 1) * mult;
        }, 0);
      return sum + matched;
    }, 0);
    const erepQty = cartList.reduce((sum, c) => {
      if (!c.prescriptionConsumedProducts || c.prescriptionConsumedProducts.length === 0) return sum;
      const matched = c.prescriptionConsumedProducts
        .filter((pc) => pc.medicineId === medId)
        .reduce((s, pc) => {
          const mult = med ? getMedUnitMultiplier(med, pc.unit) : 1;
          return s + Math.max(0, Number(pc.qty) || 0) * Math.max(1, Number(c.qty) || 1) * mult;
        }, 0);
      return sum + matched;
    }, 0);
    const labQty = cartList.reduce((sum, c) => {
      if (!c.labConsumedProducts || c.labConsumedProducts.length === 0) return sum;
      const matched = c.labConsumedProducts
        .filter((lp) => lp.medicineId === medId)
        .reduce((s, lp) => {
          const mult = med ? getMedUnitMultiplier(med, lp.unit) : 1;
          return s + Math.max(0, Number(lp.qty) || 0) * Math.max(1, Number(c.qty) || 1) * mult;
        }, 0);
      return sum + matched;
    }, 0);
    return directQty + racikanQty + erepQty + labQty;
  };

  const validatePosStockForAdd = (
    med: Medicine,
    addQty: number,
    targetUnit: string,
    currentCart: CartItem[]
  ): { ok: boolean; message?: string } => {
    if (allowZeroOrNegativeStock) return { ok: true };
    const available = Number(med.stock) || 0;
    const baseUnitLabel = med.satuanKecil || med.unit || 'Pcs';
    if (available <= 0) {
      return {
        ok: false,
        message: `Transaksi "${med.name}" diblokir: stok saat ini ${available} ${baseUnitLabel}. Aktifkan izin stok 0/minus (ON) di Pengaturan Sistem & Profil Fasilitas jika ingin menjual stok kosong.`
      };
    }
    const addSmallQty = Math.max(1, Number(addQty) || 1) * getMedUnitMultiplier(med, targetUnit);
    const alreadyInCart = getCartRequestedSmallQty(med.id, currentCart);
    if (alreadyInCart + addSmallQty > available) {
      return {
        ok: false,
        message: `Stok "${med.name}" tidak mencukupi: permintaan ${alreadyInCart + addSmallQty} ${baseUnitLabel} melebihi stok tersedia (${available} ${baseUnitLabel}).`
      };
    }
    return { ok: true };
  };

  const posMedPoolMap = useMemo(() => {
    const map = new Map<string, Medicine>();
    medicines.forEach((m) => map.set(m.id, m));
    extraScannedPosMeds.forEach((m) => {
      if (!map.has(m.id)) map.set(m.id, m);
    });
    return map;
  }, [medicines, extraScannedPosMeds]);

  const insufficientStockItems = useMemo(() => {
    if (allowZeroOrNegativeStock) return [] as Array<{ id: string; name: string; stock: number; requested: number; unit: string }>;
    const requestedByMed = new Map<string, { name: string; requested: number }>();
    cart.forEach((item) => {
      if (item.id.startsWith('JASA-')) return;
      if (item.labConsumedProducts && item.labConsumedProducts.length > 0) {
        item.labConsumedProducts.forEach((lp) => {
          const med = posMedPoolMap.get(lp.medicineId);
          if (!med) return;
          const addUnits =
            Math.max(0, Number(lp.qty) || 0) *
            Math.max(1, Number(item.qty) || 1) *
            getMedUnitMultiplier(med, lp.unit);
          const prev = requestedByMed.get(med.id);
          requestedByMed.set(med.id, {
            name: med.name || lp.medicineName,
            requested: (prev?.requested || 0) + addUnits
          });
        });
        return;
      }
      if (item.id.startsWith('LAB-FEE-')) return;
      if (item.racikanConsumedProducts && item.racikanConsumedProducts.length > 0) {
        item.racikanConsumedProducts.forEach((rc) => {
          const med = posMedPoolMap.get(rc.medicineId);
          if (!med) return;
          const addUnits =
            Math.max(0, Number(rc.qty) || 0) *
            Math.max(1, Number(item.qty) || 1) *
            getMedUnitMultiplier(med, rc.unit);
          const prev = requestedByMed.get(med.id);
          requestedByMed.set(med.id, {
            name: med.name || rc.medicineName,
            requested: (prev?.requested || 0) + addUnits
          });
        });
        return;
      }
      if (item.prescriptionConsumedProducts && item.prescriptionConsumedProducts.length > 0) {
        item.prescriptionConsumedProducts.forEach((pc) => {
          const med = posMedPoolMap.get(pc.medicineId);
          if (!med) return;
          const addUnits =
            Math.max(0, Number(pc.qty) || 0) *
            Math.max(1, Number(item.qty) || 1) *
            getMedUnitMultiplier(med, pc.unit);
          const prev = requestedByMed.get(med.id);
          requestedByMed.set(med.id, {
            name: med.name || pc.medicineName,
            requested: (prev?.requested || 0) + addUnits
          });
        });
        return;
      }
      const med = posMedPoolMap.get(item.id);
      if (!med) return;
      const addUnits = Math.max(0, Number(item.qty) || 0) * getMedUnitMultiplier(med, item.unit);
      const prev = requestedByMed.get(med.id);
      requestedByMed.set(med.id, {
        name: med.name || item.name,
        requested: (prev?.requested || 0) + addUnits
      });
    });

    const flagged: Array<{ id: string; name: string; stock: number; requested: number; unit: string }> = [];
    requestedByMed.forEach((entry, medId) => {
      const med = posMedPoolMap.get(medId);
      if (!med) return;
      const avail = Number(med.stock) || 0;
      if (avail <= 0 || entry.requested > avail) {
        flagged.push({
          id: medId,
          name: entry.name,
          stock: avail,
          requested: entry.requested,
          unit: med.satuanKecil || med.unit || 'Pcs'
        });
      }
    });
    return flagged;
  }, [allowZeroOrNegativeStock, cart, posMedPoolMap]);

  const insufficientStockIdSet = useMemo(
    () => new Set(insufficientStockItems.map((it) => it.id)),
    [insufficientStockItems]
  );

  const missingRequiredStaffServices = useMemo(() => {
    return cart.filter((item) => {
      if (!isJasaCartItem(item)) return false;
      if (Array.isArray(item.fee_allocations) && item.fee_allocations.length > 0) {
        return item.fee_allocations.some(
          (alloc) =>
            Boolean(alloc.wajib_pilih_petugas) &&
            normalizeServiceFeeRole(alloc.penerima_role) !== 'non_petugas' &&
            !String(alloc.petugas_id || '').trim()
        );
      }
      return (
        Boolean(item.wajib_pilih_petugas) &&
        normalizeServiceFeeRole(item.penerima_role) !== 'non_petugas' &&
        !String(item.petugas_id || '').trim()
      );
    });
  }, [cart]);

  useEffect(() => {
    if (missingRequiredStaffServices.length === 0 && insufficientStockItems.length === 0) {
      setCheckoutValidationError(null);
    }
  }, [missingRequiredStaffServices.length, insufficientStockItems.length, allowZeroOrNegativeStock]);

  // Sinkronisasi otomatis pembagian jasa item keranjang POS dari Petugas Layanan (Header POS / RME / Ruang Periksa)
  useEffect(() => {
    setCart((prev) => {
      if (prev.length === 0) return prev;
      let anyChanged = false;
      const next = prev.map((item) => {
        if (!isJasaCartItem(item)) return item;
        const synced = syncJasaCartItemWithAssignedStaff(item, assignedStaff, staffList);
        if (synced.changed) {
          anyChanged = true;
          return synced.item;
        }
        return item;
      });
      return anyChanged ? next : prev;
    });
  }, [assignedStaff, staffList]);

  const computeCartItemDiscountRupiah = (
    unitPrice: number,
    itemQty: number,
    itemExtraFee: number,
    discountType: 'nominal' | 'persen',
    discountValue: number
  ): { discount: number; discountValue: number } => {
    const grossBase = Math.max(0, Math.round(Number(unitPrice) || 0) * Math.max(1, Number(itemQty) || 1));
    const maxCap = grossBase + Math.max(0, Number(itemExtraFee) || 0);
    if (discountType === 'persen') {
      const pct = Math.max(0, Math.min(100, Number(discountValue) || 0));
      const discRp = Math.min(maxCap, Math.round((grossBase * pct) / 100));
      return { discount: discRp, discountValue: pct };
    }
    const discRp = Math.max(0, Math.min(maxCap, Math.round(Number(discountValue) || 0)));
    return { discount: discRp, discountValue: discRp };
  };

  const recomputeServiceCartSnapshot = (
    item: CartItem,
    nextAllocations: CartServiceFeeAllocation[],
    nextQty: number
  ): CartItem => {
    const cleanQty = Math.max(1, Number(nextQty) || 1);
    const price = Math.max(0, Number(item.price) || 0);
    const tuslahVal = Number(item.tuslah) || 0;
    const embalaseVal = Number(item.embalase) || 0;
    const discType = item.discountType || 'nominal';
    const rawDiscVal =
      discType === 'persen' ? Number(item.discountValue ?? 0) : Number(item.discountValue ?? item.discount ?? 0);
    const { discount: resolvedDiscount, discountValue: resolvedDiscountVal } =
      computeCartItemDiscountRupiah(price, cleanQty, tuslahVal + embalaseVal, discType, rawDiscVal);
    const subtotal = Math.max(0, price * cleanQty + tuslahVal + embalaseVal - resolvedDiscount);

    const updatedAllocations = nextAllocations.map((alloc) => {
      const role = normalizeServiceFeeRole(alloc.penerima_role);
      const tipeFee = normalizeServiceFeeType(alloc.tipe_fee);
      const nilaiFee = role === 'non_petugas' ? 0 : Math.max(0, Number(alloc.nilai_fee) || 0);
      const { unitFee, totalFee } =
        role === 'non_petugas'
          ? { unitFee: 0, totalFee: 0 }
          : calculateDiscountedServiceFee({
              unitPrice: price,
              qty: cleanQty,
              subtotalAfterDiscount: subtotal,
              tipeFee,
              nilaiFee
            });
      return {
        ...alloc,
        penerima_role: role,
        tipe_fee: tipeFee,
        nilai_fee: nilaiFee,
        nominal_fee_satuan: unitFee,
        total_fee_item: totalFee
      };
    });

    const selectedAllocs = updatedAllocations.filter(
      (a) => normalizeServiceFeeRole(a.penerima_role) !== 'non_petugas' && Boolean(String(a.petugas_id || '').trim())
    );
    const primaryAlloc =
      selectedAllocs[0] ||
      updatedAllocations.find((a) => normalizeServiceFeeRole(a.penerima_role) !== 'non_petugas') ||
      updatedAllocations[0];

    const totalStaffUnitFee = selectedAllocs.reduce((sum, a) => sum + a.nominal_fee_satuan, 0);
    const totalStaffFeeItem = selectedAllocs.reduce((sum, a) => sum + a.total_fee_item, 0);
    const netUnitPrice = Math.round(subtotal / cleanQty);
    const feeFasilitasSatuan = Math.max(0, netUnitPrice - totalStaffUnitFee);
    const totalFeeFasilitas = Math.max(0, subtotal - totalStaffFeeItem);

    const selectedNames = Array.from(
      new Set(selectedAllocs.map((a) => a.nama_petugas).filter(Boolean))
    ).join(', ');
    const selectedRoles = Array.from(
      new Set(selectedAllocs.map((a) => a.role_petugas).filter(Boolean))
    ).join(', ');

    return {
      ...item,
      qty: cleanQty,
      discount: resolvedDiscount,
      discountType: discType,
      discountValue: resolvedDiscountVal,
      subtotal,
      fee_allocations: updatedAllocations,
      penerima_role: primaryAlloc?.penerima_role || item.penerima_role || 'non_petugas',
      wajib_pilih_petugas: updatedAllocations.some(
        (a) => a.wajib_pilih_petugas && a.penerima_role !== 'non_petugas'
      ),
      tipe_fee: primaryAlloc?.tipe_fee || item.tipe_fee || 'nominal',
      nilai_fee: primaryAlloc?.nilai_fee ?? item.nilai_fee ?? 0,
      petugas_id: selectedAllocs[0]?.petugas_id || '',
      nama_petugas: selectedNames,
      role_petugas: selectedRoles,
      nominal_fee_satuan: totalStaffUnitFee,
      total_fee_item: totalStaffFeeItem,
      fee_fasilitas_satuan: feeFasilitasSatuan,
      total_fee_fasilitas: totalFeeFasilitas
    };
  };

  const handleToggleService = (srv: ResolvedTariffItem) => {
    const rules =
      Array.isArray(srv.fee_recipients) && srv.fee_recipients.length > 0
        ? srv.fee_recipients
        : [
            {
              id: 'RCP-1',
              penerima_role: srv.penerima_role,
              wajib_pilih_petugas: srv.wajib_pilih_petugas,
              tipe_fee: srv.tipe_fee,
              nilai_fee: srv.nilai_fee
            }
          ];

    const initialAllocations: CartServiceFeeAllocation[] = rules.map((r, rIdx) => {
      const role = normalizeServiceFeeRole(r.penerima_role || 'non_petugas');
      const tipeFee = normalizeServiceFeeType(r.tipe_fee || 'nominal');
      const nilaiFee = role === 'non_petugas' ? 0 : Math.max(0, Number(r.nilai_fee) || 0);
      const unitFee = role === 'non_petugas' ? 0 : calculateUnitServiceFee(srv.price, tipeFee, nilaiFee);
      const totalFee = role === 'non_petugas' ? 0 : calculateTotalServiceFee(unitFee, 1);
      const eligibleStaff =
        role !== 'non_petugas' ? filterEligibleStaffForService(staffList, role) : [];
      const preMatched =
        role !== 'non_petugas'
          ? eligibleStaff.find((st) => assignedStaff.some((a) => a.staffId === st.id))
          : undefined;

      return {
        rule_id: r.id || `RCP-${rIdx + 1}`,
        penerima_role: role,
        wajib_pilih_petugas: role === 'non_petugas' ? false : Boolean(r.wajib_pilih_petugas),
        tipe_fee: tipeFee,
        nilai_fee: nilaiFee,
        nominal_fee_satuan: unitFee,
        total_fee_item: totalFee,
        petugas_id: preMatched?.id || '',
        nama_petugas: preMatched?.name || '',
        role_petugas: preMatched?.role || ''
      };
    });

    const baseItem: CartItem = {
      id: srv.id,
      name: srv.name,
      qty: 1,
      unit: 'Layanan',
      tuslah: 0,
      price: srv.price,
      is_dynamic_price: srv.is_dynamic_price,
      discount: 0,
      subtotal: srv.price,
      hpp: 0
    };

    const newItem = recomputeServiceCartSnapshot(baseItem, initialAllocations, 1);
    setCart((prev) => {
      const exists = prev.some((c) => c.id === srv.id);
      if (exists) {
        return prev.filter((c) => c.id !== srv.id);
      }
      return [...prev, newItem];
    });
    setCheckoutValidationError(null);
  };

  const handleUpdateServiceItemPrice = (cartIdx: number, nextPrice: number) => {
    const cleanPrice = Math.max(0, Math.round(Number(nextPrice) || 0));
    setCart((prev) =>
      prev.map((item, i) => {
        if (i !== cartIdx || !isJasaCartItem(item)) return item;
        const matchedSrv = availableServices.find((s) => s.id === item.id);
        const allowDynamic =
          !isFixedAdminTariff(matchedSrv || item) &&
          (item.is_dynamic_price !== undefined
            ? Boolean(item.is_dynamic_price)
            : matchedSrv
              ? matchedSrv.is_dynamic_price
              : true);
        if (!allowDynamic) return item;

        const nextItemBase: CartItem = {
          ...item,
          price: cleanPrice
        };
        const allocations: CartServiceFeeAllocation[] =
          Array.isArray(item.fee_allocations) && item.fee_allocations.length > 0
            ? item.fee_allocations
            : [
                {
                  rule_id: 'RCP-1',
                  penerima_role: normalizeServiceFeeRole(item.penerima_role || 'non_petugas'),
                  wajib_pilih_petugas: Boolean(item.wajib_pilih_petugas),
                  tipe_fee: normalizeServiceFeeType(item.tipe_fee || 'nominal'),
                  nilai_fee: Number(item.nilai_fee ?? item.nominal_fee_satuan ?? 0),
                  nominal_fee_satuan: Number(item.nominal_fee_satuan) || 0,
                  total_fee_item: Number(item.total_fee_item) || 0,
                  petugas_id: item.petugas_id || '',
                  nama_petugas: item.nama_petugas || '',
                  role_petugas: item.role_petugas || ''
                }
              ];
        return recomputeServiceCartSnapshot(nextItemBase, allocations, item.qty);
      })
    );
    setCheckoutValidationError(null);
  };

  const handleUpdateServiceAllocationFeeRule = (
    cartIdx: number,
    allocIdx: number,
    patch: { tipe_fee?: ServiceFeeType; nilai_fee?: number }
  ) => {
    setCart((prev) =>
      prev.map((item, i) => {
        if (i !== cartIdx || !isJasaCartItem(item)) return item;
        const itemPrice = Math.max(0, Number(item.price) || 0);
        const allocations: CartServiceFeeAllocation[] =
          Array.isArray(item.fee_allocations) && item.fee_allocations.length > 0
            ? item.fee_allocations
            : [
                {
                  rule_id: 'RCP-1',
                  penerima_role: normalizeServiceFeeRole(item.penerima_role || 'Dokter'),
                  wajib_pilih_petugas: Boolean(item.wajib_pilih_petugas),
                  tipe_fee: normalizeServiceFeeType(item.tipe_fee || 'nominal'),
                  nilai_fee: Number(item.nilai_fee ?? item.nominal_fee_satuan ?? 0),
                  nominal_fee_satuan: Number(item.nominal_fee_satuan) || 0,
                  total_fee_item: Number(item.total_fee_item) || 0,
                  petugas_id: item.petugas_id || '',
                  nama_petugas: item.nama_petugas || '',
                  role_petugas: item.role_petugas || ''
                }
              ];

        const nextAllocations = allocations.map((alloc, aIdx) => {
          if (aIdx !== allocIdx) return alloc;
          const nextType =
            patch.tipe_fee !== undefined
              ? normalizeServiceFeeType(patch.tipe_fee)
              : normalizeServiceFeeType(alloc.tipe_fee);
          let nextNilai =
            patch.nilai_fee !== undefined
              ? Math.max(0, Number(patch.nilai_fee) || 0)
              : Math.max(0, Number(alloc.nilai_fee) || 0);

          if (patch.tipe_fee === 'persen' && alloc.tipe_fee === 'nominal' && patch.nilai_fee === undefined) {
            if (itemPrice > 0 && alloc.nilai_fee > 0) {
              nextNilai = Math.min(100, Math.round((alloc.nilai_fee / itemPrice) * 1000) / 10);
            } else if (nextNilai > 100) {
              nextNilai = 0;
            }
          } else if (patch.tipe_fee === 'nominal' && alloc.tipe_fee === 'persen' && patch.nilai_fee === undefined) {
            if (itemPrice > 0 && alloc.nilai_fee <= 100) {
              nextNilai = Math.round((itemPrice * alloc.nilai_fee) / 100);
            }
          } else if (nextType === 'persen' && nextNilai > 100) {
            nextNilai = 100;
          }

          return {
            ...alloc,
            tipe_fee: nextType,
            nilai_fee: nextNilai
          };
        });

        return recomputeServiceCartSnapshot(item, nextAllocations, item.qty);
      })
    );
    setCheckoutValidationError(null);
  };

  const handleUpdateServiceAllocationStaff = (
    cartIdx: number,
    allocIdx: number,
    selectedStaffId: string
  ) => {
    setCart((prev) =>
      prev.map((item, i) => {
        if (i !== cartIdx) return item;
        const allocations: CartServiceFeeAllocation[] =
          Array.isArray(item.fee_allocations) && item.fee_allocations.length > 0
            ? item.fee_allocations
            : [
                {
                  rule_id: 'RCP-1',
                  penerima_role: normalizeServiceFeeRole(item.penerima_role || 'Dokter'),
                  wajib_pilih_petugas: Boolean(item.wajib_pilih_petugas),
                  tipe_fee: normalizeServiceFeeType(item.tipe_fee || 'nominal'),
                  nilai_fee: Number(item.nilai_fee ?? item.nominal_fee_satuan ?? 0),
                  nominal_fee_satuan: Number(item.nominal_fee_satuan) || 0,
                  total_fee_item: Number(item.total_fee_item) || 0,
                  petugas_id: item.petugas_id || '',
                  nama_petugas: item.nama_petugas || '',
                  role_petugas: item.role_petugas || ''
                }
              ];

        const nextAllocations = allocations.map((alloc, aIdx) => {
          if (aIdx !== allocIdx) return alloc;
          const eligible = filterEligibleStaffForService(staffList, alloc.penerima_role);
          const matched = eligible.find((s) => s.id === selectedStaffId);
          return {
            ...alloc,
            petugas_id: matched?.id || '',
            nama_petugas: matched?.name || '',
            role_petugas: matched?.role || ''
          };
        });

        return recomputeServiceCartSnapshot(item, nextAllocations, item.qty);
      })
    );
    setCheckoutValidationError(null);
  };

  const handleUpdateCartItemQty = (cartIdx: number, nextQty: number) => {
    const cleanQty = Math.max(1, Math.floor(Number(nextQty) || 1));
    const targetItem = cart[cartIdx];
    if (targetItem && !allowZeroOrNegativeStock && !isJasaCartItem(targetItem)) {
      const otherCart = cart.filter((_, idx) => idx !== cartIdx);
      const compositeConsumed =
        targetItem.labConsumedProducts ||
        targetItem.racikanConsumedProducts ||
        targetItem.prescriptionConsumedProducts;
      if (compositeConsumed && compositeConsumed.length > 0) {
        for (const comp of compositeConsumed) {
          const med = posMedPoolMap.get(comp.medicineId);
          if (!med) continue;
          const compAddQty = Math.max(0, Number(comp.qty) || 0) * cleanQty;
          if (compAddQty <= 0) continue;
          const check = validatePosStockForAdd(
            med,
            compAddQty,
            comp.unit || med.satuanKecil || med.unit || 'Pcs',
            otherCart
          );
          if (!check.ok) {
            setCheckoutValidationError(check.message || 'Stok produk tidak mencukupi.');
            return;
          }
        }
      } else if (!targetItem.id.startsWith('LAB-FEE-')) {
        const med = posMedPoolMap.get(targetItem.id);
        if (med) {
          const check = validatePosStockForAdd(med, cleanQty, targetItem.unit, otherCart);
          if (!check.ok) {
            setCheckoutValidationError(check.message || 'Stok produk tidak mencukupi.');
            return;
          }
        }
      }
    }
    setCart((prev) =>
      prev.map((item, i) => {
        if (i !== cartIdx) return item;
        const discType = item.discountType || 'nominal';
        const rawDiscVal =
          discType === 'persen' ? Number(item.discountValue ?? 0) : Number(item.discountValue ?? item.discount ?? 0);
        const { discount: nextDiscount, discountValue: nextDiscVal } = computeCartItemDiscountRupiah(
          item.price,
          cleanQty,
          (item.tuslah || 0) + (item.embalase || 0),
          discType,
          rawDiscVal
        );
        const nextSubtotal = Math.max(
          0,
          Number(item.price) * cleanQty +
            (Number(item.tuslah) || 0) +
            (Number(item.embalase) || 0) -
            nextDiscount
        );
        if (!isJasaCartItem(item)) {
          return {
            ...item,
            qty: cleanQty,
            discount: nextDiscount,
            discountType: discType,
            discountValue: nextDiscVal,
            subtotal: nextSubtotal
          };
        }
        if (Array.isArray(item.fee_allocations) && item.fee_allocations.length > 0) {
          return recomputeServiceCartSnapshot(item, item.fee_allocations, cleanQty);
        }
        const role = normalizeServiceFeeRole(item.penerima_role || 'non_petugas');
        const tipeFee = normalizeServiceFeeType(item.tipe_fee || 'nominal');
        const nilaiFee =
          role === 'non_petugas' ? 0 : Number(item.nilai_fee ?? item.nominal_fee_satuan ?? 0);
        const { unitFee, totalFee } =
          role === 'non_petugas'
            ? { unitFee: 0, totalFee: 0 }
            : calculateDiscountedServiceFee({
                unitPrice: item.price,
                qty: cleanQty,
                subtotalAfterDiscount: nextSubtotal,
                tipeFee,
                nilaiFee
              });
        const netUnitPrice = Math.round(nextSubtotal / cleanQty);
        const feeFasilitasSatuan = Math.max(0, netUnitPrice - unitFee);
        const totalFeeFasilitas = Math.max(0, nextSubtotal - totalFee);
        return {
          ...item,
          qty: cleanQty,
          discount: nextDiscount,
          discountType: discType,
          discountValue: nextDiscVal,
          subtotal: nextSubtotal,
          nominal_fee_satuan: unitFee,
          total_fee_item: totalFee,
          fee_fasilitas_satuan: feeFasilitasSatuan,
          total_fee_fasilitas: totalFeeFasilitas
        };
      })
    );
  };

  const handleUpdateCartItemDiscount = (
    cartIdx: number,
    patch: { discountType?: 'nominal' | 'persen'; discountValue?: number }
  ) => {
    setCart((prev) =>
      prev.map((item, i) => {
        if (i !== cartIdx) return item;
        const currentType = item.discountType || 'nominal';
        const nextType = patch.discountType ?? currentType;
        const grossBase = Math.max(0, (Number(item.price) || 0) * Math.max(1, Number(item.qty) || 1));

        let nextRawValue: number;
        if (patch.discountValue !== undefined) {
          nextRawValue = patch.discountValue;
        } else if (nextType === 'persen' && currentType === 'nominal') {
          nextRawValue =
            grossBase > 0 && item.discount > 0
              ? Math.min(100, Math.round((item.discount / grossBase) * 1000) / 10)
              : 0;
        } else if (nextType === 'nominal' && currentType === 'persen') {
          nextRawValue = Math.max(0, Math.round(Number(item.discount) || 0));
        } else {
          nextRawValue = nextType === 'persen' ? Number(item.discountValue ?? 0) : Number(item.discount ?? 0);
        }

        const { discount: nextDiscount, discountValue: cleanDiscVal } = computeCartItemDiscountRupiah(
          item.price,
          item.qty,
          (item.tuslah || 0) + (item.embalase || 0),
          nextType,
          nextRawValue
        );
        const nextSubtotal = Math.max(
          0,
          (Number(item.price) || 0) * Math.max(1, Number(item.qty) || 1) +
            (Number(item.tuslah) || 0) +
            (Number(item.embalase) || 0) -
            nextDiscount
        );

        const updatedBase: CartItem = {
          ...item,
          discount: nextDiscount,
          discountType: nextType,
          discountValue: cleanDiscVal,
          subtotal: nextSubtotal
        };

        if (isJasaCartItem(updatedBase)) {
          if (Array.isArray(updatedBase.fee_allocations) && updatedBase.fee_allocations.length > 0) {
            return recomputeServiceCartSnapshot(updatedBase, updatedBase.fee_allocations, updatedBase.qty);
          }
          const role = normalizeServiceFeeRole(updatedBase.penerima_role || 'non_petugas');
          const tipeFee = normalizeServiceFeeType(updatedBase.tipe_fee || 'nominal');
          const nilaiFee =
            role === 'non_petugas' ? 0 : Number(updatedBase.nilai_fee ?? updatedBase.nominal_fee_satuan ?? 0);
          const cleanQty = Math.max(1, Number(updatedBase.qty) || 1);
          const { unitFee, totalFee } =
            role === 'non_petugas'
              ? { unitFee: 0, totalFee: 0 }
              : calculateDiscountedServiceFee({
                  unitPrice: updatedBase.price,
                  qty: cleanQty,
                  subtotalAfterDiscount: nextSubtotal,
                  tipeFee,
                  nilaiFee
                });
          const netUnitPrice = Math.round(nextSubtotal / cleanQty);
          return {
            ...updatedBase,
            nominal_fee_satuan: unitFee,
            total_fee_item: totalFee,
            fee_fasilitas_satuan: Math.max(0, netUnitPrice - unitFee),
            total_fee_fasilitas: Math.max(0, nextSubtotal - totalFee)
          };
        }
        return updatedBase;
      })
    );
  };

  // Price Resolver
  const resolvePrice = (med: Medicine, priceType: string, targetUnit: string) => {
    if (!med) return 0;
    const factor = resolveMedicineUnitFactor(med, targetUnit);

    if (priceType === 'Harga Jual 3') {
      const mitraPrice = resolveMitraPriceForUnit(med, targetUnit, factor);
      if (mitraPrice > 0) return mitraPrice;
      const fallbackKecil = Math.round((Number(med.sellPrice) || 0) * 0.9);
      return factor > 1 ? Math.round(fallbackKecil * factor) : fallbackKecil;
    }

    let baseKecil = med.sellPrice;
    if (priceType === 'Harga Jual 2') {
      baseKecil = med.sellPriceKlinik || Math.round(med.sellPrice * 0.95);
    }

    if (factor > 1) {
      return Math.round(baseKecil * factor);
    }
    return baseKecil;
  };

  // Sync pricing tier when posJalur changes
  useEffect(() => {
    let pType: 'Harga Jual 1' | 'Harga Jual 2' | 'Harga Jual 3' = 'Harga Jual 1';
    if (posJalur === 'MITRA') pType = 'Harga Jual 3';
    else if (posJalur === 'KLINIK') pType = 'Harga Jual 2';

    setChoosePrice(pType);
    if (selectedMed) {
      setPrice(resolvePrice(selectedMed, pType, unit));
    }
  }, [posJalur]);

  // Sinkronisasi otomatis item terpilih & keranjang POS aktif saat Master Obat diperbarui
  useEffect(() => {
    if (!medicines || medicines.length === 0) return;
    const medById = new Map<string, Medicine>();
    medicines.forEach((m) => {
      if (m.id) medById.set(m.id, m);
    });

    if (selectedMed?.id) {
      const latestSelected = medById.get(selectedMed.id);
      if (latestSelected && latestSelected !== selectedMed) {
        setSelectedMed(latestSelected);
        if (pluInput.trim() === selectedMed.name.trim()) {
          setPluInput(latestSelected.name);
        }
        setPrice(resolvePrice(latestSelected, choosePrice, unit));
      }
    }

    setCart((prevCart) => {
      if (!prevCart || prevCart.length === 0) return prevCart;
      let anyChanged = false;
      const nextCart = prevCart.map((item) => {
        let updated = item;
        let itemChanged = false;

        const syncConsumed = (list?: LabConsumedProduct[]) => {
          if (!Array.isArray(list) || list.length === 0) return { list, changed: false };
          let listChanged = false;
          const mapped = list.map((lp) => {
            const latest = medById.get(lp.medicineId);
            if (!latest || lp.medicineName === latest.name) return lp;
            listChanged = true;
            return { ...lp, medicineName: latest.name };
          });
          return { list: listChanged ? mapped : list, changed: listChanged };
        };

        const labRes = syncConsumed(item.labConsumedProducts);
        if (labRes.changed) {
          itemChanged = true;
          updated = { ...updated, labConsumedProducts: labRes.list };
        }
        const racikRes = syncConsumed(item.racikanConsumedProducts);
        if (racikRes.changed) {
          itemChanged = true;
          updated = { ...updated, racikanConsumedProducts: racikRes.list };
        }
        const rxRes = syncConsumed(item.prescriptionConsumedProducts);
        if (rxRes.changed) {
          itemChanged = true;
          updated = { ...updated, prescriptionConsumedProducts: rxRes.list };
        }

        const latestMed = medById.get(item.id);
        if (latestMed && !item.isRacikan && !item.isEresepSummary) {
          const nextKekuatan = latestMed.kekuatan ?? item.kekuatan;
          const nextHpp = resolveMedicineItemUnitHpp(latestMed, item.unit, item.hpp);
          const nextOwnership = latestMed.ownershipType || 'MILIK_SENDIRI';
          const nextConsignorId =
            nextOwnership === 'KONSINYASI' ? latestMed.consignorId || '' : undefined;
          const nextConsignorName =
            nextOwnership === 'KONSINYASI' ? latestMed.consignorName || '' : undefined;

          if (
            updated.name !== latestMed.name ||
            (updated.kekuatan || '') !== (nextKekuatan || '') ||
            Math.round(Number(updated.hpp) || 0) !== Math.round(Number(nextHpp) || 0) ||
            (updated.ownershipType || 'MILIK_SENDIRI') !== nextOwnership ||
            (updated.consignorId || '') !== (nextConsignorId || '') ||
            (updated.consignorName || '') !== (nextConsignorName || '')
          ) {
            itemChanged = true;
            updated = {
              ...updated,
              name: latestMed.name,
              ...(nextKekuatan !== undefined ? { kekuatan: nextKekuatan } : {}),
              hpp: nextHpp,
              ownershipType: nextOwnership,
              consignorId: nextConsignorId,
              consignorName: nextConsignorName
            };
          }
        }

        if (itemChanged) anyChanged = true;
        return updated;
      });
      return anyChanged ? nextCart : prevCart;
    });
  }, [medicines]);

  // Helper to calculate fee rate per staff role based on feeConfig
  const getStaffFee = (staff: Staff): number => {
    const config = currentFees;
    if (staff.role === 'Dokter') {
      return config.doctorFee || 20000;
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

  const [showStaffSelector, setShowStaffSelector] = useState(false);

  const selectableStaffOptions = useMemo(() => {
    const baseList =
      staffList.length > 0
        ? staffList
        : ([
            { id: 'STF-01', name: 'apt. Mardin, S.Farm', role: 'APJ / Owner' },
            { id: 'STF-02', name: 'dr. Anis Prima Dewi', role: 'Dokter' },
            { id: 'STF-03', name: 'Ns. Siti Nurhaliza, S.Kep', role: 'Perawat' },
            { id: 'STF-04', name: 'Rina Kartika, A.Md.Farm', role: 'Apoteker' }
          ] as Staff[]);
    const q = staffSearchQuery.trim().toLowerCase();
    if (!q) return baseList;
    return baseList.filter(
      (st) =>
        st.name.toLowerCase().includes(q) ||
        (st.role || '').toLowerCase().includes(q)
    );
  }, [staffList, staffSearchQuery]);

  const filteredServices = useMemo(() => {
    const q = serviceSearchQuery.trim().toLowerCase();
    if (!q) return availableServices;
    return availableServices.filter(
      (srv) =>
        srv.name.toLowerCase().includes(q) ||
        (srv.category || '').toLowerCase().includes(q)
    );
  }, [availableServices, serviceSearchQuery]);

  const selectedServicesCount = useMemo(() => {
    const serviceIds = new Set(availableServices.map((s) => s.id));
    return cart.filter((c) => serviceIds.has(c.id)).length;
  }, [availableServices, cart]);

  const handleToggleAssignedStaff = (st: Staff) => {
    const isSelected = assignedStaff.some((s) => s.staffId === st.id);
    if (isSelected) {
      setAssignedStaff(assignedStaff.filter((s) => s.staffId !== st.id));
    } else {
      setAssignedStaff([
        ...assignedStaff,
        {
          staffId: st.id,
          staffName: st.name,
          role: st.role,
          fee: 0
        }
      ]);
      setStaffSearchQuery('');
    }
  };

  const handleSelectServiceFromDropdown = (srv: ResolvedTariffItem) => {
    handleToggleService(srv);
    setServiceSearchQuery('');
    setShowServiceDropdown(false);
  };

  // Keep latest master data in refs so background cloud/realtime sync of medicines, staff, or feeConfig
  // NEVER re-triggers the E-Resep loader and wipes out selected Jasa / extra items in the POS cart.
  const latestMedicinesRef = useRef<Medicine[]>(medicines);
  latestMedicinesRef.current = medicines;
  const latestStaffListRef = useRef<Staff[]>(staffList);
  latestStaffListRef.current = staffList;
  const latestCurrentFeesRef = useRef<FeeConfig>(currentFees);
  latestCurrentFeesRef.current = currentFees;
  const lastLoadedPrescriptionSigRef = useRef<string | null>(null);
  const lastLoadedPrescriptionIdRef = useRef<string | null>(null);

  // Load Incoming E-Prescription from POS Antrian E-Resep / Doctor's SOAP
  useEffect(() => {
    if (!activePrescription) {
      lastLoadedPrescriptionSigRef.current = null;
      lastLoadedPrescriptionIdRef.current = null;
      return;
    }

    const rxSignature = JSON.stringify({
      id: activePrescription.id,
      patientName: activePrescription.patientName,
      doctorName: activePrescription.doctorName,
      isExternalRx: Boolean(activePrescription.isExternalRx),
      items: (activePrescription.items || []).map((it) => ({
        medicineId: it.medicineId,
        name: it.name,
        qty: it.qty,
        unit: it.unit,
        price: it.price,
        tuslah: it.tuslah,
        embalase: it.embalase,
        isRacikan: Boolean(it.isRacikan),
        racikanName: it.racikanName,
        racikanType: it.racikanType,
        racikanIngredients: (it.racikanIngredients || []).map((ing) => ({
          medicineId: ing.medicineId,
          name: ing.name,
          totalQty: ing.totalQty,
          unit: ing.unit,
          price: ing.price,
          hpp: ing.hpp
        }))
      }))
    });

    // Jangan muat ulang / timpa keranjang POS jika E-Resep yang sama sudah dimuat (mencegah item Jasa hilang)
    if (lastLoadedPrescriptionSigRef.current === rxSignature) {
      return;
    }

    const isSameRxUpdated = lastLoadedPrescriptionIdRef.current === activePrescription.id;
    lastLoadedPrescriptionSigRef.current = rxSignature;
    lastLoadedPrescriptionIdRef.current = activePrescription.id;

    const medsPool = latestMedicinesRef.current;

    setPosJalur(activePrescription.isExternalRx ? 'REGULER' : 'KLINIK');
    setCustomer(activePrescription.patientName || 'Pasien Klinik');
    setSelectedCustomerRmId(activePrescription.rmId || '');
    setDoctor(activePrescription.doctorName || doctors[0]?.name || 'Internal');
    setDescription(`E-Resep #${activePrescription.id}`);

    // Hanya muat petugas yang dipilih secara eksplisit pada Petugas Bertugas (nominal fee dihitung murni dari item Jasa Layanan di keranjang POS)
    if (activePrescription.assignedStaff && activePrescription.assignedStaff.length > 0) {
      setAssignedStaff(activePrescription.assignedStaff.map((st) => ({ ...st, fee: 0 })));
    } else {
      setAssignedStaff([]);
    }

    const priceTier = activePrescription.isExternalRx ? 'Harga Jual 1' : 'Harga Jual 2';

    const consumedMap = new Map<string, LabConsumedProduct>();
    const appendConsumedProduct = (entry: LabConsumedProduct) => {
      const cleanQty = Math.max(0, Number(entry.qty) || 0);
      if (cleanQty <= 0) return;
      const unitKey = String(entry.unit || 'Pcs').trim().toLowerCase();
      const mapKey = `${entry.medicineId}::${unitKey}`;
      const existing = consumedMap.get(mapKey);
      if (existing) {
        existing.qty += cleanQty;
      } else {
        consumedMap.set(mapKey, {
          ...entry,
          qty: cleanQty
        });
      }
    };

    let totalRxPrice = 0;
    let totalRxTuslah = 0;
    let totalRxEmbalase = 0;
    let totalRxHpp = 0;

    (activePrescription.items || []).forEach((it, itemIdx) => {
      const resolvedItemFees = resolvePrescriptionItemFees(it, latestCurrentFeesRef.current);

      if (it.isRacikan || (it.racikanIngredients && it.racikanIngredients.length > 0)) {
        const consumedIngredients: LabConsumedProduct[] = (it.racikanIngredients || []).map(
          (ing, ingIdx) => {
            const med = medsPool.find(
              (m) =>
                m.id === ing.medicineId ||
                m.name.toLowerCase().trim() === ing.name.toLowerCase().trim()
            );
            const targetUnit = ing.unit || med?.satuanKecil || med?.unit || 'Tablet';
            const unitPrice =
              Number(ing.price) > 0
                ? Number(ing.price)
                : med
                ? resolvePrice(med, priceTier, targetUnit)
                : 0;
            const ingQty = Number(ing.totalQty) > 0 ? Number(ing.totalQty) : 1;
            const unitHpp = med
              ? resolveMedicineItemUnitHpp(med, targetUnit, Number(ing.hpp) || 0)
              : Number(ing.hpp) || 0;

            return {
              medicineId: med?.id || ing.medicineId || `EXT-RACIK-${itemIdx}-${ingIdx}`,
              medicineName: ing.name || med?.name || 'Bahan Racikan',
              qty: ingQty,
              unit: targetUnit,
              unitPrice,
              hpp: unitHpp
            };
          }
        );

        consumedIngredients.forEach((rc) => appendConsumedProduct(rc));

        const totalIngredientsPrice =
          consumedIngredients.length > 0
            ? Math.round(
                consumedIngredients.reduce(
                  (sum, rc) => sum + (Number(rc.unitPrice) || 0) * (Number(rc.qty) || 0),
                  0
                )
              )
            : Math.max(0, Math.round((Number(it.price) || 0) * Math.max(1, Number(it.qty) || 1)));

        const totalIngredientsHpp = consumedIngredients.reduce(
          (sum, rc) => sum + (Number(rc.hpp) || 0) * (Number(rc.qty) || 0),
          0
        );

        totalRxPrice += totalIngredientsPrice;
        totalRxTuslah += resolvedItemFees.tuslah;
        totalRxEmbalase += resolvedItemFees.embalase;
        totalRxHpp += totalIngredientsHpp;
        return;
      }

      const med = medsPool.find(
        (m) =>
          m.id === it.medicineId ||
          m.name.toLowerCase().trim() === it.name.toLowerCase().trim() ||
          m.name.toLowerCase().includes(it.name.toLowerCase().trim())
      );

      const targetUnit = it.unit || med?.satuanKecil || med?.unit || 'Strip';
      const p = med ? resolvePrice(med, priceTier, targetUnit) : Number(it.price) || 0;
      const itemQty = Math.max(1, Number(it.qty) || 1);
      const unitHpp = resolveMedicineItemUnitHpp(med, targetUnit, 0);

      appendConsumedProduct({
        medicineId: med?.id || it.medicineId || `EXT-MED-${itemIdx + 1}`,
        medicineName: med?.name || it.name,
        qty: itemQty,
        unit: targetUnit,
        unitPrice: p,
        hpp: unitHpp
      });

      totalRxPrice += p * itemQty;
      totalRxTuslah += resolvedItemFees.tuslah;
      totalRxEmbalase += resolvedItemFees.embalase;
      totalRxHpp += unitHpp * itemQty;
    });

    const consumedProducts = Array.from(consumedMap.values());

    const loadedCart: CartItem[] = [
      {
        id: `ERESEP-${activePrescription.id}`,
        name: `E-Resep #${activePrescription.id}`,
        qty: 1,
        unit: 'Resep',
        tuslah: totalRxTuslah,
        embalase: totalRxEmbalase,
        price: totalRxPrice,
        discount: 0,
        subtotal: totalRxPrice + totalRxTuslah + totalRxEmbalase,
        hpp: Math.round(totalRxHpp),
        isEresepSummary: true,
        prescriptionId: activePrescription.id,
        prescriptionConsumedProducts: consumedProducts.length > 0 ? consumedProducts : undefined
      }
    ];

    if (isSameRxUpdated) {
      // Pertahankan item Jasa Layanan / Biaya Lab yang sudah dipilih kasir saat resep yang sama diperbarui
      setCart((prev) => {
        const preservedManual = prev.filter(
          (c) => isJasaCartItem(c) || c.id.startsWith('LAB-FEE-')
        );
        return [...loadedCart, ...preservedManual];
      });
    } else {
      setCart(loadedCart);
    }
  }, [activePrescription]);

  const handleMedSelect = (med: Medicine) => {
    const defUnit = med.satuanKecil || med.unit || 'Strip';
    if (!allowZeroOrNegativeStock && (Number(med.stock) || 0) <= 0) {
      const msg = `Produk "${med.name}" tidak dapat dipilih karena stok ${med.stock} ${defUnit} (Pengaturan Stok 0/Minus OFF).`;
      setPosScanNotice({ type: 'warning', text: msg });
      setCheckoutValidationError(msg);
      setShowMedDropdown(false);
      setTimeout(() => setPosScanNotice(null), 4000);
      return;
    }
    setSelectedMed(med);
    setPluInput(med.name);
    setUnit(defUnit);
    setPrice(resolvePrice(med, choosePrice, defUnit));
    setShowMedDropdown(false);
  };

  const posMedPool = useMemo(() => {
    if (extraScannedPosMeds.length === 0) return medicines;
    const seen = new Set(medicines.map((m) => m.id));
    return [...medicines, ...extraScannedPosMeds.filter((em) => !seen.has(em.id))];
  }, [medicines, extraScannedPosMeds]);

  const processPosBarcodeScan = async (rawCode: string, fromCamera = false) => {
    const cleaned = rawCode.trim();
    if (!cleaned) return;
    const lower = cleaned.toLowerCase();

    let exactFound = posMedPool.find(
      (m) =>
        (m.barcode && m.barcode.trim().toLowerCase() === lower) ||
        m.id.trim().toLowerCase() === lower
    );

    if (!exactFound && !isDemoMode()) {
      try {
        const res = await fetchMedicineByBarcodeOrIdFromSupabase(cleaned);
        if (res.data) {
          exactFound = res.data;
          setExtraScannedPosMeds((prev) =>
            prev.some((x) => x.id === exactFound!.id) ? prev : [exactFound!, ...prev]
          );
        }
      } catch {
        // Ignore network error and fall back to text match
      }
    }

    if (exactFound) {
      const targetUnit = exactFound.satuanKecil || exactFound.unit || 'Strip';
      const stockCheck = validatePosStockForAdd(exactFound, 1, targetUnit, cart);
      if (!stockCheck.ok) {
        const msg = stockCheck.message || `Stok "${exactFound.name}" habis / tidak mencukupi.`;
        setPosScanNotice({ type: 'warning', text: msg });
        setCheckoutValidationError(msg);
        setPluInput('');
        setSelectedMed(null);
        setShowMedDropdown(false);
        setTimeout(() => setPosScanNotice(null), 4200);
        return;
      }

      playBarcodeBeep();
      const resolvedUnitPrice = resolvePrice(exactFound, choosePrice, targetUnit);

      setCart((prevCart) => {
        const existingIdx = prevCart.findIndex(
          (item) => item.id === exactFound!.id && item.unit === targetUnit && !item.id.startsWith('JASA-')
        );
        if (existingIdx >= 0) {
          return prevCart.map((item, idx) => {
            if (idx !== existingIdx) return item;
            const nextQty = item.qty + 1;
            const discType = item.discountType || 'nominal';
            const rawDiscVal =
              discType === 'persen' ? Number(item.discountValue ?? 0) : Number(item.discountValue ?? item.discount ?? 0);
            const { discount: nextDiscount, discountValue: nextDiscVal } = computeCartItemDiscountRupiah(
              item.price,
              nextQty,
              (item.tuslah || 0) + (item.embalase || 0),
              discType,
              rawDiscVal
            );
            return {
              ...item,
              qty: nextQty,
              discount: nextDiscount,
              discountType: discType,
              discountValue: nextDiscVal,
              subtotal: Math.max(
                0,
                item.price * nextQty +
                  (Number(item.tuslah) || 0) +
                  (Number(item.embalase) || 0) -
                  nextDiscount
              )
            };
          });
        }
        const newItem: CartItem = {
          id: exactFound!.id,
          name: exactFound!.name,
          qty: 1,
          unit: targetUnit,
          tuslah: 0,
          embalase: 0,
          price: resolvedUnitPrice,
          discount: 0,
          subtotal: resolvedUnitPrice,
          hpp: resolveMedicineItemUnitHpp(exactFound, targetUnit, 2000)
        };
        return [...prevCart, newItem];
      });

      setPluInput('');
      setSelectedMed(null);
      setShowMedDropdown(false);
      setPosScanNotice({
        type: 'success',
        text: `Ditambahkan: ${exactFound.name} (+1 ${targetUnit})`
      });
      setTimeout(() => setPosScanNotice(null), 3200);
      return;
    }

    if (!fromCamera) {
      const textMatches = posMedPool.filter(
        (m) =>
          m.name.toLowerCase().includes(lower) ||
          (m.kekuatan || '').toLowerCase().includes(lower) ||
          (m.barcode || '').toLowerCase().includes(lower) ||
          m.id.toLowerCase().includes(lower)
      );
      if (textMatches.length === 1) {
        playBarcodeBeep();
        handleMedSelect(textMatches[0]);
        return;
      }
    }

    setPosScanNotice({
      type: 'warning',
      text: `Obat dengan barcode / kode "${cleaned}" tidak ditemukan.`
    });
    setTimeout(() => setPosScanNotice(null), 3500);
  };

  const handleUnitChange = (newUnit: string) => {
    setUnit(newUnit);
    if (selectedMed) {
      setPrice(resolvePrice(selectedMed, choosePrice, newUnit));
    }
  };

  const computedSubtotalInput = useMemo(() => {
    return Math.max(
      0,
      Number(price) * Number(qty) + Number(tuslah) + Number(embalase) - Number(itemDiscount)
    );
  }, [price, qty, tuslah, embalase, itemDiscount]);

  const handleUpdateCartItemFees = (
    cartIdx: number,
    patch: { tuslah?: number; embalase?: number }
  ) => {
    setCart((prev) =>
      prev.map((item, idx) => {
        if (idx !== cartIdx) return item;
        const nextTuslah =
          patch.tuslah !== undefined
            ? Math.max(0, Math.round(Number(patch.tuslah) || 0))
            : Math.max(0, Math.round(Number(item.tuslah) || 0));
        const nextEmbalase =
          patch.embalase !== undefined
            ? Math.max(0, Math.round(Number(patch.embalase) || 0))
            : Math.max(0, Math.round(Number(item.embalase) || 0));
        const cleanQty = Math.max(1, Number(item.qty) || 1);
        const unitPrice = Math.max(0, Number(item.price) || 0);
        const discType = item.discountType || 'nominal';
        const rawDiscVal =
          discType === 'persen'
            ? Number(item.discountValue ?? 0)
            : Number(item.discountValue ?? item.discount ?? 0);
        const { discount: nextDiscount, discountValue: cleanDiscVal } =
          computeCartItemDiscountRupiah(
            unitPrice,
            cleanQty,
            nextTuslah + nextEmbalase,
            discType,
            rawDiscVal
          );
        return {
          ...item,
          tuslah: nextTuslah,
          embalase: nextEmbalase,
          discount: nextDiscount,
          discountType: discType,
          discountValue: cleanDiscVal,
          subtotal: Math.max(0, unitPrice * cleanQty + nextTuslah + nextEmbalase - nextDiscount)
        };
      })
    );
  };

  const handleAddItem = () => {
    if (!selectedMed && !pluInput.trim()) {
      setCheckoutValidationError('Pilih atau ketik nama/barcode produk terlebih dahulu.');
      return;
    }

    const rawMed =
      selectedMed ||
      posMedPool.find(
        (m) =>
          m.name.toLowerCase().includes(pluInput.trim().toLowerCase()) ||
          (m.barcode || '').toLowerCase() === pluInput.trim().toLowerCase() ||
          m.id.toLowerCase() === pluInput.trim().toLowerCase()
      );

    if (!rawMed) {
      setCheckoutValidationError(`Produk "${pluInput.trim()}" tidak ditemukan di Master Obat.`);
      return;
    }

    // Selalu baca stok terkini dari master obat (menghindari snapshot selectedMed yang usang)
    const med = posMedPoolMap.get(rawMed.id) || rawMed;

    const fallbackUnit = unit || med.satuanKecil || med.unit || 'Strip';
    const requestedQty = Math.max(1, Number(qty) || 1);
    const stockCheck = validatePosStockForAdd(med, requestedQty, fallbackUnit, cart);
    if (!stockCheck.ok) {
      const msg = stockCheck.message || `Stok "${med.name}" tidak mencukupi untuk transaksi POS.`;
      setCheckoutValidationError(msg);
      setPosScanNotice({ type: 'warning', text: msg });
      setTimeout(() => setPosScanNotice(null), 4200);
      return;
    }

    const finalPrice = price > 0 ? price : resolvePrice(med, choosePrice, fallbackUnit);
    const cleanTuslah = Math.max(0, Math.round(Number(tuslah) || 0));
    const cleanEmbalase = Math.max(0, Math.round(Number(embalase) || 0));

    const newItem: CartItem = {
      id: med.id,
      name: med.name,
      qty: requestedQty,
      unit: fallbackUnit,
      tuslah: cleanTuslah,
      embalase: cleanEmbalase,
      price: finalPrice,
      discount: Number(itemDiscount) || 0,
      subtotal: Math.max(
        0,
        finalPrice * requestedQty + cleanTuslah + cleanEmbalase - Number(itemDiscount)
      ),
      hpp: resolveMedicineItemUnitHpp(med, fallbackUnit, 2000)
    };

    setCart((prev) => [...prev, newItem]);
    setCheckoutValidationError(null);

    // Reset line inputs
    setPluInput('');
    setSelectedMed(null);
    setShowMedDropdown(false);
    setTuslah(0);
    setEmbalase(0);
    setQty(1);
    setPrice(0);
    setItemDiscount(0);
  };

  const handleRemoveItem = (idx: number) => {
    setCart((prev) => prev.filter((_, i) => i !== idx));
  };

  const cartSubtotal = cart.reduce((acc, i) => acc + i.subtotal, 0);

  const posDiscountEval = useMemo(() => {
    if (!salesDiscounts || salesDiscounts.length === 0 || cart.length === 0) return null;
    const lines = cart
      .filter((c) => !c.id.startsWith('JASA-') && !c.id.startsWith('LAB-FEE-'))
      .map((c) => {
        const med = medicines.find((m) => m.id === c.id);
        return {
          medicineId: c.id,
          category: med?.category,
          kelas: med?.kelas,
          qty: c.qty,
          subtotal: c.subtotal
        };
      });
    return findBestCartDiscount(salesDiscounts, lines, posJalur, posVoucherCode);
  }, [salesDiscounts, cart, medicines, posJalur, posVoucherCode]);

  const posHppValidation = useMemo(() => {
    return validateCartItemsBelowHpp({
      cart,
      medicines,
      salesDiscounts: salesDiscounts || [],
      activeChannel: posJalur,
      overallDiscount: Number(overallDiscount) || 0,
      voucherCode: posVoucherCode,
      contextLabel: 'Transaksi POS Kasir'
    });
  }, [cart, medicines, salesDiscounts, posJalur, overallDiscount, posVoucherCode]);

  const belowHppRowMap = useMemo(() => {
    const map = new Map<number, (typeof posHppValidation.violations)[number]>();
    posHppValidation.violations.forEach((v) => {
      if (typeof v.rowKey === 'number') map.set(v.rowKey, v);
    });
    return map;
  }, [posHppValidation]);

  const exemptBelowHppRowMap = useMemo(() => {
    const map = new Map<number, (typeof posHppValidation.exemptItems)[number]>();
    posHppValidation.exemptItems.forEach((ex) => {
      if (typeof ex.rowKey === 'number') map.set(ex.rowKey, ex);
    });
    return map;
  }, [posHppValidation]);

  const totalAfterDiscount = Math.max(0, cartSubtotal - Number(overallDiscount));
  const totalBeforeRounding = totalAfterDiscount + Number(serviceCharge) + Number(chargeCC);

  // Pembulatan Otomatis ke atas ke ribuan terdekat (misal 15.230 -> 16.000)
  const pembulatan = totalBeforeRounding > 0 && totalBeforeRounding % 1000 !== 0
    ? (Math.ceil(totalBeforeRounding / 1000) * 1000) - totalBeforeRounding
    : 0;

  const grandTotal = totalBeforeRounding + pembulatan;
  const totalItemsCount = cart.reduce((acc, i) => acc + i.qty, 0);
  const change = Math.max(0, payAmount - grandTotal);

  const handleSaveTransaction = () => {
    if (cart.length === 0) {
      setCheckoutValidationError('Keranjang kasir masih kosong!');
      return;
    }

    if (missingRequiredStaffServices.length > 0) {
      const names = missingRequiredStaffServices.map((s) => s.name).join(', ');
      setCheckoutValidationError(
        `Transaksi belum dapat disimpan! Harap pilih petugas pelaksana pada item jasa wajib: ${names}.`
      );
      setShowPaymentModal(false);
      return;
    }

    if (!allowZeroOrNegativeStock && insufficientStockItems.length > 0) {
      const detail = insufficientStockItems
        .map((it) => `${it.name} (stok: ${it.stock}, diminta: ${it.requested} ${it.unit})`)
        .join('; ');
      setCheckoutValidationError(
        `Transaksi POS diblokir! Produk dengan stok 0/minus atau tidak mencukupi: ${detail}. Aktifkan izin di Pengaturan Sistem & Profil Fasilitas jika diperlukan.`
      );
      setShowPaymentModal(false);
      return;
    }

    if (!posHppValidation.isValid) {
      setCheckoutValidationError(
        posHppValidation.errorMessage ||
          'Transaksi POS ditolak! Ada produk yang dijual di bawah nilai HPP tanpa program diskon aktif di Manajemen Diskon & Promo.'
      );
      setShowPaymentModal(false);
      return;
    }

    if (posPaymentMethods.length === 0 || !selectedPaymentMethodConfig) {
      setCheckoutValidationError(
        'Belum ada metode pembayaran aktif untuk POS Kasir. Silakan daftarkan di menu Setup & Pengaturan -> Metode Pembayaran.'
      );
      return;
    }

    const selectedTermInfo = resolvePaymentMethodTerm(selectedPaymentMethodConfig, paymentMethod);
    const effectiveTermDays = Number.isFinite(Number(posTermDays))
      ? Math.max(0, Math.round(Number(posTermDays)))
      : selectedTermInfo.days;
    const isTempo =
      effectiveTermDays > 0 ||
      isTempoPaymentMethodConfig(selectedPaymentMethodConfig, paymentMethod);
    const resolvedTermLabel = isTempo
      ? posTermLabel || formatPaymentTermLabel(effectiveTermDays > 0 ? effectiveTermDays : 30)
      : 'Cash / COD';
    const resolvedDueDate = isTempo
      ? posDueDate || calculateDueDateFromTermDays(undefined, effectiveTermDays > 0 ? effectiveTermDays : 30)
      : undefined;
    const isCardMethod = selectedPaymentMethodConfig?.category === 'KARTU';
    if (payAmount < grandTotal && !isCardMethod && !isTempo) {
      setCheckoutValidationError('Nominal uang bayar kurang dari total belanja!');
      return;
    }

    setCheckoutValidationError(null);
    const newTrxId = invoiceNo || `TRX-${Date.now().toString().slice(-6)}`;
    const nowTime = new Date().toLocaleString('id-ID');
    const today = new Date().toISOString().split('T')[0];

    const hppTotal = cart.reduce((acc, i) => acc + i.hpp * i.qty, 0);
    const profit = grandTotal - hppTotal;
    const effectivePaid = isTempo ? Math.min(grandTotal, Number(payAmount) || 0) : Number(payAmount);
    const remaining = isTempo ? Math.max(0, grandTotal - effectivePaid) : 0;
    const paymentStatus: 'Lunas' | 'Belum Lunas' | 'Sebagian' | 'Tempo' = isTempo
      ? remaining <= 0
        ? 'Lunas'
        : effectivePaid > 0
        ? 'Sebagian'
        : 'Belum Lunas'
      : 'Lunas';

    const resolvedCustomerName = customer.trim() || 'Reguler';

    // Aggregate service fee snapshots from cart items (single or multi-recipient) for assignedStaff consistency
    const serviceFeeAggMap = new Map<string, StaffFeeItem>();
    const addToStaffAgg = (
      pid: string,
      name: string,
      roleLabel: string,
      feeAmt: number
    ) => {
      if (!pid || feeAmt <= 0) return;
      const existing = serviceFeeAggMap.get(pid);
      if (existing) {
        existing.fee += feeAmt;
      } else {
        serviceFeeAggMap.set(pid, {
          staffId: pid,
          staffName: name || 'Petugas',
          role: roleLabel,
          fee: feeAmt
        });
      }
    };

    cart.forEach((item) => {
      if (!isJasaCartItem(item)) return;
      if (Array.isArray(item.fee_allocations) && item.fee_allocations.length > 0) {
        item.fee_allocations.forEach((alloc) => {
          if (normalizeServiceFeeRole(alloc.penerima_role) === 'non_petugas') return;
          addToStaffAgg(
            String(alloc.petugas_id || '').trim(),
            alloc.nama_petugas || 'Petugas',
            alloc.role_petugas || getServiceFeeRoleMeta(alloc.penerima_role).shortLabel,
            Math.max(0, Number(alloc.total_fee_item) || 0)
          );
        });
        return;
      }
      addToStaffAgg(
        String(item.petugas_id || '').trim(),
        item.nama_petugas || 'Petugas',
        item.role_petugas || getServiceFeeRoleMeta(item.penerima_role).shortLabel,
        Math.max(0, Number(item.total_fee_item) || 0)
      );
    });

    // Gabungkan fee dari item jasa dengan petugas yang dipilih pada Petugas Bertugas (assignedStaff)
    // Petugas tanpa item Jasa Layanan di keranjang POS tetap tercatat sebagai dokumentasi dengan fee: 0
    const combinedAssignedStaff: StaffFeeItem[] = Array.from(serviceFeeAggMap.values());
    assignedStaff.forEach((st) => {
      if (!serviceFeeAggMap.has(st.staffId)) {
        combinedAssignedStaff.push({ ...st, fee: 0 });
      }
    });

    const enrichedCartItems: CartItem[] = cart.map((item) => {
      const med = medicines.find((m) => m.id === item.id);
      if (!med || !isConsignmentMedicine(med)) return item;
      const split = computeConsignmentSaleSplit(med, item.qty, item.subtotal);
      return {
        ...item,
        ownershipType: 'KONSINYASI',
        consignorId: med.consignorId || '',
        consignorName: med.consignorName || med.supplier || 'Penitip',
        consignmentCostPerUnit: split.setorUnit,
        consignmentPayableTotal: split.setorTotal,
        consignmentCommissionTotal: split.commissionTotal
      };
    });

    const matchedPosPatient =
      posJalur !== 'MITRA'
        ? [...patients, ...remoteCustomerPatients].find((p) => {
            if (selectedCustomerRmId) {
              return (
                p.id === selectedCustomerRmId ||
                p.noRm === selectedCustomerRmId
              );
            }
            if (activePrescription?.rmId) {
              return (
                p.id === activePrescription.rmId ||
                p.noRm === activePrescription.rmId
              );
            }
            return (
              p.name.trim().toLowerCase() === resolvedCustomerName.toLowerCase()
            );
          })
        : undefined;
    const resolvedRmId =
      activePrescription?.rmId ||
      selectedCustomerRmId ||
      (posJalur !== 'MITRA' ? matchedPosPatient?.noRm || matchedPosPatient?.id || '' : '');

    const newTrx: Transaction = {
      id: newTrxId,
      date: nowTime,
      type: posJalur,
      kasir: currentCashierName,
      customerName: resolvedCustomerName,
      customerAddress: matchedPosPatient?.address || undefined,
      customerPhone: matchedPosPatient?.phone || undefined,
      rmId: resolvedRmId || undefined,
      doctorName: doctor,
      dueDate: resolvedDueDate,
      term: resolvedTermLabel,
      paymentStatus,
      paidAmount: effectivePaid,
      remainingAmount: remaining,
      assignedStaff: combinedAssignedStaff.length > 0 ? combinedAssignedStaff : undefined,
      subtotal: cartSubtotal,
      discount: Number(overallDiscount),
      serviceCharge: Number(serviceCharge),
      pembulatan: Number(pembulatan),
      chargeCC: Number(chargeCC),
      total: grandTotal,
      payAmount: effectivePaid,
      change: isTempo ? 0 : change,
      hppTotal,
      profit,
      paymentMethod: formatTransactionPaymentLabel(selectedPaymentMethodConfig, paymentMethod),
      description,
      items: enrichedCartItems,
      branchId
    };

    const runningStock = new Map<string, number>();
    const getNextBalance = (medId: string, deductQty: number): number => {
      const current =
        runningStock.has(medId)
          ? runningStock.get(medId)!
          : medicines.find((m) => m.id === medId)?.stock || 0;
      const nextBal = allowZeroOrNegativeStock ? current - deductQty : Math.max(0, current - deductQty);
      runningStock.set(medId, nextBal);
      return nextBal;
    };

    const nowClock = new Date().toLocaleTimeString('id-ID');
    const newMutations: StockMutation[] = [];

    // 1. Mutasi stok item penjualan obat/alkes reguler & resep (hanya untuk item yang terdaftar di katalog inventori)
    cart
      .filter(
        (c) =>
          !c.id.startsWith('JASA-') &&
          !c.id.startsWith('LAB-FEE-') &&
          medicines.some((m) => m.id === c.id)
      )
      .forEach((c) => {
        const med = posMedPoolMap.get(c.id) || medicines.find((m) => m.id === c.id);
        const deductQty = Math.max(1, Number(c.qty) || 1) * (med ? getMedUnitMultiplier(med, c.unit) : 1);
        newMutations.push({
          id: `MUT-${Date.now()}-${Math.random().toString().slice(2, 6)}`,
          date: today,
          time: nowClock,
          medicineId: c.id,
          medicineName: c.name,
          refNo: newTrxId,
          type: posJalur === 'KLINIK' ? 'RESEP_DOKTER' : 'PENJUALAN',
          inQty: 0,
          outQty: deductQty,
          balance: getNextBalance(c.id, deductQty),
          ket: `Penjualan Kasir Jalur ${posJalur} (${resolvedCustomerName})${c.unit ? ` [${c.qty} ${c.unit}]` : ''}`,
          petugas: currentCashierName,
          branchId
        });
      });

    // 2. Mutasi stok otomatis untuk produk Master Data Produk & BHP yang dipakai pada Cek Lab
    newTrx.items
      .filter((c) => c.id.startsWith('LAB-FEE-'))
      .forEach((c, labIdx) => {
        const labRecId = c.id.replace('LAB-FEE-', '');
        const matchedLab = labRecords.find((r) => r.id === labRecId);
        let consumedList: LabConsumedProduct[] = [];

        if (matchedLab) {
          const agg = new Map<string, LabConsumedProduct>();
          const addAgg = (
            medId: string | undefined,
            prodName: string | undefined,
            qtyVal: number | undefined,
            unitVal: string | undefined,
            unitPriceVal: number | undefined
          ) => {
            if (!medId) return;
            const med = medicines.find((m) => m.id === medId);
            const resolvedUnit = unitVal || med?.satuanKecil || med?.unit || 'Pcs';
            const factor = med ? Math.max(1, resolveMedicineUnitFactor(med, resolvedUnit)) : 1;
            const baseQty = Math.max(1, Math.round(Math.max(1, Number(qtyVal) || 1) * factor));
            const baseUnitLabel = med?.satuanKecil || med?.unit || resolvedUnit;
            const prevEntry = agg.get(medId);
            if (prevEntry) {
              prevEntry.qty += baseQty;
            } else {
              agg.set(medId, {
                medicineId: medId,
                medicineName: prodName || med?.name || 'Produk Lab',
                qty: baseQty,
                unit: baseUnitLabel,
                unitPrice:
                  unitPriceVal !== undefined && unitPriceVal > 0
                    ? Math.round(unitPriceVal / factor)
                    : Number(med?.sellPriceKlinik) || Number(med?.sellPrice) || 0,
                hpp: resolveMedicineItemUnitHpp(med, baseUnitLabel, 0)
              });
            }
          };
          matchedLab.items.forEach((it) => {
            addAgg(it.productId, it.productName, it.productQty, it.productUnit, it.productUnitPrice);
          });
          (matchedLab.bhpItems || []).forEach((bhp) => {
            addAgg(bhp.productId, bhp.productName, bhp.qty, bhp.unit, bhp.unitPrice);
          });
          consumedList = Array.from(agg.values());
        } else if (Array.isArray(c.labConsumedProducts) && c.labConsumedProducts.length > 0) {
          consumedList = c.labConsumedProducts;
        }

        const recordedByMed = getRecordedLabMutationsByMedId(labRecId, stockMutations);
        const remainingForDeduction: LabConsumedProduct[] = [];
        consumedList.forEach((lp, lpIdx) => {
          const med = medicines.find((m) => m.id === lp.medicineId);
          const factor = med ? Math.max(1, resolveMedicineUnitFactor(med, lp.unit)) : 1;
          const fullDeductBase =
            Math.max(1, Number(lp.qty) || 1) * Math.max(1, Number(c.qty) || 1) * factor;
          const alreadyMutatedBase = recordedByMed.get(lp.medicineId) || 0;
          const remainingBase = Math.max(0, fullDeductBase - alreadyMutatedBase);
          if (remainingBase <= 0) return;

          remainingForDeduction.push({
            ...lp,
            qty: remainingBase,
            unit: med?.satuanKecil || med?.unit || lp.unit
          });
          newMutations.push({
            id: `MUT-LAB-${Date.now()}-${labIdx}-${lpIdx}-${Math.random().toString(36).slice(2, 6)}`,
            date: today,
            time: nowClock,
            medicineId: lp.medicineId,
            medicineName: lp.medicineName || med?.name || 'Produk Lab',
            refNo: newTrxId,
            type: posJalur === 'KLINIK' ? 'RESEP_DOKTER' : 'PENJUALAN',
            inQty: 0,
            outQty: remainingBase,
            balance: getNextBalance(lp.medicineId, remainingBase),
            ket: `Pemakaian Produk Cek Lab (${labRecId}) - ${resolvedCustomerName}`,
            petugas: currentCashierName,
            branchId,
            hpp: (lp.hpp || med?.hpp || 0) * remainingBase
          });
        });
        c.labConsumedProducts =
          remainingForDeduction.length > 0 ? remainingForDeduction : undefined;
      });

    // 3. Mutasi stok otomatis untuk bahan obat penyusun Puyer / Racikan yang diringkas menjadi 1 baris di POS
    cart
      .filter((c) => c.isRacikan && c.racikanConsumedProducts && c.racikanConsumedProducts.length > 0)
      .forEach((c) => {
        (c.racikanConsumedProducts || []).forEach((rc) => {
          const med = medicines.find((m) => m.id === rc.medicineId);
          if (!med) return;
          const deductQty = Math.max(0, Number(rc.qty) || 0) * Math.max(1, Number(c.qty) || 1);
          if (deductQty <= 0) return;
          newMutations.push({
            id: `MUT-RCK-${Date.now()}-${Math.random().toString().slice(2, 6)}`,
            date: today,
            time: nowClock,
            medicineId: med.id,
            medicineName: rc.medicineName || med.name,
            refNo: newTrxId,
            type: posJalur === 'KLINIK' ? 'RESEP_DOKTER' : 'PENJUALAN',
            inQty: 0,
            outQty: deductQty,
            balance: getNextBalance(med.id, deductQty),
            ket: `Bahan Racikan "${c.name}" (${resolvedCustomerName})`,
            petugas: currentCashierName,
            branchId,
            hpp: (rc.hpp || med.hpp || 0) * deductQty
          });
        });
      });

    // 4. Mutasi stok otomatis untuk seluruh obat penyusun E-Resep yang diringkas menjadi 1 baris No. E-Resep di tabel POS
    cart
      .filter(
        (c) =>
          (c.isEresepSummary || c.id.startsWith('ERESEP-')) &&
          c.prescriptionConsumedProducts &&
          c.prescriptionConsumedProducts.length > 0
      )
      .forEach((c) => {
        (c.prescriptionConsumedProducts || []).forEach((pc) => {
          const med = medicines.find((m) => m.id === pc.medicineId);
          if (!med) return;
          const deductQty =
            Math.max(0, Number(pc.qty) || 0) *
            Math.max(1, Number(c.qty) || 1) *
            getMedUnitMultiplier(med, pc.unit);
          if (deductQty <= 0) return;
          newMutations.push({
            id: `MUT-ERX-${Date.now()}-${Math.random().toString().slice(2, 6)}`,
            date: today,
            time: nowClock,
            medicineId: med.id,
            medicineName: pc.medicineName || med.name,
            refNo: newTrxId,
            type: posJalur === 'KLINIK' ? 'RESEP_DOKTER' : 'PENJUALAN',
            inQty: 0,
            outQty: deductQty,
            balance: getNextBalance(med.id, deductQty),
            ket: `Obat ${c.name} (${resolvedCustomerName})`,
            petugas: currentCashierName,
            branchId,
            hpp:
              resolveMedicineItemUnitHpp(
                med,
                med.satuanKecil || med.unit || pc.unit,
                pc.hpp || med.hpp || 0
              ) * deductQty
          });
        });
      });

    onSaveTransaction(newTrx, newMutations);
    setLastFinishedTrx(newTrx);

    // Reset Form & kembalikan jenis transaksi ke REGULER agar transaksi berikutnya tidak salah jalur
    lastLoadedPrescriptionSigRef.current = null;
    lastLoadedPrescriptionIdRef.current = null;
    setPosJalur('REGULER');
    setCart([]);
    setCustomer('');
    setSelectedCustomerRmId('');
    setDoctor('Internal');
    setAssignedStaff([]);
    onClearActivePrescription();
    setInvoiceNo(`INV-${Date.now().toString().slice(-6)}`);
    setPayAmount(0);
    setOverallDiscount(0);
    setPosVoucherCode('');
    setServiceCharge(0);
    setChargeCC(0);
    const defaultPosPm = posPaymentMethods[0];
    if (defaultPosPm) {
      setSelectedPaymentMethodId(defaultPosPm.id);
      setPaymentMethod(defaultPosPm.name);
      setSubMethod(defaultPosPm.subLabel || defaultPosPm.name);
    }
    setDescription('');
    setShowPaymentModal(false);
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col min-h-[580px] text-xs font-sans overflow-hidden">
      {/* Top Cashier Shift & Session Management Bar (Buka & Tutup Kasir) */}
      <div className="px-4 py-3 bg-slate-900 text-white border-b border-slate-800 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Status Shift & Ringkasan Kas Laci */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <div
                className={`w-8 h-8 rounded-xl flex items-center justify-center border ${
                  activeShift
                    ? activeShift.status === 'Ditolak (Hitung Ulang)'
                      ? 'bg-rose-500/20 text-rose-400 border-rose-400/40'
                      : 'bg-emerald-500/20 text-emerald-400 border-emerald-400/40'
                    : pendingApprovalShifts.length > 0
                    ? 'bg-amber-500/20 text-amber-400 border-amber-400/40 animate-pulse'
                    : 'bg-slate-800 text-slate-400 border-slate-700'
                }`}
              >
                <Wallet className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-extrabold text-xs uppercase tracking-wide">
                    Manajemen Sesi &amp; Shift Kasir
                  </span>
                  {activeShift ? (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                        activeShift.status === 'Ditolak (Hitung Ulang)'
                          ? 'bg-rose-500 text-white'
                          : 'bg-emerald-500 text-slate-950'
                      }`}
                    >
                      {activeShift.status === 'Ditolak (Hitung Ulang)'
                        ? 'DITOLAK APJ / OWNER — HITUNG ULANG'
                        : `SHIFT AKTIF: ${resolveCashierShiftScheduleMeta(activeShift, staffList, schedules).resolvedShiftName}`}
                    </span>
                  ) : pendingApprovalShifts.length > 0 ? (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-400 text-slate-950 animate-pulse">
                      MENUNGGU APPROVAL TUTUP KASIR ({pendingApprovalShifts.length})
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700">
                      BELUM BUKA SHIFT
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300 mt-0.5">
                  <span>
                    Kasir: <strong className="text-white">{activeShift?.cashierName || currentCashierName}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    Modal Awal:{' '}
                    <strong className="font-mono text-sky-300">
                      Rp {shiftSalesSummary.openingFloat.toLocaleString('id-ID')}
                    </strong>
                  </span>
                  <span>·</span>
                  <span>
                    Omset Tunai Sistem:{' '}
                    <strong className="font-mono text-emerald-300">
                      Rp {shiftSalesSummary.cashSales.toLocaleString('id-ID')}
                    </strong>
                  </span>
                  {shiftSalesSummary.salesCashProcurementDeduction > 0 && (
                    <>
                      <span>·</span>
                      <span>
                        Pengadaan (Kas Penjualan):{' '}
                        <strong className="font-mono text-rose-300">
                          -Rp {shiftSalesSummary.salesCashProcurementDeduction.toLocaleString('id-ID')}
                        </strong>
                      </span>
                    </>
                  )}
                  <span>·</span>
                  <span>
                    Kas Seharusnya di Laci:{' '}
                    <strong className="font-mono text-amber-300">
                      Rp {shiftSalesSummary.expectedCashInDrawer.toLocaleString('id-ID')}
                    </strong>
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Interactive Buttons: Buka Kasir, Tutup Kasir, Riwayat Shift */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowOpenShiftModal(true)}
              disabled={Boolean(activeShift)}
              className={`px-3.5 py-2 rounded-xl font-extrabold text-xs flex items-center gap-1.5 transition shadow-sm ${
                activeShift
                  ? 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed'
                  : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 cursor-pointer active:scale-95'
              }`}
              title={
                activeShift
                  ? `Shift sedang aktif (${activeShift.id})`
                  : 'Buka sesi shift kasir & input modal awal laci (cash float)'
              }
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Buka Kasir</span>
            </button>

            <button
              type="button"
              onClick={handleOpenCloseShiftModal}
              className="px-3.5 py-2 rounded-xl font-extrabold text-xs bg-rose-600 hover:bg-rose-500 text-white flex items-center gap-1.5 transition shadow-sm cursor-pointer active:scale-95"
              title="Tutup kasir & input rincian lembar denominasi uang fisik di laci"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Tutup Kasir</span>
            </button>

            <button
              type="button"
              onClick={() => setShowShiftHistoryModal(true)}
              className="px-3 py-2 rounded-xl font-bold text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5 transition cursor-pointer"
              title="Lihat Riwayat Buka-Tutup Kasir & Sinkronisasi Supabase"
            >
              <History className="w-3.5 h-3.5 text-sky-400" />
              <span>Riwayat Shift ({cashierShifts.length})</span>
              {pendingApprovalShifts.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-amber-400 text-slate-950 font-black text-[10px]">
                  {pendingApprovalShifts.length}
                </span>
              )}
            </button>

            {onSyncShiftsSupabase && (
              <button
                type="button"
                onClick={handleRunShiftSupabaseSync}
                disabled={isSyncingShifts}
                className="px-2.5 py-2 rounded-xl font-bold text-[11px] bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-slate-700 flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60"
                title="Sinkronisasi 2-arah Riwayat Shift Kasir ke Supabase"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingShifts ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Sync Shift</span>
              </button>
            )}

            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => setShowShiftSchemaModal(true)}
                className={`px-2.5 py-2 rounded-xl font-bold text-[11px] border flex items-center gap-1.5 transition cursor-pointer ${
                  shiftsNeedsTableSetup && !isDemoSandbox
                    ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                }`}
                title="Skema SQL Tabel riwayat_shift_kasir Supabase"
              >
                <Code className="w-3.5 h-3.5 text-sky-400" />
                <span className="hidden md:inline">SQL Shift</span>
              </button>
            )}
          </div>
        </div>

        {/* Real-Time Alert & Approval Panel for Shifts with Discrepancy (Menunggu Approval Tutup Kasir) */}
        {pendingApprovalShifts.length > 0 && (
          <div className="p-3.5 rounded-2xl bg-gradient-to-r from-amber-950/90 via-slate-900 to-rose-950/80 border border-amber-500/50 text-amber-100 space-y-3 animate-in fade-in">
            {pendingApprovalShifts.map((pShift) => (
              <div key={pShift.id} className="space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-black text-xs uppercase tracking-wide text-amber-300">
                          [NOTIFIKASI REAL-TIME] Menunggu Approval Tutup Kasir #{pShift.id}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md font-extrabold text-[10px] ${
                            pShift.difference > 0
                              ? 'bg-sky-500/30 text-sky-200 border border-sky-400/40'
                              : 'bg-rose-500/30 text-rose-200 border border-rose-400/40'
                          }`}
                        >
                          Selisih {pShift.differenceStatus}:{' '}
                          {pShift.difference > 0 ? '+' : '-'}Rp{' '}
                          {Math.abs(pShift.difference).toLocaleString('id-ID')}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300 mt-0.5">
                        Petugas: <strong>{pShift.cashierName}</strong> (
                        {resolveCashierShiftScheduleMeta(pShift, staffList, schedules).resolvedShiftName}) · Waktu Tutup:{' '}
                        <span className="font-mono">{pShift.closeTime}</span> · Kas Sistem Seharusnya:{' '}
                        <strong className="font-mono text-white">
                          Rp {pShift.expectedCashInDrawer.toLocaleString('id-ID')}
                        </strong>{' '}
                        (Modal Rp {pShift.openingFloat.toLocaleString('id-ID')} + Omset Tunai Rp{' '}
                        {pShift.systemCashSales.toLocaleString('id-ID')}
                        {resolveShiftProcurementDeduction(pShift) > 0
                          ? ` - Pengadaan Kas Penjualan Rp ${resolveShiftProcurementDeduction(pShift).toLocaleString('id-ID')}`
                          : ''}
                        ) vs Kas Fisik di Laci:{' '}
                        <strong className="font-mono text-amber-300">
                          Rp {pShift.physicalCashInDrawer.toLocaleString('id-ID')}
                        </strong>
                      </p>
                      <div className="flex flex-wrap gap-1.5 mt-1.5">
                        {pShift.denominations.map((d) => (
                          <span
                            key={d.nominal}
                            className="px-2 py-0.5 rounded bg-slate-800/90 border border-slate-700 text-[10px] font-mono text-slate-200"
                          >
                            {d.label}: <strong>{d.sheets} lbr</strong> (Rp{' '}
                            {d.subtotal.toLocaleString('id-ID')})
                          </span>
                        ))}
                      </div>
                      {pShift.closingNotes && (
                        <p className="text-[11px] text-amber-200/90 italic mt-1">
                          Catatan Kasir: "{pShift.closingNotes}"
                        </p>
                      )}
                    </div>
                  </div>

                  {/* APJ / Owner Approval Controls */}
                  {isSuperAdmin ? (
                    <div className="flex flex-wrap items-center gap-2 bg-slate-950/70 p-2.5 rounded-xl border border-amber-500/30">
                      <input
                        type="text"
                        placeholder="Catatan APJ / Owner..."
                        value={approvalNotesInput[pShift.id] || ''}
                        onChange={(e) =>
                          setApprovalNotesInput({
                            ...approvalNotesInput,
                            [pShift.id]: e.target.value
                          })
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white text-xs w-48 outline-none focus:border-amber-400"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          onApproveRejectShift?.(
                            pShift.id,
                            'APPROVE',
                            approvalNotesInput[pShift.id] || 'Selisih telah diverifikasi & disetujui APJ / Owner'
                          );
                          setApprovalNotesInput((prev) => {
                            const next = { ...prev };
                            delete next[pShift.id];
                            return next;
                          });
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[11px] flex items-center gap-1 cursor-pointer transition shadow-xs"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Approve Tutup Kasir</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onApproveRejectShift?.(
                            pShift.id,
                            'REJECT',
                            approvalNotesInput[pShift.id] || 'Ditolak APJ / Owner — mohon hitung ulang uang fisik di laci'
                          );
                          setApprovalNotesInput((prev) => {
                            const next = { ...prev };
                            delete next[pShift.id];
                            return next;
                          });
                        }}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-black text-[11px] flex items-center gap-1 cursor-pointer transition shadow-xs"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        <span>Reject (Hitung Ulang)</span>
                      </button>
                    </div>
                  ) : (
                    <div className="px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-400/30 text-[11px] text-amber-200 font-bold">
                      Menunggu verifikasi &amp; persetujuan dari akun <strong>APJ / Owner</strong>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Top Jalur & Customer Selector */}
      <div className="p-4 border-b border-slate-200 bg-slate-50 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <span className="font-extrabold text-slate-700 text-xs uppercase tracking-wider">
              JENIS TRANSAKSI:
            </span>
            <button
              type="button"
              onClick={() => setPosJalur('REGULER')}
              className={`px-3 py-1.5 rounded-xl font-bold transition text-xs cursor-pointer ${
                posJalur === 'REGULER'
                  ? 'bg-green-600 text-white border border-green-700 shadow-sm ring-2 ring-green-300'
                  : 'bg-white text-slate-500 border border-slate-300 hover:bg-slate-100 hover:text-slate-700'
              }`}
            >
              REGULER
            </button>
            <button
              type="button"
              onClick={() => setPosJalur('KLINIK')}
              className={`px-3 py-1.5 rounded-xl font-bold transition text-xs cursor-pointer ${
                posJalur === 'KLINIK'
                  ? 'bg-red-600 text-white border border-red-700 shadow-sm ring-2 ring-red-300'
                  : 'bg-white text-slate-500 border border-slate-300 hover:bg-slate-100 hover:text-slate-700'
              }`}
            >
              DPM INTERNAL
            </button>
            <button
              type="button"
              onClick={() => setPosJalur('MITRA')}
              className={`px-3 py-1.5 rounded-xl font-bold transition text-xs cursor-pointer ${
                posJalur === 'MITRA'
                  ? 'bg-blue-600 text-white border border-blue-700 shadow-sm ring-2 ring-blue-300'
                  : 'bg-white text-slate-500 border border-slate-300 hover:bg-slate-100 hover:text-slate-700'
              }`}
            >
              MITRA
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleOpenPrescriptionQueueModal}
              className={`px-3.5 py-1.5 rounded-xl font-extrabold text-xs flex items-center gap-2 cursor-pointer transition shadow-xs border ${
                posPrescriptionQueue.length > 0
                  ? 'bg-amber-500 hover:bg-amber-600 text-slate-950 border-amber-600 ring-2 ring-amber-300/70'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
              }`}
              title="Buka daftar Antrian E-Resep yang sudah lolos skrining & dikirim ke POS Kasir"
            >
              <ClipboardList className="w-4 h-4 shrink-0" />
              <span>Antrian E-Resep</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-black font-mono ${
                  posPrescriptionQueue.length > 0
                    ? 'bg-slate-900 text-amber-300'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {posPrescriptionQueue.length}
              </span>
            </button>

            <div className="text-[11px] font-bold text-sky-800 bg-sky-50 px-3 py-1 rounded-xl border border-sky-200">
              Skema Aktif: <strong>{choosePrice}</strong>
            </div>
          </div>
        </div>

        {/* Active Loaded E-Resep Banner */}
        {activePrescription && (
          <div className="p-2.5 bg-gradient-to-r from-emerald-50 via-teal-50/70 to-sky-50 border border-emerald-300 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <FileCheck className="w-4 h-4" />
              </span>
              <div>
                <div className="font-black text-emerald-950 flex flex-wrap items-center gap-1.5">
                  <span>Memproses E-Resep #{activePrescription.id}</span>
                  {activePrescription.isExternalRx && (
                    <span className="px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-800 border border-indigo-200 text-[9px] uppercase">
                      Rx Luar
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-emerald-800">
                  Pasien: <strong>{activePrescription.patientName}</strong> · Dokter/Petugas Pemeriksa:{' '}
                  <strong>{activePrescription.doctorName}</strong> ({activePrescription.items.length} item R/)
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {onUpdatePrescriptionInQueue && (
                <button
                  type="button"
                  onClick={() => setEditingQueueRx(activePrescription)}
                  className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold text-[11px] flex items-center gap-1 cursor-pointer transition"
                  title="Edit item obat pada E-Resep yang sedang diproses"
                >
                  <Edit className="w-3.5 h-3.5" />
                  <span>Edit Obat</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleOpenPrescriptionQueueModal}
                className="px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold text-[11px] cursor-pointer transition"
              >
                Ganti E-Resep
              </button>
              <button
                type="button"
                onClick={() => {
                  lastLoadedPrescriptionSigRef.current = null;
                  lastLoadedPrescriptionIdRef.current = null;
                  onClearActivePrescription();
                  setPosJalur('REGULER');
                  setCart([]);
                  setCustomer('');
                  setSelectedCustomerRmId('');
                  setDoctor('Internal');
                  setAssignedStaff([]);
                  setDescription('');
                }}
                className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-[11px] flex items-center gap-1 cursor-pointer transition"
                title="Batalkan pemuatan E-Resep ini dan kembalikan ke antrian"
              >
                <X className="w-3.5 h-3.5" />
                <span>Batal / Kembalikan</span>
              </button>
            </div>
          </div>
        )}

        {/* Customer & Doctor Input */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex-1 flex gap-3 min-w-[300px]">
            <div className="flex-1 relative" ref={customerDropdownRef}>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-0.5">
                Pelanggan / Pasien
              </label>
              <input
                type="text"
                value={customer}
                onChange={(e) => {
                  setCustomer(e.target.value);
                  setSelectedCustomerRmId('');
                  setShowCustomerDropdown(true);
                }}
                onFocus={() => {
                  triggerSilentLabSync();
                  if (customer.trim().length > 0) setShowCustomerDropdown(true);
                }}
                className="w-full p-2 border rounded-xl font-bold bg-white text-slate-800"
              />
              {showCustomerDropdown && customer.trim().length > 0 && (
                <div className="absolute z-40 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-48 overflow-y-auto divide-y divide-slate-100 custom-scrollbar">
                  {filteredCustomers.length === 0 ? (
                    <div className="p-3 text-center text-slate-400 italic">
                      Tidak ditemukan...
                    </div>
                  ) : (
                    filteredCustomers.map((c) => (
                      <div
                        key={c.id}
                        onClick={() => {
                          setCustomer(c.name);
                          setSelectedCustomerRmId(
                            posJalur === 'MITRA' ? '' : (c as Patient).noRm || c.id || ''
                          );
                          setShowCustomerDropdown(false);
                        }}
                        className="p-2.5 hover:bg-sky-50 cursor-pointer transition-colors"
                      >
                        <div className="font-bold text-slate-800 flex items-center justify-between">
                          <span>{c.name}</span>
                          <span className="text-[9px] font-mono px-1.5 py-0.2 bg-slate-100 text-slate-600 rounded">
                            {c.id}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          {posJalur === 'MITRA' 
                            ? (c as Mitra).address 
                            : `${(c as Patient).category} · ${(c as Patient).phone || 'No Phone'}`}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
            <div className="flex-1">
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-0.5">
                Dokter / Petugas Pemeriksa
              </label>
              <select
                value={doctor}
                onChange={(e) => setDoctor(e.target.value)}
                className="w-full p-2 border rounded-xl font-bold bg-white text-slate-800"
              >
                <option value="Internal">Internal Apotek / OTC</option>
                {(() => {
                  const seenNames = new Set<string>(['internal']);
                  const options: { key: string; name: string; label: string }[] = [];
                  const activeStaff = (staffList || []).filter(
                    (s) => s.status !== 'Non-Aktif' && s.status !== 'Menunggu Validasi' && String(s.name || '').trim()
                  );
                  activeStaff.forEach((s) => {
                    const clean = s.name.trim();
                    const low = clean.toLowerCase();
                    if (seenNames.has(low)) return;
                    seenNames.add(low);
                    const roles = getStaffActiveRoles(s, s.role).join(', ');
                    options.push({ key: `STF-${s.id}`, name: clean, label: `${clean} (${roles})` });
                  });
                  (doctors || []).forEach((d) => {
                    const clean = String(d.name || '').trim();
                    const low = clean.toLowerCase();
                    if (!clean || seenNames.has(low)) return;
                    seenNames.add(low);
                    options.push({
                      key: `DOC-${d.id}`,
                      name: clean,
                      label: d.specialization ? `${clean} (${d.specialization})` : clean
                    });
                  });
                  if (doctor && !seenNames.has(doctor.trim().toLowerCase())) {
                    options.push({ key: 'CURRENT-CUSTOM', name: doctor, label: doctor });
                  }
                  return options.map((opt) => (
                    <option key={opt.key} value={opt.name}>
                      {opt.label}
                    </option>
                  ));
                })()}
              </select>
            </div>

            {/* Tombol + Biaya Cek Lab (Hanya ditampilkan jika ada pemeriksaan Lab yang belum pernah dibayar di POS Kasir) */}
            {matchingCustomerLabRecords.length > 0 && (
              <div className="shrink-0 flex items-end">
                <button
                  type="button"
                  onClick={handleAddLabFeeToCart}
                  className={`h-[38px] px-3.5 rounded-xl font-extrabold text-xs flex items-center gap-1.5 transition-all shadow-xs ${
                    isLabFeeAlreadyInCart
                      ? 'bg-purple-100 text-purple-800 border border-purple-300 hover:bg-purple-200 cursor-pointer'
                      : 'bg-purple-600 hover:bg-purple-700 text-white cursor-pointer ring-2 ring-purple-300'
                  }`}
                  title={`Tambahkan biaya cek lab ${matchingCustomerLabRecords[0].patientName} (Rp ${(
                    matchingCustomerLabRecords[0].cost || 50000
                  ).toLocaleString('id-ID')})`}
                >
                  <FlaskConical className="w-4 h-4" />
                  <span>+ Biaya Cek Lab</span>
                  <span className="text-[10px] px-1.5 py-0.2 rounded-full font-mono bg-purple-800 text-white font-black">
                    {matchingCustomerLabRecords.length}
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Grand Total Display */}
          <div className="text-right pl-6 border-l border-slate-200">
            <span className="text-xs font-bold text-slate-400 block">
              {cart.length} Jenis / {totalItemsCount} Item
            </span>
            <div className="text-3xl font-black font-mono text-slate-900 tracking-tight">
              Rp {grandTotal.toLocaleString('id-ID')}
            </div>
          </div>
        </div>

        {/* Notifikasi Cek Lab Pasien jika pelanggan sudah dipilih */}
        {matchingCustomerLabRecords.length > 0 && (
          <div className="p-2.5 bg-gradient-to-r from-purple-50 via-purple-50/70 to-indigo-50 border border-purple-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs animate-in fade-in">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
                <FlaskConical className="w-4 h-4" />
              </span>
              <div>
                <span className="font-extrabold text-purple-950">
                  Tersedia Hasil Cek Lab Pasien ({matchingCustomerLabRecords[0].patientName}):
                </span>
                <span className="text-slate-600 ml-1.5 text-[11px]">
                  {matchingCustomerLabRecords[0].items.map((i) => i.parameter).filter(Boolean).slice(0, 3).join(', ')}
                  {' · '}
                  <strong className="text-purple-700 font-mono">
                    Rp {(matchingCustomerLabRecords[0].cost || 50000).toLocaleString('id-ID')}
                  </strong>
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={handleAddLabFeeToCart}
              className={`px-3 py-1 rounded-lg font-extrabold text-[11px] transition shadow-xs flex items-center gap-1 cursor-pointer ${
                isLabFeeAlreadyInCart
                  ? 'bg-purple-100 text-purple-800 border border-purple-300'
                  : 'bg-purple-600 hover:bg-purple-700 text-white'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isLabFeeAlreadyInCart ? 'Sudah di Keranjang' : '+ Masukkan ke Keranjang Kasir'}</span>
            </button>
          </div>
        )}

        {/* Antrean Cek Lab Belum Dibayar (Muncul otomatis di POS Kasir meskipun nama pasien belum diketik) */}
        {matchingCustomerLabRecords.length === 0 && allUnpaidLabRecords.length > 0 && posJalur !== 'MITRA' && (
          <div className="p-2.5 bg-gradient-to-r from-purple-50 via-purple-50/70 to-indigo-50 border border-purple-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs animate-in fade-in">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
                <FlaskConical className="w-4 h-4" />
              </span>
              <div>
                <span className="font-extrabold text-purple-950">
                  Pemeriksaan Cek Lab Belum Dibayar ({allUnpaidLabRecords.length}):
                </span>
                <span className="text-slate-600 ml-1.5 text-[11px]">
                  Klik pasien untuk langsung memuat ke keranjang kasir
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {allUnpaidLabRecords.slice(0, 4).map((rec) => {
                const alreadyInCart = cart.some((c) => c.id === `LAB-FEE-${rec.id}`);
                const feeAmount =
                  rec.cost && rec.cost > 0
                    ? rec.cost
                    : rec.items.reduce((s, it) => s + (Number(it.price) || 0), 0) || 50000;
                const paramSummary = rec.items
                  .map((i) => i.parameter)
                  .filter(Boolean)
                  .slice(0, 2)
                  .join(', ');
                return (
                  <button
                    key={rec.id}
                    type="button"
                    onClick={() => handleQuickPickUnpaidLabRecord(rec)}
                    className={`px-2.5 py-1 rounded-lg font-extrabold text-[11px] transition shadow-xs flex items-center gap-1 cursor-pointer ${
                      alreadyInCart
                        ? 'bg-purple-100 text-purple-800 border border-purple-300'
                        : 'bg-purple-600 hover:bg-purple-700 text-white'
                    }`}
                    title={`${rec.patientName} — ${paramSummary || 'Pemeriksaan Lab'} (Rp ${feeAmount.toLocaleString('id-ID')})`}
                  >
                    <Plus className="w-3 h-3 shrink-0" />
                    <span>
                      {rec.patientName} ({paramSummary || 'Lab'} · Rp {feeAmount.toLocaleString('id-ID')})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Compact Bar: Petugas Layanan (Header) & Daftar Jasa Layanan (Semua Tier POS) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          <div className="p-2.5 bg-gradient-to-r from-indigo-50/80 via-white to-sky-50/70 rounded-xl border border-indigo-200/90 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 font-extrabold text-slate-800 text-[11px] uppercase tracking-wide">
                  <Users className="w-3.5 h-3.5 text-indigo-700" />
                  <span>Petugas Layanan ({posJalur})</span>
                </label>
                {assignedStaff.length > 0 && (
                  <span className="text-[10px] font-bold text-indigo-700 bg-indigo-100 px-2 py-0.5 rounded-full">
                    {assignedStaff.length} dipilih
                  </span>
                )}
              </div>

              <div className="relative" ref={staffDropdownRef}>
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={staffSearchQuery}
                  onFocus={() => setShowStaffSelector(true)}
                  onChange={(e) => {
                    setStaffSearchQuery(e.target.value);
                    setShowStaffSelector(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setShowStaffSelector(false);
                    } else if (e.key === 'Enter' && selectableStaffOptions.length > 0) {
                      e.preventDefault();
                      handleToggleAssignedStaff(selectableStaffOptions[0] as Staff);
                    }
                  }}
                  placeholder="Cari & pilih nama petugas layanan..."
                  className="w-full pl-8 pr-12 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-indigo-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400"
                />
                <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                  {staffSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setStaffSearchQuery('')}
                      className="p-0.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                      title="Bersihkan pencarian"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowStaffSelector((prev) => !prev)}
                    className="p-1 text-slate-500 hover:text-indigo-700 cursor-pointer"
                    title="Buka/tutup daftar petugas"
                  >
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform ${showStaffSelector ? 'rotate-180' : ''}`}
                    />
                  </button>
                </div>

                {showStaffSelector && (
                  <div className="absolute z-40 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-52 overflow-y-auto divide-y divide-slate-100">
                    {selectableStaffOptions.length === 0 ? (
                      <div className="px-3 py-2.5 text-xs text-slate-400 italic text-center">
                        Petugas tidak ditemukan
                      </div>
                    ) : (
                      selectableStaffOptions.map((st) => {
                        const isSelected = assignedStaff.some((s) => s.staffId === st.id);
                        return (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => handleToggleAssignedStaff(st as Staff)}
                            className={`w-full text-left px-3 py-2 text-xs transition flex items-center justify-between gap-2 cursor-pointer ${
                              isSelected
                                ? 'bg-indigo-50 text-indigo-900 font-bold'
                                : 'hover:bg-slate-50 text-slate-800 font-semibold'
                            }`}
                          >
                            <span className="truncate">{st.name}</span>
                            {isSelected ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-700 shrink-0">
                                <Check className="w-3.5 h-3.5" />
                                Dipilih
                              </span>
                            ) : (
                              <span className="text-[10px] text-slate-400 shrink-0">Pilih</span>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {assignedStaff.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {assignedStaff.map((st) => (
                    <span
                      key={st.staffId}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-indigo-200 text-[11px] font-semibold text-slate-800 shadow-2xs"
                    >
                      <span className="truncate max-w-[180px]">{st.staffName}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setAssignedStaff(assignedStaff.filter((s) => s.staffId !== st.staffId))
                        }
                        className="text-slate-400 hover:text-rose-600 cursor-pointer"
                        title="Hapus petugas dari transaksi ini"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

          {/* Kolom Daftar Jasa Layanan (Tersedia untuk semua tier POS: Reguler, DPM Internal/Klinik, Mitra) */}
          <div className="p-2.5 bg-gradient-to-r from-indigo-50/80 via-white to-sky-50/70 rounded-xl border border-indigo-200/90 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 font-extrabold text-slate-800 text-[11px] uppercase tracking-wide">
                <Stethoscope className="w-3.5 h-3.5 text-indigo-700" />
                <span>Daftar Jasa Layanan ({posJalur})</span>
              </label>
              {selectedServicesCount > 0 && (
                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                  {selectedServicesCount} di Tabel POS
                </span>
              )}
            </div>

            <div className="relative" ref={serviceDropdownRef}>
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={serviceSearchQuery}
                onFocus={() => setShowServiceDropdown(true)}
                onChange={(e) => {
                  setServiceSearchQuery(e.target.value);
                  setShowServiceDropdown(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setShowServiceDropdown(false);
                  } else if (e.key === 'Enter' && filteredServices.length > 0) {
                    e.preventDefault();
                    handleSelectServiceFromDropdown(filteredServices[0]);
                  }
                }}
                placeholder="Cari & klik jasa/tindakan/konseling untuk masuk tabel POS..."
                className="w-full pl-8 pr-12 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-indigo-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400"
              />
              <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                {serviceSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setServiceSearchQuery('')}
                    className="p-0.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                    title="Bersihkan pencarian"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowServiceDropdown((prev) => !prev)}
                  className="p-1 text-slate-500 hover:text-indigo-700 cursor-pointer"
                  title="Buka/tutup daftar jasa layanan"
                >
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${showServiceDropdown ? 'rotate-180' : ''}`}
                  />
                </button>
              </div>

              {showServiceDropdown && (
                <div className="absolute z-40 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-60 overflow-y-auto divide-y divide-slate-100">
                  {filteredServices.length === 0 ? (
                    <div className="px-3 py-2.5 text-xs text-slate-400 italic text-center">
                      Jasa layanan tidak ditemukan
                    </div>
                  ) : (
                    filteredServices.map((srv) => {
                      const isSelected = cart.some((c) => c.id === srv.id);
                      const recipients = srv.fee_recipients || [];
                      const hasRequired = recipients.some(
                        (r) => r.penerima_role !== 'non_petugas' && r.wajib_pilih_petugas
                      );
                      return (
                        <button
                          key={srv.id}
                          type="button"
                          onClick={() => handleSelectServiceFromDropdown(srv)}
                          className={`w-full text-left px-3 py-2 text-xs transition flex items-center justify-between gap-2 cursor-pointer ${
                            isSelected
                              ? 'bg-indigo-50 text-indigo-900'
                              : 'hover:bg-sky-50/70 text-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-bold truncate flex items-center gap-1.5">
                              <span className="truncate">{srv.name}</span>
                              {srv.is_dynamic_price ? (
                                <span className="px-1.5 py-0 rounded bg-indigo-100 text-indigo-800 border border-indigo-200 text-[9px] font-extrabold shrink-0">
                                  Dinamis
                                </span>
                              ) : (
                                <span className="px-1.5 py-0 rounded bg-amber-100 text-amber-900 border border-amber-200 text-[9px] font-extrabold shrink-0">
                                  Tetap
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1 mt-0.5 text-[10px]">
                              <span className="text-slate-400">{srv.category}</span>
                              {recipients.map((rcp, rIdx) => {
                                const roleMeta = getServiceFeeRoleMeta(rcp.penerima_role);
                                return (
                                  <span
                                    key={rcp.id || rIdx}
                                    className={`px-1.5 py-0 rounded border text-[9px] font-bold ${roleMeta.badgeClass}`}
                                  >
                                    {roleMeta.shortLabel}
                                  </span>
                                );
                              })}
                              {hasRequired && (
                                <span className="px-1.5 py-0 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[9px] font-bold">
                                  Wajib Petugas
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono font-bold text-[11px] text-slate-700">
                              {srv.is_dynamic_price && srv.price === 0
                                ? 'Input di POS'
                                : `Rp ${srv.price.toLocaleString('id-ID')}`}
                            </span>
                            {isSelected ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-bold">
                                <Check className="w-3 h-3" />
                                Di POS
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                                <Plus className="w-3 h-3" />
                                Tambah
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Item Input Row */}
      <div className="p-3 border-b border-slate-200 bg-slate-100 grid grid-cols-12 gap-2 items-end text-[11px]">
        {/* PLU / Medicine search & Barcode Scanner */}
        <div className="col-span-4 relative" ref={medDropdownRef}>
          <div className="flex items-center justify-between gap-2 mb-0.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <label className="block font-bold text-slate-600 text-[10px] shrink-0">
                Pencarian Obat (PLU / Barcode)
              </label>
              <span
                title={
                  allowZeroOrNegativeStock
                    ? 'Pengaturan Sistem: Transaksi POS produk stok 0/minus diizinkan (ON)'
                    : 'Pengaturan Sistem: Transaksi POS produk stok 0/minus diblokir (OFF)'
                }
                className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wide border shrink-0 ${
                  allowZeroOrNegativeStock
                    ? 'bg-amber-100 text-amber-800 border-amber-300'
                    : 'bg-slate-200 text-slate-600 border-slate-300'
                }`}
              >
                {allowZeroOrNegativeStock ? 'Stok ≤0: ON' : 'Stok ≤0: OFF'}
              </span>
            </div>
            {posScanNotice && (
              <span
                className={`text-[10px] font-bold truncate ${
                  posScanNotice.type === 'success' ? 'text-emerald-700' : 'text-rose-600'
                }`}
              >
                {posScanNotice.text}
              </span>
            )}
          </div>
          <div className="flex gap-1.5 items-center">
            <div className="relative flex-1 min-w-0">
              <ScanBarcode className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
              <input
                type="text"
                placeholder="Ketik nama atau scan barcode + Enter..."
                value={pluInput}
                onChange={(e) => {
                  setPluInput(e.target.value);
                  setShowMedDropdown(true);
                }}
                onFocus={() => setShowMedDropdown(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setShowMedDropdown(false);
                  } else if (e.key === 'Enter' && pluInput.trim()) {
                    e.preventDefault();
                    processPosBarcodeScan(pluInput, false);
                  }
                }}
                className="w-full pl-8 pr-2 py-2 border rounded-xl bg-white font-bold text-slate-800 outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowPosBarcodeScanner(true)}
              title="Scan Barcode Menggunakan Kamera"
              className="px-2.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold flex items-center gap-1 shrink-0 cursor-pointer transition"
            >
              <Camera className="w-3.5 h-3.5" />
              <span className="hidden xl:inline text-[10px]">Scan</span>
            </button>
            {onAddMedicine && (
              <button
                type="button"
                onClick={() => {
                  setShowMedDropdown(false);
                  setShowNewMasterMedModal(true);
                }}
                title="Tambah Obat Baru ke Master Data Obat"
                aria-label="Tambah Obat Baru ke Master Data Obat"
                className="px-2.5 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-xl font-bold flex items-center justify-center shrink-0 cursor-pointer transition"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {showMedDropdown && (() => {
            const qLower = deferredPluInput.toLowerCase();
            const matchedPool = posMedPool.filter(
              (m) =>
                !qLower ||
                m.name.toLowerCase().includes(qLower) ||
                (m.kekuatan || '').toLowerCase().includes(qLower) ||
                (m.barcode || '').toLowerCase().includes(qLower) ||
                m.id.toLowerCase().includes(qLower)
            );
            const visiblePool = matchedPool.slice(0, 40);
            return (
              <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-48 overflow-y-auto divide-y">
                {visiblePool.map((m, idx) => {
                  const isZeroOrMinus = (Number(m.stock) || 0) <= 0;
                  const isBlocked = isZeroOrMinus && !allowZeroOrNegativeStock;
                  return (
                    <div
                      key={`${m.id}-${idx}`}
                      onClick={() => handleMedSelect(m)}
                      className={`p-2 text-xs flex justify-between items-center transition ${
                        isBlocked
                          ? 'bg-rose-50/40 text-slate-400 hover:bg-rose-50 cursor-not-allowed'
                          : 'hover:bg-sky-50 cursor-pointer'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <strong className={`block truncate ${isBlocked ? 'text-slate-500' : 'text-slate-800'}`}>
                          {m.name}{' '}
                          {m.kekuatan && m.kekuatan !== '-' ? (
                            <span className="font-mono font-semibold text-slate-500 text-[10px]">
                              ({m.kekuatan})
                            </span>
                          ) : null}
                        </strong>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 mt-0.5">
                          <span className={isZeroOrMinus ? 'font-bold text-rose-600' : ''}>
                            Stok: {m.stock} {m.unit}
                          </span>
                          <span>· {m.rack}</span>
                          {m.barcode ? <span>· {m.barcode}</span> : null}
                          {isBlocked && (
                            <span className="px-1.5 py-0.2 rounded bg-rose-100 text-rose-700 border border-rose-200 font-bold text-[9px]">
                              Diblokir (Stok ≤ 0)
                            </span>
                          )}
                          {isZeroOrMinus && allowZeroOrNegativeStock && (
                            <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 border border-amber-300 font-bold text-[9px]">
                              Diizinkan (Stok ≤ 0)
                            </span>
                          )}
                        </div>
                      </div>
                      <span className={`font-mono font-bold shrink-0 ${isBlocked ? 'text-slate-400' : 'text-sky-700'}`}>
                        Rp {resolvePrice(m, choosePrice, m.satuanKecil || m.unit).toLocaleString('id-ID')}
                      </span>
                    </div>
                  );
                })}
                {matchedPool.length > 40 && (
                  <div className="px-2.5 py-1.5 bg-slate-50 text-[10px] font-semibold text-slate-500 text-center">
                    Menampilkan 40 dari {matchedPool.length} obat. Ketik lebih spesifik atau scan barcode.
                  </div>
                )}
              </div>
            );
          })()}
        </div>

        {/* Satuan */}
        <div className="col-span-2">
          <label className="block font-bold text-slate-600 text-[10px] mb-0.5">Satuan</label>
          <select
            value={unit}
            onChange={(e) => handleUnitChange(e.target.value)}
            className="w-full p-2 border rounded-xl bg-white font-bold"
          >
            {selectedMed ? (
              getMedicineUnitOptions(selectedMed, { order: 'smallest-first' }).map((opt) => (
                <option key={opt.unit} value={opt.unit}>
                  {opt.label}
                </option>
              ))
            ) : (
              <option value="Strip">Strip</option>
            )}
          </select>
        </div>

        {/* Qty */}
        <div className="col-span-1">
          <label className="block font-bold text-slate-600 text-[10px] mb-0.5">Qty</label>
          <input
            type="number"
            min={1}
            value={qty}
            onChange={(e) => setQty(Math.max(1, parseInt(e.target.value) || 1))}
            className="w-full p-2 border rounded-xl bg-white font-mono font-bold text-center"
          />
        </div>

        {/* Tuslah & Embalase */}
        <div className="col-span-1">
          <label className="block font-bold text-slate-600 text-[10px] mb-0.5">Tuslah</label>
          <input
            type="number"
            min={0}
            value={tuslah}
            onChange={(e) => setTuslah(Math.max(0, parseInt(e.target.value, 10) || 0))}
            className="w-full p-2 border rounded-xl bg-white font-mono font-bold text-center"
          />
        </div>
        <div className="col-span-1">
          <label className="block font-bold text-slate-600 text-[10px] mb-0.5">Embalase</label>
          <input
            type="number"
            min={0}
            value={embalase}
            onChange={(e) => setEmbalase(Math.max(0, parseInt(e.target.value, 10) || 0))}
            className="w-full p-2 border rounded-xl bg-white font-mono font-bold text-center"
          />
        </div>

        {/* Harga @ */}
        <div className="col-span-1">
          <label className="block font-bold text-slate-600 text-[10px] mb-0.5">Harga @ (Rp)</label>
          <input
            type="number"
            value={price}
            onChange={(e) => setPrice(parseInt(e.target.value) || 0)}
            className="w-full p-2 border rounded-xl bg-white font-mono font-bold text-right text-sky-900"
          />
        </div>

        {/* Subtotal Item & Add button */}
        <div className="col-span-2 flex gap-1.5 items-end">
          <div className="flex-1">
            <label className="block font-bold text-slate-600 text-[10px] mb-0.5">Subtotal</label>
            <input
              type="text"
              readOnly
              value={`Rp ${computedSubtotalInput.toLocaleString('id-ID')}`}
              className="w-full p-2 border rounded-xl bg-slate-200 text-right font-black font-mono text-slate-800"
            />
          </div>
          <button
            onClick={handleAddItem}
            className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-xl font-bold shadow-sm transition"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Cart Items Table */}
      <div className="flex-1 overflow-y-auto custom-scrollbar bg-white">
        <table className="w-full text-left text-xs border-collapse">
          <thead className="bg-slate-100 text-slate-600 font-bold sticky top-0 border-b uppercase tracking-wider text-[10px]">
            <tr>
              <th className="p-2.5 border-r">Nama Obat / Barang</th>
              <th className="p-2.5 border-r text-center w-16">Qty</th>
              <th className="p-2.5 border-r text-center w-20">Satuan</th>
              <th className="p-2.5 border-r text-right w-36">Tuslah &amp; Embalase</th>
              <th className="p-2.5 border-r text-right w-28">Harga Satuan</th>
              <th className="p-2.5 border-r text-right w-36">Diskon (Rp / %)</th>
              <th className="p-2.5 text-right w-36">Subtotal Netto</th>
              <th className="p-2.5 text-center w-12">#</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
            {cart.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-12 text-center text-slate-400 italic">
                  <ShoppingBag className="w-8 h-8 mx-auto text-slate-300 mb-2" />
                  Keranjang belanja kasir masih kosong.
                </td>
              </tr>
            ) : (
              cart.map((item, idx) => {
                const isJasa = isJasaCartItem(item);
                const matchedTariffInCart = isJasa
                  ? availableServices.find((s) => s.id === item.id)
                  : undefined;
                const isDynamicServicePrice =
                  isJasa &&
                  !isFixedAdminTariff(matchedTariffInCart || item) &&
                  (item.is_dynamic_price !== undefined
                    ? Boolean(item.is_dynamic_price)
                    : matchedTariffInCart
                      ? matchedTariffInCart.is_dynamic_price
                      : true);
                const itemAllocations: CartServiceFeeAllocation[] =
                  isJasa && Array.isArray(item.fee_allocations) && item.fee_allocations.length > 0
                    ? item.fee_allocations
                    : isJasa
                    ? [
                        {
                          rule_id: 'RCP-1',
                          penerima_role: normalizeServiceFeeRole(item.penerima_role || 'non_petugas'),
                          wajib_pilih_petugas: Boolean(item.wajib_pilih_petugas),
                          tipe_fee: normalizeServiceFeeType(item.tipe_fee || 'nominal'),
                          nilai_fee: Number(item.nilai_fee ?? item.nominal_fee_satuan ?? 0),
                          nominal_fee_satuan: Number(item.nominal_fee_satuan) || 0,
                          total_fee_item: Number(item.total_fee_item) || 0,
                          petugas_id: item.petugas_id || '',
                          nama_petugas: item.nama_petugas || '',
                          role_petugas: item.role_petugas || ''
                        }
                      ]
                    : [];

                const missingStaff = itemAllocations.some(
                  (alloc) =>
                    Boolean(alloc.wajib_pilih_petugas) &&
                    normalizeServiceFeeRole(alloc.penerima_role) !== 'non_petugas' &&
                    !String(alloc.petugas_id || '').trim()
                );

                const { totalServiceFee, facilityShare, subtotalLayanan } = isJasa
                  ? calculateFacilityShareForCartItem(item)
                  : { totalServiceFee: 0, facilityShare: 0, subtotalLayanan: 0 };
                const feeExceedsSubtotal = isJasa && totalServiceFee > subtotalLayanan;
                const isEresepSummaryItem = Boolean(item.isEresepSummary || item.id.startsWith('ERESEP-'));
                const isStockBlocked =
                  !isJasa &&
                  !item.id.startsWith('LAB-FEE-') &&
                  (insufficientStockIdSet.has(item.id) ||
                    Boolean(
                      item.racikanConsumedProducts?.some((rc) =>
                        insufficientStockIdSet.has(rc.medicineId)
                      )
                    ) ||
                    Boolean(
                      item.prescriptionConsumedProducts?.some((pc) =>
                        insufficientStockIdSet.has(pc.medicineId)
                      )
                    ));
                const matchedMedInCart =
                  !isJasa && !item.id.startsWith('LAB-FEE-') && !item.isRacikan && !isEresepSummaryItem
                    ? posMedPoolMap.get(item.id)
                    : undefined;

                return (
                  <tr
                    key={`${item.id}-${idx}`}
                    className={`hover:bg-slate-50 transition ${
                      missingStaff || isStockBlocked ? 'bg-rose-50/40' : ''
                    }`}
                  >
                    <td className="p-2.5 border-r font-bold text-slate-900">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{item.name}</span>
                        {isEresepSummaryItem && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 shrink-0">
                            E-Resep
                          </span>
                        )}
                        {item.isRacikan && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                            {item.racikanType || 'Puyer'}
                          </span>
                        )}
                        {isStockBlocked && (item.isRacikan || isEresepSummaryItem) && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-rose-100 text-rose-700 border border-rose-200 shrink-0">
                            Stok Bahan/Obat Kurang · Diblokir
                          </span>
                        )}
                        {isStockBlocked && matchedMedInCart && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-rose-100 text-rose-700 border border-rose-200 shrink-0">
                            Stok {matchedMedInCart.stock} {matchedMedInCart.satuanKecil || matchedMedInCart.unit} · Diblokir
                          </span>
                        )}
                        {!isStockBlocked && allowZeroOrNegativeStock && matchedMedInCart && (Number(matchedMedInCart.stock) || 0) <= 0 && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-amber-100 text-amber-800 border border-amber-300 shrink-0">
                            Stok {matchedMedInCart.stock} · Diizinkan
                          </span>
                        )}
                        {isJasa && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0">
                            Jasa Layanan
                          </span>
                        )}
                        {isJasa && (
                          <span
                            className={`px-1.5 py-0.2 rounded text-[9px] font-extrabold border shrink-0 ${
                              isDynamicServicePrice
                                ? 'bg-sky-50 text-sky-700 border-sky-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {isDynamicServicePrice ? 'Harga Dinamis' : 'Harga Tetap'}
                          </span>
                        )}
                        {matchedMedInCart && isConsignmentMedicine(matchedMedInCart) && (
                          <span
                            title={`Produk Konsinyasi • Penitip: ${matchedMedInCart.consignorName || matchedMedInCart.supplier || '-'}`}
                            className="px-1.5 py-0.2 rounded text-[9px] font-extrabold bg-violet-100 text-violet-800 border border-violet-200 shrink-0"
                          >
                            Konsinyasi
                          </span>
                        )}
                        {isJasa &&
                          itemAllocations.map((alloc, aIdx) => {
                            const allocRole = normalizeServiceFeeRole(alloc.penerima_role);
                            const roleMeta = getServiceFeeRoleMeta(allocRole);
                            return (
                              <span
                                key={alloc.rule_id || aIdx}
                                className={`px-1.5 py-0.2 rounded border text-[9px] font-bold shrink-0 ${roleMeta.badgeClass}`}
                              >
                                {roleMeta.shortLabel}
                              </span>
                            );
                          })}
                        {isJasa && missingStaff && (() => {
                          const missingRoles = Array.from(
                            new Set(
                              itemAllocations
                                .filter(
                                  (a) =>
                                    Boolean(a.wajib_pilih_petugas) &&
                                    normalizeServiceFeeRole(a.penerima_role) !== 'non_petugas' &&
                                    !String(a.petugas_id || '').trim()
                                )
                                .map((a) => getServiceFeeRoleMeta(a.penerima_role).shortLabel)
                            )
                          );
                          return (
                            <span className="px-1.5 py-0.2 rounded text-[9px] font-extrabold bg-rose-100 text-rose-700 border border-rose-200 shrink-0 inline-flex items-center gap-0.5">
                              <AlertCircle className="w-2.5 h-2.5" />
                              Pilih {missingRoles.join(', ')} di Petugas Layanan
                            </span>
                          );
                        })()}
                        {isJasa && feeExceedsSubtotal && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-extrabold bg-rose-100 text-rose-700 border border-rose-200 shrink-0">
                            Total % petugas &gt; 100%
                          </span>
                        )}
                        {item.id.startsWith('LAB-FEE-') && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-purple-50 text-purple-700 border border-purple-200 shrink-0">
                            Cek Lab
                          </span>
                        )}
                      </div>

                      {item.labConsumedProducts && item.labConsumedProducts.length > 0 && (
                        <div className="mt-0.5 text-[10px] font-medium text-purple-700">
                          Potong Stok Otomatis:{' '}
                          {item.labConsumedProducts
                            .map((lp) => `${lp.medicineName} ×${lp.qty}`)
                            .join(', ')}
                        </div>
                      )}
                    </td>
                    <td className="p-2.5 border-r text-center font-mono font-bold">
                      {isJasa ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleUpdateCartItemQty(idx, item.qty - 1)}
                            disabled={item.qty <= 1}
                            className="w-5 h-5 rounded bg-slate-100 hover:bg-slate-200 disabled:opacity-40 font-bold text-xs cursor-pointer"
                          >
                            -
                          </button>
                          <span className="min-w-[18px] text-center">{item.qty}</span>
                          <button
                            type="button"
                            onClick={() => handleUpdateCartItemQty(idx, item.qty + 1)}
                            className="w-5 h-5 rounded bg-slate-100 hover:bg-slate-200 font-bold text-xs cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        item.qty
                      )}
                    </td>
                    <td className="p-2.5 border-r text-center text-[11px] font-semibold">{item.unit}</td>
                    <td className="p-2 border-r text-right font-mono">
                      {isJasa || item.id.startsWith('LAB-FEE-') ? (
                        <span className="text-slate-400">-</span>
                      ) : (
                        <div className="space-y-1">
                          <div className="flex items-center justify-end gap-1">
                            <span className="text-[9px] font-sans font-bold text-slate-500">T</span>
                            <input
                              type="number"
                              min={0}
                              step={100}
                              value={Number(item.tuslah) || 0}
                              onChange={(e) =>
                                handleUpdateCartItemFees(idx, {
                                  tuslah: Math.max(0, Math.round(Number(e.target.value) || 0))
                                })
                              }
                              title="Edit Tuslah (Rp)"
                              className="w-20 px-1.5 py-0.5 border border-teal-200 rounded bg-white text-right font-mono font-bold text-[11px] text-teal-900 focus:ring-1 focus:ring-teal-500 outline-none"
                            />
                          </div>
                          <div className="flex items-center justify-end gap-1">
                            <span className="text-[9px] font-sans font-bold text-slate-500">E</span>
                            <input
                              type="number"
                              min={0}
                              step={100}
                              value={Number(item.embalase) || 0}
                              onChange={(e) =>
                                handleUpdateCartItemFees(idx, {
                                  embalase: Math.max(0, Math.round(Number(e.target.value) || 0))
                                })
                              }
                              title="Edit Embalase (Rp)"
                              className="w-20 px-1.5 py-0.5 border border-teal-200 rounded bg-white text-right font-mono font-bold text-[11px] text-teal-900 focus:ring-1 focus:ring-teal-500 outline-none"
                            />
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="p-2.5 border-r text-right font-mono">
                      {isDynamicServicePrice ? (
                        <div className="min-w-[116px]">
                          <RupiahInput
                            value={item.price}
                            onChangeValue={(val) => handleUpdateServiceItemPrice(idx, val)}
                            placeholder="Input harga"
                            className={`w-full py-1 pr-2 rounded-lg border text-right font-mono font-bold text-xs outline-none focus:ring-2 ${
                              item.price <= 0
                                ? 'border-amber-400 bg-amber-50/70 text-amber-950 focus:ring-amber-400'
                                : 'border-sky-300 bg-white text-slate-900 focus:ring-sky-400'
                            }`}
                          />
                          {item.price <= 0 && (
                            <span className="block text-[9px] font-sans font-bold text-amber-700 text-right mt-0.5">
                              Isi harga layanan
                            </span>
                          )}
                        </div>
                      ) : (
                        <div>
                          <span>Rp {item.price.toLocaleString('id-ID')}</span>
                          {isJasa && (
                            <span className="block text-[9px] font-sans font-semibold text-amber-700">
                              Tarif Tetap
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="p-2 border-r text-right font-mono">
                      <div className="inline-flex items-center justify-end gap-1">
                        <div className="inline-flex rounded bg-slate-100 border border-slate-200 p-0.5 text-[9px] font-extrabold shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateCartItemDiscount(idx, { discountType: 'nominal' })
                            }
                            className={`px-1 py-0.5 rounded transition cursor-pointer ${
                              (item.discountType || 'nominal') === 'nominal'
                                ? 'bg-white text-rose-700 shadow-2xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                            title="Diskon Nominal (Rp)"
                          >
                            Rp
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateCartItemDiscount(idx, { discountType: 'persen' })
                            }
                            className={`px-1 py-0.5 rounded transition cursor-pointer ${
                              item.discountType === 'persen'
                                ? 'bg-white text-emerald-700 shadow-2xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                            title="Diskon Persentase (%)"
                          >
                            %
                          </button>
                        </div>
                        {item.discountType === 'persen' ? (
                          <div className="inline-flex items-center">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={0.5}
                              value={item.discountValue ?? 0}
                              onChange={(e) =>
                                handleUpdateCartItemDiscount(idx, {
                                  discountType: 'persen',
                                  discountValue: Math.max(
                                    0,
                                    Math.min(100, Number(e.target.value) || 0)
                                  )
                                })
                              }
                              className="w-12 px-1 py-1 text-right font-mono font-bold text-[11px] bg-white border border-slate-300 rounded-lg text-rose-600 outline-none focus:border-rose-400 focus:ring-1 focus:ring-rose-200"
                              title="Input diskon persen (%)"
                            />
                            <span className="ml-0.5 text-[10px] font-bold text-slate-500">%</span>
                          </div>
                        ) : (
                          <div className="w-20">
                            <RupiahInput
                              value={item.discount || 0}
                              prefix=""
                              onChangeValue={(val) =>
                                handleUpdateCartItemDiscount(idx, {
                                  discountType: 'nominal',
                                  discountValue: val
                                })
                              }
                              placeholder="0"
                              className="w-full py-1 px-1.5 text-right font-mono font-bold text-[11px] bg-white border border-slate-300 rounded-lg text-rose-600 outline-none focus:border-rose-400 focus:ring-1 focus:ring-rose-200"
                            />
                          </div>
                        )}
                      </div>
                      {item.discountType === 'persen' && item.discount > 0 && (
                        <div className="text-[9px] text-rose-600 font-semibold mt-0.5">
                          -Rp {item.discount.toLocaleString('id-ID')}
                        </div>
                      )}
                    </td>
                    <td className="p-2.5 text-right font-mono font-black text-sky-800">
                      <div>Rp {item.subtotal.toLocaleString('id-ID')}</div>
                      {belowHppRowMap.has(idx) && (
                        <div
                          className="mt-0.5 text-[9px] font-sans font-bold text-rose-700 bg-rose-100 border border-rose-200 px-1.5 py-0.5 rounded inline-block"
                          title={`Harga jual efektif Rp ${belowHppRowMap.get(idx)!.effectiveUnitPrice.toLocaleString('id-ID')} < HPP Rp ${belowHppRowMap.get(idx)!.unitHpp.toLocaleString('id-ID')}/${belowHppRowMap.get(idx)!.unit}`}
                        >
                          &lt; HPP (Rp {belowHppRowMap.get(idx)!.unitHpp.toLocaleString('id-ID')})
                        </div>
                      )}
                      {!belowHppRowMap.has(idx) && exemptBelowHppRowMap.has(idx) && (
                        <div
                          className="mt-0.5 text-[9px] font-sans font-bold text-sky-700 bg-sky-100 border border-sky-200 px-1.5 py-0.5 rounded inline-block"
                          title={`Diizinkan di bawah HPP karena terdaftar di Manajemen Diskon & Promo: ${exemptBelowHppRowMap.get(idx)!.matchedDiscountName}`}
                        >
                          Promo: {exemptBelowHppRowMap.get(idx)!.matchedDiscountName}
                        </div>
                      )}
                    </td>
                    <td className="p-2.5 text-center">
                      <button
                        onClick={() => handleRemoveItem(idx)}
                        className="text-slate-400 hover:text-rose-600 transition"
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

      {/* Inline Checkout Validation Warning */}
      {(checkoutValidationError ||
        missingRequiredStaffServices.length > 0 ||
        insufficientStockItems.length > 0 ||
        !posHppValidation.isValid) && (
        <div className="px-4 py-2.5 bg-rose-50 border-t border-rose-200 text-rose-800 text-xs font-bold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>
              {checkoutValidationError ||
                (!posHppValidation.isValid
                  ? posHppValidation.errorMessage
                  : missingRequiredStaffServices.length > 0
                  ? `Pilih petugas pelaksana untuk item jasa wajib (${missingRequiredStaffServices
                      .map((s) => s.name)
                      .join(', ')}) sebelum melakukan pembayaran.`
                  : `Checkout diblokir: produk stok 0/minus atau tidak mencukupi (${insufficientStockItems
                      .map((it) => `${it.name}: stok ${it.stock}`)
                      .join(', ')}). Aktifkan izin di Pengaturan Sistem & Profil Fasilitas jika diperlukan.`)}
            </span>
          </div>
          {checkoutValidationError && (
            <button
              type="button"
              onClick={() => setCheckoutValidationError(null)}
              className="p-1 rounded hover:bg-rose-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Footer Controls & Payment Trigger */}
      <div className="border-t border-slate-200 bg-slate-50 grid grid-cols-12 gap-3 p-3 items-center">
        <div className="col-span-8 grid grid-cols-12 gap-2 text-xs">
          <div className="col-span-4">
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-0.5">
              Catatan Transaksi
            </label>
            <input
              type="text"
              placeholder="Keterangan opsional..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full p-1.5 border rounded-lg bg-white"
            />
          </div>
          <div className="col-span-3">
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-0.5 flex items-center gap-1">
              <TicketPercent className="w-3 h-3 text-sky-600" />
              <span>Kode Promo</span>
            </label>
            <div className="flex gap-1">
              <input
                type="text"
                placeholder="KODE..."
                value={posVoucherCode}
                onChange={(e) => setPosVoucherCode(e.target.value.toUpperCase())}
                className="w-full p-1.5 border rounded-lg bg-white font-mono font-bold uppercase text-slate-800"
              />
              {posDiscountEval?.activeApplied && posDiscountEval.activeApplied.amount > 0 && (
                <button
                  type="button"
                  onClick={() => setOverallDiscount(posDiscountEval.activeApplied!.amount)}
                  title={`Terapkan ${posDiscountEval.activeApplied.discount.name} (-Rp ${posDiscountEval.activeApplied.amount.toLocaleString('id-ID')})`}
                  className="px-2 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold text-[10px] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  -Rp {posDiscountEval.activeApplied.amount.toLocaleString('id-ID')}
                </button>
              )}
            </div>
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-0.5">
              Diskon (Rp)
            </label>
            <RupiahInput
              value={overallDiscount}
              onChangeValue={setOverallDiscount}
              className="w-full py-1 pr-2 border rounded-lg bg-white font-mono font-bold text-rose-600 outline-none"
            />
          </div>
          <div className="col-span-3">
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-0.5">
              Service Charge (Rp)
            </label>
            <RupiahInput
              value={serviceCharge}
              onChangeValue={setServiceCharge}
              className="w-full py-1 pr-2 border rounded-lg bg-white font-mono font-bold text-indigo-700 outline-none"
            />
          </div>
        </div>

        <div className="col-span-4 flex justify-end gap-2">
          <button
            onClick={() => {
              if (!activeShift) {
                setCheckoutValidationError(
                  'Kasir belum dibuka: silakan klik tombol "Buka Kasir" terlebih dahulu sebelum memproses pembayaran.'
                );
                return;
              }
              if (missingRequiredStaffServices.length > 0) {
                setCheckoutValidationError(
                  `Checkout diblokir: wajib memilih petugas untuk item jasa (${missingRequiredStaffServices
                    .map((s) => s.name)
                    .join(', ')}).`
                );
                return;
              }
              if (!allowZeroOrNegativeStock && insufficientStockItems.length > 0) {
                setCheckoutValidationError(
                  `Checkout diblokir: produk stok 0/minus atau melebihi stok tersedia (${insufficientStockItems
                    .map((it) => `${it.name} [stok: ${it.stock}, diminta: ${it.requested} ${it.unit}]`)
                    .join('; ')}). Aktifkan izin di Pengaturan Sistem & Profil Fasilitas jika diperlukan.`
                );
                return;
              }
              if (!posHppValidation.isValid) {
                setCheckoutValidationError(
                  posHppValidation.errorMessage ||
                    'Transaksi POS ditolak! Ada produk yang dijual di bawah nilai HPP tanpa program diskon aktif di Manajemen Diskon & Promo.'
                );
                return;
              }
              setCheckoutValidationError(null);
              const activePm = selectedPaymentMethodConfig || posPaymentMethods[0];
              const activeTerm = resolvePaymentMethodTerm(activePm, activePm?.name);
              setPosTermDays(activeTerm.days);
              setPosTermLabel(activeTerm.termLabel);
              setPosDueDate(calculateDueDateFromTermDays(undefined, activeTerm.days));
              const feePct = Math.max(0, Number(activePm?.adminFeePercent) || 0);
              const computedAdminFee =
                feePct > 0
                  ? Math.round((totalAfterDiscount + Number(serviceCharge)) * (feePct / 100))
                  : 0;
              setChargeCC(computedAdminFee);
              const beforeRoundingPreview = totalAfterDiscount + Number(serviceCharge) + computedAdminFee;
              const roundingPreview =
                beforeRoundingPreview > 0 && beforeRoundingPreview % 1000 !== 0
                  ? Math.ceil(beforeRoundingPreview / 1000) * 1000 - beforeRoundingPreview
                  : 0;
              const previewGrandTotal = beforeRoundingPreview + roundingPreview;
              if (activeTerm.isTempo) {
                setPayAmount(0);
              } else {
                setPayAmount(previewGrandTotal);
              }
              setShowPaymentModal(true);
            }}
            disabled={cart.length === 0 || !activeShift}
            title={
              !activeShift
                ? 'Silakan klik "Buka Kasir" terlebih dahulu sebelum melakukan transaksi pembayaran.'
                : undefined
            }
            className="w-full py-3 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black rounded-xl text-xs uppercase tracking-wider shadow-md transition flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <CreditCard className="w-4 h-4" />
            <span>
              {!activeShift
                ? 'Bayar & Simpan (Belum Buka Kasir)'
                : `Bayar & Simpan (Rp ${grandTotal.toLocaleString('id-ID')})`}
            </span>
          </button>
        </div>
      </div>

      {/* Payment Modal & Receipt Form */}
      {showPaymentModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-start sm:items-center justify-center z-50 p-2 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl w-fit min-w-[min(95vw,600px)] max-w-[min(96vw,960px)] shadow-2xl overflow-hidden border border-slate-200 my-auto">
            <div className="px-6 py-4 bg-slate-900 text-white flex justify-between items-center">
              <h3 className="font-extrabold text-sm uppercase tracking-wide">
                Pembayaran Transaksi Kasir
              </h3>
              <button
                onClick={() => setShowPaymentModal(false)}
                className="text-slate-400 hover:text-white transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">Metode Pembayaran</label>
                {posPaymentMethods.length === 0 ? (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold">
                    Belum ada metode pembayaran yang aktif untuk POS Kasir. Silakan tambahkan atau aktifkan terlebih dahulu di menu <strong>Setup &amp; Pengaturan &rarr; Metode Pembayaran</strong>.
                  </div>
                ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                  {posPaymentMethods.map((m) => {
                    const isSelected = selectedPaymentMethodConfig?.id === m.id;
                    const catMeta = PAYMENT_METHOD_CATEGORY_META[m.category] || PAYMENT_METHOD_CATEGORY_META.LAINNYA;
                    const mTerm = resolvePaymentMethodTerm(m, m.name);
                    return (
                      <button
                        type="button"
                        key={m.id}
                        onClick={() => {
                          const wasTempo =
                            posTermDays > 0 ||
                            isTempoPaymentMethodConfig(selectedPaymentMethodConfig, paymentMethod);
                          const willBeTempo = mTerm.isTempo;
                          setSelectedPaymentMethodId(m.id);
                          setPaymentMethod(m.name);
                          setSubMethod(m.subLabel || m.name);
                          setPosTermDays(mTerm.days);
                          setPosTermLabel(mTerm.termLabel);
                          setPosDueDate(calculateDueDateFromTermDays(undefined, mTerm.days));
                          const feePct = Math.max(0, Number(m.adminFeePercent) || 0);
                          const computedFee =
                            feePct > 0
                              ? Math.round((totalAfterDiscount + Number(serviceCharge)) * (feePct / 100))
                              : 0;
                          setChargeCC(computedFee);
                          const beforeRound = totalAfterDiscount + Number(serviceCharge) + computedFee;
                          const roundAmt =
                            beforeRound > 0 && beforeRound % 1000 !== 0
                              ? Math.ceil(beforeRound / 1000) * 1000 - beforeRound
                              : 0;
                          const nextGrandTotal = beforeRound + roundAmt;
                          if (willBeTempo) {
                            setPayAmount(0);
                          } else if (wasTempo || payAmount === 0 || payAmount === grandTotal || computedFee !== Number(chargeCC)) {
                            setPayAmount(nextGrandTotal);
                          }
                        }}
                        className={`py-2 px-3 rounded-xl font-bold border transition text-left ${
                          isSelected
                            ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                            : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate">{m.name}</span>
                          <div className="flex items-center gap-1 shrink-0">
                            {mTerm.days > 0 && (
                              <span
                                className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${
                                  isSelected ? 'bg-amber-400/25 text-amber-100' : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {mTerm.days}H
                              </span>
                            )}
                            {Number(m.adminFeePercent) > 0 && (
                              <span
                                className={`text-[9px] px-1.5 py-0.5 rounded font-mono ${
                                  isSelected ? 'bg-white/20 text-white' : 'bg-indigo-50 text-indigo-700'
                                }`}
                              >
                                +{m.adminFeePercent}%
                              </span>
                            )}
                          </div>
                        </div>
                        <p
                          className={`text-[10px] font-medium truncate mt-0.5 ${
                            isSelected ? 'text-sky-100' : 'text-slate-500'
                          }`}
                        >
                          {m.bankName || m.subLabel || catMeta.shortLabel}
                        </p>
                      </button>
                    );
                  })}
                </div>
                )}

                {selectedPaymentMethodConfig &&
                  (selectedPaymentMethodConfig.bankName ||
                    selectedPaymentMethodConfig.accountNumber ||
                    selectedPaymentMethodConfig.notes ||
                    Number(selectedPaymentMethodConfig.adminFeePercent) > 0) && (
                    <div className="mt-2 px-3 py-2 rounded-xl bg-sky-50 border border-sky-200 text-[11px] text-sky-900 flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        {(selectedPaymentMethodConfig.bankName || selectedPaymentMethodConfig.accountNumber) && (
                          <p className="font-bold">
                            Rekening / Akun:{' '}
                            <span className="font-mono">
                              {[
                                selectedPaymentMethodConfig.bankName,
                                selectedPaymentMethodConfig.accountNumber,
                                selectedPaymentMethodConfig.accountHolder
                                  ? `a/n ${selectedPaymentMethodConfig.accountHolder}`
                                  : ''
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </p>
                        )}
                        {selectedPaymentMethodConfig.notes && (
                          <p className="text-[10px] text-sky-800">{selectedPaymentMethodConfig.notes}</p>
                        )}
                      </div>
                      {Number(selectedPaymentMethodConfig.adminFeePercent) > 0 && (
                        <span className="px-2 py-0.5 rounded-lg bg-white border border-sky-200 text-sky-800 font-bold text-[10px]">
                          Biaya Admin: {selectedPaymentMethodConfig.adminFeePercent}%
                        </span>
                      )}
                    </div>
                  )}

                {/* Term Pembayaran & Jatuh Tempo (Sinkron dari Setup Metode Pembayaran) */}
                <div
                  className={`mt-2 px-3 py-2.5 rounded-xl border grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center ${
                    posTermDays > 0 || isTempoPaymentMethodConfig(selectedPaymentMethodConfig, paymentMethod)
                      ? 'bg-amber-50/80 border-amber-200'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div>
                    <label className="block font-bold text-slate-700 text-[10px] uppercase tracking-wider mb-1">
                      Term Pembayaran (Otomatis sesuai Metode)
                    </label>
                    <select
                      value={posTermLabel}
                      onChange={(e) => {
                        const nextLabel = e.target.value;
                        const nextDays = parsePaymentTermDays(nextLabel);
                        const wasTempo =
                          posTermDays > 0 ||
                          isTempoPaymentMethodConfig(selectedPaymentMethodConfig, paymentMethod);
                        const willBeTempo =
                          nextDays > 0 ||
                          selectedPaymentMethodConfig?.category === 'TEMPO';
                        setPosTermLabel(nextLabel);
                        setPosTermDays(nextDays);
                        setPosDueDate(calculateDueDateFromTermDays(undefined, nextDays));
                        if (willBeTempo) {
                          setPayAmount(0);
                        } else if (wasTempo && payAmount === 0) {
                          setPayAmount(grandTotal);
                        }
                      }}
                      className="w-full p-2 border border-slate-300 rounded-lg font-bold bg-white text-xs text-slate-900 focus:ring-2 focus:ring-sky-500 outline-none cursor-pointer"
                    >
                      {PAYMENT_TERM_PRESETS.map((preset) => (
                        <option key={preset.label} value={preset.label}>
                          {preset.description}
                        </option>
                      ))}
                      {!PAYMENT_TERM_PRESETS.some((p) => p.label === posTermLabel) && (
                        <option value={posTermLabel}>{posTermLabel}</option>
                      )}
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 text-[10px] uppercase tracking-wider mb-1">
                      {posTermDays > 0 || isTempoPaymentMethodConfig(selectedPaymentMethodConfig, paymentMethod)
                        ? 'Tanggal Jatuh Tempo (Piutang)'
                        : 'Status Jatuh Tempo'}
                    </label>
                    {posTermDays > 0 || isTempoPaymentMethodConfig(selectedPaymentMethodConfig, paymentMethod) ? (
                      <input
                        type="date"
                        value={posDueDate}
                        onChange={(e) => setPosDueDate(e.target.value)}
                        className="w-full p-2 border border-amber-300 rounded-lg font-mono font-bold bg-white text-xs text-amber-950 focus:ring-2 focus:ring-amber-500 outline-none"
                      />
                    ) : (
                      <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-xs">
                        Lunas Langsung (Tanpa Tempo)
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Tagihan Breakdown Card */}
              <div className="bg-slate-50 p-4 rounded-2xl border space-y-2">
                <div className="flex justify-between items-center text-slate-600">
                  <span>Subtotal Belanja:</span>
                  <span className="font-mono font-bold">Rp {cartSubtotal.toLocaleString('id-ID')}</span>
                </div>

                {overallDiscount > 0 && (
                  <div className="flex justify-between items-center text-rose-600 font-bold">
                    <span>Potongan Diskon:</span>
                    <span className="font-mono">-Rp {overallDiscount.toLocaleString('id-ID')}</span>
                  </div>
                )}

                {serviceCharge > 0 && (
                  <div className="flex justify-between items-center text-indigo-700 font-bold">
                    <span>Service Charge:</span>
                    <span className="font-mono">+Rp {serviceCharge.toLocaleString('id-ID')}</span>
                  </div>
                )}

                {chargeCC > 0 && (
                  <div className="flex justify-between items-center text-violet-700 font-bold">
                    <span>
                      Biaya Admin ({selectedPaymentMethodConfig?.name || paymentMethod}
                      {selectedPaymentMethodConfig?.adminFeePercent
                        ? ` ${selectedPaymentMethodConfig.adminFeePercent}%`
                        : ''}
                      ):
                    </span>
                    <span className="font-mono">+Rp {chargeCC.toLocaleString('id-ID')}</span>
                  </div>
                )}

                {pembulatan > 0 && (
                  <div className="flex justify-between items-center text-amber-800 font-bold">
                    <span>Pembulatan Otomatis (Ribuan Ke Atas):</span>
                    <span className="font-mono">+Rp {pembulatan.toLocaleString('id-ID')}</span>
                  </div>
                )}

                <div className="flex justify-between items-center text-sm border-t border-slate-200 pt-2 font-black text-slate-900">
                  <span className="font-bold text-slate-700">Total Tagihan Akhir:</span>
                  <span className="font-mono text-sky-900 text-lg">
                    Rp {grandTotal.toLocaleString('id-ID')}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Uang Diterima (Rp) *
                    </label>
                    <RupiahInput
                      value={payAmount}
                      onChangeValue={setPayAmount}
                      className="w-full py-2 pr-2 border rounded-xl font-black font-mono text-base bg-white focus:ring-2 focus:ring-sky-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Kembalian (Rp)</label>
                    <input
                      type="text"
                      readOnly
                      value={`Rp ${change.toLocaleString('id-ID')}`}
                      className="w-full p-2 border rounded-xl font-black font-mono text-base bg-slate-200 text-emerald-800"
                    />
                  </div>
                </div>

                {/* Quick Cash Presets */}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <span className="text-[10px] text-slate-400 font-bold self-center mr-1">Uang Pas:</span>
                  {[grandTotal, 20000, 50000, 100000, 200000].map((val) => (
                    <button
                      key={val}
                      onClick={() => setPayAmount(val)}
                      className="px-2.5 py-1 bg-white border border-slate-300 rounded-lg text-[10px] font-mono font-bold hover:bg-sky-50"
                    >
                      Rp {val.toLocaleString('id-ID')}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t">
                <button
                  type="button"
                  onClick={() => setShowPaymentModal(false)}
                  className="px-4 py-2.5 bg-slate-200 hover:bg-slate-300 rounded-xl font-bold"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={!selectedPaymentMethodConfig}
                  onClick={handleSaveTransaction}
                  className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-xl font-black shadow-lg uppercase tracking-wider"
                >
                  Selesaikan & Cetak Struk
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Finished Transaction Receipt Modal & Print Format */}
      {lastFinishedTrx && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl w-full max-w-sm shadow-2xl overflow-hidden p-6 text-center space-y-4 border border-slate-300">
            <div id="printable-section" className="space-y-3 font-mono text-xs text-left">
              {(() => {
                const docSummary = summarizeTransactionForDocument(lastFinishedTrx);
                return (
                  <>
                    <div className="text-center border-b pb-2">
                      {pharmacyProfile.logoUrl && (
                        <div className="flex justify-center mb-1.5">
                          <img
                            src={pharmacyProfile.logoUrl}
                            alt="Logo Faskes"
                            className="h-11 w-auto max-w-[110px] object-contain"
                          />
                        </div>
                      )}
                      <h3 className="font-extrabold text-sm uppercase">{pharmacyProfile.name}</h3>
                      <p className="text-[10px] text-slate-500">{formatPharmacyAddress(pharmacyProfile)}</p>
                      <p className="text-[10px] text-slate-500">Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}</p>
                      <p className="text-[9px] text-slate-500 font-mono">
                        {[
                          pharmacyProfile.sia ? `SIA: ${pharmacyProfile.sia}` : '',
                          pharmacyProfile.nib ? `NIB: ${pharmacyProfile.nib}` : '',
                          pharmacyProfile.npwp ? `NPWP: ${pharmacyProfile.npwp}` : ''
                        ].filter(Boolean).join(' · ')}
                      </p>
                      <div className="mt-1 text-[10px] border-t border-dashed pt-1">
                        <div>No: {lastFinishedTrx.id}</div>
                        <div>Tgl: {lastFinishedTrx.date}</div>
                        <div>Kasir: {lastFinishedTrx.kasir}</div>
                        <div>
                          Pelanggan:{' '}
                          {!lastFinishedTrx.customerName || lastFinishedTrx.customerName === 'Pelanggan Umum'
                            ? 'Reguler'
                            : lastFinishedTrx.customerName}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5 border-b border-dashed pb-2">
                      {docSummary.productItems.map((it, idx) => (
                        <div key={idx} className="flex justify-between">
                          <div>
                            <div>{it.name}</div>
                            <div className="text-[10px] text-slate-500">
                              {it.qty} {it.unit} x Rp {it.price.toLocaleString('id-ID')}
                            </div>
                            {((Number(it.tuslah) || 0) > 0 || (Number(it.embalase) || 0) > 0) && (
                              <div className="text-[9px] text-teal-700 font-semibold">
                                {(Number(it.tuslah) || 0) > 0
                                  ? `Tuslah Rp ${(Number(it.tuslah) || 0).toLocaleString('id-ID')}`
                                  : ''}
                                {(Number(it.tuslah) || 0) > 0 && (Number(it.embalase) || 0) > 0
                                  ? ' · '
                                  : ''}
                                {(Number(it.embalase) || 0) > 0
                                  ? `Embalase Rp ${(Number(it.embalase) || 0).toLocaleString('id-ID')}`
                                  : ''}
                              </div>
                            )}
                          </div>
                          <div className="font-bold">Rp {it.subtotal.toLocaleString('id-ID')}</div>
                        </div>
                      ))}
                      {docSummary.totalJasaPelayanan > 0 && (
                        <div className="flex justify-between">
                          <div>
                            <div>Jasa Pelayanan</div>
                            <div className="text-[10px] text-slate-500">
                              1 Layanan x Rp {docSummary.totalJasaPelayanan.toLocaleString('id-ID')}
                            </div>
                          </div>
                          <div className="font-bold">
                            Rp {docSummary.totalJasaPelayanan.toLocaleString('id-ID')}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="space-y-1 text-right border-b border-dashed pb-2 font-bold">
                      <div className="flex justify-between">
                        <span>Subtotal:</span>
                        <span>Rp {docSummary.displayedSubtotal.toLocaleString('id-ID')}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Diskon:</span>
                        <span>-Rp {lastFinishedTrx.discount.toLocaleString('id-ID')}</span>
                      </div>
                      {!docSummary.isKlinikPath &&
                        Boolean(lastFinishedTrx.serviceCharge) &&
                        lastFinishedTrx.serviceCharge! > 0 && (
                          <div className="flex justify-between">
                            <span>Service Charge:</span>
                            <span>+Rp {lastFinishedTrx.serviceCharge!.toLocaleString('id-ID')}</span>
                          </div>
                        )}
                      {Boolean(lastFinishedTrx.pembulatan) && lastFinishedTrx.pembulatan! > 0 && (
                        <div className="flex justify-between">
                          <span>Pembulatan:</span>
                          <span>+Rp {lastFinishedTrx.pembulatan!.toLocaleString('id-ID')}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-sm">
                        <span>TOTAL:</span>
                        <span>Rp {lastFinishedTrx.total.toLocaleString('id-ID')}</span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>Bayar:</span>
                        <span>Rp {lastFinishedTrx.payAmount.toLocaleString('id-ID')}</span>
                      </div>
                      <div className="flex justify-between text-emerald-800">
                        <span>Kembali:</span>
                        <span>Rp {lastFinishedTrx.change.toLocaleString('id-ID')}</span>
                      </div>
                      {lastFinishedTrx.paymentMethod && (
                        <div className="flex justify-between text-slate-600 text-[10px] pt-0.5">
                          <span>Metode:</span>
                          <span>{lastFinishedTrx.paymentMethod}</span>
                        </div>
                      )}
                      {(lastFinishedTrx.dueDate || (lastFinishedTrx.term && lastFinishedTrx.term !== 'Cash / COD')) && (
                        <div className="flex justify-between text-amber-800 text-[10px]">
                          <span>Term / Tempo:</span>
                          <span>
                            {lastFinishedTrx.term || '-'}
                            {lastFinishedTrx.dueDate ? ` (JT: ${lastFinishedTrx.dueDate})` : ''}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="text-center text-[10px] text-slate-500 pt-1">
                      Terima kasih atas kunjungan Anda.<br />
                      Semoga lekas sembuh!
                    </div>
                  </>
                );
              })()}
            </div>

            <div className="flex gap-2 pt-2 border-t no-print">
              <button
                type="button"
                onClick={handlePrintReceipt}
                className="flex-1 py-2.5 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>Cetak Struk</span>
              </button>
              <button
                type="button"
                onClick={() => setLastFinishedTrx(null)}
                className="px-4 py-2.5 bg-slate-200 hover:bg-slate-300 font-bold rounded-xl text-xs text-slate-800 cursor-pointer"
              >
                Selesai
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1: BUKA KASIR (MULAI SHIFT & MODAL AWAL / CASH FLOAT) */}
      {showOpenShiftModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-50 p-2 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl w-fit min-w-[min(95vw,520px)] max-w-[min(96vw,840px)] shadow-2xl overflow-hidden border border-slate-200 my-auto animate-in fade-in zoom-in-95">
            <div className="px-6 py-4 bg-slate-900 text-white flex justify-between items-center">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center border border-emerald-400/30">
                  <Play className="w-4 h-4 fill-current" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm uppercase tracking-wide">
                    Buka Kasir &amp; Mulai Shift Baru
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Masukkan modal awal laci kasir (Cash Float)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowOpenShiftModal(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmOpenShift} className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Petugas Kasir Bertugas (Data Pegawai) *
                </label>
                {staffList.length > 0 ? (
                  <select
                    value={selectedShiftCashier}
                    onChange={(e) => setSelectedShiftCashier(e.target.value)}
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-bold bg-white text-slate-900 focus:ring-2 focus:ring-emerald-500 outline-none"
                  >
                    {!staffList.some((s) => s.name === selectedShiftCashier) && (
                      <option value={selectedShiftCashier}>{selectedShiftCashier}</option>
                    )}
                    {staffList
                      .filter((s) => s.status !== 'Non-Aktif')
                      .map((st) => (
                        <option key={st.id} value={st.name}>
                          {st.name} ({st.role})
                        </option>
                      ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={selectedShiftCashier}
                    onChange={(e) => setSelectedShiftCashier(e.target.value)}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-slate-100 text-slate-700"
                  />
                )}
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Pilih Sesi / Jadwal Shift (Sesuai Jadwal Petugas) *
                </label>
                <select
                  value={openShiftName}
                  onChange={(e) => setOpenShiftName(e.target.value)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl font-bold bg-white text-slate-900 focus:ring-2 focus:ring-emerald-500 outline-none"
                >
                  {!openShiftDropdownOptions.some((opt) => opt.value === openShiftName) && (
                    <option value={openShiftName}>{openShiftName}</option>
                  )}
                  {openShiftDropdownOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                {matchedTodayCashierSchedules.length > 0 ? (
                  <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 flex items-center justify-between gap-2">
                    <span>
                      Jadwal Petugas hari ini:{' '}
                      <strong>{formatDutyScheduleShiftLabel(matchedTodayCashierSchedules[0])}</strong>
                    </span>
                    <span className="font-mono text-[10px] text-emerald-700">
                      {matchedTodayCashierSchedules[0].serviceUnit}
                    </span>
                  </div>
                ) : (
                  <p className="mt-1 text-[10px] text-slate-500">
                    Jam operasional apotek maksimal hingga <strong>20:00 WIB</strong>.
                  </p>
                )}
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Modal Awal Laci Kasir (Cash Float) (Rp) *
                </label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  required
                  value={openingFloatInput}
                  onChange={(e) => setOpeningFloatInput(Math.max(0, parseInt(e.target.value) || 0))}
                  className="w-full p-2.5 border border-slate-300 rounded-xl font-black font-mono text-base bg-white text-emerald-900 focus:ring-2 focus:ring-emerald-500 outline-none"
                />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {[0, 100000, 200000, 300000, 500000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setOpeningFloatInput(preset)}
                      className={`px-2.5 py-1 rounded-lg font-mono font-bold text-[10px] border transition cursor-pointer ${
                        openingFloatInput === preset
                          ? 'bg-emerald-600 text-white border-emerald-700'
                          : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      Rp {preset.toLocaleString('id-ID')}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Catatan Pembukaan Laci Kasir
                </label>
                <input
                  type="text"
                  placeholder="Contoh: Uang kembalian pecahan lengkap..."
                  value={openingNotesInput}
                  onChange={(e) => setOpeningNotesInput(e.target.value)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl bg-white"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowOpenShiftModal(false)}
                  className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl shadow-md flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Buka Laci Kasir &amp; Mulai Shift</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: FORMULIR TUTUP KASIR & RINCIAN NOMINAL UANG FISIK (DENOMINASI) */}
      {showCloseShiftModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-start sm:items-center justify-center z-50 p-2 sm:p-3 overflow-y-auto">
          <div className="bg-white rounded-3xl w-fit min-w-[min(97vw,880px)] max-w-[97vw] shadow-2xl overflow-hidden border border-slate-200 animate-in fade-in zoom-in-95 flex flex-col max-h-[92vh] my-auto">
            {/* Header */}
            <div className="px-6 py-4 bg-slate-900 text-white flex justify-between items-center shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-500/20 text-rose-400 flex items-center justify-center border border-rose-400/30">
                  <Calculator className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm uppercase tracking-wide">
                    Formulir Tutup Kasir &amp; Audit Fisik Uang Laci (Denominasi)
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Hitung jumlah lembar fisik uang Rupiah di laci dari pecahan Rp 1.000 hingga Rp 100.000
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCloseShiftModal(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleConfirmCloseShift}
              className="p-6 overflow-y-auto space-y-5 text-xs flex-1"
            >
              {/* Info Sesi Shift */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
                <div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">
                    Petugas Kasir
                  </span>
                  <strong className="text-slate-900 text-xs">
                    {activeShift?.cashierName || currentCashierName}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">
                    Sesi Shift
                  </span>
                  <strong className="text-slate-900 text-xs">
                    {activeShift
                      ? resolveCashierShiftScheduleMeta(activeShift, staffList, schedules).resolvedShiftName
                      : openShiftName}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">
                    Modal Awal (Cash Float)
                  </span>
                  <strong className="font-mono text-sky-700 text-xs">
                    Rp {shiftSalesSummary.openingFloat.toLocaleString('id-ID')}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">
                    Total Omset Sistem (Tunai)
                  </span>
                  <strong className="font-mono text-emerald-700 text-xs">
                    Rp {shiftSalesSummary.cashSales.toLocaleString('id-ID')}
                  </strong>
                </div>
              </div>

              {/* Rincian Pengadaan yang Menggunakan Kas Penjualan (Otomatis Mengurangi Kas Laci) */}
              {(shiftSalesSummary.salesCashProcurementDeduction > 0 ||
                shiftSalesSummary.pendingSalesCashProcurements.length > 0) && (
                <div className="space-y-2">
                  {shiftSalesSummary.salesCashProcurementDeduction > 0 && (
                    <div className="p-3.5 rounded-2xl bg-rose-50/80 border border-rose-200 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold text-rose-900 uppercase tracking-wide">
                          Pengurangan Pengadaan / Pembelian (Kas Penjualan) — Disetujui Hari Ini
                        </span>
                        <strong className="font-mono text-xs font-black text-rose-700">
                          -Rp {shiftSalesSummary.salesCashProcurementDeduction.toLocaleString('id-ID')}
                        </strong>
                      </div>
                      <div className="space-y-1">
                        {shiftSalesSummary.salesCashProcurementItems.map((item) => (
                          <div
                            key={item.id}
                            className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white/80 px-2.5 py-1.5 rounded-xl border border-rose-100 text-slate-700"
                          >
                            <div className="min-w-0">
                              <span className="font-bold text-slate-900">{item.description}</span>
                              <span className="text-slate-500">
                                {' '}
                                · {item.category} ({item.paymentMethod}) · Petugas: {item.petugas}
                              </span>
                            </div>
                            <span className="font-mono font-extrabold text-rose-700 shrink-0">
                              -Rp {item.amount.toLocaleString('id-ID')}
                            </span>
                          </div>
                        ))}
                      </div>
                      {shiftSalesSummary.alreadyAccountedProcurementDeduction > 0 && (
                        <p className="text-[10px] text-rose-700 font-semibold">
                          Catatan: Sebesar Rp{' '}
                          {shiftSalesSummary.alreadyAccountedProcurementDeduction.toLocaleString('id-ID')} sudah diperhitungkan pada shift sebelumnya hari ini.
                        </p>
                      )}
                    </div>
                  )}

                  {shiftSalesSummary.pendingSalesCashProcurements.length > 0 && (
                    <div className="px-3.5 py-2.5 rounded-2xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        Terdapat <strong>{shiftSalesSummary.pendingSalesCashProcurements.length}</strong> pengajuan pengadaan memakai <strong>Kas Penjualan</strong> (total{' '}
                        <strong className="font-mono">
                          Rp {shiftSalesSummary.pendingSalesCashProcurementTotal.toLocaleString('id-ID')}
                        </strong>
                        ) yang masih menunggu persetujuan APJ / Owner sehingga belum mengurangi Kas Seharusnya di Laci.
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Tabel Rincian Denominasi Uang Fisik */}
              <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
                <div className="px-4 py-2.5 bg-slate-900 text-white flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Banknote className="w-4 h-4 text-emerald-400" />
                    <span className="font-extrabold text-xs uppercase tracking-wide">
                      Tabel Rincian Nominal Uang Fisik (Denominasi Rupiah)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setDenominationSheets({
                        1000: 0,
                        2000: 0,
                        5000: 0,
                        10000: 0,
                        20000: 0,
                        50000: 0,
                        100000: 0
                      })
                    }
                    className="text-[10px] text-slate-300 hover:text-white underline cursor-pointer"
                  >
                    Reset Lembar ke 0
                  </button>
                </div>

                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-100 border-b border-slate-200 text-slate-700 font-extrabold uppercase text-[11px]">
                    <tr>
                      <th className="p-3 border-r border-slate-200">Kolom Nominal Uang (Pecahan)</th>
                      <th className="p-3 border-r border-slate-200 text-center w-44">
                        Kolom Lembar / Keping
                      </th>
                      <th className="p-3 text-right w-52">
                        Kolom Baris Total (Nominal x Lembar)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-medium">
                    {denominationRows.map((row) => (
                      <tr key={row.nominal} className="hover:bg-sky-50/40 transition">
                        <td className="p-3 border-r border-slate-200">
                          <div className="flex items-center gap-2.5">
                            <span className="w-20 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 font-mono font-black text-emerald-900 text-center">
                              {row.label}
                            </span>
                            <span className="text-slate-600 font-bold">
                              Pecahan {row.label}
                            </span>
                          </div>
                        </td>
                        <td className="p-2.5 border-r border-slate-200 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setDenominationSheets((prev) => ({
                                  ...prev,
                                  [row.nominal]: Math.max(0, (prev[row.nominal] || 0) - 1)
                                }))
                              }
                              className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 font-black text-slate-700 cursor-pointer"
                            >
                              -
                            </button>
                            <input
                              type="number"
                              min={0}
                              value={row.sheets}
                              onChange={(e) =>
                                setDenominationSheets((prev) => ({
                                  ...prev,
                                  [row.nominal]: Math.max(0, parseInt(e.target.value) || 0)
                                }))
                              }
                              className="w-20 p-1.5 border border-slate-300 rounded-xl font-mono font-black text-center text-sm bg-white focus:ring-2 focus:ring-sky-500 outline-none"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setDenominationSheets((prev) => ({
                                  ...prev,
                                  [row.nominal]: (prev[row.nominal] || 0) + 1
                                }))
                              }
                              className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 font-black text-slate-700 cursor-pointer"
                            >
                              +
                            </button>
                          </div>
                        </td>
                        <td className="p-3 text-right font-mono font-black text-sm text-slate-900 bg-slate-50/60">
                          Rp {row.subtotal.toLocaleString('id-ID')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Baris Ringkasan: Total Kas Fisik di Laci, Total Omset Sistem (Tunai), & Kolom Keterangan Selisih */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-4 rounded-2xl bg-sky-50 border border-sky-200 space-y-1">
                  <span className="text-[10px] font-extrabold text-sky-800 uppercase block">
                    1. Total Kas Fisik di Laci
                  </span>
                  <div className="text-xl font-black font-mono text-sky-950">
                    Rp {totalPhysicalCash.toLocaleString('id-ID')}
                  </div>
                  <p className="text-[10px] text-sky-700">
                    Total dari {denominationRows.reduce((a, b) => a + b.sheets, 0)} lembar uang fisik
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-slate-100 border border-slate-300 space-y-1">
                  <span className="text-[10px] font-extrabold text-slate-700 uppercase block">
                    2. Kas Seharusnya di Laci (Sistem)
                  </span>
                  <div className="text-xl font-black font-mono text-slate-900">
                    Rp {shiftSalesSummary.expectedCashInDrawer.toLocaleString('id-ID')}
                  </div>
                  <p className="text-[10px] text-slate-600 font-mono leading-relaxed">
                    Modal: Rp {shiftSalesSummary.openingFloat.toLocaleString('id-ID')} + Omset Tunai: Rp{' '}
                    {shiftSalesSummary.cashSales.toLocaleString('id-ID')}
                    {shiftSalesSummary.salesCashProcurementDeduction > 0
                      ? ` - Pengadaan Kas Penjualan: Rp ${shiftSalesSummary.salesCashProcurementDeduction.toLocaleString('id-ID')}`
                      : ''}
                  </p>
                </div>

                <div
                  className={`p-4 rounded-2xl border-2 space-y-1 ${
                    cashDifference === 0
                      ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                      : cashDifference > 0
                      ? 'bg-amber-50 border-amber-400 text-amber-950'
                      : 'bg-rose-50 border-rose-400 text-rose-950'
                  }`}
                >
                  <span className="text-[10px] font-extrabold uppercase block">
                    3. Kolom Keterangan Selisih
                  </span>
                  <div className="text-xl font-black font-mono">
                    {cashDifference === 0
                      ? 'Rp 0 (SESUAI)'
                      : `${cashDifference > 0 ? '+' : '-'}Rp ${Math.abs(cashDifference).toLocaleString('id-ID')}`}
                  </div>
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                        cashDifference === 0
                          ? 'bg-emerald-600 text-white'
                          : cashDifference > 0
                          ? 'bg-amber-600 text-white'
                          : 'bg-rose-600 text-white'
                      }`}
                    >
                      {cashDifference === 0
                        ? 'BALANCE / SESUAI'
                        : cashDifference > 0
                        ? 'SELISIH LEBIH (SURPLUS)'
                        : 'SELISIH KURANG (DEFISIT)'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Warning jika ada selisih -> Wajib Approval Super Admin */}
              {cashDifference !== 0 && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <strong className="font-extrabold text-xs block uppercase">
                      Peringatan Selisih Kas ({cashDifferenceStatus}:{' '}
                      {cashDifference > 0 ? '+' : '-'}Rp {Math.abs(cashDifference).toLocaleString('id-ID')}) — Wajib Approval APJ / Owner
                    </strong>
                    <p className="text-[11px] text-amber-900 leading-relaxed">
                      Terdapat selisih antara kas fisik di laci dengan pencatatan sistem. Saat tombol konfirmasi diklik, status shift akan otomatis berubah menjadi{' '}
                      <strong className="underline">"Menunggu Approval Tutup Kasir"</strong> dan sistem akan mengirimkan notifikasi peringatan real-time ke akun{' '}
                      <strong>APJ / Owner</strong> untuk ditinjau (Approve / Reject).
                    </p>
                  </div>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Catatan Tutup Kasir / Penjelasan Selisih {cashDifference !== 0 ? '*' : '(Opsional)'}
                </label>
                <input
                  type="text"
                  required={cashDifference !== 0}
                  placeholder={
                    cashDifference !== 0
                      ? 'Wajib isi alasan/keterangan selisih kas untuk ditinjau APJ / Owner...'
                      : 'Catatan penutupan shift kasir...'
                  }
                  value={closingNotesInput}
                  onChange={(e) => setClosingNotesInput(e.target.value)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl font-medium bg-white focus:ring-2 focus:ring-sky-500 outline-none"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCloseShiftModal(false)}
                  className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className={`px-5 py-2.5 text-white font-black rounded-xl shadow-md flex items-center gap-1.5 cursor-pointer transition ${
                    cashDifference === 0
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-amber-600 hover:bg-amber-700'
                  }`}
                >
                  <CheckCircle className="w-4 h-4" />
                  <span>
                    {cashDifference === 0
                      ? 'Simpan & Tutup Kasir (Sesuai)'
                      : 'Ajukan Tutup Kasir (Kirim ke APJ / Owner)'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: RIWAYAT SHIFT KASIR & PANEL APPROVAL SUPER ADMIN */}
      {showShiftHistoryModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl w-full max-w-5xl shadow-2xl overflow-hidden border border-slate-200 animate-in fade-in zoom-in-95 flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 bg-slate-900 text-white flex flex-wrap justify-between items-center gap-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <History className="w-5 h-5 text-sky-400" />
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-extrabold text-sm uppercase tracking-wide">
                      Riwayat Sesi Buka-Tutup Kasir &amp; Persetujuan Selisih
                    </h3>
                    {isDemoSandbox ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-400/40">
                        <Database className="w-3 h-3" />
                        <span>Mode Demo Sandbox (Lokal)</span>
                      </span>
                    ) : shiftsNeedsTableSetup ? (
                      isSuperAdmin ? (
                        <button
                          type="button"
                          onClick={() => setShowShiftSchemaModal(true)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-slate-950 cursor-pointer"
                        >
                          <AlertCircle className="w-3 h-3" />
                          <span>Tabel "{shiftTableInput}" Belum Dibuat — Klik Skema SQL</span>
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-400/40">
                          <AlertCircle className="w-3 h-3" />
                          <span>Mode Penyimpanan Lokal</span>
                        </span>
                      )
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
                        <Database className="w-3 h-3" />
                        <span>Supabase Realtime ({shiftTableInput})</span>
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Log audit fisik lembaran uang Rupiah, status verifikasi APJ / Owner, &amp; sinkronisasi cloud Supabase
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {onSyncShiftsSupabase && (
                  <button
                    type="button"
                    onClick={handleRunShiftSupabaseSync}
                    disabled={isSyncingShifts}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncingShifts ? 'animate-spin' : ''}`} />
                    <span>{isSyncingShifts ? 'Menyinkronkan...' : 'Sync Supabase'}</span>
                  </button>
                )}
                {isSuperAdmin && (
                  <button
                    type="button"
                    onClick={() => setShowShiftSchemaModal(true)}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Code className="w-3.5 h-3.5 text-sky-400" />
                    <span>Skema SQL</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowShiftHistoryModal(false)}
                  className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {shiftSyncToast && (
              <div
                className={`px-6 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 border-b ${
                  shiftSyncToast.type === 'success'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : shiftSyncToast.type === 'warning'
                    ? 'bg-amber-50 text-amber-900 border-amber-200'
                    : 'bg-rose-50 text-rose-800 border-rose-200'
                }`}
              >
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{shiftSyncToast.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShiftSyncToast(null)}
                  className="p-1 hover:bg-black/5 rounded cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Segmented Tab Bar: Detail Sesi Shift vs Rekap Kas Faktual */}
            <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="inline-flex items-center gap-1 p-1 bg-slate-200/75 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setShiftHistoryTab('SESSIONS')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
                    shiftHistoryTab === 'SESSIONS'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <History className="w-3.5 h-3.5 text-sky-600" />
                  <span>Detail Sesi Shift ({cashierShifts.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShiftHistoryTab('RECAP')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
                    shiftHistoryTab === 'RECAP'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Banknote className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Rekap Kas Faktual ({groupedCashierShiftsByDate.length} Hari)</span>
                </button>
              </div>
              <div className="text-[11px] text-slate-500 flex items-center gap-1.5 tabular-nums">
                <span>Total tercatat:</span>
                <strong className="text-slate-700 font-semibold">
                  {groupedCashierShiftsByDate.length} hari
                </strong>
                <span aria-hidden="true">·</span>
                <strong className="text-slate-700 font-semibold">
                  {cashierShifts.length} sesi
                </strong>
              </div>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-xs flex-1 bg-white">
              {shiftHistoryTab === 'RECAP' ? (
                <div className="space-y-4">
                  {/* Filter Bar: Hari Ini · Bulan Ini · Range Tanggal */}
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-200">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200">
                        <button
                          type="button"
                          onClick={() => setShiftRecapFilter('TODAY')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 cursor-pointer ${
                            shiftRecapFilter === 'TODAY'
                              ? 'bg-slate-900 text-white shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Hari Ini
                        </button>
                        <button
                          type="button"
                          onClick={() => setShiftRecapFilter('THIS_MONTH')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 cursor-pointer ${
                            shiftRecapFilter === 'THIS_MONTH'
                              ? 'bg-slate-900 text-white shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Bulan Ini
                        </button>
                        <button
                          type="button"
                          onClick={() => setShiftRecapFilter('RANGE')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                            shiftRecapFilter === 'RANGE'
                              ? 'bg-slate-900 text-white shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Calendar className="w-3.5 h-3.5" />
                          <span>Range Tanggal</span>
                        </button>
                      </div>

                      {shiftRecapFilter === 'RANGE' && (
                        <div className="flex flex-wrap items-center gap-2 bg-slate-50 px-2.5 py-1 rounded-xl border border-slate-200">
                          <label className="text-[11px] font-semibold text-slate-500">Dari</label>
                          <input
                            type="date"
                            value={shiftRecapStartDate}
                            onChange={(e) => setShiftRecapStartDate(e.target.value)}
                            className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-800 focus:outline-none focus:border-slate-400"
                          />
                          <span className="text-slate-400">—</span>
                          <label className="text-[11px] font-semibold text-slate-500">Sampai</label>
                          <input
                            type="date"
                            value={shiftRecapEndDate}
                            onChange={(e) => setShiftRecapEndDate(e.target.value)}
                            className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-800 focus:outline-none focus:border-slate-400"
                          />
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between lg:justify-end gap-3">
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {shiftRecapFilter === 'TODAY'
                          ? `Tanggal ${factualCashRecapData.todayLocal}`
                          : shiftRecapFilter === 'THIS_MONTH'
                          ? `Periode ${factualCashRecapData.currentMonthPrefix}`
                          : `${factualCashRecapData.rangeStart} s.d. ${factualCashRecapData.rangeEnd}`}
                        {' · '}
                        <strong className="text-slate-700">{factualCashRecapData.grandTotals.totalDays} hari</strong>
                        {' · '}
                        <strong className="text-slate-700">{factualCashRecapData.grandTotals.totalShifts} shift</strong>
                      </div>
                      <button
                        type="button"
                        disabled={factualCashRecapData.rows.length === 0}
                        onClick={handleExportFactualCashRecapCsv}
                        className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs flex items-center gap-1.5 transition whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        title="Ekspor Rekap Kas Faktual ke CSV (diproses lokal tanpa kuota database)"
                      >
                        <Download className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Unduh CSV</span>
                      </button>
                    </div>
                  </div>

                  {/* Unified 4-Column Summary Strip (Single Elevation, Hairline Dividers) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-slate-200 rounded-2xl bg-slate-50/70 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden">
                    <div className="p-3.5 space-y-1">
                      <div className="text-[11px] font-medium text-slate-500">
                        Total Kas Fisik Keseluruhan
                      </div>
                      <div className="text-base sm:text-lg font-mono font-black tabular-nums text-emerald-700">
                        Rp {factualCashRecapData.grandTotals.totalPhysicalCash.toLocaleString('id-ID')}
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        Gabungan {factualCashRecapData.grandTotals.totalShifts} shift · {factualCashRecapData.grandTotals.totalDays} hari
                      </div>
                    </div>

                    <div className="p-3.5 space-y-1">
                      <div className="text-[11px] font-medium text-slate-500">
                        Rincian Kas per Sesi Shift
                      </div>
                      <div className="text-xs font-mono font-bold tabular-nums text-slate-900">
                        Shift 1: Rp {factualCashRecapData.grandTotals.totalShift1Physical.toLocaleString('id-ID')}
                      </div>
                      <div className="text-xs font-mono font-bold tabular-nums text-slate-700">
                        Shift 2: Rp {factualCashRecapData.grandTotals.totalShift2Physical.toLocaleString('id-ID')}
                      </div>
                    </div>

                    <div className="p-3.5 space-y-1">
                      <div className="text-[11px] font-medium text-slate-500">
                        Omset Tunai Sistem &amp; Modal
                      </div>
                      <div className="text-xs font-mono font-bold tabular-nums text-sky-800">
                        Omset: Rp {factualCashRecapData.grandTotals.totalSystemCash.toLocaleString('id-ID')}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500">
                        Modal Awal: Rp {factualCashRecapData.grandTotals.totalOpeningFloat.toLocaleString('id-ID')}
                      </div>
                    </div>

                    <div className="p-3.5 space-y-1">
                      <div className="text-[11px] font-medium text-slate-500">
                        Akumulasi Selisih &amp; Rata-rata
                      </div>
                      <div
                        className={`text-xs font-mono font-extrabold tabular-nums ${
                          factualCashRecapData.grandTotals.totalDifference === 0
                            ? 'text-emerald-700'
                            : factualCashRecapData.grandTotals.totalDifference > 0
                            ? 'text-amber-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {factualCashRecapData.grandTotals.totalDifference === 0
                          ? 'Rp 0 · Sesuai'
                          : `${factualCashRecapData.grandTotals.totalDifference > 0 ? '+' : '-'}Rp ${Math.abs(factualCashRecapData.grandTotals.totalDifference).toLocaleString('id-ID')} · ${
                              factualCashRecapData.grandTotals.totalDifference > 0 ? 'Surplus' : 'Defisit'
                            }`}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500">
                        Rata-rata/hari: Rp {factualCashRecapData.grandTotals.avgDailyPhysicalCash.toLocaleString('id-ID')}
                      </div>
                    </div>
                  </div>

                  {/* Aesthetic Financial Ledger Table */}
                  {factualCashRecapData.rows.length === 0 ? (
                    <div className="p-10 text-center border border-dashed border-slate-200 rounded-2xl bg-slate-50/40 space-y-3">
                      <div className="text-slate-600 font-semibold text-sm">
                        Belum ada data kas faktual pada rentang tanggal yang dipilih
                      </div>
                      <p className="text-xs text-slate-500 max-w-md mx-auto">
                        Sesuaikan filter tanggal atau buka tab Bulan Ini untuk melihat akumulasi kas fisik harian dari sesi buka-tutup kasir.
                      </p>
                      <button
                        type="button"
                        onClick={() => setShiftRecapFilter('THIS_MONTH')}
                        className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer transition"
                      >
                        Tampilkan Bulan Ini
                      </button>
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-800 text-slate-100 border-b border-slate-700 text-[11px] font-semibold">
                              <th className="py-3 px-3.5 whitespace-nowrap">Tanggal Operasional</th>
                              <th className="py-3 px-3.5 text-right whitespace-nowrap">Kas Fisik Shift 1</th>
                              <th className="py-3 px-3.5 text-right whitespace-nowrap">Kas Fisik Shift 2</th>
                              <th className="py-3 px-3.5 text-right whitespace-nowrap bg-emerald-950/60 text-emerald-200">
                                Subtotal Kas Fisik Harian
                              </th>
                              <th className="py-3 px-3.5 text-right whitespace-nowrap">Omset Sistem / Modal</th>
                              <th className="py-3 px-3.5 text-right whitespace-nowrap">Selisih</th>
                              <th className="py-3 px-3.5 text-left whitespace-nowrap">Verifikasi</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {factualCashRecapData.rows.map((row) => {
                              const renderShiftCell = (list: CashierShiftSession[], slotLabel: string) => {
                                if (list.length === 0) {
                                  return (
                                    <div className="text-slate-400 text-[11px] font-normal">
                                      — <span className="block text-[10px]">Tidak ada {slotLabel}</span>
                                    </div>
                                  );
                                }
                                const cashSum = list.reduce(
                                  (sum, s) => sum + (Number(s.physicalCashInDrawer) || 0),
                                  0
                                );
                                const primary = list[0];
                                const isActiveOnly = list.every((s) => s.status === 'Aktif');
                                const timeSpan = primary.closeTime
                                  ? `${primary.openTime}–${primary.closeTime}`
                                  : `${primary.openTime}–Aktif`;
                                return (
                                  <div>
                                    <div className="font-mono font-bold tabular-nums text-slate-900">
                                      Rp {cashSum.toLocaleString('id-ID')}
                                    </div>
                                    <div className="text-[10px] text-slate-500 mt-0.5 truncate max-w-[165px] ml-auto">
                                      {primary.cashierName} · {timeSpan}
                                      {list.length > 1 ? ` (+${list.length - 1})` : ''}
                                      {isActiveOnly && cashSum === 0 ? ' · Belum tutup' : ''}
                                    </div>
                                  </div>
                                );
                              };

                              return (
                                <tr
                                  key={row.dateKey}
                                  className="odd:bg-white even:bg-slate-50/50 hover:bg-sky-50/40 transition-colors"
                                >
                                  <td className="py-3 px-3.5 whitespace-nowrap align-top">
                                    <div className="font-bold text-slate-900">{row.dateLabel}</div>
                                    <div className="text-[10px] text-slate-500 font-mono tabular-nums mt-0.5">
                                      {row.dateKey} · {row.shiftsCount} shift · {row.totalTxCount} tx
                                    </div>
                                  </td>
                                  <td className="py-3 px-3.5 text-right whitespace-nowrap align-top">
                                    {renderShiftCell(row.shift1List, 'Shift 1')}
                                  </td>
                                  <td className="py-3 px-3.5 text-right whitespace-nowrap align-top">
                                    {renderShiftCell(row.shift2List, 'Shift 2')}
                                  </td>
                                  <td className="py-3 px-3.5 text-right whitespace-nowrap align-top bg-emerald-50/45">
                                    <div className="font-mono font-black tabular-nums text-emerald-900 text-[13px]">
                                      Rp {row.subtotalPhysicalCash.toLocaleString('id-ID')}
                                    </div>
                                    <div className="text-[10px] text-emerald-700/80 mt-0.5 tabular-nums">
                                      Gabungan {row.shiftsCount} shift
                                    </div>
                                  </td>
                                  <td className="py-3 px-3.5 text-right whitespace-nowrap align-top font-mono tabular-nums">
                                    <div className="font-semibold text-slate-800">
                                      Rp {row.subtotalSystemCash.toLocaleString('id-ID')}
                                    </div>
                                    <div className="text-[10px] text-slate-500 mt-0.5">
                                      Modal Rp {row.subtotalOpeningFloat.toLocaleString('id-ID')}
                                    </div>
                                  </td>
                                  <td className="py-3 px-3.5 text-right whitespace-nowrap align-top font-mono tabular-nums">
                                    <div
                                      className={`font-bold ${
                                        row.subtotalDifference === 0
                                          ? 'text-emerald-700'
                                          : row.subtotalDifference > 0
                                          ? 'text-amber-700'
                                          : 'text-rose-700'
                                      }`}
                                    >
                                      {row.subtotalDifference === 0
                                        ? 'Rp 0'
                                        : `${row.subtotalDifference > 0 ? '+' : '-'}Rp ${Math.abs(row.subtotalDifference).toLocaleString('id-ID')}`}
                                    </div>
                                    <div className="text-[10px] text-slate-500 font-sans mt-0.5">
                                      {row.subtotalDifference === 0
                                        ? 'Sesuai'
                                        : row.subtotalDifference > 0
                                        ? 'Surplus'
                                        : 'Defisit'}
                                    </div>
                                  </td>
                                  <td className="py-3 px-3.5 whitespace-nowrap align-top">
                                    {row.verificationStatus === 'APPROVED' ? (
                                      <span className="text-[11px] font-semibold text-emerald-700 inline-flex items-center gap-1">
                                        <Check className="w-3.5 h-3.5 shrink-0" />
                                        <span>Disetujui</span>
                                      </span>
                                    ) : row.verificationStatus === 'PENDING' ? (
                                      <span className="text-[11px] font-semibold text-amber-700 inline-flex items-center gap-1">
                                        <Clock className="w-3.5 h-3.5 shrink-0" />
                                        <span>Menunggu APJ</span>
                                      </span>
                                    ) : row.verificationStatus === 'REJECTED' ? (
                                      <span className="text-[11px] font-semibold text-rose-700 inline-flex items-center gap-1">
                                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                        <span>Hitung Ulang</span>
                                      </span>
                                    ) : (
                                      <span className="text-[11px] font-semibold text-sky-700 inline-flex items-center gap-1">
                                        <Clock className="w-3.5 h-3.5 shrink-0" />
                                        <span>Shift Berjalan</span>
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                          <tfoot>
                            <tr className="bg-slate-900 text-white border-t-2 border-slate-700">
                              <td className="py-3.5 px-3.5 whitespace-nowrap">
                                <div className="font-black text-xs tracking-wide">
                                  TOTAL KESELURUHAN ({factualCashRecapData.grandTotals.totalDays} HARI)
                                </div>
                                <div className="text-[10px] text-slate-300 font-mono tabular-nums mt-0.5">
                                  {factualCashRecapData.grandTotals.totalShifts} total shift · {factualCashRecapData.grandTotals.totalTxCount} transaksi
                                </div>
                              </td>
                              <td className="py-3.5 px-3.5 text-right whitespace-nowrap font-mono font-bold tabular-nums text-slate-100">
                                Rp {factualCashRecapData.grandTotals.totalShift1Physical.toLocaleString('id-ID')}
                              </td>
                              <td className="py-3.5 px-3.5 text-right whitespace-nowrap font-mono font-bold tabular-nums text-slate-100">
                                Rp {factualCashRecapData.grandTotals.totalShift2Physical.toLocaleString('id-ID')}
                              </td>
                              <td className="py-3.5 px-3.5 text-right whitespace-nowrap bg-emerald-900/90">
                                <div className="font-mono font-black tabular-nums text-emerald-300 text-sm">
                                  Rp {factualCashRecapData.grandTotals.totalPhysicalCash.toLocaleString('id-ID')}
                                </div>
                                <div className="text-[10px] text-emerald-200/80 font-normal">
                                  Total Kas Fisik
                                </div>
                              </td>
                              <td className="py-3.5 px-3.5 text-right whitespace-nowrap font-mono tabular-nums">
                                <div className="font-bold text-sky-300">
                                  Rp {factualCashRecapData.grandTotals.totalSystemCash.toLocaleString('id-ID')}
                                </div>
                                <div className="text-[10px] text-slate-400">
                                  Modal Rp {factualCashRecapData.grandTotals.totalOpeningFloat.toLocaleString('id-ID')}
                                </div>
                              </td>
                              <td className="py-3.5 px-3.5 text-right whitespace-nowrap font-mono font-bold tabular-nums">
                                <span
                                  className={
                                    factualCashRecapData.grandTotals.totalDifference === 0
                                      ? 'text-emerald-300'
                                      : factualCashRecapData.grandTotals.totalDifference > 0
                                      ? 'text-amber-300'
                                      : 'text-rose-300'
                                  }
                                >
                                  {factualCashRecapData.grandTotals.totalDifference === 0
                                    ? 'Rp 0'
                                    : `${factualCashRecapData.grandTotals.totalDifference > 0 ? '+' : '-'}Rp ${Math.abs(factualCashRecapData.grandTotals.totalDifference).toLocaleString('id-ID')}`}
                                </span>
                              </td>
                              <td className="py-3.5 px-3.5 whitespace-nowrap text-[11px] text-slate-300 font-medium">
                                Rekap Terkonsolidasi
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              ) : cashierShifts.length === 0 ? (
                <div className="p-10 text-center text-slate-400 italic border border-dashed border-slate-200 rounded-2xl">
                  Belum ada riwayat sesi buka-tutup kasir yang tercatat.
                </div>
              ) : (
                groupedCashierShiftsByDate.map((dateGroup) => (
                  <div
                    key={dateGroup.dateKey}
                    className="rounded-2xl border border-slate-200 bg-slate-50/70 overflow-hidden shadow-2xs"
                  >
                    {/* Header Tanggal + Subtotal Kas Fisik Harian */}
                    <div className="px-4 py-2.5 bg-slate-100/90 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-sky-600 shrink-0" />
                        <span className="font-extrabold text-slate-800 text-xs">
                          {dateGroup.dateLabel}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-600 font-bold text-[10px]">
                          {dateGroup.shifts.length} Shift
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-bold text-slate-600">
                          Subtotal Kas Fisik ({dateGroup.dateKey}):
                        </span>
                        <span className="px-2.5 py-1 rounded-lg bg-sky-600 text-white font-mono font-black text-xs shadow-2xs">
                          Rp {dateGroup.subtotalPhysicalCash.toLocaleString('id-ID')}
                        </span>
                      </div>
                    </div>

                    <div className="p-3.5 space-y-3">
                      {dateGroup.shifts.map((sh) => {
                        const shiftScheduleMeta = resolveCashierShiftScheduleMeta(sh, staffList, schedules);
                        return (
                        <div
                          key={sh.id}
                          className={`p-4 rounded-2xl border space-y-3 ${
                            isCashierShiftPendingApproval(sh)
                              ? 'bg-amber-50/70 border-amber-300'
                              : sh.status === 'Ditolak (Hitung Ulang)'
                              ? 'bg-rose-50/60 border-rose-300'
                              : 'bg-white border-slate-200'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono font-black text-sky-800 bg-sky-50 px-2.5 py-0.5 rounded border border-sky-200">
                                {sh.id}
                              </span>
                              <span className="font-extrabold text-slate-900">
                                {shiftScheduleMeta.resolvedShiftName}
                              </span>
                              {shiftScheduleMeta.matchedSchedule && (
                                <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                                  Jadwal Petugas
                                </span>
                              )}
                              <span className="text-slate-500">
                                · Petugas: <strong>{sh.cashierName}</strong>
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span
                                className={`px-2.5 py-1 rounded-full font-extrabold text-[10px] uppercase ${
                                  isCashierShiftPendingApproval(sh)
                                    ? 'bg-amber-500 text-slate-950'
                                    : isCashierShiftFinalApproved(sh)
                                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                    : sh.status === 'Ditolak (Hitung Ulang)'
                                    ? 'bg-rose-100 text-rose-800 border border-rose-300'
                                    : 'bg-sky-100 text-sky-800 border border-sky-300'
                                }`}
                              >
                                {sh.status === 'Ditutup (Approved Super Admin)' ||
                                (isCashierShiftFinalApproved(sh) && sh.status !== 'Ditutup (Sesuai)')
                                  ? 'Ditutup (Approved APJ / Owner)'
                                  : sh.status}
                              </span>
                              {isSuperAdmin && onDeleteShift && (
                                <button
                                  type="button"
                                  disabled={deletingShiftId === sh.id}
                                  onClick={async () => {
                                    setDeletingShiftId(sh.id);
                                    try {
                                      const res = await onDeleteShift(sh.id);
                                      if (res?.needsTableSetup) {
                                        setShiftSyncToast({
                                          type: 'warning',
                                          message:
                                            res.error ||
                                            'Shift dihapus lokal, tetapi kebijakan DELETE di Supabase belum aktif. Jalankan ulang Skema SQL.'
                                        });
                                      } else if (res && !res.success && !res.isDemo) {
                                        setShiftSyncToast({
                                          type: 'warning',
                                          message: `Shift #${sh.id} dihapus lokal. Penghapusan Supabase tertunda (${res.error || 'koneksi'}) dan akan diulang otomatis.`
                                        });
                                      } else {
                                        setShiftSyncToast({
                                          type: 'success',
                                          message: `Riwayat shift #${sh.id} berhasil dihapus secara permanen${
                                            res?.isDemo ? ' (Mode Demo).' : ' & tersinkron ke Supabase.'
                                          }`
                                        });
                                      }
                                    } finally {
                                      setDeletingShiftId(null);
                                    }
                                  }}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                                  title={`Hapus riwayat shift ${sh.id}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200/80">
                            <div>
                              <span className="text-[10px] text-slate-500 block">Waktu Buka / Tutup</span>
                              <strong className="font-mono text-[11px]">
                                {sh.openDate} {sh.openTime} {sh.closeTime ? `— ${sh.closeTime}` : '(Masih Buka)'}
                              </strong>
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-500 block">Modal Awal</span>
                              <strong className="font-mono text-slate-800">
                                Rp {sh.openingFloat.toLocaleString('id-ID')}
                              </strong>
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-500 block">Omset Tunai Sistem</span>
                              <strong className="font-mono text-emerald-700">
                                Rp {sh.systemCashSales.toLocaleString('id-ID')}
                              </strong>
                              {resolveShiftProcurementDeduction(sh) > 0 && (
                                <span className="block text-[10px] font-mono font-bold text-rose-600">
                                  -Pengadaan: Rp {resolveShiftProcurementDeduction(sh).toLocaleString('id-ID')}
                                </span>
                              )}
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-500 block">Kas Fisik / Seharusnya</span>
                              <strong className="font-mono text-sky-800">
                                Rp {sh.physicalCashInDrawer.toLocaleString('id-ID')}
                              </strong>
                              <span className="block text-[10px] font-mono text-slate-500">
                                Laci sistem: Rp {sh.expectedCashInDrawer.toLocaleString('id-ID')}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-500 block">Keterangan Selisih</span>
                              <strong
                                className={`font-mono ${
                                  sh.difference === 0
                                    ? 'text-emerald-700'
                                    : sh.difference > 0
                                    ? 'text-amber-700'
                                    : 'text-rose-700'
                                }`}
                              >
                                {sh.difference === 0
                                  ? 'Rp 0 (Sesuai)'
                                  : `${sh.difference > 0 ? '+' : '-'}Rp ${Math.abs(sh.difference).toLocaleString('id-ID')} (${sh.differenceStatus})`}
                              </strong>
                            </div>
                          </div>

                          {/* Rincian Denominasi */}
                          {sh.denominations && sh.denominations.some((d) => d.sheets > 0) && (
                            <div className="flex flex-wrap gap-1.5">
                              {sh.denominations.map((d) => (
                                <span
                                  key={d.nominal}
                                  className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[10px] text-slate-700"
                                >
                                  {d.label} x {d.sheets} = <strong>Rp {d.subtotal.toLocaleString('id-ID')}</strong>
                                </span>
                              ))}
                            </div>
                          )}

                          {sh.approvedBy && (
                            <div className="text-[11px] text-emerald-800 bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-200">
                              Diverifikasi oleh <strong>{sh.approvedBy}</strong> pada {sh.approvalTime} · Catatan:{' '}
                              <em>{sh.approvalNotes || '-'}</em>
                            </div>
                          )}

                          {/* Tombol Approve / Reject untuk Super Admin HANYA jika belum pernah di-approve */}
                          {isCashierShiftPendingApproval(sh) && isSuperAdmin && (
                            <div className="pt-2 border-t border-amber-200 flex flex-wrap items-center justify-between gap-2">
                              <input
                                type="text"
                                placeholder="Catatan persetujuan / penolakan APJ / Owner..."
                                value={approvalNotesInput[sh.id] || ''}
                                onChange={(e) =>
                                  setApprovalNotesInput({
                                    ...approvalNotesInput,
                                    [sh.id]: e.target.value
                                  })
                                }
                                className="flex-1 min-w-[220px] p-2 rounded-xl border border-amber-300 bg-white text-xs"
                              />
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onApproveRejectShift?.(
                                      sh.id,
                                      'APPROVE',
                                      approvalNotesInput[sh.id] || 'Disetujui APJ / Owner'
                                    );
                                    setApprovalNotesInput((prev) => {
                                      const next = { ...prev };
                                      delete next[sh.id];
                                      return next;
                                    });
                                  }}
                                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center gap-1 cursor-pointer"
                                >
                                  <Check className="w-4 h-4" />
                                  <span>Approve Tutup Kasir</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onApproveRejectShift?.(
                                      sh.id,
                                      'REJECT',
                                      approvalNotesInput[sh.id] || 'Ditolak — hitung ulang fisik uang di laci'
                                    );
                                    setApprovalNotesInput((prev) => {
                                      const next = { ...prev };
                                      delete next[sh.id];
                                      return next;
                                    });
                                  }}
                                  className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs flex items-center gap-1 cursor-pointer"
                                >
                                  <Ban className="w-4 h-4" />
                                  <span>Reject Tutup Kasir</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                        );
                      })}
                    </div>

                    {/* Footer Subtotal Kas Fisik Harian */}
                    <div className="px-4 py-2.5 bg-sky-50/90 border-t border-sky-200 flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[11px] font-bold text-sky-900">
                        Subtotal Jumlah Kas Fisik ({dateGroup.dateLabel} · {dateGroup.shifts.length} Shift)
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="text-[11px] text-slate-600 hidden sm:inline">
                          Modal Awal: <strong className="font-mono text-slate-800">Rp {dateGroup.subtotalOpeningFloat.toLocaleString('id-ID')}</strong>
                        </span>
                        <span className="text-[11px] text-slate-600 hidden sm:inline">
                          Omset Tunai: <strong className="font-mono text-emerald-700">Rp {dateGroup.subtotalSystemCash.toLocaleString('id-ID')}</strong>
                        </span>
                        <span className="text-xs font-mono font-black text-sky-900 bg-white px-3 py-1 rounded-lg border border-sky-300 shadow-2xs">
                          Total Kas Fisik: Rp {dateGroup.subtotalPhysicalCash.toLocaleString('id-ID')}
                        </span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="px-6 py-3.5 bg-slate-100 border-t border-slate-200 flex flex-wrap justify-between items-center gap-2 shrink-0">
              {cashierShifts.length > 0 && onClearShiftHistory ? (
                confirmClearShifts ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-rose-700">
                      Hapus seluruh riwayat shift ({cashierShifts.length} data)?
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await onClearShiftHistory();
                        setConfirmClearShifts(false);
                        if (res?.needsTableSetup) {
                          setShiftSyncToast({
                            type: 'warning',
                            message:
                              res.error ||
                              'Riwayat shift dikosongkan lokal, tetapi kebijakan DELETE Supabase belum aktif. Jalankan ulang Skema SQL.'
                          });
                        } else if (res && !res.success && !res.isDemo) {
                          setShiftSyncToast({
                            type: 'warning',
                            message: `Riwayat shift dikosongkan lokal. Penghapusan Supabase tertunda (${res.error || 'koneksi'}) dan akan diulang otomatis.`
                          });
                        } else {
                          setShiftSyncToast({
                            type: 'success',
                            message: `Seluruh riwayat shift berhasil dihapus permanen${
                              res?.isDemo ? ' (Mode Demo).' : ' & tersinkron ke Supabase.'
                            }`
                          });
                        }
                      }}
                      className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-xs cursor-pointer"
                    >
                      Ya, Hapus Semua
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearShifts(false)}
                      className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-xl text-xs cursor-pointer"
                    >
                      Batal
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearShifts(true)}
                    className="px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold rounded-xl text-xs cursor-pointer flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Kosongkan Riwayat Shift</span>
                  </button>
                )
              ) : (
                <div />
              )}
              <button
                type="button"
                onClick={() => setShowShiftHistoryModal(false)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold rounded-xl text-xs cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: SKEMA SQL & KONFIGURASI SUPABASE RIWAYAT SHIFT KASIR (APJ / Owner Only) */}
      {isSuperAdmin && showShiftSchemaModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl w-full max-w-2xl shadow-2xl overflow-hidden border border-slate-200 flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 bg-slate-900 text-white flex justify-between items-center">
              <div className="flex items-center gap-2.5">
                <Database className="w-5 h-5 text-emerald-400" />
                <div>
                  <h3 className="font-extrabold text-sm uppercase tracking-wide">
                    Integrasi Supabase — Riwayat Shift Kasir ({shiftTableInput || DEFAULT_CASHIER_SHIFT_TABLE})
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Sinkronisasi 2-arah Real-Time Buka-Tutup Kasir &amp; Approval APJ / Owner
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowShiftSchemaModal(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              <form onSubmit={handleSaveShiftTableName} className="space-y-2">
                <label className="block font-bold text-slate-700">
                  Nama Tabel Riwayat Shift Kasir di Supabase
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={shiftTableInput}
                    onChange={(e) => setShiftTableInput(e.target.value)}
                    placeholder={DEFAULT_CASHIER_SHIFT_TABLE}
                    disabled={isDemoSandbox}
                    className="flex-1 p-2.5 border border-slate-300 rounded-xl font-mono font-bold text-slate-800 bg-white outline-none focus:ring-2 focus:ring-sky-500 disabled:bg-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={isDemoSandbox || isSyncingShifts}
                    className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold transition cursor-pointer disabled:opacity-50"
                  >
                    Simpan &amp; Sync
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-700">
                    Skrip SQL Pembuatan Tabel &amp; Realtime Publication
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyShiftSchema}
                    className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold flex items-center gap-1.5 transition cursor-pointer"
                  >
                    {copiedShiftSchema ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Tersalin!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Salin Skrip SQL</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-4 rounded-2xl bg-slate-950 text-emerald-300 font-mono text-[11px] overflow-x-auto max-h-72 leading-relaxed">
                  {SUPABASE_CASHIER_SHIFT_SQL_SCHEMA}
                </pre>
              </div>
            </div>

            <div className="px-6 py-3.5 bg-slate-100 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setShowShiftSchemaModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-xs cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL ANTRIAN E-RESEP DI POS KASIR (Terintegrasi 2-Arah Supabase) */}
      {showPrescriptionQueueModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl w-full max-w-3xl shadow-2xl overflow-hidden border border-slate-200 flex flex-col max-h-[88vh]">
            <div className="px-6 py-4 bg-slate-900 text-white flex flex-wrap justify-between items-center gap-3 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/40 flex items-center justify-center">
                  <ClipboardList className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-black text-sm uppercase tracking-wide">
                      Antrian E-Resep POS Kasir
                    </h3>
                    <span className="px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black font-mono">
                      {posPrescriptionQueue.length} Antrian
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300">
                    Daftar resep yang sudah lolos skrining apoteker &amp; siap diproses menjadi transaksi POS (terintegrasi Supabase).
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {onSyncPrescriptionsSupabase && (
                  <button
                    type="button"
                    disabled={isSyncingRxQueue}
                    onClick={() => handleSyncRxQueueFromSupabase(false)}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-bold text-[11px] flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncingRxQueue ? 'animate-spin' : ''}`} />
                    <span>{isSyncingRxQueue ? 'Menyinkronkan...' : 'Sinkronkan Supabase'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowPrescriptionQueueModal(false);
                    setPendingConfirmLoadRx(null);
                    setConfirmDeleteQueueRxId(null);
                  }}
                  className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-4 border-b border-slate-200 bg-slate-50 space-y-2.5 shrink-0">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={rxQueueSearch}
                  onChange={(e) => setRxQueueSearch(e.target.value)}
                  placeholder="Cari No. Resep, Nama Pasien, No. RM, Dokter, atau Nama Obat..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-medium outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
              {rxQueueSyncNotice && (
                <div className="px-3 py-2 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-[11px] font-semibold flex items-center justify-between gap-2">
                  <span>{rxQueueSyncNotice}</span>
                  <button
                    type="button"
                    onClick={() => setRxQueueSyncNotice(null)}
                    className="text-sky-600 hover:text-sky-900 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              {pendingConfirmLoadRx && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span>
                    Keranjang POS saat ini berisi <strong>{cart.length} item</strong>. Ganti isi keranjang dengan E-Resep{' '}
                    <strong className="font-mono">#{pendingConfirmLoadRx.id}</strong> ({pendingConfirmLoadRx.patientName})?
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPendingConfirmLoadRx(null)}
                      className="px-3 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 font-bold text-[11px] cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePickRxFromQueue(pendingConfirmLoadRx, true)}
                      className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-black text-[11px] cursor-pointer"
                    >
                      Ya, Muat E-Resep Ini
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="p-4 overflow-y-auto flex-1 space-y-3 bg-slate-100/70">
              {filteredPosPrescriptionQueue.length === 0 ? (
                <div className="p-10 text-center bg-white rounded-2xl border border-slate-200 text-slate-400 space-y-2">
                  <ClipboardList className="w-9 h-9 mx-auto text-slate-300" />
                  <p className="font-bold text-slate-600 text-xs">
                    {posPrescriptionQueue.length === 0
                      ? 'Belum ada resep di Antrian E-Resep POS saat ini.'
                      : 'Resep tidak ditemukan dengan kata kunci tersebut.'}
                  </p>
                  <p className="text-[11px]">
                    Resep yang telah lolos skrining di submenu Antrean E-Resep &amp; Skrining akan otomatis muncul di sini.
                  </p>
                </div>
              ) : (
                filteredPosPrescriptionQueue.map((rx) => {
                  const isCurrentlyActive = activePrescription?.id === rx.id;
                  const isConfirmingDelete = confirmDeleteQueueRxId === rx.id;
                  return (
                    <div
                      key={rx.id}
                      className={`p-4 rounded-2xl border bg-white shadow-2xs space-y-2.5 transition ${
                        isCurrentlyActive
                          ? 'border-emerald-400 ring-2 ring-emerald-200'
                          : isConfirmingDelete
                          ? 'border-rose-300 ring-2 ring-rose-100'
                          : 'border-slate-200 hover:border-amber-300'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-black text-sky-800 text-xs">{rx.id}</span>
                            <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 border border-sky-200 text-[10px] font-bold">
                              {rx.status}
                            </span>
                            {rx.isExternalRx && (
                              <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 border border-indigo-200 text-[10px] font-bold">
                                Rx Luar
                              </span>
                            )}
                            {isCurrentlyActive && (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black">
                                Sedang Aktif di Kasir
                              </span>
                            )}
                          </div>
                          <div className="font-black text-slate-900 text-sm">
                            {rx.patientName}{' '}
                            <span className="text-[11px] font-mono font-semibold text-slate-500">
                              (RM: {rx.rmId})
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600">
                            Dokter/Petugas Pemeriksa: <strong>{rx.doctorName}</strong>
                            {rx.screenedBy ? ` · Skrining: ${rx.screenedBy}` : ''}
                            {rx.timestamp ? ` · ${rx.timestamp}` : ''}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {onUpdatePrescriptionInQueue && (
                            <button
                              type="button"
                              disabled={isMutatingRxQueue}
                              onClick={() => {
                                setConfirmDeleteQueueRxId(null);
                                setEditingQueueRx(rx);
                              }}
                              className="px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 text-indigo-700 border border-indigo-200 font-bold text-xs flex items-center gap-1 cursor-pointer transition"
                              title="Edit item obat pada E-Resep ini"
                            >
                              <Edit className="w-3.5 h-3.5" />
                              <span>Edit Obat</span>
                            </button>
                          )}
                          {onDeletePrescriptionFromQueue && !isConfirmingDelete && (
                            <button
                              type="button"
                              disabled={isMutatingRxQueue}
                              onClick={() => {
                                setPendingConfirmLoadRx(null);
                                setConfirmDeleteQueueRxId(rx.id);
                              }}
                              className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 border border-rose-200 font-bold text-xs flex items-center gap-1 cursor-pointer transition"
                              title="Hapus E-Resep dari antrian POS Kasir"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Hapus</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isMutatingRxQueue}
                            onClick={() => handlePickRxFromQueue(rx)}
                            className={`px-4 py-2 rounded-xl font-black text-xs flex items-center gap-1.5 cursor-pointer transition shrink-0 disabled:opacity-50 ${
                              isCurrentlyActive
                                ? 'bg-emerald-100 text-emerald-800 border border-emerald-300 hover:bg-emerald-200'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
                            }`}
                          >
                            <CheckCircle className="w-3.5 h-3.5" />
                            <span>{isCurrentlyActive ? 'Muat Ulang ke Kasir' : 'Proses di Kasir POS'}</span>
                          </button>
                        </div>
                      </div>

                      {isConfirmingDelete && (
                        <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-950 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold">
                            Hapus E-Resep <strong className="font-mono">#{rx.id}</strong> ({rx.patientName}) dari Antrian POS &amp; sinkronkan data terkait?
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isMutatingRxQueue}
                              onClick={() => setConfirmDeleteQueueRxId(null)}
                              className="px-3 py-1 rounded-lg bg-white border border-rose-200 text-rose-800 font-bold text-[11px] cursor-pointer"
                            >
                              Batal
                            </button>
                            <button
                              type="button"
                              disabled={isMutatingRxQueue}
                              onClick={() => void handleConfirmDeleteQueueRx(rx)}
                              className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white font-black text-[11px] cursor-pointer"
                            >
                              {isMutatingRxQueue ? 'Menghapus...' : 'Ya, Hapus E-Resep'}
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200 space-y-1">
                        <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                          <Pill className="w-3 h-3 text-sky-600" />
                          <span>Daftar Obat Resep ({rx.items.length} item):</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                          {rx.items.map((it, idx) => {
                            const isRacik = isRacikanPrescriptionItem(it);
                            const bulletLines = isRacik ? getRacikanIngredientBulletLines(it) : [];
                            return (
                              <div
                                key={`${rx.id}-it-${idx}`}
                                className="px-2.5 py-1.5 bg-white rounded-lg border border-slate-200 flex items-start justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  {isRacik && bulletLines.length > 0 ? (
                                    <div className="space-y-0.5">
                                      {bulletLines.map((line, i) => (
                                        <div key={i} className="font-bold text-slate-800 leading-snug">
                                          • {line}
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    <div className="font-bold text-slate-800 truncate">{it.name}</div>
                                  )}
                                  {it.dosage && (
                                    <div className="text-[10px] text-slate-500 italic truncate">
                                      ∫ {it.dosage}
                                    </div>
                                  )}
                                </div>
                                <span className="font-mono font-bold text-sky-800 shrink-0">
                                  {it.qty} {it.unit}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {rx.screeningNotes && (
                        <div className="text-[11px] text-slate-600 italic line-clamp-2">
                          Catatan Skrining: {rx.screeningNotes}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="px-6 py-3.5 bg-slate-100 border-t border-slate-200 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowPrescriptionQueueModal(false);
                  setPendingConfirmLoadRx(null);
                  setConfirmDeleteQueueRxId(null);
                }}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {editingQueueRx && (
        <Suspense fallback={null}>
          <RmeRxInputModal
            isOpen={true}
            onClose={() => setEditingQueueRx(null)}
            items={editingQueueRx.items || []}
            onSave={(updatedItems) => {
              void handleSaveEditedQueueRx(updatedItems);
            }}
            medicines={medicines}
            patientName={editingQueueRx.patientName}
            rmId={editingQueueRx.rmId}
            doctorName={editingQueueRx.doctorName}
            patientAllergy={
              patients.find(
                (p) =>
                  (editingQueueRx.rmId &&
                    (p.noRm === editingQueueRx.rmId || p.id === editingQueueRx.rmId)) ||
                  p.name.toLowerCase() === editingQueueRx.patientName.toLowerCase()
              )?.allergy
            }
            requireAtLeastOneItem={true}
            priceTier={editingQueueRx.isExternalRx ? 'Harga Jual 1' : 'Harga Jual 2'}
            feeConfig={currentFees}
            modalTitle={`Edit Item Obat E-Resep #${editingQueueRx.id}`}
            saveButtonLabel="Simpan Perubahan Resep"
          />
        </Suspense>
      )}

      {showPosBarcodeScanner && (
        <Suspense fallback={null}>
          <CameraBarcodeScannerModal
            isOpen={true}
            onClose={() => setShowPosBarcodeScanner(false)}
            title="Scan Barcode Kasir POS"
            subtitle="Arahkan kamera ke barcode obat untuk langsung memasukkan item ke keranjang belanja kasir."
            scanMode="barcode"
            allowContinuous={true}
            onScanSuccess={(code) => {
              processPosBarcodeScan(code, true);
            }}
          />
        </Suspense>
      )}

      {showNewMasterMedModal && onAddMedicine && (
        <Suspense fallback={null}>
          <MasterMedicineFormModal
            isOpen={showNewMasterMedModal}
            onClose={() => setShowNewMasterMedModal(false)}
            medicines={medicines}
            suppliers={suppliers}
            mitraList={mitraList}
            activeRole={activeRole}
            branchId={branchId}
            initialName={/^\d{6,}$/.test(pluInput.trim()) ? '' : pluInput.trim()}
            isDemoSandbox={isDemoSandbox}
            onAddMedicine={onAddMedicine}
            onSaved={(savedMedicine, notice) => {
              setShowNewMasterMedModal(false);
              if ((Number(savedMedicine.stock) || 0) > 0 || allowZeroOrNegativeStock) {
                handleMedSelect(savedMedicine);
              } else {
                setPluInput(savedMedicine.name);
              }
              setPosScanNotice({
                type: notice?.type === 'warning' ? 'warning' : 'success',
                text:
                  notice?.message ||
                  `Obat "${savedMedicine.name}" berhasil ditambahkan ke Master Data Obat.`
              });
              setTimeout(() => setPosScanNotice(null), 4500);
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
