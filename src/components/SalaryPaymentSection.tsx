import React, { useMemo, useState } from 'react';
import {
  Banknote,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  CreditCard,
  Download,
  FileText,
  History,
  MessageCircle,
  Printer,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Trash2,
  UserCheck,
  Wallet,
  X
} from 'lucide-react';
import {
  SalaryPaymentMode,
  SalaryPaymentRecord,
  Staff,
  StaffFeeLedgerEntry,
  StaffSalarySetting
} from '../types';
import { RupiahInput } from './RupiahInput';
import {
  isOvertimeMealOnlyLedgerEntry,
  isOvertimePayLedgerEntry,
  normalizeTransactionDateToYMD,
  resolveStaffMatch
} from '../utils/serviceFeeHelper';
import { getSavedPharmacyProfile } from '../utils/facilityProfileHelper';
import { normalizeWhatsappPhone } from '../utils/purchaseOrderWhatsapp';

const MONTH_OPTIONS = [
  { value: '01', label: 'Januari' },
  { value: '02', label: 'Februari' },
  { value: '03', label: 'Maret' },
  { value: '04', label: 'April' },
  { value: '05', label: 'Mei' },
  { value: '06', label: 'Juni' },
  { value: '07', label: 'Juli' },
  { value: '08', label: 'Agustus' },
  { value: '09', label: 'September' },
  { value: '10', label: 'Oktober' },
  { value: '11', label: 'November' },
  { value: '12', label: 'Desember' }
];

const PAYMENT_METHODS = [
  'Transfer Bank',
  'Tunai',
  'Kas Operasional',
  'QRIS / E-Wallet'
];

type PaymentStatusFilter = 'semua' | 'belum' | 'sebagian' | 'lunas';
type EmployeePayStatus = 'lunas' | 'sebagian' | 'belum' | 'nonaktif';

interface ResolvedStaffSalaryRow {
  staff: Staff;
  setting: StaffSalarySetting;
}

interface PeriodStaffFeeBucket {
  staffId: string;
  staffName: string;
  staffRole: string;
  jasaFeeAmount: number;
  lemburAmount: number;
  uangLaukPaukAmount: number;
  totalFeeAmount: number;
  itemCount: number;
  unpaidIds: string[];
  unpaidAmount: number;
  paidEntries: Array<{ id: string; amount: number }>;
}

interface ComputedStaffPayRow {
  staff: Staff;
  setting: StaffSalarySetting;
  baseSalary: number;
  fixedAllowance: number;
  fixedSalaryTotal: number;
  jasaFeeAmount: number;
  lemburAmount: number;
  uangLaukPaukAmount: number;
  totalFeeAccumulated: number;
  feeItemCount: number;
  unpaidFeeLedgerIds: string[];
  grandTotalEntitlement: number;
  payments: SalaryPaymentRecord[];
  totalPaidViaPayroll: number;
  directFeePaidInLedger: number;
  effectiveTotalPaid: number;
  remaining: number;
  overpaid: number;
  progressPct: number;
  status: EmployeePayStatus;
  lastPaymentDate: string | null;
}

interface SalaryPaymentSectionProps {
  staffRows: ResolvedStaffSalaryRow[];
  staffList: Staff[];
  effectiveFeeLedger: StaffFeeLedgerEntry[];
  salaryPayments: SalaryPaymentRecord[];
  currentUserName?: string;
  selectedPeriod: string;
  onChangePeriod: (nextPeriod: string) => void;
  onRecordPayment: (
    record: SalaryPaymentRecord,
    settleFeeLedgerIds?: string[]
  ) => Promise<void>;
  onDeletePayment: (record: SalaryPaymentRecord) => Promise<void>;
}

const formatRupiah = (amount: number): string =>
  `Rp ${Math.max(0, Math.round(amount || 0)).toLocaleString('id-ID')}`;

const formatPeriodLabel = (period: string): string => {
  const [y, m] = period.split('-');
  const monthObj = MONTH_OPTIONS.find((opt) => opt.value === m);
  return monthObj ? `${monthObj.label} ${y}` : period;
};

const formatDisplayDate = (ymd: string): string => {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '-';
  const [y, m, d] = ymd.split('-');
  const monthObj = MONTH_OPTIONS.find((opt) => opt.value === m);
  return `${Number(d)} ${monthObj ? monthObj.label.slice(0, 3) : m} ${y}`;
};

const matchesStaffPayment = (payment: SalaryPaymentRecord, staff: Staff): boolean => {
  if (payment.staffId && staff.id && payment.staffId === staff.id) return true;
  if (
    payment.staffName &&
    staff.name &&
    payment.staffName.trim().toLowerCase() === staff.name.trim().toLowerCase()
  ) {
    return true;
  }
  return false;
};

