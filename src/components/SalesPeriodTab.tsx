import React, { useMemo, useState, useEffect, useCallback } from 'react';
import {
  Calendar,
  CalendarRange,
  User,
  Download,
  RotateCcw,
  DollarSign,
  TrendingUp,
  Receipt,
  Award,
  ArrowUpRight,
  BarChart3,
  RefreshCw,
  AlertCircle
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell
} from 'recharts';
import { Transaction, Medicine, Staff } from '../types';
import {
  isOpeningReceivableTransaction,
  getSupabaseConfig,
  SalesPeriodLiteRow,
  getCachedSalesPeriodLiteByYear,
  fetchSalesPeriodLiteByYearFromSupabase
} from '../utils/supabaseClient';
import { getSupabaseQuotaSettings } from '../utils/supabaseQuotaConfig';
import { isDemoMode } from '../utils/demoSandbox';
import { getDeletedIdsSet } from '../utils/deletionRegistry';
import {
  reconcileTransactionWithMedicineHppGuard,
  resolveGuardedTransactionItemUnitHpp
} from '../utils/hppConversionGuard';

interface SalesPeriodTabProps {
  transactions: Transaction[];
  medicines: Medicine[];
  staffList: Staff[];
  isSuperAdmin: boolean;
  onInspectMonth?: (params: {
    year: number;
    monthIndex: number;
    startDate: string;
    endDate: string;
    kasir: string;
  }) => void;
}

interface MonthlyPeriodRow {
  monthIndex: number; // 0..11
  monthName: string;
  shortName: string;
  trxCount: number;
  batalReturCount: number;
  totalQty: number;
  hasLiteOnlyRows: boolean;
  cashOmzet: number;
  nonCashOmzet: number;
  totalDiscount: number;
  totalOmzet: number;
  revenueBase: number;
  totalHpp: number;
  grossProfit: number;
  marginPct: number;
  avgPerTrx: number;
  contributionPct: number;
}

interface UnifiedPeriodEntry {
  id: string;
  date: string;
  type: string;
  kasir: string;
  status: 'Draft' | 'Selesai' | 'Dibatalkan' | 'Diretur';
  paymentMethod: string;
  total: number;
  revenueBase: number;
  hpp: number;
  discount: number;
  itemQty: number;
  isLiteOnly: boolean;
}

const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember'
];

const MONTH_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des'
];

const normalizeDateToYearMonth = (
  rawDate?: string
): { year: number; monthIndex: number } | null => {
  if (!rawDate) return null;
  const trimmed = String(rawDate).trim();
  if (!trimmed) return null;

  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10) - 1;
    if (y >= 2000 && y <= 2100 && m >= 0 && m <= 11) {
      return { year: y, monthIndex: m };
    }
  }

  const dmyMatch = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (dmyMatch) {
    const y = parseInt(dmyMatch[3], 10);
    const m = parseInt(dmyMatch[2], 10) - 1;
    if (y >= 2000 && y <= 2100 && m >= 0 && m <= 11) {
      return { year: y, monthIndex: m };
    }
  }

  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = parsed.getMonth();
    if (y >= 2000 && y <= 2100 && m >= 0 && m <= 11) {
      return { year: y, monthIndex: m };
    }
  }

  return null;
};

const isCashPaymentMethod = (method?: string): boolean => {
  const low = String(method || 'tunai').trim().toLowerCase();
  return low === '' || low.includes('tunai') || low === 'cash' || low.includes('cod');
};

const formatCompactRupiahAxis = (val: number): string => {
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(1)}M`;
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}jt`;
  if (abs >= 1_000) return `${Math.round(val / 1_000)}rb`;
  return `${val}`;
};