const openWhatsappLink = (waUrl: string) => {
  const link = document.createElement('a');
  link.href = waUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

const buildSalarySlipWhatsappMessage = (
  row: ComputedStaffPayRow,
  period: string
): string => {
  const profile = getSavedPharmacyProfile();
  const facilityName = (profile?.name || 'Klinik & Apotek').trim();
  const periodLabel = formatPeriodLabel(period);
  const statusText =
    row.status === 'lunas'
      ? 'LUNAS'
      : row.status === 'sebagian'
        ? 'DIBAYAR SEBAGIAN'
        : 'BELUM DIBAYAR';

  const lines: string[] = [
    `*SLIP PEMBAYARAN GAJI & FEE*`,
    `${facilityName}`,
    `────────────────────`,
    `Periode : *${periodLabel}*`,
    `Nama    : *${row.staff.name}*`,
    `Jabatan : ${row.staff.role}`,
    `Status  : *${statusText}*`,
    ``,
    `*RINCIAN HAK PENDAPATAN*`,
    `• Gaji Pokok : ${formatRupiah(row.baseSalary)}`,
    `• Tunjangan Tetap : ${formatRupiah(row.fixedAllowance)}`,
    `• Fee Jasa Medis & Layanan : ${formatRupiah(row.jasaFeeAmount)}`
  ];

  if (row.lemburAmount > 0) {
    lines.push(`• Lembur Hari Minggu : ${formatRupiah(row.lemburAmount)}`);
  }
  if (row.uangLaukPaukAmount > 0) {
    lines.push(`• Uang Lauk / Pauk : ${formatRupiah(row.uangLaukPaukAmount)}`);
  }

  lines.push(`*Total Hak (Gaji + Fee) : ${formatRupiah(row.grandTotalEntitlement)}*`);
  lines.push(``);
  lines.push(`*RINCIAN PENCAIRAN*`);

  if (row.payments.length > 0) {
    const chronological = [...row.payments].reverse();
    chronological.forEach((pay, idx) => {
      const modeLabel = pay.paymentMode === 'penuh' ? 'Penuh' : 'Sebagian';
      const noteSuffix = pay.notes ? ` (${pay.notes})` : '';
      lines.push(
        `${idx + 1}. ${formatDisplayDate(pay.paymentDate)} • ${modeLabel} • ${pay.paymentMethod}: *${formatRupiah(pay.amount)}*${noteSuffix}`
      );
    });
  } else {
    lines.push(`Belum ada pencairan melalui Pembayaran Gaji.`);
  }

  if (row.directFeePaidInLedger > 0) {
    lines.push(
      `• Fee dibayar via Rekap Fee Petugas: ${formatRupiah(row.directFeePaidInLedger)}`
    );
  }

  lines.push(``);
  lines.push(`────────────────────`);
  lines.push(`Total Sudah Dibayar : *${formatRupiah(row.effectiveTotalPaid)}*`);
  lines.push(`Sisa Belum Dibayar  : *${formatRupiah(row.remaining)}*`);
  lines.push(`────────────────────`);
  lines.push(`Terima kasih atas dedikasi dan kerja samanya.`);

  return lines.join('\n');
};

export const SalaryPaymentSection: React.FC<SalaryPaymentSectionProps> = ({
  staffRows,
  staffList,
  effectiveFeeLedger,
  salaryPayments,
  currentUserName = 'APJ / Owner',
  selectedPeriod,
  onChangePeriod,
  onRecordPayment,
  onDeletePayment
}) => {
  const todayYMD = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }, []);

  const [selectedYear, selectedMonth] = useMemo(() => {
    const parts = (selectedPeriod || todayYMD.slice(0, 7)).split('-');
    return [parts[0] || todayYMD.slice(0, 4), parts[1] || todayYMD.slice(5, 7)];
  }, [selectedPeriod, todayYMD]);

  const yearOptions = useMemo(() => {
    const currentYear = Number(todayYMD.slice(0, 4)) || new Date().getFullYear();
    const set = new Set<number>([
      currentYear - 2,
      currentYear - 1,
      currentYear,
      currentYear + 1
    ]);
    salaryPayments.forEach((p) => {
      const y = Number(String(p.period || '').slice(0, 4));
      if (Number.isFinite(y) && y >= 2020 && y <= 2100) set.add(y);
    });
    effectiveFeeLedger.forEach((e) => {
      const ymd = normalizeTransactionDateToYMD(e.transaction_date || e.created_at);
      const y = Number(ymd.slice(0, 4));
      if (Number.isFinite(y) && y >= 2020 && y <= 2100) set.add(y);
    });
    return Array.from(set).sort((a, b) => b - a);
  }, [todayYMD, salaryPayments, effectiveFeeLedger]);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<PaymentStatusFilter>('semua');
  const [expandedStaffId, setExpandedStaffId] = useState<string | null>(null);
  const [showAllHistory, setShowAllHistory] = useState<boolean>(true);

  // Payment Modal State
  const [payTarget, setPayTarget] = useState<ComputedStaffPayRow | null>(null);
  const [payMode, setPayMode] = useState<SalaryPaymentMode>('penuh');
  const [payAmount, setPayAmount] = useState<number>(0);
  const [payDate, setPayDate] = useState<string>(todayYMD);
  const [payMethod, setPayMethod] = useState<string>('Transfer Bank');
  const [payNotes, setPayNotes] = useState<string>('');
  const [payError, setPayError] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Delete Confirmation Modal State
  const [confirmDeleteRecord, setConfirmDeleteRecord] = useState<SalaryPaymentRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // Slip Preview Modal State
  const [slipTarget, setSlipTarget] = useState<ComputedStaffPayRow | null>(null);

  // WhatsApp Slip Modal State
  const [waTarget, setWaTarget] = useState<ComputedStaffPayRow | null>(null);
  const [waPhoneInput, setWaPhoneInput] = useState<string>('');
  const [waMessageDraft, setWaMessageDraft] = useState<string>('');
  const [waCopied, setWaCopied] = useState<boolean>(false);

  // Aggregate Rekap Fee Petugas entries for the selected YYYY-MM period (zero extra Supabase queries)
  const periodFeeByStaff = useMemo(() => {
    const byId = new Map<string, PeriodStaffFeeBucket>();
    const byName = new Map<string, PeriodStaffFeeBucket>();
    const extraBuckets: PeriodStaffFeeBucket[] = [];

    const staffIdSet = new Set(staffRows.map((r) => r.staff.id));
    const staffNameSet = new Set(
      staffRows.map((r) => (r.staff.name || '').trim().toLowerCase()).filter(Boolean)
    );

    effectiveFeeLedger.forEach((entry) => {
      if (entry.status_pembayaran === 'dibatalkan') return;
      const ymd = normalizeTransactionDateToYMD(entry.transaction_date || entry.created_at);
      if (!ymd || ymd.slice(0, 7) !== selectedPeriod) return;

      const matchedStaff = resolveStaffMatch(entry.petugas_id, entry.nama_petugas, staffList);
      const canonId = matchedStaff?.id || entry.petugas_id || entry.nama_petugas;
      const canonName = matchedStaff?.name || entry.nama_petugas || canonId;
      const canonRole = matchedStaff?.role || entry.role_petugas || 'Petugas';
      const nameKey = canonName.trim().toLowerCase();

      if (!canonId && !nameKey) return;

      let bucket = byId.get(canonId) || (nameKey ? byName.get(nameKey) : undefined);
      if (!bucket) {
        bucket = {
          staffId: canonId,
          staffName: canonName,
          staffRole: canonRole,
          jasaFeeAmount: 0,
          lemburAmount: 0,
          uangLaukPaukAmount: 0,
          totalFeeAmount: 0,
          itemCount: 0,
          unpaidIds: [],
          unpaidAmount: 0,
          paidEntries: []
        };
        if (canonId) byId.set(canonId, bucket);
        if (nameKey) byName.set(nameKey, bucket);
        if (!staffIdSet.has(canonId) && (!nameKey || !staffNameSet.has(nameKey))) {
          extraBuckets.push(bucket);
        }
      }

      const feeAmount = Math.max(0, Number(entry.total_fee_item) || 0);
      bucket.itemCount += 1;
      bucket.totalFeeAmount += feeAmount;

      if (isOvertimePayLedgerEntry(entry)) {
        bucket.lemburAmount += feeAmount;
      } else if (isOvertimeMealOnlyLedgerEntry(entry)) {
        bucket.uangLaukPaukAmount += feeAmount;
      } else {
        bucket.jasaFeeAmount += feeAmount;
      }

      if (entry.status_pembayaran === 'belum_dibayar') {
        bucket.unpaidIds.push(entry.id);
        bucket.unpaidAmount += feeAmount;
      } else if (entry.status_pembayaran === 'dibayar') {
        bucket.paidEntries.push({ id: entry.id, amount: feeAmount });
      }
    });

    return { byId, byName, extraBuckets };
  }, [effectiveFeeLedger, selectedPeriod, staffList, staffRows]);

  const periodPayments = useMemo(
    () =>
      salaryPayments
        .filter((p) => p.period === selectedPeriod)
        .sort((a, b) => {
          const d = b.paymentDate.localeCompare(a.paymentDate);
          if (d !== 0) return d;
          return b.createdAt.localeCompare(a.createdAt);
        }),
    [salaryPayments, selectedPeriod]
  );

  const computedRows: ComputedStaffPayRow[] = useMemo(() => {
    const unifiedStaffEntries: ResolvedStaffSalaryRow[] = [...staffRows];

    // Include any petugas present in Rekap Fee Petugas this month who isn't in master staffRows
    periodFeeByStaff.extraBuckets.forEach((b) => {
      if (b.totalFeeAmount <= 0) return;
      unifiedStaffEntries.push({
        staff: {
          id: b.staffId,
          name: b.staffName,
          role: b.staffRole as Staff['role'],
          phone: '-',
          status: 'Aktif',
          branchId: 'BR-01'
        },
        setting: {
          staffId: b.staffId,
          staffName: b.staffName,
          staffRole: b.staffRole as Staff['role'],
          baseSalary: 0,
          fixedAllowance: 0,
          active: false,
          notes: ''
        }
      });
    });

    return unifiedStaffEntries.map(({ staff, setting }) => {
      const baseSalary = setting.active ? Math.max(0, Number(setting.baseSalary) || 0) : 0;
      const fixedAllowance = setting.active ? Math.max(0, Number(setting.fixedAllowance) || 0) : 0;
      const fixedSalaryTotal = baseSalary + fixedAllowance;

      const nameKey = (staff.name || '').trim().toLowerCase();
      const feeBucket =
        periodFeeByStaff.byId.get(staff.id) ||
        (nameKey ? periodFeeByStaff.byName.get(nameKey) : undefined);

      const jasaFeeAmount = feeBucket?.jasaFeeAmount || 0;
      const lemburAmount = feeBucket?.lemburAmount || 0;
      const uangLaukPaukAmount = feeBucket?.uangLaukPaukAmount || 0;
      const totalFeeAccumulated = feeBucket?.totalFeeAmount || 0;
      const feeItemCount = feeBucket?.itemCount || 0;
      const unpaidFeeLedgerIds = feeBucket?.unpaidIds || [];

      const grandTotalEntitlement = fixedSalaryTotal + totalFeeAccumulated;

      const payments = periodPayments.filter((p) => matchesStaffPayment(p, staff));
      const totalPaidViaPayroll = payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

      // Avoid double counting fees that were settled directly via this payroll tab
      const linkedFeeIdsSet = new Set<string>();
      payments.forEach((p) => {
        (p.linkedFeeLedgerIds || []).forEach((id) => linkedFeeIdsSet.add(id));
      });

      const directFeePaidInLedger = (feeBucket?.paidEntries || []).reduce((sum, item) => {
        if (linkedFeeIdsSet.has(item.id)) return sum;
        return sum + item.amount;
      }, 0);

      const effectiveTotalPaid = totalPaidViaPayroll + directFeePaidInLedger;
      const remaining = Math.max(0, grandTotalEntitlement - effectiveTotalPaid);
      const overpaid = Math.max(0, effectiveTotalPaid - grandTotalEntitlement);

      let status: EmployeePayStatus = 'belum';
      if (grandTotalEntitlement <= 0 && effectiveTotalPaid === 0) {
        status = 'nonaktif';
      } else if (grandTotalEntitlement > 0 && effectiveTotalPaid >= grandTotalEntitlement) {
        status = 'lunas';
      } else if (effectiveTotalPaid > 0) {
        status = 'sebagian';
      } else {
        status = 'belum';
      }

      const progressPct =
        grandTotalEntitlement > 0
          ? Math.min(100, Math.round((effectiveTotalPaid / grandTotalEntitlement) * 100))
          : effectiveTotalPaid > 0
            ? 100
            : 0;

      const lastPaymentDate = payments.length > 0 ? payments[0].paymentDate : null;

      return {
        staff,
        setting,
        baseSalary,
        fixedAllowance,
        fixedSalaryTotal,
        jasaFeeAmount,
        lemburAmount,
        uangLaukPaukAmount,
        totalFeeAccumulated,
        feeItemCount,
        unpaidFeeLedgerIds,
        grandTotalEntitlement,
        payments,
        totalPaidViaPayroll,
        directFeePaidInLedger,
        effectiveTotalPaid,
        remaining,
        overpaid,
        progressPct,
        status,
        lastPaymentDate
      };
    });
  }, [staffRows, periodFeeByStaff, periodPayments]);

  const kpiSummary = useMemo(() => {
    let totalFixedSalary = 0;
    let totalFeeAccumulated = 0;
    let totalBill = 0;
    let totalPaid = 0;
    let totalRemaining = 0;
    let countLunas = 0;
    let countSebagian = 0;
    let countBelum = 0;
    let countActive = 0;

    computedRows.forEach((row) => {
      totalFixedSalary += row.fixedSalaryTotal;
      totalFeeAccumulated += row.totalFeeAccumulated;
      totalBill += row.grandTotalEntitlement;
      totalPaid += row.effectiveTotalPaid;
      totalRemaining += row.remaining;
      if (row.status === 'lunas') {
        countLunas += 1;
        countActive += 1;
      } else if (row.status === 'sebagian') {
        countSebagian += 1;
        countActive += 1;
      } else if (row.status === 'belum') {
        countBelum += 1;
        countActive += 1;
      }
    });

    const paidPct = totalBill > 0 ? Math.min(100, Math.round((totalPaid / totalBill) * 100)) : 0;

    return {
      totalFixedSalary,
      totalFeeAccumulated,
      totalBill,
      totalPaid,
      totalRemaining,
      paidPct,
      countLunas,
      countSebagian,
      countBelum,
      countActive
    };
  }, [computedRows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return computedRows.filter((row) => {
      if (statusFilter !== 'semua' && row.status !== statusFilter) return false;
      if (q) {
        const hay = `${row.staff.name} ${row.staff.role}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [computedRows, searchQuery, statusFilter]);

  const handleOpenPayModal = (row: ComputedStaffPayRow, initialMode: SalaryPaymentMode = 'penuh') => {
    setPayTarget(row);
    setPayMode(initialMode);
    setPayAmount(initialMode === 'penuh' ? row.remaining : Math.max(1, Math.round(row.remaining / 2)));
    setPayDate(todayYMD);
    setPayMethod('Transfer Bank');
    const feeLabel = row.totalFeeAccumulated > 0 ? ' + Fee Petugas' : '';
    setPayNotes(
      initialMode === 'penuh'
        ? row.effectiveTotalPaid > 0
          ? `Pelunasan gaji${feeLabel} ${formatPeriodLabel(selectedPeriod)}`
          : `Pembayaran penuh gaji${feeLabel} ${formatPeriodLabel(selectedPeriod)}`
        : `Pembayaran sebagian (Termin ${row.payments.length + 1}) gaji${feeLabel} ${formatPeriodLabel(selectedPeriod)}`
    );
    setPayError('');
  };

  const handleSwitchPayMode = (nextMode: SalaryPaymentMode) => {
    if (!payTarget) return;
    setPayMode(nextMode);
    setPayError('');
    const feeLabel = payTarget.totalFeeAccumulated > 0 ? ' + Fee Petugas' : '';
    if (nextMode === 'penuh') {
      setPayAmount(payTarget.remaining);
      setPayNotes(
        payTarget.effectiveTotalPaid > 0
          ? `Pelunasan gaji${feeLabel} ${formatPeriodLabel(selectedPeriod)}`
          : `Pembayaran penuh gaji${feeLabel} ${formatPeriodLabel(selectedPeriod)}`
      );
    } else {
      const half = Math.max(1, Math.round(payTarget.remaining / 2));
      setPayAmount(half < payTarget.remaining ? half : payTarget.remaining);
      setPayNotes(
        `Pembayaran sebagian (Termin ${payTarget.payments.length + 1}) gaji${feeLabel} ${formatPeriodLabel(selectedPeriod)}`
      );
    }
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget || isSubmitting) return;

    const cleanAmount = Math.round(Number(payAmount) || 0);
    if (cleanAmount <= 0) {
      setPayError('Nominal pembayaran harus lebih dari Rp 0.');
      return;
    }
    if (payTarget.remaining > 0 && cleanAmount > payTarget.remaining) {
      setPayError(
        `Nominal melebihi sisa tagihan (${formatRupiah(payTarget.remaining)}). Gunakan nominal maksimal sebesar sisa tagihan.`
      );
      return;
    }
    if (!payDate || !/^\d{4}-\d{2}-\d{2}$/.test(payDate)) {
      setPayError('Tanggal pembayaran tidak valid.');
      return;
    }

    const willSettleFull =
      payTarget.grandTotalEntitlement > 0 &&
      payTarget.effectiveTotalPaid + cleanAmount >= payTarget.grandTotalEntitlement;

    const settleIds =
      willSettleFull && payTarget.unpaidFeeLedgerIds.length > 0
        ? payTarget.unpaidFeeLedgerIds
        : [];

    const effectiveMode: SalaryPaymentMode =
      payMode === 'penuh' ? 'penuh' : 'sebagian';

    const newRecord: SalaryPaymentRecord = {
      id: `GAJI-${selectedPeriod.replace('-', '')}-${Date.now().toString(36).toUpperCase()}-${Math.random()
        .toString(36)
        .slice(2, 5)
        .toUpperCase()}`,
      period: selectedPeriod,
      staffId: payTarget.staff.id,
      staffName: payTarget.staff.name,
      staffRole: payTarget.staff.role,
      paymentDate: payDate,
      amount: cleanAmount,
      paymentMode: effectiveMode,
      paymentMethod: payMethod || 'Transfer Bank',
      targetSalarySnapshot: payTarget.grandTotalEntitlement,
      baseSalarySnapshot: payTarget.fixedSalaryTotal,
      feeAccumulatedSnapshot: payTarget.totalFeeAccumulated,
      ...(settleIds.length > 0 ? { linkedFeeLedgerIds: settleIds } : {}),
      notes: payNotes.trim() || undefined,
      paidBy: currentUserName,
      createdAt: new Date().toISOString()
    };

    setIsSubmitting(true);
    try {
      await onRecordPayment(newRecord, settleIds.length > 0 ? settleIds : undefined);
      setPayTarget(null);
      setExpandedStaffId(payTarget.staff.id);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteRecord || isDeleting) return;
    setIsDeleting(true);
    try {
      await onDeletePayment(confirmDeleteRecord);
      setConfirmDeleteRecord(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Periode',
      'Nama Karyawan',
      'Jabatan',
      'Gaji Pokok',
      'Tunjangan Tetap',
      'Total Gaji Tetap',
      'Fee Jasa Medis',
      'Lembur Minggu',
      'Uang Lauk/Pauk',
      'Total Akumulasi Fee',
      'Total Hak (Gaji + Fee)',
      'Sudah Dibayar',
      'Sisa Bayar',
      'Jumlah Transaksi',
      'Status',
      'Tanggal Bayar Terakhir'
    ];
    const escapeCsv = (val: string | number) => {
      const str = String(val ?? '');
      return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
    };
    const statusLabelMap: Record<EmployeePayStatus, string> = {
      lunas: 'Lunas',
      sebagian: 'Sebagian',
      belum: 'Belum Dibayar',
      nonaktif: 'Non-Aktif'
    };
    const lines = [
      headers.map(escapeCsv).join(','),
      ...computedRows.map((row) =>
        [
          formatPeriodLabel(selectedPeriod),
          row.staff.name,
          row.staff.role,
          row.baseSalary,
          row.fixedAllowance,
          row.fixedSalaryTotal,
          row.jasaFeeAmount,
          row.lemburAmount,
          row.uangLaukPaukAmount,
          row.totalFeeAccumulated,
          row.grandTotalEntitlement,
          row.effectiveTotalPaid,
          row.remaining,
          row.payments.length,
          statusLabelMap[row.status],
          row.lastPaymentDate || '-'
        ]
          .map(escapeCsv)
          .join(',')
      )
    ];

    const blob = new Blob(['\uFEFF' + lines.join('\n')], {
      type: 'text/csv;charset=utf-8;'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pembayaran-gaji-dan-fee-${selectedPeriod}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleOpenWaModal = (row: ComputedStaffPayRow) => {
    const rawPhone = (row.staff.phone || '').trim();
    const cleanedInitial = rawPhone === '-' ? '' : rawPhone;
    setWaTarget(row);
    setWaPhoneInput(cleanedInitial);
    setWaMessageDraft(buildSalarySlipWhatsappMessage(row, selectedPeriod));
    setWaCopied(false);
  };

  const handleSendWhatsappSlip = () => {
    if (!waTarget) return;
    const message = waMessageDraft.trim() || buildSalarySlipWhatsappMessage(waTarget, selectedPeriod);
    const normalizedPhone = normalizeWhatsappPhone(waPhoneInput);
    const encodedText = encodeURIComponent(message);
    const waUrl = normalizedPhone
      ? `https://wa.me/${normalizedPhone}?text=${encodedText}`
      : `https://wa.me/?text=${encodedText}`;
    openWhatsappLink(waUrl);
  };

  const handleCopyWaMessage = async () => {
    if (!waMessageDraft.trim()) return;
    try {
      await navigator.clipboard.writeText(waMessageDraft);
      setWaCopied(true);
      setTimeout(() => setWaCopied(false), 2000);
    } catch {
      // Fallback for restricted clipboard contexts
      const ta = document.createElement('textarea');
      ta.value = waMessageDraft;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        setWaCopied(true);
        setTimeout(() => setWaCopied(false), 2000);
      } finally {
        document.body.removeChild(ta);
      }
    }
  };

  const previewAfterPay = useMemo(() => {
    if (!payTarget) return null;
    const clean = Math.max(0, Math.round(Number(payAmount) || 0));
    const nextTotalPaid = payTarget.effectiveTotalPaid + clean;
    const nextRemaining = Math.max(0, payTarget.grandTotalEntitlement - nextTotalPaid);
    const willBeFull = payTarget.grandTotalEntitlement > 0 && nextRemaining === 0;
    return {
      clean,
      nextTotalPaid,
      nextRemaining,
      willBeFull
    };
  }, [payTarget, payAmount]);

  return (
    <div className="space-y-4">
      {/* Period & Filter Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h4 className="font-black text-sm text-slate-900 flex items-center gap-2">
              <Banknote className="w-4 h-4 text-emerald-600" />
              <span>Pembayaran Gaji & Akumulasi Fee — {formatPeriodLabel(selectedPeriod)}</span>
            </h4>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Membayar akumulasi <strong>Gaji Tetap (Pokok + Tunjangan) + Fee, Lembur & Uang Lauk/Pauk</strong>{' '}
              masing-masing petugas sesuai data <strong>Rekap Fee Petugas</strong> periode bulan terpilih, secara{' '}
              <strong>Penuh (Lunas)</strong> maupun <strong>Sebagian / Bertahap</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
              <Calendar className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <select
                value={selectedMonth}
                onChange={(e) => onChangePeriod(`${selectedYear}-${e.target.value}`)}
                className="bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer pr-1"
                aria-label="Pilih Bulan Gaji"
              >
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              <select
                value={selectedYear}
                onChange={(e) => onChangePeriod(`${e.target.value}-${selectedMonth}`)}
                className="bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer border-l border-slate-200 pl-2"
                aria-label="Pilih Tahun Gaji"
              >
                {yearOptions.map((yr) => (
                  <option key={yr} value={String(yr)}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs flex items-center gap-1.5 cursor-pointer transition"
            >
              <Download className="w-3.5 h-3.5 text-slate-600" />
              <span>Ekspor CSV</span>
            </button>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
              Total Hak (Gaji + Fee)
            </span>
            <span className="font-mono font-black text-base text-slate-900 mt-1 block">
              {formatRupiah(kpiSummary.totalBill)}
            </span>
            <span className="text-[10px] text-slate-500 mt-0.5 block font-mono">
              Gaji {kpiSummary.totalFixedSalary.toLocaleString('id-ID')} + Fee{' '}
              <strong className="text-indigo-700">
                {kpiSummary.totalFeeAccumulated.toLocaleString('id-ID')}
              </strong>
            </span>
          </div>

          <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                Sudah Dibayarkan
              </span>
              <span className="text-[10px] font-mono font-black text-emerald-800">
                {kpiSummary.paidPct}%
              </span>
            </div>
            <span className="font-mono font-black text-base text-emerald-800 mt-1 block">
              {formatRupiah(kpiSummary.totalPaid)}
            </span>
            <div className="w-full h-1.5 bg-emerald-200/70 rounded-full overflow-hidden mt-1.5">
              <div
                className="h-full bg-emerald-600 rounded-full transition-all duration-300"
                style={{ width: `${kpiSummary.paidPct}%` }}
              />
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-rose-50/70 border border-rose-200">
            <span className="text-[10px] font-bold uppercase tracking-wider text-rose-700 block">
              Sisa Belum Dibayar
            </span>
            <span className="font-mono font-black text-base text-rose-800 mt-1 block">
              {formatRupiah(kpiSummary.totalRemaining)}
            </span>
            <span className="text-[10px] text-rose-700/80 mt-0.5 block">
              {kpiSummary.countBelum + kpiSummary.countSebagian > 0
                ? `${kpiSummary.countBelum + kpiSummary.countSebagian} petugas masih memiliki sisa`
                : 'Seluruh gaji & fee periode ini telah lunas'}
            </span>
          </div>

          <div className="p-3.5 rounded-xl bg-sky-50/70 border border-sky-200">
            <span className="text-[10px] font-bold uppercase tracking-wider text-sky-700 block">
              Ringkasan Status
            </span>
            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
              <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-extrabold text-[10px]">
                {kpiSummary.countLunas} Lunas
              </span>
              <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 font-extrabold text-[10px]">
                {kpiSummary.countSebagian} Sebagian
              </span>
              <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 font-extrabold text-[10px]">
                {kpiSummary.countBelum} Belum
              </span>
            </div>
            <span className="text-[10px] text-sky-800/80 mt-1 block">
              {periodPayments.length} transaksi tercatat bulan ini
            </span>
          </div>
        </div>

        {/* Search & Status Filter */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama atau jabatan karyawan..."
              className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50/60 focus:bg-white text-xs text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'semua', label: 'Semua' },
                { id: 'belum', label: `Belum Dibayar (${kpiSummary.countBelum})` },
                { id: 'sebagian', label: `Sebagian (${kpiSummary.countSebagian})` },
                { id: 'lunas', label: `Lunas (${kpiSummary.countLunas})` }
              ] as Array<{ id: PaymentStatusFilter; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  statusFilter === opt.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Payroll + Fee Accumulated Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-100/80 text-[10px] uppercase font-bold text-slate-600 border-b border-slate-200">
              <tr>
                <th className="p-3">Karyawan & Jabatan</th>
                <th className="p-3 text-right">Gaji Tetap</th>
                <th className="p-3 text-right">
                  <div>Akumulasi Fee</div>
                  <div className="text-[9px] font-medium normal-case text-indigo-500">
                    Rekap Fee Petugas
                  </div>
                </th>
                <th className="p-3 text-right">Total Hak</th>
                <th className="p-3 w-48">Sudah Dibayar</th>
                <th className="p-3 text-right">Sisa Bayar</th>
                <th className="p-3 text-center">Status</th>
                <th className="p-3 text-right w-52">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-500">
                    Tidak ada karyawan yang sesuai dengan filter saat ini.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const isExpanded = expandedStaffId === row.staff.id;
                  const feeParts: string[] = [];
                  if (row.jasaFeeAmount > 0) {
                    feeParts.push(`Jasa ${row.jasaFeeAmount.toLocaleString('id-ID')}`);
                  }
                  if (row.lemburAmount > 0) {
                    feeParts.push(`Lembur ${row.lemburAmount.toLocaleString('id-ID')}`);
                  }
                  if (row.uangLaukPaukAmount > 0) {
                    feeParts.push(`Lauk ${row.uangLaukPaukAmount.toLocaleString('id-ID')}`);
                  }

                  return (
                    <React.Fragment key={row.staff.id}>
                      <tr className="hover:bg-slate-50/70 transition">
                        <td className="p-3">
                          <div className="font-extrabold text-slate-900">{row.staff.name}</div>
                          <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold text-[10px]">
                              {row.staff.role}
                            </span>
                            {row.staff.status === 'Non-Aktif' && (
                              <span className="px-1.5 py-0.5 rounded-md bg-slate-200 text-slate-600 font-bold text-[9px]">
                                Pegawai Non-Aktif
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="p-3 text-right">
                          <div className="font-mono font-bold text-slate-800">
                            {formatRupiah(row.fixedSalaryTotal)}
                          </div>
                          {row.setting.active ? (
                            <div className="text-[10px] text-slate-500 font-mono">
                              P {row.baseSalary.toLocaleString('id-ID')} · T{' '}
                              {row.fixedAllowance.toLocaleString('id-ID')}
                            </div>
                          ) : (
                            <div className="text-[10px] text-slate-400">Gaji tetap non-aktif</div>
                          )}
                        </td>

                        <td className="p-3 text-right">
                          <div
                            className={`font-mono font-bold ${
                              row.totalFeeAccumulated > 0 ? 'text-indigo-700' : 'text-slate-400'
                            }`}
                          >
                            {formatRupiah(row.totalFeeAccumulated)}
                          </div>
                          {feeParts.length > 0 ? (
                            <div className="text-[10px] text-indigo-600/80 font-mono">
                              {feeParts.join(' · ')}
                            </div>
                          ) : (
                            <div className="text-[10px] text-slate-400">0 item fee</div>
                          )}
                        </td>

                        <td className="p-3 text-right">
                          <div className="font-mono font-black text-slate-900">
                            {formatRupiah(row.grandTotalEntitlement)}
                          </div>
                          {row.feeItemCount > 0 && (
                            <div className="text-[10px] text-slate-500">
                              Termasuk {row.feeItemCount} entri fee
                            </div>
                          )}
                        </td>

                        <td className="p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-emerald-700">
                              {formatRupiah(row.effectiveTotalPaid)}
                            </span>
                            <span className="text-[10px] font-mono font-bold text-slate-500">
                              {row.progressPct}%
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden mt-1">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${
                                row.status === 'lunas'
                                  ? 'bg-emerald-500'
                                  : row.status === 'sebagian'
                                    ? 'bg-amber-500'
                                    : 'bg-slate-300'
                              }`}
                              style={{ width: `${row.progressPct}%` }}
                            />
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5 flex items-center justify-between gap-1">
                            <span>
                              {row.payments.length > 0
                                ? `${row.payments.length}x bayar`
                                : row.directFeePaidInLedger > 0
                                  ? 'Fee via Rekap'
                                  : 'Belum ada transaksi'}
                            </span>
                            {row.lastPaymentDate && (
                              <span>{formatDisplayDate(row.lastPaymentDate)}</span>
                            )}
                          </div>
                          {row.directFeePaidInLedger > 0 && (
                            <div className="text-[9px] text-indigo-600 font-semibold mt-0.5">
                              +{formatRupiah(row.directFeePaidInLedger)} fee sudah dibayar di Rekap Fee
                            </div>
                          )}
                        </td>

                        <td className="p-3 text-right">
                          <div
                            className={`font-mono font-black ${
                              row.remaining > 0 ? 'text-rose-700' : 'text-emerald-700'
                            }`}
                          >
                            {formatRupiah(row.remaining)}
                          </div>
                          {row.overpaid > 0 && (
                            <div className="text-[10px] text-sky-700 font-semibold">
                              Lebih bayar {formatRupiah(row.overpaid)}
                            </div>
                          )}
                        </td>

                        <td className="p-3 text-center">
                          {row.status === 'lunas' && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 font-extrabold text-[10px]">
                              <CheckCircle2 className="w-3 h-3" />
                              Lunas
                            </span>
                          )}
                          {row.status === 'sebagian' && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 font-extrabold text-[10px]">
                              <Clock className="w-3 h-3" />
                              Sebagian
                            </span>
                          )}
                          {row.status === 'belum' && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-100 text-rose-800 font-extrabold text-[10px]">
                              Belum Dibayar
                            </span>
                          )}
                          {row.status === 'nonaktif' && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-500 font-bold text-[10px]">
                              Non-Aktif
                            </span>
                          )}
                        </td>

                        <td className="p-3">
                          <div className="flex items-center justify-end gap-1.5 flex-wrap">
                            {row.remaining > 0 && (
                              <button
                                type="button"
                                onClick={() => handleOpenPayModal(row, 'penuh')}
                                className={`px-3 py-1.5 rounded-lg font-extrabold text-[11px] text-white cursor-pointer transition flex items-center gap-1 shadow-xs ${
                                  row.effectiveTotalPaid > 0
                                    ? 'bg-amber-600 hover:bg-amber-700'
                                    : 'bg-emerald-600 hover:bg-emerald-700'
                                }`}
                              >
                                <Wallet className="w-3.5 h-3.5" />
                                <span>{row.effectiveTotalPaid > 0 ? 'Bayar Sisa' : 'Bayar Gaji'}</span>
                              </button>
                            )}

                            {row.payments.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedStaffId(isExpanded ? null : row.staff.id)
                                }
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-bold text-[11px] cursor-pointer transition flex items-center gap-1"
                                title="Lihat rincian termin pembayaran"
                              >
                                <span>Riwayat ({row.payments.length})</span>
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}

                            {(row.payments.length > 0 || row.effectiveTotalPaid > 0) && (
                              <button
                                type="button"
                                onClick={() => setSlipTarget(row)}
                                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-sky-50 hover:border-sky-300 text-sky-700 cursor-pointer transition"
                                title="Lihat / Cetak Slip Pembayaran Gaji & Fee"
                              >
                                <FileText className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {(row.grandTotalEntitlement > 0 || row.payments.length > 0) && (
                              <button
                                type="button"
                                onClick={() => handleOpenWaModal(row)}
                                className="px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-extrabold text-[11px] cursor-pointer transition flex items-center gap-1"
                                title={`Kirim Slip Gaji via WhatsApp ke ${row.staff.name}`}
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                <span>WA</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* Expandable Installment History per Employee */}
                      {isExpanded && row.payments.length > 0 && (
                        <tr className="bg-slate-50/90">
                          <td colSpan={8} className="px-4 py-3 border-t border-slate-200/70">
                            <div className="space-y-2">
                              <div className="flex items-center justify-between flex-wrap gap-2">
                                <span className="text-[11px] font-extrabold text-slate-700 flex items-center gap-1.5">
                                  <History className="w-3.5 h-3.5 text-emerald-600" />
                                  Riwayat Pencairan Gaji & Fee — {row.staff.name} (
                                  {formatPeriodLabel(selectedPeriod)})
                                </span>
                                {row.remaining > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenPayModal(row, 'sebagian')}
                                    className="text-[11px] font-bold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                                  >
                                    + Tambah Pembayaran Sebagian / Pelunasan
                                  </button>
                                )}
                              </div>

                              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                                <table className="w-full text-left text-[11px]">
                                  <thead className="bg-slate-100/70 text-[10px] uppercase text-slate-500 font-bold border-b border-slate-200">
                                    <tr>
                                      <th className="py-2 px-3">Tanggal</th>
                                      <th className="py-2 px-3">Jenis</th>
                                      <th className="py-2 px-3">Metode</th>
                                      <th className="py-2 px-3">Catatan</th>
                                      <th className="py-2 px-3">Dicatat Oleh</th>
                                      <th className="py-2 px-3 text-right">Nominal</th>
                                      <th className="py-2 px-3 text-center w-16">Hapus</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {row.payments.map((pay) => (
                                      <tr key={pay.id} className="hover:bg-slate-50">
                                        <td className="py-2 px-3 font-mono text-slate-700">
                                          {formatDisplayDate(pay.paymentDate)}
                                        </td>
                                        <td className="py-2 px-3">
                                          <span
                                            className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${
                                              pay.paymentMode === 'penuh'
                                                ? 'bg-emerald-100 text-emerald-800'
                                                : 'bg-amber-100 text-amber-900'
                                            }`}
                                          >
                                            {pay.paymentMode === 'penuh' ? 'Penuh' : 'Sebagian'}
                                          </span>
                                          {pay.linkedFeeLedgerIds && pay.linkedFeeLedgerIds.length > 0 && (
                                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-bold text-[9px]">
                                              +{pay.linkedFeeLedgerIds.length} Fee Lunas
                                            </span>
                                          )}
                                        </td>
                                        <td className="py-2 px-3 font-semibold text-slate-700">
                                          {pay.paymentMethod}
                                        </td>
                                        <td className="py-2 px-3 text-slate-600">
                                          {pay.notes || '-'}
                                        </td>
                                        <td className="py-2 px-3 text-slate-500">
                                          {pay.paidBy || '-'}
                                        </td>
                                        <td className="py-2 px-3 text-right font-mono font-extrabold text-emerald-700">
                                          {formatRupiah(pay.amount)}
                                        </td>
                                        <td className="py-2 px-3 text-center">
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeleteRecord(pay)}
                                            className="p-1 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer transition"
                                            title="Batalkan / hapus transaksi pembayaran ini"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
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
      </div>

      {/* Period Chronological Payment Log */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAllHistory((v) => !v)}
          className="w-full px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 cursor-pointer text-left"
        >
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-600" />
            <span className="font-black text-xs text-slate-900">
              Daftar Transaksi Pembayaran Gaji & Fee — {formatPeriodLabel(selectedPeriod)} (
              {periodPayments.length} Transaksi)
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono font-extrabold text-xs text-emerald-700">
              Total Tercatat: {formatRupiah(periodPayments.reduce((s, p) => s + p.amount, 0))}
            </span>
            {showAllHistory ? (
              <ChevronUp className="w-4 h-4 text-slate-500" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-500" />
            )}
          </div>
        </button>

        {showAllHistory && (
          <div className="overflow-x-auto">
            {periodPayments.length === 0 ? (
              <div className="p-6 text-center text-slate-500 text-xs">
                Belum ada pencairan gaji & fee yang dicatat pada periode{' '}
                <strong>{formatPeriodLabel(selectedPeriod)}</strong>. Klik tombol{' '}
                <strong>Bayar Gaji</strong> pada baris karyawan di atas untuk mulai mencatat.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50/70 text-[10px] uppercase font-bold text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="p-3">Tanggal</th>
                    <th className="p-3">Karyawan</th>
                    <th className="p-3">Jenis Bayar</th>
                    <th className="p-3">Metode</th>
                    <th className="p-3">Catatan</th>
                    <th className="p-3">Dicatat Oleh</th>
                    <th className="p-3 text-right">Nominal</th>
                    <th className="p-3 text-center w-16">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {periodPayments.map((pay) => (
                    <tr key={pay.id} className="hover:bg-slate-50/70">
                      <td className="p-3 font-mono text-slate-700 whitespace-nowrap">
                        {formatDisplayDate(pay.paymentDate)}
                      </td>
                      <td className="p-3">
                        <div className="font-bold text-slate-900">{pay.staffName}</div>
                        <div className="text-[10px] text-slate-500">{pay.staffRole}</div>
                      </td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${
                            pay.paymentMode === 'penuh'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {pay.paymentMode === 'penuh' ? 'Penuh' : 'Sebagian'}
                        </span>
                      </td>
                      <td className="p-3 font-semibold text-slate-700">{pay.paymentMethod}</td>
                      <td className="p-3 text-slate-600">{pay.notes || '-'}</td>
                      <td className="p-3 text-slate-500">{pay.paidBy || '-'}</td>
                      <td className="p-3 text-right font-mono font-extrabold text-emerald-700 whitespace-nowrap">
                        {formatRupiah(pay.amount)}
                      </td>
                      <td className="p-3 text-center">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteRecord(pay)}
                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer transition"
                          title="Batalkan / hapus pembayaran ini"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* ==================== MODAL PEMBAYARAN GAJI & AKUMULASI FEE ==================== */}
      {payTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-150">
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 sticky top-0 z-10">
              <div>
                <h4 className="font-black text-sm text-slate-900 flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-emerald-600" />
                  <span>Catat Pembayaran Gaji & Akumulasi Fee</span>
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  <strong>{payTarget.staff.name}</strong> ({payTarget.staff.role}) · Periode{' '}
                  <strong>{formatPeriodLabel(selectedPeriod)}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitPayment} className="p-5 space-y-4">
              {/* Accumulated Breakdown Box */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">
                    Gaji Tetap (Pokok {payTarget.baseSalary.toLocaleString('id-ID')} + Tunj{' '}
                    {payTarget.fixedAllowance.toLocaleString('id-ID')})
                  </span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatRupiah(payTarget.fixedSalaryTotal)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-indigo-700 font-semibold">
                    Akumulasi Fee & Lembur (Rekap Fee · {payTarget.feeItemCount} entri)
                  </span>
                  <span className="font-mono font-bold text-indigo-700">
                    {formatRupiah(payTarget.totalFeeAccumulated)}
                  </span>
                </div>
                {(payTarget.jasaFeeAmount > 0 ||
                  payTarget.lemburAmount > 0 ||
                  payTarget.uangLaukPaukAmount > 0) && (
                  <div className="pl-3 text-[10px] text-slate-500 flex flex-wrap gap-x-3 gap-y-0.5 font-mono">
                    {payTarget.jasaFeeAmount > 0 && (
                      <span>Jasa: {formatRupiah(payTarget.jasaFeeAmount)}</span>
                    )}
                    {payTarget.lemburAmount > 0 && (
                      <span>Lembur: {formatRupiah(payTarget.lemburAmount)}</span>
                    )}
                    {payTarget.uangLaukPaukAmount > 0 && (
                      <span>Uang Lauk: {formatRupiah(payTarget.uangLaukPaukAmount)}</span>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 text-center">
                  <div>
                    <span className="text-[10px] font-bold text-slate-500 block">Total Hak</span>
                    <span className="font-mono font-black text-slate-900 text-xs">
                      {formatRupiah(payTarget.grandTotalEntitlement)}
                    </span>
                  </div>
                  <div className="border-x border-slate-200">
                    <span className="text-[10px] font-bold text-emerald-600 block">
                      Sudah Dibayar
                    </span>
                    <span className="font-mono font-black text-emerald-700 text-xs">
                      {formatRupiah(payTarget.effectiveTotalPaid)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-rose-600 block">Sisa Bayar</span>
                    <span className="font-mono font-black text-rose-700 text-xs">
                      {formatRupiah(payTarget.remaining)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Payment Mode Toggle: Penuh vs Sebagian */}
              <div className="space-y-1.5">
                <label className="block font-bold text-slate-700 text-xs">
                  Pilih Jenis Pembayaran
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleSwitchPayMode('penuh')}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                      payMode === 'penuh'
                        ? 'border-emerald-500 bg-emerald-50 ring-2 ring-emerald-500/20'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-xs text-slate-900">
                        Pembayaran Penuh
                      </span>
                      <CheckCircle2
                        className={`w-4 h-4 ${
                          payMode === 'penuh' ? 'text-emerald-600' : 'text-slate-300'
                        }`}
                      />
                    </div>
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      Lunasi 100% sisa ({formatRupiah(payTarget.remaining)})
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSwitchPayMode('sebagian')}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                      payMode === 'sebagian'
                        ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-500/20'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-xs text-slate-900">
                        Pembayaran Sebagian
                      </span>
                      <Clock
                        className={`w-4 h-4 ${
                          payMode === 'sebagian' ? 'text-amber-600' : 'text-slate-300'
                        }`}
                      />
                    </div>
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      Cicilan / bertahap sesuai nominal yang diinginkan
                    </p>
                  </button>
                </div>
              </div>

              {/* Nominal Input */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block font-bold text-slate-700 text-xs">
                    Nominal Dibayarkan (Rp)
                  </label>
                  {payMode === 'sebagian' && payTarget.remaining > 0 && (
                    <div className="flex items-center gap-1">
                      {[25, 50, 75].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => {
                            setPayError('');
                            setPayAmount(Math.round((payTarget.remaining * pct) / 100));
                          }}
                          className="px-2 py-0.5 rounded-md bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold text-[10px] cursor-pointer transition"
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <RupiahInput
                  value={payAmount}
                  disabled={payMode === 'penuh'}
                  onChangeValue={(val) => {
                    setPayError('');
                    setPayAmount(Math.max(0, val));
                  }}
                  className="w-full py-2.5 pr-3 border border-slate-300 rounded-xl font-mono font-black text-sm text-slate-900 bg-white outline-none focus:ring-2 focus:ring-emerald-500 disabled:bg-emerald-50/50 disabled:text-emerald-900"
                />
              </div>

              {/* Date & Method */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 text-xs mb-1">
                    Tanggal Pembayaran
                  </label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    required
                    className="w-full p-2.5 border border-slate-300 rounded-xl bg-white font-bold text-xs text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 text-xs mb-1 flex items-center gap-1">
                    <CreditCard className="w-3.5 h-3.5 text-slate-500" />
                    <span>Metode Pembayaran</span>
                  </label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value)}
                    className="w-full p-2.5 border border-slate-300 rounded-xl bg-white font-bold text-xs text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="block font-bold text-slate-700 text-xs mb-1">
                  Catatan (Opsional)
                </label>
                <input
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="Contoh: Termin 1, DP gaji + fee, transfer BCA, pelunasan..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white text-xs text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              {/* Live Outcome Preview */}
              {previewAfterPay && (
                <div className="space-y-2">
                  <div
                    className={`p-3 rounded-xl border text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                      previewAfterPay.willBeFull
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-amber-50 border-amber-200 text-amber-950'
                    }`}
                  >
                    <div>
                      <span className="font-bold block">Estimasi Setelah Transaksi Ini:</span>
                      <span className="text-[10px]">
                        Total Terbayar:{' '}
                        <strong className="font-mono">
                          {formatRupiah(previewAfterPay.nextTotalPaid)}
                        </strong>{' '}
                        · Sisa:{' '}
                        <strong className="font-mono">
                          {formatRupiah(previewAfterPay.nextRemaining)}
                        </strong>
                      </span>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-lg font-black text-[10px] uppercase ${
                        previewAfterPay.willBeFull
                          ? 'bg-emerald-600 text-white'
                          : 'bg-amber-500 text-white'
                      }`}
                    >
                      {previewAfterPay.willBeFull ? 'Status: Lunas' : 'Status: Sebagian'}
                    </span>
                  </div>

                  {previewAfterPay.willBeFull && payTarget.unpaidFeeLedgerIds.length > 0 && (
                    <div className="px-3 py-2 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-900 text-[11px] flex items-center gap-2">
                      <Sparkles className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                      <span>
                        Pelunasan ini otomatis menandai{' '}
                        <strong>{payTarget.unpaidFeeLedgerIds.length} entri Fee Petugas</strong>{' '}
                        bulan ini sebagai <strong>Dibayar</strong> di tab Rekap Fee Petugas.
                      </span>
                    </div>
                  )}
                </div>
              )}

              {payError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-bold">
                  {payError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setPayTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className={`px-5 py-2 rounded-xl text-white font-extrabold text-xs shadow-sm cursor-pointer transition disabled:opacity-60 flex items-center gap-1.5 ${
                    payMode === 'penuh'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-amber-600 hover:bg-amber-700'
                  }`}
                >
                  <UserCheck className="w-4 h-4" />
                  <span>
                    {isSubmitting
                      ? 'Menyimpan...'
                      : payMode === 'penuh'
                        ? 'Simpan Pembayaran Penuh'
                        : 'Simpan Pembayaran Sebagian'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL KONFIRMASI HAPUS PEMBAYARAN ==================== */}
      {confirmDeleteRecord && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="p-5 space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-black text-sm text-slate-900">
                    Batalkan Pembayaran Gaji?
                  </h4>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Transaksi pembayaran sebesar{' '}
                    <strong className="font-mono text-slate-900">
                      {formatRupiah(confirmDeleteRecord.amount)}
                    </strong>{' '}
                    untuk <strong>{confirmDeleteRecord.staffName}</strong> pada tanggal{' '}
                    <strong>{formatDisplayDate(confirmDeleteRecord.paymentDate)}</strong> akan dihapus
                    dan sisa tagihan akan dihitung ulang otomatis.
                    {confirmDeleteRecord.linkedFeeLedgerIds &&
                      confirmDeleteRecord.linkedFeeLedgerIds.length > 0 && (
                        <>
                          {' '}
                          Status {confirmDeleteRecord.linkedFeeLedgerIds.length} entri fee terkait di
                          Rekap Fee Petugas juga akan dikembalikan ke <strong>Belum Dibayar</strong>.
                        </>
                      )}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteRecord(null)}
                  disabled={isDeleting}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  disabled={isDeleting}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs cursor-pointer disabled:opacity-60"
                >
                  {isDeleting ? 'Menghapus...' : 'Ya, Hapus Pembayaran'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL SLIP PEMBAYARAN GAJI & FEE ==================== */}
      {slipTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto">
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between print:hidden sticky top-0 z-10">
              <span className="font-black text-xs text-slate-900 flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-sky-600" />
                Slip Pembayaran Gaji & Fee
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const current = slipTarget;
                    setSlipTarget(null);
                    handleOpenWaModal(current);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] flex items-center gap-1.5 cursor-pointer"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Kirim WA</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold text-[11px] flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Cetak</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSlipTarget(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div className="border-b border-slate-200 pb-3 flex items-start justify-between">
                <div>
                  <h3 className="font-black text-base text-slate-900">
                    SLIP PEMBAYARAN GAJI & FEE
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Periode: <strong>{formatPeriodLabel(selectedPeriod)}</strong>
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-lg font-black text-[10px] uppercase ${
                    slipTarget.status === 'lunas'
                      ? 'bg-emerald-100 text-emerald-800'
                      : slipTarget.status === 'sebagian'
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  {slipTarget.status === 'lunas'
                    ? 'LUNAS'
                    : slipTarget.status === 'sebagian'
                      ? 'DIBAYAR SEBAGIAN'
                      : 'BELUM DIBAYAR'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div>
                  <span className="text-[10px] text-slate-500 block">Nama Karyawan</span>
                  <span className="font-extrabold text-slate-900">{slipTarget.staff.name}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 block">Jabatan</span>
                  <span className="font-bold text-slate-800">{slipTarget.staff.role}</span>
                </div>
              </div>

              <div className="space-y-1.5 border-b border-slate-200 pb-3">
                <div className="flex justify-between">
                  <span className="text-slate-600">Gaji Pokok Bulanan</span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatRupiah(slipTarget.baseSalary)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Tunjangan Tetap</span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatRupiah(slipTarget.fixedAllowance)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Fee Jasa Medis & Layanan (Rekap Fee)</span>
                  <span className="font-mono font-bold text-indigo-700">
                    {formatRupiah(slipTarget.jasaFeeAmount)}
                  </span>
                </div>
                {slipTarget.lemburAmount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-600">Lembur Hari Minggu</span>
                    <span className="font-mono font-bold text-indigo-700">
                      {formatRupiah(slipTarget.lemburAmount)}
                    </span>
                  </div>
                )}
                {slipTarget.uangLaukPaukAmount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-600">Uang Lauk / Pauk</span>
                    <span className="font-mono font-bold text-indigo-700">
                      {formatRupiah(slipTarget.uangLaukPaukAmount)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-slate-200">
                  <span className="font-extrabold text-slate-900">
                    Total Hak Akumulasi (Gaji + Fee)
                  </span>
                  <span className="font-mono font-black text-slate-900">
                    {formatRupiah(slipTarget.grandTotalEntitlement)}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <span className="font-bold text-slate-700 block">Rincian Pencairan:</span>
                {slipTarget.payments.length > 0 ? (
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-slate-50 text-[10px] text-slate-500 font-bold border-b border-slate-200">
                        <tr>
                          <th className="py-1.5 px-2.5">Tanggal</th>
                          <th className="py-1.5 px-2.5">Jenis</th>
                          <th className="py-1.5 px-2.5">Metode</th>
                          <th className="py-1.5 px-2.5 text-right">Nominal</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {slipTarget.payments.map((p) => (
                          <tr key={p.id}>
                            <td className="py-1.5 px-2.5 font-mono">
                              {formatDisplayDate(p.paymentDate)}
                            </td>
                            <td className="py-1.5 px-2.5">
                              {p.paymentMode === 'penuh' ? 'Penuh' : 'Sebagian'}
                            </td>
                            <td className="py-1.5 px-2.5">{p.paymentMethod}</td>
                            <td className="py-1.5 px-2.5 text-right font-mono font-bold text-emerald-700">
                              {formatRupiah(p.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    Belum ada pencairan tercatat melalui tab Pembayaran Gaji.
                  </p>
                )}
                {slipTarget.directFeePaidInLedger > 0 && (
                  <div className="flex justify-between text-[11px] text-indigo-700 px-1">
                    <span>Fee sudah dibayarkan langsung via Rekap Fee Petugas</span>
                    <span className="font-mono font-bold">
                      {formatRupiah(slipTarget.directFeePaidInLedger)}
                    </span>
                  </div>
                )}
              </div>

              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-1">
                <div className="flex justify-between">
                  <span className="font-bold text-emerald-700">Total Sudah Dibayar</span>
                  <span className="font-mono font-black text-emerald-700">
                    {formatRupiah(slipTarget.effectiveTotalPaid)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="font-bold text-slate-700">Sisa Belum Dibayar</span>
                  <span className="font-mono font-black text-slate-900">
                    {formatRupiah(slipTarget.remaining)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL KIRIM SLIP GAJI VIA WHATSAPP ==================== */}
      {waTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-150">
            <div className="px-5 py-4 bg-emerald-50 border-b border-emerald-200 flex items-center justify-between gap-3 sticky top-0 z-10">
              <div>
                <h4 className="font-black text-sm text-emerald-950 flex items-center gap-2">
                  <MessageCircle className="w-4 h-4 text-emerald-600" />
                  <span>Kirim Slip Gaji via WhatsApp</span>
                </h4>
                <p className="text-[11px] text-emerald-900/80 mt-0.5">
                  <strong>{waTarget.staff.name}</strong> ({waTarget.staff.role}) · Periode{' '}
                  <strong>{formatPeriodLabel(selectedPeriod)}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWaTarget(null)}
                className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold text-slate-700">
                    Nomor WhatsApp Pegawai
                  </label>
                  {(() => {
                    const norm = normalizeWhatsappPhone(waPhoneInput);
                    return norm ? (
                      <span className="text-[10px] font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                        Tujuan: +{norm}
                      </span>
                    ) : (
                      <span className="text-[10px] text-slate-500">
                        Kosongkan untuk pilih kontak manual di WA
                      </span>
                    );
                  })()}
                </div>
                <input
                  type="tel"
                  value={waPhoneInput}
                  onChange={(e) => setWaPhoneInput(e.target.value)}
                  placeholder="Contoh: 081234567890 atau 6281234567890"
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-xl bg-white font-mono font-bold text-xs text-slate-900 outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold text-slate-700">
                    Pratinjau Pesan Slip Gaji (Dapat Diedit)
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setWaMessageDraft(
                        buildSalarySlipWhatsappMessage(waTarget, selectedPeriod)
                      )
                    }
                    className="text-[10px] font-bold text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset Format</span>
                  </button>
                </div>
                <textarea
                  rows={12}
                  value={waMessageDraft}
                  onChange={(e) => setWaMessageDraft(e.target.value)}
                  className="w-full p-3 border border-slate-300 rounded-xl bg-slate-50/70 focus:bg-white font-mono text-[11px] leading-relaxed text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500 resize-y"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={handleCopyWaMessage}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs flex items-center gap-1.5 cursor-pointer transition"
                >
                  {waCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="text-emerald-700">Pesan Tersalin</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Salin Pesan</span>
                    </>
                  )}
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setWaTarget(null)}
                    className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer"
                  >
                    Tutup
                  </button>
                  <button
                    type="button"
                    onClick={handleSendWhatsappSlip}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-sm flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Kirim via WhatsApp</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