export const SalesPeriodTab: React.FC<SalesPeriodTabProps> = ({
  transactions,
  medicines,
  staffList,
  isSuperAdmin,
  onInspectMonth
}) => {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selectedKasir, setSelectedKasir] = useState<string>('ALL');

  // On-demand lightweight yearly data from Supabase (header-only without `items` JSONB + cached per year)
  const [remoteLiteByYear, setRemoteLiteByYear] = useState<Record<number, SalesPeriodLiteRow[]>>(() => {
    const initial: Record<number, SalesPeriodLiteRow[]> = {};
    const cached = getCachedSalesPeriodLiteByYear(currentYear);
    if (cached) initial[currentYear] = cached.rows;
    return initial;
  });
  const [isLoadingYearCloud, setIsLoadingYearCloud] = useState<boolean>(false);
  const [yearCloudError, setYearCloudError] = useState<string | null>(null);

  const supabaseReady = useMemo(() => {
    if (isDemoMode()) return false;
    const cfg = getSupabaseConfig();
    return Boolean(cfg.url && cfg.key);
  }, []);

  // Cek apakah tahun terpilih memiliki bulan di luar jendela Mode Hemat Kuota (mis. > 90 atau > 180 hari)
  const needsCloudSummaryForYear = useCallback(
    (year: number): boolean => {
      if (!supabaseReady) return false;
      const quota = getSupabaseQuotaSettings();
      if (!quota.historyWindowDays || quota.historyWindowDays <= 0) {
        // Mode Standar / Semua Riwayat: memori lokal sudah memuat seluruh tahun
        return false;
      }
      if (year < currentYear) return true;
      const janFirst = new Date(year, 0, 1).getTime();
      const cutoff = Date.now() - quota.historyWindowDays * 24 * 60 * 60 * 1000;
      return janFirst < cutoff;
    },
    [supabaseReady, currentYear]
  );

  const loadYearlyLiteSummary = useCallback(
    async (year: number, forceRefresh = false) => {
      if (!supabaseReady) return;
      setYearCloudError(null);

      if (!forceRefresh) {
        const cached = getCachedSalesPeriodLiteByYear(year);
        if (cached) {
          setRemoteLiteByYear((prev) => ({ ...prev, [year]: cached.rows }));
          if (cached.isFresh) return;
        }
      }

      setIsLoadingYearCloud(true);
      try {
        const res = await fetchSalesPeriodLiteByYearFromSupabase(year, { forceRefresh });
        if (res.data) {
          setRemoteLiteByYear((prev) => ({ ...prev, [year]: res.data || [] }));
        } else if (res.error && !res.isDemo) {
          setYearCloudError(res.error);
        }
      } finally {
        setIsLoadingYearCloud(false);
      }
    },
    [supabaseReady]
  );

  // Tarik ringkasan hemat kuota secara on-demand hanya jika tahun terpilih berada di luar jendela lokal
  useEffect(() => {
    setYearCloudError(null);
    const cached = getCachedSalesPeriodLiteByYear(selectedYear);
    if (cached) {
      setRemoteLiteByYear((prev) =>
        prev[selectedYear] ? prev : { ...prev, [selectedYear]: cached.rows }
      );
      if (cached.isFresh) return;
    }
    if (needsCloudSummaryForYear(selectedYear)) {
      loadYearlyLiteSummary(selectedYear, false);
    }
  }, [selectedYear, needsCloudSummaryForYear, loadYearlyLiteSummary]);

  const { medicineById, medicineByName } = useMemo(() => {
    const byId = new Map<string, Medicine>();
    const byName = new Map<string, Medicine>();
    medicines.forEach((m) => {
      if (m?.id) byId.set(m.id, m);
      const key = String(m?.name || '').trim().toLowerCase();
      if (key && !byName.has(key)) byName.set(key, m);
    });
    return { medicineById: byId, medicineByName: byName };
  }, [medicines]);

  // Transaksi lokal non-deleted, non-opening-receivable, non-draft
  const localValidTransactions = useMemo(() => {
    const deletedIds = getDeletedIdsSet('transactions');
    return transactions.filter((t) => {
      if (!t?.id || deletedIds.has(String(t.id).trim())) return false;
      if (isOpeningReceivableTransaction(t)) return false;
      const status = t.status || 'Selesai';
      if (status === 'Draft') return false;
      return true;
    });
  }, [transactions]);

  // Gabungkan ringkasan ringan tahunan dari Supabase + transaksi lokal terbaru (transaksi lokal selalu jadi prioritas utama untuk ID yang sama)
  const mergedEntriesForSelectedYear = useMemo<UnifiedPeriodEntry[]>(() => {
    const deletedIds = getDeletedIdsSet('transactions');
    const byId = new Map<string, UnifiedPeriodEntry>();

    // 1. Masukkan data ringkas (header-only) dari Supabase untuk tahun terpilih (mengisi bulan lama di luar jendela 90/180 hari)
    const remoteRows = remoteLiteByYear[selectedYear] || [];
    remoteRows.forEach((r) => {
      const id = String(r.id || '').trim();
      if (!id || deletedIds.has(id)) return;
      if (r.status === 'Draft') return;
      const ym = normalizeDateToYearMonth(r.date);
      if (!ym || ym.year !== selectedYear) return;

      const normalizedType = String(r.type || 'REGULER').trim().toUpperCase();
      const totalVal = Math.max(0, Number(r.total) || 0);
      const revenueBase =
        normalizedType === 'FAKTUR_PENJUALAN'
          ? Math.max(0, Number(r.dpp ?? r.subtotal ?? r.total) || 0)
          : totalVal;
      const hpp = Math.max(0, Math.round(Number(r.hppTotal) || 0));

      byId.set(id, {
        id,
        date: r.date,
        type: r.type || 'REGULER',
        kasir: String(r.kasir || '').trim(),
        status: r.status || 'Selesai',
        paymentMethod: r.paymentMethod || 'Tunai',
        total: totalVal,
        revenueBase,
        hpp,
        discount: Math.max(0, Number(r.discount) || 0),
        itemQty: 0,
        isLiteOnly: true
      });
    });

    // 2. Overlay dengan transaksi lokal lengkap (real-time POS, edit/batal, guarded HPP, dan qty item akurat)
    localValidTransactions.forEach((t) => {
      const ym = normalizeDateToYearMonth(t.date);
      if (!ym || ym.year !== selectedYear) return;

      const id = String(t.id).trim();
      const status = t.status || 'Selesai';

      const guarded = reconcileTransactionWithMedicineHppGuard(
        t,
        medicineById,
        medicineByName
      ).transaction;

      const items = Array.isArray(guarded.items) ? guarded.items : [];
      const guardedItemHppSum = items.reduce((sum, it) => {
        const cleanId = String(it.id || '').trim();
        const med =
          (cleanId ? medicineById.get(cleanId) : undefined) ||
          medicineByName.get(String(it.name || '').trim().toLowerCase());
        const unitHpp = resolveGuardedTransactionItemUnitHpp(it, med, it.unit);
        return sum + unitHpp * Math.max(0, Number(it.qty) || 0);
      }, 0);

      const hpp =
        Number(guarded.hppTotal) > 0
          ? Math.round(Number(guarded.hppTotal))
          : Math.round(guardedItemHppSum);

      const normalizedType = String(t.type || '').trim().toUpperCase();
      const totalVal = Math.max(0, Number(t.total) || 0);
      const revenueBase =
        normalizedType === 'FAKTUR_PENJUALAN'
          ? Math.max(0, Number(t.dpp ?? t.subtotal ?? t.total) || 0)
          : totalVal;

      const itemQty = items.reduce(
        (sum, it) => sum + Math.max(0, Number(it.qty) || 0),
        0
      );
      const itemDiscSum = items.reduce(
        (sum, it) => sum + Math.max(0, Number(it.discount) || 0),
        0
      );
      const trxDiscount = Math.max(0, Number(t.discount) || 0) + itemDiscSum;

      byId.set(id, {
        id,
        date: t.date,
        type: t.type || 'REGULER',
        kasir: String(t.kasir || '').trim(),
        status,
        paymentMethod: t.paymentMethod || 'Tunai',
        total: totalVal,
        revenueBase,
        hpp,
        discount: trxDiscount,
        itemQty,
        isLiteOnly: false
      });
    });

    return Array.from(byId.values());
  }, [remoteLiteByYear, selectedYear, localValidTransactions, medicineById, medicineByName]);

  // Opsi Filter Tahun (mencakup 3 tahun terakhir + seluruh tahun yang tercatat di lokal & cache)
  const yearOptions = useMemo(() => {
    const yearSet = new Set<number>([currentYear, currentYear - 1, currentYear - 2]);
    localValidTransactions.forEach((t) => {
      const ym = normalizeDateToYearMonth(t.date);
      if (ym) yearSet.add(ym.year);
    });
    Object.keys(remoteLiteByYear).forEach((k) => {
      const y = Number(k);
      if (y >= 2000 && y <= 2100) yearSet.add(y);
    });
    return Array.from(yearSet).sort((a, b) => b - a);
  }, [localValidTransactions, remoteLiteByYear, currentYear]);

  // Opsi Filter Kasir (dari Master Pegawai + transaksi lokal & ringkasan tahun terpilih)
  const kasirOptions = useMemo(() => {
    const map = new Map<string, { name: string; yearTrxCount: number }>();

    staffList.forEach((s) => {
      const clean = String(s?.name || '').trim();
      const key = clean.toLowerCase();
      if (clean && !map.has(key)) {
        map.set(key, { name: clean, yearTrxCount: 0 });
      }
    });

    localValidTransactions.forEach((t) => {
      const clean = String(t.kasir || '').trim();
      if (!clean || clean === '-') return;
      const key = clean.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { name: clean, yearTrxCount: 0 });
      }
    });

    mergedEntriesForSelectedYear.forEach((entry) => {
      const clean = String(entry.kasir || '').trim();
      if (!clean || clean === '-') return;
      const key = clean.toLowerCase();
      const isSelesai = entry.status === 'Selesai';
      const existing = map.get(key);
      if (existing) {
        if (isSelesai) existing.yearTrxCount += 1;
      } else {
        map.set(key, {
          name: clean,
          yearTrxCount: isSelesai ? 1 : 0
        });
      }
    });

    return Array.from(map.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'id-ID')
    );
  }, [staffList, localValidTransactions, mergedEntriesForSelectedYear]);

  // Agregasi 12 Bulan (Januari - Desember) sesuai Filter Tahun & Kasir
  const { monthlyRows, yearlyTotals, peakMonth, activeMonthCount } = useMemo(() => {
    const buckets: MonthlyPeriodRow[] = MONTH_NAMES_ID.map((monthName, idx) => ({
      monthIndex: idx,
      monthName,
      shortName: MONTH_SHORT_ID[idx],
      trxCount: 0,
      batalReturCount: 0,
      totalQty: 0,
      hasLiteOnlyRows: false,
      cashOmzet: 0,
      nonCashOmzet: 0,
      totalDiscount: 0,
      totalOmzet: 0,
      revenueBase: 0,
      totalHpp: 0,
      grossProfit: 0,
      marginPct: 0,
      avgPerTrx: 0,
      contributionPct: 0
    }));

    const targetKasirNorm =
      selectedKasir === 'ALL' ? '' : selectedKasir.trim().toLowerCase();

    mergedEntriesForSelectedYear.forEach((entry) => {
      const ym = normalizeDateToYearMonth(entry.date);
      if (!ym || ym.year !== selectedYear) return;

      if (targetKasirNorm) {
        const trxKasirNorm = String(entry.kasir || '').trim().toLowerCase();
        if (trxKasirNorm !== targetKasirNorm) return;
      }

      const bucket = buckets[ym.monthIndex];

      if (entry.status === 'Dibatalkan' || entry.status === 'Diretur') {
        bucket.batalReturCount += 1;
        return;
      }

      if (entry.status !== 'Selesai') return;

      bucket.trxCount += 1;
      bucket.totalQty += entry.itemQty;
      if (entry.isLiteOnly) bucket.hasLiteOnlyRows = true;
      bucket.totalDiscount += entry.discount;
      bucket.totalOmzet += entry.total;
      bucket.revenueBase += entry.revenueBase;
      bucket.totalHpp += entry.hpp;

      if (isCashPaymentMethod(entry.paymentMethod)) {
        bucket.cashOmzet += entry.total;
      } else {
        bucket.nonCashOmzet += entry.total;
      }
    });

    const totals = {
      trxCount: 0,
      batalReturCount: 0,
      totalQty: 0,
      hasLiteOnlyRows: false,
      cashOmzet: 0,
      nonCashOmzet: 0,
      totalDiscount: 0,
      totalOmzet: 0,
      revenueBase: 0,
      totalHpp: 0,
      grossProfit: 0,
      marginPct: 0,
      avgPerTrx: 0
    };

    buckets.forEach((b) => {
      b.grossProfit = Math.round(b.revenueBase - b.totalHpp);
      b.marginPct = b.revenueBase > 0 ? (b.grossProfit / b.revenueBase) * 100 : 0;
      b.avgPerTrx = b.trxCount > 0 ? Math.round(b.totalOmzet / b.trxCount) : 0;

      totals.trxCount += b.trxCount;
      totals.batalReturCount += b.batalReturCount;
      totals.totalQty += b.totalQty;
      if (b.hasLiteOnlyRows) totals.hasLiteOnlyRows = true;
      totals.cashOmzet += b.cashOmzet;
      totals.nonCashOmzet += b.nonCashOmzet;
      totals.totalDiscount += b.totalDiscount;
      totals.totalOmzet += b.totalOmzet;
      totals.revenueBase += b.revenueBase;
      totals.totalHpp += b.totalHpp;
    });

    totals.grossProfit = Math.round(totals.revenueBase - totals.totalHpp);
    totals.marginPct =
      totals.revenueBase > 0 ? (totals.grossProfit / totals.revenueBase) * 100 : 0;
    totals.avgPerTrx =
      totals.trxCount > 0 ? Math.round(totals.totalOmzet / totals.trxCount) : 0;

    let topRow: MonthlyPeriodRow | null = null;
    let activeMonths = 0;

    buckets.forEach((b) => {
      b.contributionPct =
        totals.totalOmzet > 0 ? (b.totalOmzet / totals.totalOmzet) * 100 : 0;
      if (b.trxCount > 0 || b.totalOmzet > 0) {
        activeMonths += 1;
        if (!topRow || b.totalOmzet > topRow.totalOmzet) {
          topRow = b;
        }
      }
    });

    return {
      monthlyRows: buckets,
      yearlyTotals: totals,
      peakMonth: topRow as MonthlyPeriodRow | null,
      activeMonthCount: activeMonths
    };
  }, [mergedEntriesForSelectedYear, selectedYear, selectedKasir]);

  const hasCustomFilter = selectedYear !== currentYear || selectedKasir !== 'ALL';

  const handleResetFilters = () => {
    setSelectedYear(currentYear);
    setSelectedKasir('ALL');
  };

  const handleExportCsv = () => {
    const headers = isSuperAdmin
      ? [
          'No',
          'Bulan',
          'Tahun',
          'Kasir',
          'Jumlah Transaksi Selesai',
          'Batal/Retur',
          'Total Qty Terjual',
          'Penjualan Tunai (Rp)',
          'Penjualan Non-Tunai/Tempo (Rp)',
          'Total Diskon (Rp)',
          'Total Omzet (Rp)',
          'Total HPP (Rp)',
          'Laba Kotor (Rp)',
          'Margin (%)',
          'Rata-rata / Transaksi (Rp)',
          'Kontribusi (%)'
        ]
      : [
          'No',
          'Bulan',
          'Tahun',
          'Kasir',
          'Jumlah Transaksi Selesai',
          'Batal/Retur',
          'Total Qty Terjual',
          'Penjualan Tunai (Rp)',
          'Penjualan Non-Tunai/Tempo (Rp)',
          'Total Diskon (Rp)',
          'Total Omzet (Rp)',
          'Rata-rata / Transaksi (Rp)',
          'Kontribusi (%)'
        ];

    const kasirLabel = selectedKasir === 'ALL' ? 'Semua Kasir' : selectedKasir;
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;

    const rows = monthlyRows.map((r) => {
      const base = [
        r.monthIndex + 1,
        r.monthName,
        selectedYear,
        kasirLabel,
        r.trxCount,
        r.batalReturCount,
        r.totalQty,
        Math.round(r.cashOmzet),
        Math.round(r.nonCashOmzet),
        Math.round(r.totalDiscount),
        Math.round(r.totalOmzet)
      ];
      if (isSuperAdmin) {
        return [
          ...base,
          Math.round(r.totalHpp),
          Math.round(r.grossProfit),
          r.marginPct.toFixed(2),
          Math.round(r.avgPerTrx),
          r.contributionPct.toFixed(2)
        ];
      }
      return [...base, Math.round(r.avgPerTrx), r.contributionPct.toFixed(2)];
    });

    const totalRow = isSuperAdmin
      ? [
          '',
          `TOTAL TAHUN ${selectedYear}`,
          selectedYear,
          kasirLabel,
          yearlyTotals.trxCount,
          yearlyTotals.batalReturCount,
          yearlyTotals.totalQty,
          Math.round(yearlyTotals.cashOmzet),
          Math.round(yearlyTotals.nonCashOmzet),
          Math.round(yearlyTotals.totalDiscount),
          Math.round(yearlyTotals.totalOmzet),
          Math.round(yearlyTotals.totalHpp),
          Math.round(yearlyTotals.grossProfit),
          yearlyTotals.marginPct.toFixed(2),
          Math.round(yearlyTotals.avgPerTrx),
          yearlyTotals.totalOmzet > 0 ? '100.00' : '0.00'
        ]
      : [
          '',
          `TOTAL TAHUN ${selectedYear}`,
          selectedYear,
          kasirLabel,
          yearlyTotals.trxCount,
          yearlyTotals.batalReturCount,
          yearlyTotals.totalQty,
          Math.round(yearlyTotals.cashOmzet),
          Math.round(yearlyTotals.nonCashOmzet),
          Math.round(yearlyTotals.totalDiscount),
          Math.round(yearlyTotals.totalOmzet),
          Math.round(yearlyTotals.avgPerTrx),
          yearlyTotals.totalOmzet > 0 ? '100.00' : '0.00'
        ];

    const csvContent =
      '\uFEFF' +
      [headers, ...rows, totalRow].map((line) => line.map(esc).join(',')).join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const kasirSlug =
      selectedKasir === 'ALL'
        ? 'Semua_Kasir'
        : selectedKasir.replace(/[^a-zA-Z0-9]+/g, '_');
    a.href = url;
    a.download = `Periode_Penjualan_${selectedYear}_${kasirSlug}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleClickInspectMonth = (row: MonthlyPeriodRow) => {
    if (!onInspectMonth) return;
    const monthStr = String(row.monthIndex + 1).padStart(2, '0');
    const lastDay = new Date(selectedYear, row.monthIndex + 1, 0).getDate();
    const startDate = `${selectedYear}-${monthStr}-01`;
    const endDate = `${selectedYear}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
    onInspectMonth({
      year: selectedYear,
      monthIndex: row.monthIndex,
      startDate,
      endDate,
      kasir: selectedKasir
    });
  };

  return (
    <div className="space-y-4">
      {/* Filter Bar: Tahun & Kasir + Sinkron Hemat Kuota + Export CSV */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          {/* Filter Tahun */}
          <div className="min-w-[155px]">
            <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
              <Calendar className="w-3.5 h-3.5 text-teal-600" />
              <span>Filter Tahun</span>
            </label>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:bg-white focus:ring-2 focus:ring-teal-500 cursor-pointer"
            >
              {yearOptions.map((yr) => (
                <option key={yr} value={yr}>
                  Tahun {yr} {yr === currentYear ? '(Berjalan)' : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Filter Kasir */}
          <div className="min-w-[220px] flex-1 sm:flex-initial">
            <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
              <User className="w-3.5 h-3.5 text-indigo-600" />
              <span>Filter Kasir / Petugas</span>
            </label>
            <select
              value={selectedKasir}
              onChange={(e) => setSelectedKasir(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:bg-white focus:ring-2 focus:ring-teal-500 cursor-pointer"
            >
              <option value="ALL">Semua Kasir ({kasirOptions.length} Petugas)</option>
              {kasirOptions.map((opt) => (
                <option key={opt.name} value={opt.name}>
                  {opt.name}
                  {opt.yearTrxCount > 0 ? ` (${opt.yearTrxCount} trx)` : ''}
                </option>
              ))}
            </select>
          </div>

          {hasCustomFilter && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2">
          {supabaseReady && (
            <button
              type="button"
              disabled={isLoadingYearCloud}
              onClick={() => loadYearlyLiteSummary(selectedYear, true)}
              className="px-3 py-2 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
              title="Muat ulang ringkasan penjualan tahun terpilih dari Supabase secara hemat kuota (tanpa detail item obat)"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-teal-600 ${
                  isLoadingYearCloud ? 'animate-spin' : ''
                }`}
              />
              <span>
                {isLoadingYearCloud
                  ? `Memuat ${selectedYear}...`
                  : `Muat ${selectedYear}`}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3.5 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {yearCloudError && (
        <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            Gagal memuat ringkasan tahun {selectedYear} dari Supabase ({yearCloudError}). Menampilkan data yang tersimpan lokal.
          </span>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              Total Omzet {selectedYear}
            </span>
            <DollarSign className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-lg font-black text-slate-900 font-mono mt-1">
            Rp {Math.round(yearlyTotals.totalOmzet).toLocaleString('id-ID')}
          </p>
          <p className="text-[10px] text-slate-500 mt-0.5">
            Rata-rata/bln aktif:{' '}
            <strong className="font-mono text-slate-700">
              Rp{' '}
              {Math.round(
                activeMonthCount > 0 ? yearlyTotals.totalOmzet / activeMonthCount : 0
              ).toLocaleString('id-ID')}
            </strong>
          </p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              Total Transaksi
            </span>
            <Receipt className="w-4 h-4 text-indigo-600" />
          </div>
          <p className="text-lg font-black text-slate-900 font-mono mt-1">
            {yearlyTotals.trxCount.toLocaleString('id-ID')} Trx
          </p>
          <p className="text-[10px] text-slate-500 mt-0.5">
            Avg{' '}
            <strong className="font-mono text-slate-700">
              Rp {Math.round(yearlyTotals.avgPerTrx).toLocaleString('id-ID')}
            </strong>
            {yearlyTotals.totalQty > 0 && (
              <> · {yearlyTotals.totalQty.toLocaleString('id-ID')} item</>
            )}
          </p>
        </div>

        {isSuperAdmin ? (
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Laba Kotor {selectedYear}
              </span>
              <TrendingUp className="w-4 h-4 text-teal-600" />
            </div>
            <p className="text-lg font-black text-teal-700 font-mono mt-1">
              Rp {Math.round(yearlyTotals.grossProfit).toLocaleString('id-ID')}
            </p>
            <p className="text-[10px] text-slate-500 mt-0.5">
              Margin{' '}
              <strong className="font-mono text-teal-700">
                {yearlyTotals.marginPct.toFixed(1)}%
              </strong>{' '}
              · HPP Rp {Math.round(yearlyTotals.totalHpp).toLocaleString('id-ID')}
            </p>
          </div>
        ) : (
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Tunai vs Non-Tunai
              </span>
              <TrendingUp className="w-4 h-4 text-teal-600" />
            </div>
            <p className="text-lg font-black text-teal-700 font-mono mt-1">
              Rp {Math.round(yearlyTotals.cashOmzet).toLocaleString('id-ID')}
            </p>
            <p className="text-[10px] text-slate-500 mt-0.5">
              Non-Tunai/Tempo:{' '}
              <strong className="font-mono text-slate-700">
                Rp {Math.round(yearlyTotals.nonCashOmzet).toLocaleString('id-ID')}
              </strong>
            </p>
          </div>
        )}

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              Bulan Tertinggi
            </span>
            <Award className="w-4 h-4 text-amber-500" />
          </div>
          <p className="text-lg font-black text-slate-900 mt-1 truncate">
            {peakMonth ? peakMonth.monthName : '-'}
          </p>
          <p className="text-[10px] text-slate-500 mt-0.5 font-mono">
            {peakMonth
              ? `Rp ${Math.round(peakMonth.totalOmzet).toLocaleString('id-ID')} (${peakMonth.trxCount} trx)`
              : `Belum ada penjualan di ${selectedYear}`}
          </p>
        </div>
      </div>

      {/* Grafik Tren Penjualan Bulanan (Jan - Des) */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center">
              <BarChart3 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">
                Grafik Penjualan Bulanan (Januari – Desember {selectedYear})
              </h3>
              <p className="text-[11px] text-slate-500">
                {selectedKasir === 'ALL'
                  ? 'Gabungan seluruh kasir & faktur penjualan selesai'
                  : `Khusus kasir / petugas: ${selectedKasir}`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 text-[10px] font-bold text-slate-500">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-teal-600 inline-block" />
              Omzet Bulanan
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-indigo-600 inline-block" />
              Bulan Tertinggi
            </span>
          </div>
        </div>

        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={monthlyRows}
              margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis
                dataKey="shortName"
                tick={{ fontSize: 11, fill: '#475569', fontWeight: 700 }}
                axisLine={{ stroke: '#cbd5e1' }}
                tickLine={false}
              />
              <YAxis
                tickFormatter={formatCompactRupiahAxis}
                tick={{ fontSize: 10, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
                width={52}
              />
              <Tooltip
                cursor={{ fill: '#f1f5f9' }}
                contentStyle={{
                  borderRadius: '12px',
                  border: '1px solid #e2e8f0',
                  boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.1)',
                  fontSize: '12px'
                }}
                labelFormatter={(label, payload) => {
                  const row = payload?.[0]?.payload as MonthlyPeriodRow | undefined;
                  return row
                    ? `${row.monthName} ${selectedYear} (${row.trxCount} transaksi)`
                    : String(label);
                }}
                formatter={(value: unknown) => [
                  `Rp ${Math.round(Number(value) || 0).toLocaleString('id-ID')}`,
                  'Total Omzet'
                ]}
              />
              <Bar dataKey="totalOmzet" radius={[6, 6, 0, 0]} maxBarSize={42}>
                {monthlyRows.map((entry) => {
                  const isPeak =
                    peakMonth !== null &&
                    entry.monthIndex === peakMonth.monthIndex &&
                    entry.totalOmzet > 0;
                  return (
                    <Cell
                      key={entry.monthIndex}
                      fill={
                        isPeak
                          ? '#4f46e5'
                          : entry.totalOmzet > 0
                          ? '#0d9488'
                          : '#e2e8f0'
                      }
                    />
                  );
                })}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Tabel Rekap Penjualan Per Bulan (Januari - Desember) */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarRange className="w-4 h-4 text-teal-600" />
            <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">
              Tabel Periode Penjualan Bulanan — Tahun {selectedYear}
            </h3>
          </div>
          <span className="text-[11px] font-semibold text-slate-500">
            {activeMonthCount} dari 12 bulan memiliki transaksi selesai
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-600 font-bold uppercase text-[10px] tracking-wider">
                <th className="px-3 py-3 w-10 text-center">No</th>
                <th className="px-3 py-3 min-w-[140px]">Bulan</th>
                <th className="px-3 py-3 text-center whitespace-nowrap">Jml Transaksi</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">Qty Item</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">Tunai (Rp)</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">Non-Tunai (Rp)</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">Diskon (Rp)</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">Total Omzet (Rp)</th>
                {isSuperAdmin && (
                  <>
                    <th className="px-3 py-3 text-right whitespace-nowrap">Total HPP (Rp)</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">Laba Kotor (Rp)</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">Margin</th>
                  </>
                )}
                <th className="px-3 py-3 min-w-[115px] text-right whitespace-nowrap">
                  Kontribusi
                </th>
                {onInspectMonth && (
                  <th className="px-3 py-3 text-center whitespace-nowrap">Rincian</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {monthlyRows.map((row) => {
                const isPeak =
                  peakMonth !== null &&
                  row.monthIndex === peakMonth.monthIndex &&
                  row.totalOmzet > 0;
                const isCurrentMonth =
                  selectedYear === currentYear && row.monthIndex === currentMonth;
                const hasData = row.trxCount > 0 || row.totalOmzet > 0;

                return (
                  <tr
                    key={row.monthIndex}
                    className={`transition-colors ${
                      isPeak
                        ? 'bg-indigo-50/40 hover:bg-indigo-50/70'
                        : isCurrentMonth
                        ? 'bg-teal-50/30 hover:bg-teal-50/60'
                        : 'hover:bg-slate-50/80'
                    }`}
                  >
                    <td className="px-3 py-2.5 text-center font-mono text-slate-500 font-bold">
                      {row.monthIndex + 1}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <strong
                          className={`text-xs ${
                            hasData ? 'text-slate-900' : 'text-slate-400 font-semibold'
                          }`}
                        >
                          {row.monthName}
                        </strong>
                        {isCurrentMonth && (
                          <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 border border-teal-200 text-[9px] font-extrabold">
                            Bulan Ini
                          </span>
                        )}
                        {isPeak && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 border border-indigo-200 text-[9px] font-extrabold">
                            Tertinggi
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono">
                      <span
                        className={`font-bold ${
                          row.trxCount > 0 ? 'text-slate-800' : 'text-slate-400'
                        }`}
                      >
                        {row.trxCount.toLocaleString('id-ID')}
                      </span>
                      {row.batalReturCount > 0 && (
                        <div className="text-[9px] text-rose-500 font-sans">
                          ({row.batalReturCount} batal/retur)
                        </div>
                      )}
                    </td>
                    <td
                      className="px-3 py-2.5 text-right font-mono text-slate-600"
                      title={
                        row.hasLiteOnlyRows && row.totalQty === 0
                          ? 'Mode Hemat Kuota: rincian qty item tidak ditarik untuk arsip lama agar hemat bandwidth Supabase'
                          : undefined
                      }
                    >
                      {row.totalQty > 0
                        ? row.totalQty.toLocaleString('id-ID')
                        : row.hasLiteOnlyRows && hasData
                        ? '—'
                        : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-700">
                      {row.cashOmzet > 0
                        ? `Rp ${Math.round(row.cashOmzet).toLocaleString('id-ID')}`
                        : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-700">
                      {row.nonCashOmzet > 0
                        ? `Rp ${Math.round(row.nonCashOmzet).toLocaleString('id-ID')}`
                        : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-amber-700">
                      {row.totalDiscount > 0
                        ? `Rp ${Math.round(row.totalDiscount).toLocaleString('id-ID')}`
                        : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono">
                      <strong
                        className={
                          row.totalOmzet > 0 ? 'text-emerald-700' : 'text-slate-400 font-normal'
                        }
                      >
                        Rp {Math.round(row.totalOmzet).toLocaleString('id-ID')}
                      </strong>
                    </td>
                    {isSuperAdmin && (
                      <>
                        <td className="px-3 py-2.5 text-right font-mono text-slate-600">
                          {row.totalHpp > 0
                            ? `Rp ${Math.round(row.totalHpp).toLocaleString('id-ID')}`
                            : '-'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold">
                          {hasData ? (
                            <span
                              className={
                                row.grossProfit >= 0 ? 'text-teal-700' : 'text-rose-600'
                              }
                            >
                              Rp {Math.round(row.grossProfit).toLocaleString('id-ID')}
                            </span>
                          ) : (
                            <span className="text-slate-400 font-normal">-</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono">
                          {hasData ? (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                row.marginPct >= 20
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : row.marginPct >= 10
                                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                  : 'bg-rose-50 text-rose-700 border border-rose-200'
                              }`}
                            >
                              {row.marginPct.toFixed(1)}%
                            </span>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                      </>
                    )}
                    <td className="px-3 py-2.5 text-right">
                      <div className="flex flex-col items-end gap-1">
                        <span className="font-mono font-bold text-[11px] text-slate-700">
                          {row.contributionPct.toFixed(1)}%
                        </span>
                        <div className="w-20 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              isPeak ? 'bg-indigo-600' : 'bg-teal-500'
                            }`}
                            style={{
                              width: `${Math.min(100, Math.max(0, row.contributionPct))}%`
                            }}
                          />
                        </div>
                      </div>
                    </td>
                    {onInspectMonth && (
                      <td className="px-3 py-2.5 text-center">
                        <button
                          type="button"
                          disabled={!hasData}
                          onClick={() => handleClickInspectMonth(row)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-indigo-600 text-slate-700 hover:text-white disabled:opacity-35 disabled:hover:bg-slate-100 disabled:hover:text-slate-700 disabled:cursor-not-allowed transition cursor-pointer"
                          title={
                            hasData
                              ? `Buka Riwayat Penjualan bulan ${row.monthName} ${selectedYear}`
                              : 'Tidak ada transaksi pada bulan ini'
                          }
                        >
                          <span>Riwayat</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-900 text-white font-extrabold text-xs">
                <td className="px-3 py-3 text-center font-mono">Σ</td>
                <td className="px-3 py-3 uppercase tracking-wide">
                  TOTAL TAHUN {selectedYear}
                </td>
                <td className="px-3 py-3 text-center font-mono">
                  {yearlyTotals.trxCount.toLocaleString('id-ID')}
                </td>
                <td className="px-3 py-3 text-right font-mono">
                  {yearlyTotals.totalQty > 0
                    ? yearlyTotals.totalQty.toLocaleString('id-ID')
                    : yearlyTotals.hasLiteOnlyRows
                    ? '—'
                    : '0'}
                </td>
                <td className="px-3 py-3 text-right font-mono">
                  Rp {Math.round(yearlyTotals.cashOmzet).toLocaleString('id-ID')}
                </td>
                <td className="px-3 py-3 text-right font-mono">
                  Rp {Math.round(yearlyTotals.nonCashOmzet).toLocaleString('id-ID')}
                </td>
                <td className="px-3 py-3 text-right font-mono text-amber-300">
                  Rp {Math.round(yearlyTotals.totalDiscount).toLocaleString('id-ID')}
                </td>
                <td className="px-3 py-3 text-right font-mono text-emerald-300">
                  Rp {Math.round(yearlyTotals.totalOmzet).toLocaleString('id-ID')}
                </td>
                {isSuperAdmin && (
                  <>
                    <td className="px-3 py-3 text-right font-mono text-slate-300">
                      Rp {Math.round(yearlyTotals.totalHpp).toLocaleString('id-ID')}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-teal-300">
                      Rp {Math.round(yearlyTotals.grossProfit).toLocaleString('id-ID')}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-teal-200">
                      {yearlyTotals.marginPct.toFixed(1)}%
                    </td>
                  </>
                )}
                <td className="px-3 py-3 text-right font-mono">
                  {yearlyTotals.totalOmzet > 0 ? '100.0%' : '0.0%'}
                </td>
                {onInspectMonth && <td className="px-3 py-3" />}
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
};
