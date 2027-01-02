import React, { useState } from 'react';
import {
  TrendingUp,
  TrendingDown,
  Minus,
  FileCheck2,
  AlertTriangle,
  Receipt,
  Stethoscope,
  Volume2,
  Globe,
  ArrowRight,
  ShieldCheck,
  Building2,
  Activity,
  AlertCircle,
  Clock,
  RotateCcw,
  ExternalLink,
  BookOpen,
  CheckCircle2,
  BarChart3,
  Award
} from 'lucide-react';
import {
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Cell,
  Legend
} from 'recharts';
import {
  Transaction,
  Medicine,
  PatientQueue,
  EPrescription,
  Branch,
  ProductDisposalRecord,
  StockMutation
} from '../types';
import { useFacilityProfiles } from '../utils/facilityProfileHelper';
import { MedicineCategorySymbol } from './MedicineCategorySymbol';
import {
  createDisposedBatchMatcher,
  parseExpiryDateForMonitor
} from '../utils/disposalLossHelper';
import { isOpeningReceivableTransaction } from '../utils/supabaseClient';
import { getDeletedIdsSet } from '../utils/deletionRegistry';
import { useIsOwnerAdmin } from '../utils/roleAccess';
import {
  reconcileTransactionsWithMedicinesHppGuard,
  isBigUnitForMedicine,
  resolveGuardedTransactionItemUnitHpp
} from '../utils/hppConversionGuard';

interface DashboardViewProps {
  transactions: Transaction[];
  medicines: Medicine[];
  queue: PatientQueue[];
  prescriptions: EPrescription[];
  currentBranch: Branch;
  disposalRecords?: ProductDisposalRecord[];
  stockMutations?: StockMutation[];
  onNavigateTab: (tab: string) => void;
}

const REV_CHART_MARGIN = { top: 10, right: 16, left: 8, bottom: 8 };
const DRP_CHART_MARGIN = { top: 20, right: 30, left: 0, bottom: 25 };
const REV_X_AXIS_TICK = { fill: '#475569', fontSize: 11, fontWeight: 600 };
const REV_X_AXIS_LINE = { stroke: '#cbd5e1' };
const REV_Y_AXIS_TICK = { fill: '#64748b', fontSize: 11 };
const DRP_X_AXIS_TICK = { fill: '#475569', fontSize: 11, fontWeight: 700 };
const DRP_Y_AXIS_TICK = { fill: '#64748b', fontSize: 11 };
const REV_LEGEND_WRAPPER_STYLE = { fontSize: '12px', paddingTop: '10px', fontWeight: 600 };
const REV_BAR_RADIUS: [number, number, number, number] = [5, 5, 0, 0];
const DRP_BAR_RADIUS: [number, number, number, number] = [8, 8, 0, 0];
const REV_ACTIVE_DOT = { r: 5 };

const formatCompactRupiah = (val: number): string => {
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) return `Rp ${(val / 1_000_000_000).toFixed(1).replace('.', ',')}M`;
  if (abs >= 1_000_000) return `Rp ${(val / 1_000_000).toFixed(1).replace('.', ',')}jt`;
  if (abs >= 1_000) return `Rp ${Math.round(val / 1_000)}rb`;
  return `Rp ${val}`;
};

const CustomRevenueTooltip = React.memo(({ active, payload }: any) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  return (
    <div className="bg-slate-900 text-white p-3.5 rounded-xl shadow-xl border border-slate-700 text-xs min-w-[230px] space-y-2">
      <div className="flex items-center justify-between gap-3 border-b border-slate-700/80 pb-1.5">
        <span className="font-bold text-slate-100">{row.fullDateLabel}</span>
        <span className="font-mono tabular-nums text-[10px] text-slate-400">
          {row.trxCount} transaksi
        </span>
      </div>
      <div className="space-y-1.5 font-mono tabular-nums text-[11px]">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 font-sans text-slate-300">
            <span className="w-2.5 h-2.5 rounded-xs bg-green-500 shrink-0" />
            Penjualan Reguler
          </span>
          <strong className="text-green-400">Rp {row.reguler.toLocaleString('id-ID')}</strong>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 font-sans text-slate-300">
            <span className="w-2.5 h-2.5 rounded-xs bg-red-500 shrink-0" />
            Penjualan Klinik
          </span>
          <strong className="text-red-400">Rp {row.klinik.toLocaleString('id-ID')}</strong>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 font-sans text-slate-300">
            <span className="w-2.5 h-2.5 rounded-xs bg-blue-500 shrink-0" />
            Faktur Penjualan Mitra
          </span>
          <strong className="text-blue-400">Rp {row.mitra.toLocaleString('id-ID')}</strong>
        </div>
      </div>
      <div className="pt-1.5 border-t border-slate-700/80 flex items-center justify-between font-mono tabular-nums">
        <span className="font-sans font-bold text-slate-200">Total Pendapatan</span>
        <strong className="text-white text-xs">Rp {row.total.toLocaleString('id-ID')}</strong>
      </div>
    </div>
  );
});

const CustomDrpTooltip = React.memo(({ active, payload }: any) => {
  if (active && payload && payload.length) {
    const data = payload[0].payload;
    return (
      <div className="bg-slate-900 text-white p-3.5 rounded-xl shadow-xl border border-slate-700 text-xs max-w-xs space-y-1.5 animate-in fade-in">
        <div className="flex justify-between items-center gap-2">
          <span className="font-extrabold text-sm text-amber-300">{data.name}</span>
          <span
            className={`px-2 py-0.5 rounded text-[10px] font-black uppercase text-white ${
              data.severity === 'Kritis' ? 'bg-rose-600' : 'bg-amber-500'
            }`}
          >
            {data.severity}
          </span>
        </div>
        <div className="text-slate-300">
          Frekuensi Terdeteksi: <strong className="text-white font-mono">{data.count} Kasus</strong> bulan ini
        </div>
        <p className="text-[11px] text-slate-300 leading-tight">
          <strong>Mekanisme:</strong> {data.mechanism}
        </p>
        <div className="pt-1 border-t border-slate-800 text-[10px] text-sky-300 font-mono flex items-center gap-1">
          <BookOpen className="w-3 h-3 text-sky-400 shrink-0" />
          <span>Ref: {data.reference}</span>
        </div>
      </div>
    );
  }
  return null;
});

const REV_TOOLTIP_CONTENT = <CustomRevenueTooltip />;
const DRP_TOOLTIP_CONTENT = <CustomDrpTooltip />;

export const DashboardView: React.FC<DashboardViewProps> = ({
  transactions,
  medicines,
  queue,
  prescriptions,
  currentBranch,
  disposalRecords = [],
  stockMutations = [],
  onNavigateTab
}) => {
  const { pharmacyProfile } = useFacilityProfiles();
  const isOwnerAdmin = useIsOwnerAdmin();
  const [edFilter, setEdFilter] = useState<'all' | 'critical' | 'expired'>('all');
  const [omzetPeriodFilter, setOmzetPeriodFilter] = useState<'harian' | 'mingguan' | 'bulanan'>('harian');
  const [revenueRangeDays, setRevenueRangeDays] = useState<7 | 14 | 30>(14);
  const [revenueChartMode, setRevenueChartMode] = useState<'bar' | 'area'>('bar');
  const [bestSellerPeriod, setBestSellerPeriod] = useState<'today' | '7d' | '30d' | 'month' | 'all'>('all');
  const [bestSellerSortBy, setBestSellerSortBy] = useState<'qty' | 'revenue'>('qty');

  const toLocalYMD = (d: Date): string => {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const normalizeDateToYMD = (rawDate?: string): string => {
    if (!rawDate) return '';
    const trimmed = rawDate.trim();
    const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    const dmyMatch = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
    if (dmyMatch) {
      return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
    }
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) {
      return toLocalYMD(parsed);
    }
    return trimmed.split(' ')[0].split('T')[0];
  };

  const salesOnlyTransactions = React.useMemo(() => {
    const deletedTrxIds = getDeletedIdsSet('transactions');
    const active = transactions.filter(
      (t) =>
        t?.id &&
        !deletedTrxIds.has(String(t.id).trim()) &&
        !isOpeningReceivableTransaction(t) &&
        t.status !== 'Draft' &&
        t.status !== 'Dibatalkan' &&
        t.status !== 'Diretur'
    );
    return reconcileTransactionsWithMedicinesHppGuard(active, medicines).reconciledList;
  }, [transactions, medicines]);

  const filteredOmzetSummary = React.useMemo(() => {
    const now = new Date();
    const todayYMD = toLocalYMD(now);
    const yesterdayDate = new Date(now);
    yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const yesterdayYMD = toLocalYMD(yesterdayDate);

    const weekStartDate = new Date(now);
    weekStartDate.setDate(weekStartDate.getDate() - 6);
    const weekStartYMD = toLocalYMD(weekStartDate);
    const prevWeekEndDate = new Date(now);
    prevWeekEndDate.setDate(prevWeekEndDate.getDate() - 7);
    const prevWeekEndYMD = toLocalYMD(prevWeekEndDate);
    const prevWeekStartDate = new Date(now);
    prevWeekStartDate.setDate(prevWeekStartDate.getDate() - 13);
    const prevWeekStartYMD = toLocalYMD(prevWeekStartDate);

    const monthStartYMD = toLocalYMD(new Date(now.getFullYear(), now.getMonth(), 1));
    const prevMonthStartYMD = toLocalYMD(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    const prevMonthEndYMD = toLocalYMD(new Date(now.getFullYear(), now.getMonth(), 0));

    let revenue = 0;
    let profit = 0;
    let receiptCount = 0;
    let previousRevenue = 0;

    salesOnlyTransactions.forEach((t) => {
      const trxYMD = normalizeDateToYMD(t.date);
      if (!trxYMD) return;
      const trxTotal = Number(t.total) || 0;

      if (omzetPeriodFilter === 'harian') {
        if (trxYMD === todayYMD) {
          revenue += trxTotal;
          profit += Number(t.profit) || 0;
          receiptCount += 1;
        } else if (trxYMD === yesterdayYMD) {
          previousRevenue += trxTotal;
        }
        return;
      }

      if (omzetPeriodFilter === 'mingguan') {
        if (trxYMD >= weekStartYMD && trxYMD <= todayYMD) {
          revenue += trxTotal;
          profit += Number(t.profit) || 0;
          receiptCount += 1;
        } else if (trxYMD >= prevWeekStartYMD && trxYMD <= prevWeekEndYMD) {
          previousRevenue += trxTotal;
        }
        return;
      }

      if (trxYMD >= monthStartYMD && trxYMD <= todayYMD) {
        revenue += trxTotal;
        profit += Number(t.profit) || 0;
        receiptCount += 1;
      } else if (trxYMD >= prevMonthStartYMD && trxYMD <= prevMonthEndYMD) {
        previousRevenue += trxTotal;
      }
    });

    const profitMarginPct = revenue > 0 ? (profit / revenue) * 100 : 0;
    const deltaAmount = revenue - previousRevenue;
    const deltaPercent =
      previousRevenue > 0
        ? (deltaAmount / previousRevenue) * 100
        : revenue > 0
        ? 100
        : 0;
    const deltaDirection: 'up' | 'down' | 'flat' =
      deltaAmount > 0 ? 'up' : deltaAmount < 0 ? 'down' : 'flat';

    const periodLabel =
      omzetPeriodFilter === 'harian'
        ? 'Hari Ini'
        : omzetPeriodFilter === 'mingguan'
        ? '7 Hari Terakhir'
        : 'Bulan Ini';

    const comparisonLabel =
      omzetPeriodFilter === 'harian'
        ? 'vs kemarin'
        : omzetPeriodFilter === 'mingguan'
        ? 'vs minggu lalu'
        : 'vs bulan lalu';

    return {
      revenue,
      previousRevenue,
      deltaAmount,
      deltaPercent,
      deltaDirection,
      profit,
      profitMarginPct,
      receiptCount,
      periodLabel,
      comparisonLabel
    };
  }, [salesOnlyTransactions, omzetPeriodFilter]);

  const lowStockCount = medicines.filter((m) => m.stock <= m.minStock).length;
  const pendingRx = prescriptions.filter((p) => p.status === 'Pending Skrining').length;
  const totalAssetHpp = medicines.reduce((acc, m) => acc + m.stock * m.hpp, 0);

  // =========================================================================
  // MODUL: DAFTAR OBAT TERLARIS (DARI TRANSAKSI AKTIF, E-RESEP & RACIKAN)
  // =========================================================================
  const bestSellingMedicines = React.useMemo(() => {
    const now = new Date();
    const todayYMD = toLocalYMD(now);
    const sevenDaysDate = new Date(now);
    sevenDaysDate.setDate(sevenDaysDate.getDate() - 6);
    const sevenDaysYMD = toLocalYMD(sevenDaysDate);
    const thirtyDaysDate = new Date(now);
    thirtyDaysDate.setDate(thirtyDaysDate.getDate() - 29);
    const thirtyDaysYMD = toLocalYMD(thirtyDaysDate);
    const monthStartYMD = toLocalYMD(new Date(now.getFullYear(), now.getMonth(), 1));

    const medById = new Map<string, Medicine>();
    const medByName = new Map<string, Medicine>();
    medicines.forEach((m) => {
      if (m?.id) medById.set(String(m.id).trim(), m);
      const normName = String(m?.name || '').trim().toLowerCase();
      if (normName && !medByName.has(normName)) medByName.set(normName, m);
    });

    interface BestSellerAcc {
      key: string;
      med?: Medicine;
      name: string;
      barcode: string;
      category: string;
      unitLabel: string;
      qtySoldSmall: number;
      totalRevenue: number;
      totalHpp: number;
      trxIds: Set<string>;
    }

    const accMap = new Map<string, BestSellerAcc>();

    const isServiceOrFeeItem = (id: string, name: string): boolean => {
      const upperId = id.toUpperCase();
      if (
        upperId.startsWith('JASA-') ||
        upperId.startsWith('LAB-FEE-') ||
        upperId.startsWith('ADMIN-FEE')
      ) {
        return true;
      }
      return /^(biaya|jasa|tarif)\s+(dokter|konsultasi|tindakan|admin|penunjang|perawat|apoteker|lab|visit)/i.test(
        name.trim()
      );
    };

    const addMedicineStat = (params: {
      trxId: string;
      rawId: string;
      rawName: string;
      rawQty: number;
      rawUnit?: string;
      revenue: number;
      lineHpp: number;
      med?: Medicine;
    }) => {
      const { trxId, rawId, rawName, rawQty, rawUnit, revenue, lineHpp, med } = params;
      if (rawQty <= 0) return;

      const resolvedMed =
        med ||
        (rawId ? medById.get(rawId) : undefined) ||
        medByName.get(rawName.trim().toLowerCase());

      const ratio = Math.max(1, Number(resolvedMed?.rasioKonversi) || 1);
      const isBig = isBigUnitForMedicine(resolvedMed, rawUnit);
      const qtySmall = isBig ? rawQty * ratio : rawQty;
      const unitLabel =
        String(resolvedMed?.satuanKecil || resolvedMed?.unit || rawUnit || 'Pcs').trim() || 'Pcs';

      const displayName = resolvedMed?.name || rawName;
      const key = resolvedMed?.id
        ? `MED::${resolvedMed.id}`
        : rawId
        ? `ID::${rawId}`
        : `NAME::${displayName.trim().toLowerCase()}`;

      let existing = accMap.get(key);
      if (!existing) {
        existing = {
          key,
          med: resolvedMed,
          name: displayName,
          barcode: resolvedMed?.barcode || '-',
          category: resolvedMed?.category || 'Obat & Alkes',
          unitLabel,
          qtySoldSmall: 0,
          totalRevenue: 0,
          totalHpp: 0,
          trxIds: new Set<string>()
        };
        accMap.set(key, existing);
      }

      existing.qtySoldSmall += qtySmall;
      existing.totalRevenue += revenue;
      existing.totalHpp += lineHpp;
      existing.trxIds.add(trxId);
    };

    salesOnlyTransactions.forEach((trx) => {
      if (bestSellerPeriod !== 'all') {
        const trxYMD = normalizeDateToYMD(trx.date);
        if (!trxYMD) return;
        if (bestSellerPeriod === 'today' && trxYMD !== todayYMD) return;
        if (bestSellerPeriod === '7d' && (trxYMD < sevenDaysYMD || trxYMD > todayYMD)) return;
        if (bestSellerPeriod === '30d' && (trxYMD < thirtyDaysYMD || trxYMD > todayYMD)) return;
        if (bestSellerPeriod === 'month' && (trxYMD < monthStartYMD || trxYMD > todayYMD)) return;
      }

      const items = Array.isArray(trx.items) ? trx.items : [];
      if (items.length === 0) return;

      const trxType = String(trx.type || 'REGULER').trim().toUpperCase();
      const rawItemsSubtotalSum = items.reduce((sum, it) => {
        const sub = Number(it.subtotal);
        if (Number.isFinite(sub) && sub >= 0) return sum + sub;
        return (
          sum +
          Math.max(
            0,
            (Number(it.price) || 0) * (Number(it.qty) || 0) +
              (Number(it.tuslah) || 0) +
              (Number(it.embalase) || 0) -
              (Number(it.discount) || 0)
          )
        );
      }, 0);

      const headerDiscount = Math.max(0, Number(trx.discount) || 0);
      const effectiveGlobalDiscount =
        trxType === 'FAKTUR_PENJUALAN'
          ? Math.max(0, rawItemsSubtotalSum - (Number(trx.dpp ?? trx.subtotal) || 0))
          : headerDiscount;

      items.forEach((it) => {
        const qty = Number(it.qty) || 0;
        if (qty <= 0) return;

        const cleanId = String(it.id || '').trim();
        const rawName = String(it.name || 'Item Tanpa Nama').trim();
        if (isServiceOrFeeItem(cleanId, rawName)) return;

        const rawItemSub = Number.isFinite(Number(it.subtotal))
          ? Math.max(0, Number(it.subtotal))
          : Math.max(
              0,
              (Number(it.price) || 0) * qty + (Number(it.tuslah) || 0) + (Number(it.embalase) || 0) - (Number(it.discount) || 0)
            );
        const allocatedDisc =
          effectiveGlobalDiscount > 0 && rawItemsSubtotalSum > 0
            ? (rawItemSub / rawItemsSubtotalSum) *
              Math.min(effectiveGlobalDiscount, rawItemsSubtotalSum)
            : 0;
        const netItemValue = Math.max(0, rawItemSub - allocatedDisc);

        const packedList =
          (it.isEresepSummary || cleanId.toUpperCase().startsWith('ERESEP-')) &&
          Array.isArray(it.prescriptionConsumedProducts) &&
          it.prescriptionConsumedProducts.length > 0
            ? it.prescriptionConsumedProducts
            : it.isRacikan &&
              Array.isArray(it.racikanConsumedProducts) &&
              it.racikanConsumedProducts.length > 0
            ? it.racikanConsumedProducts
            : null;

        if (packedList) {
          const entries = packedList
            .map((pc) => {
              const pId = String(pc.medicineId || '').trim();
              const pName = String(pc.medicineName || 'Obat').trim();
              const pMed =
                (pId ? medById.get(pId) : undefined) || medByName.get(pName.toLowerCase());
              const pUnit =
                String(pc.unit || pMed?.satuanKecil || pMed?.unit || 'Pcs').trim() || 'Pcs';
              const pQty = Math.max(0, Number(pc.qty) || 0) * qty;
              const pPrice = Math.max(
                0,
                Math.round(
                  Number(pc.unitPrice) || Number(pMed?.sellPriceKlinik) || Number(pMed?.sellPrice) || 0
                )
              );
              const weight = pPrice * pQty;
              const pUnitHpp = pMed
                ? resolveGuardedTransactionItemUnitHpp(
                    {
                      id: pMed.id,
                      name: pName,
                      qty: pQty,
                      unit: pUnit,
                      tuslah: 0,
                      price: pPrice,
                      discount: 0,
                      subtotal: weight,
                      hpp: Number(pc.hpp) || 0
                    },
                    pMed,
                    pUnit
                  )
                : Math.max(0, Number(pc.hpp) || 0);
              return { pId, pName, pUnit, pQty, weight, pUnitHpp, pMed };
            })
            .filter((e) => e.pQty > 0);

          if (entries.length > 0) {
            const totalWeight = entries.reduce((sum, e) => sum + e.weight, 0);
            const equalVal = netItemValue / entries.length;
            entries.forEach((e) => {
              const allocVal = totalWeight > 0 ? (netItemValue * e.weight) / totalWeight : equalVal;
              addMedicineStat({
                trxId: trx.id,
                rawId: e.pId,
                rawName: e.pName,
                rawQty: e.pQty,
                rawUnit: e.pUnit,
                revenue: allocVal,
                lineHpp: Math.max(0, e.pUnitHpp) * e.pQty,
                med: e.pMed
              });
            });
          }
          return;
        }

        if (
          cleanId.toUpperCase().startsWith('RACIKAN-') ||
          cleanId.toUpperCase().startsWith('ERESEP-')
        ) {
          return;
        }

        const med =
          (cleanId ? medById.get(cleanId) : undefined) || medByName.get(rawName.toLowerCase());
        const unitHpp = resolveGuardedTransactionItemUnitHpp(it, med, it.unit);
        addMedicineStat({
          trxId: trx.id,
          rawId: cleanId,
          rawName,
          rawQty: qty,
          rawUnit: it.unit,
          revenue: netItemValue,
          lineHpp: Math.max(0, unitHpp) * qty,
          med
        });
      });
    });

    const allRows = Array.from(accMap.values()).map((acc) => {
      const totalRevenue = Math.round(acc.totalRevenue);
      const totalHpp = Math.round(acc.totalHpp);
      const grossProfit = totalRevenue - totalHpp;
      const marginPct = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0;
      return {
        key: acc.key,
        med: acc.med,
        name: acc.name,
        barcode: acc.barcode,
        category: acc.category,
        unitLabel: acc.unitLabel,
        qtySoldSmall: Number(acc.qtySoldSmall.toFixed(2)),
        txCount: acc.trxIds.size,
        totalRevenue,
        totalHpp,
        grossProfit,
        marginPct,
        currentStock: acc.med ? Number(acc.med.stock) || 0 : null,
        minStock: acc.med ? Number(acc.med.minStock) || 0 : 0
      };
    });

    allRows.sort((a, b) => {
      if (bestSellerSortBy === 'revenue') {
        return b.totalRevenue - a.totalRevenue || b.qtySoldSmall - a.qtySoldSmall;
      }
      return b.qtySoldSmall - a.qtySoldSmall || b.totalRevenue - a.totalRevenue;
    });

    const totalQtyAll = allRows.reduce((s, r) => s + r.qtySoldSmall, 0);
    const totalRevenueAll = allRows.reduce((s, r) => s + r.totalRevenue, 0);

    return {
      topItems: allRows.slice(0, 10),
      totalUniqueCount: allRows.length,
      totalQtyAll,
      totalRevenueAll
    };
  }, [salesOnlyTransactions, medicines, bestSellerPeriod, bestSellerSortBy]);

  // =========================================================================
  // MODUL 0: PERBANDINGAN PENDAPATAN HARIAN (REGULER vs KLINIK vs MITRA)
  // =========================================================================
  const dailyRevenueComparison = React.useMemo(() => {
    const todayDate = new Date();
    const buckets: Array<{
      dateKey: string;
      label: string;
      fullDateLabel: string;
      reguler: number;
      klinik: number;
      mitra: number;
      total: number;
      trxCount: number;
    }> = [];
    const bucketMap = new Map<string, (typeof buckets)[number]>();

    for (let i = revenueRangeDays - 1; i >= 0; i--) {
      const d = new Date(todayDate);
      d.setDate(d.getDate() - i);
      const dateKey = toLocalYMD(d);
      const bucket = {
        dateKey,
        label: d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' }),
        fullDateLabel: d.toLocaleDateString('id-ID', {
          weekday: 'short',
          day: '2-digit',
          month: 'short',
          year: 'numeric'
        }),
        reguler: 0,
        klinik: 0,
        mitra: 0,
        total: 0,
        trxCount: 0
      };
      buckets.push(bucket);
      bucketMap.set(dateKey, bucket);
    }

    let sumReguler = 0;
    let sumKlinik = 0;
    let sumMitra = 0;
    let countReguler = 0;
    let countKlinik = 0;
    let countMitra = 0;

    const deletedTrxIds = getDeletedIdsSet('transactions');
    transactions.forEach((t) => {
      if (
        !t?.id ||
        deletedTrxIds.has(String(t.id).trim()) ||
        isOpeningReceivableTransaction(t) ||
        t.status === 'Draft' ||
        t.status === 'Dibatalkan' ||
        t.status === 'Diretur'
      ) {
        return;
      }
      const dateKey = normalizeDateToYMD(t.date);
      const target = bucketMap.get(dateKey);
      if (!target) return;

      const amount = Number(t.total) || 0;
      const trxType = (t.type || 'REGULER').toUpperCase();

      if (trxType === 'KLINIK') {
        target.klinik += amount;
        sumKlinik += amount;
        countKlinik += 1;
      } else if (trxType === 'FAKTUR_PENJUALAN' || trxType === 'MITRA') {
        target.mitra += amount;
        sumMitra += amount;
        countMitra += 1;
      } else {
        target.reguler += amount;
        sumReguler += amount;
        countReguler += 1;
      }
      target.total += amount;
      target.trxCount += 1;
    });

    const periodTotal = sumReguler + sumKlinik + sumMitra;
    return {
      series: buckets,
      sumReguler,
      sumKlinik,
      sumMitra,
      countReguler,
      countKlinik,
      countMitra,
      periodTotal
    };
  }, [transactions, revenueRangeDays]);

  // =========================================================================
  // MODUL 1: NOTIFIKASI OTOMATIS OBAT KEDALUWARSA (< 3 BULAN / 90 HARI)
  // Per-batch monitoring: otomatis menyembunyikan batch dengan stok <= 0 atau batch yang sudah dimusnahkan.
  // =========================================================================
  const disposedBatchMatcher = React.useMemo(
    () =>
      createDisposedBatchMatcher({
        disposalHistory: disposalRecords,
        stockMutations
      }),
    [disposalRecords, stockMutations]
  );

  const nearExpMedicines = React.useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const rows: Array<
      Medicine & {
        rowKey: string;
        daysLeft: number;
        valueLossHpp: number;
        isExpired: boolean;
        isCritical: boolean;
        isWarning: boolean;
      }
    > = [];

    medicines.forEach((m) => {
      const hpp = Number(m.hpp) || 0;
      const medStockNum = Math.max(0, Number(m.stock) || 0);
      const validBatches = Array.isArray(m.batches)
        ? m.batches.filter((b) => parseExpiryDateForMonitor(b.expDate) !== null)
        : [];

      if (validBatches.length > 0) {
        const sumValidBatchStock = validBatches.reduce(
          (sum, b) => sum + Math.max(0, Number(b.stock) || 0),
          0
        );
        validBatches.forEach((b, idx) => {
          const parsed = parseExpiryDateForMonitor(b.expDate);
          if (!parsed) return;
          let batchStock = Math.max(0, Number(b.stock) || 0);
          if (validBatches.length === 1 && batchStock !== medStockNum) {
            batchStock = medStockNum;
          } else if (sumValidBatchStock === 0 && medStockNum > 0 && idx === 0) {
            batchStock = medStockNum;
          }
          // Sembunyikan batch dengan stok 0 / habis
          if (batchStock <= 0) return;

          const resolvedBatchNo = (b.batchNo || m.batchNo || '-').trim() || '-';
          // Sembunyikan batch yang sudah diproses pemusnahan
          if (
            disposedBatchMatcher({
              medicineId: m.id,
              batchId: b.id,
              batchNo: resolvedBatchNo,
              expDateIso: parsed.iso,
              stock: batchStock
            })
          ) {
            return;
          }

          const daysLeft = Math.round((parsed.date.getTime() - todayStart) / 86400000);
          if (daysLeft > 90) return;

          rows.push({
            ...m,
            rowKey: `${m.id}::${b.id || idx}::${parsed.iso}`,
            batchNo: resolvedBatchNo,
            expDate: b.expDate,
            stock: batchStock,
            daysLeft,
            valueLossHpp: batchStock * hpp,
            isExpired: daysLeft <= 0,
            isCritical: daysLeft > 0 && daysLeft <= 30,
            isWarning: daysLeft > 30 && daysLeft <= 90
          });
        });
        return;
      }

      // Fallback single-batch / top-level expDate
      if (medStockNum <= 0) return;
      const parsedTop = parseExpiryDateForMonitor(m.expDate);
      if (!parsedTop) return;

      const resolvedTopBatchNo = (m.batchNo || '-').trim() || '-';
      if (
        disposedBatchMatcher({
          medicineId: m.id,
          batchNo: resolvedTopBatchNo,
          expDateIso: parsedTop.iso,
          stock: medStockNum
        })
      ) {
        return;
      }

      const daysLeft = Math.round((parsedTop.date.getTime() - todayStart) / 86400000);
      if (daysLeft > 90) return;

      rows.push({
        ...m,
        rowKey: `${m.id}::main::${parsedTop.iso}`,
        batchNo: resolvedTopBatchNo,
        expDate: m.expDate,
        stock: medStockNum,
        daysLeft,
        valueLossHpp: medStockNum * hpp,
        isExpired: daysLeft <= 0,
        isCritical: daysLeft > 0 && daysLeft <= 30,
        isWarning: daysLeft > 30 && daysLeft <= 90
      });
    });

    return rows.sort((a, b) => a.daysLeft - b.daysLeft || a.name.localeCompare(b.name));
  }, [medicines, disposedBatchMatcher]);

  const totalLossHpp = nearExpMedicines.reduce((acc, m) => acc + m.valueLossHpp, 0);
  const expiredCount = nearExpMedicines.filter((m) => m.daysLeft <= 0).length;
  const criticalCount = nearExpMedicines.filter((m) => m.daysLeft > 0 && m.daysLeft <= 30).length;
  const warningCount = nearExpMedicines.filter((m) => m.daysLeft > 30 && m.daysLeft <= 90).length;

  const filteredExpMedicines = nearExpMedicines.filter((m) => {
    if (edFilter === 'expired') return m.daysLeft <= 0;
    if (edFilter === 'critical') return m.daysLeft > 0 && m.daysLeft <= 30;
    return true;
  });

  // =========================================================================
  // MODUL 2: TREN INTERAKSI OBAT & DRP BERDASARKAN DATA REAL PRESCRIPTIONS
  // =========================================================================
  const { drpTrendData, lolosCount, totalDrpThisMonth } = React.useMemo(() => {
    let adminErrorCount = 0;
    let farmasetikErrorCount = 0;
    let ddiCount = 0;
    let kontraindikasiCount = 0;
    let duplikasiCount = 0;
    let gantiRxCount = 0;
    let ditolakCount = 0;
    let lolos = 0;

    prescriptions.forEach((p) => {
      const checks = p.screeningChecks;
      const notes = (p.screeningNotes || '').toLowerCase();
      const status = (p.status || '').toLowerCase();

      // Administrative check errors (when any admin check is false)
      if (checks?.admin) {
        if (!checks.admin.namaDokter || !checks.admin.sip || !checks.admin.tglResep || !checks.admin.paraf) {
          adminErrorCount++;
        }
      }

      // Pharmaceutical check errors (when any pharmaceutical check is false)
      if (checks?.farmasetik) {
        if (!checks.farmasetik.bentukSediaan || !checks.farmasetik.dosis || !checks.farmasetik.stabilitas || !checks.farmasetik.kompatibilitas) {
          farmasetikErrorCount++;
        }
      }

      if (notes.includes('interaksi') || notes.includes('ddi') || notes.includes('severity') || notes.includes('major') || notes.includes('moderate')) {
        ddiCount++;
      }
      if (notes.includes('kontraindikasi') || notes.includes('contraindicated')) {
        kontraindikasiCount++;
      }
      if (notes.includes('duplikasi') || notes.includes('duplication')) {
        duplikasiCount++;
      }
      if (status.includes('ganti rx') || status.includes('konfirmasi')) {
        gantiRxCount++;
      }
      if (status.includes('ditolak') || status.includes('ada drps')) {
        ditolakCount++;
      }
      if (status.includes('lolos') || status.includes('diterima') || status.includes('selesai')) {
        lolos++;
      }
    });

    const data = [
      {
        name: 'Penilaian Administrasi (Tidak Lengkap)',
        shortName: 'Admin Kurang',
        count: adminErrorCount,
        severity: 'Sedang',
        color: '#f59e0b',
        mechanism: 'Ketidaklengkapan komponen administratif resep (Nama dokter, SIP, tanggal, atau paraf).',
        recommendation: 'Konfirmasi kepada dokter peresep untuk melengkapi informasi administratif resep.',
        reference: 'Permenkes No. 73 Tahun 2016',
        referenceUrl: 'https://pionas.pom.go.id/'
      },
      {
        name: 'Penilaian Farmasetik (Tidak Sesuai)',
        shortName: 'Farmasetik Kurang',
        count: farmasetikErrorCount,
        severity: 'Sedang',
        color: '#f97316',
        mechanism: 'Ketidaksesuaian bentuk sediaan, kekuatan, stabilitas, atau kompatibilitas obat.',
        recommendation: 'Lakukan penyesuaian sediaan atau konsultasi farmasetik.',
        reference: 'Standar Pelayanan Kefarmasian di Apotek',
        referenceUrl: 'https://pionas.pom.go.id/'
      },
      {
        name: 'Interaksi Obat (DDI)',
        shortName: 'Interaksi DDI',
        count: ddiCount,
        severity: 'Major',
        color: '#eab308',
        mechanism: 'Potensi interaksi farmakokinetik atau farmakodinamik antar obat dalam resep.',
        recommendation: 'Lakukan penyesuaian dosis, pemantauan klinis, atau penggantian obat.',
        reference: 'BNF 86 & Database interaksi_obat Supabase',
        referenceUrl: 'https://pionas.pom.go.id/'
      },
      {
        name: 'Kontraindikasi',
        shortName: 'Kontraindikasi',
        count: kontraindikasiCount,
        severity: 'Kritis',
        color: '#dc2626',
        mechanism: 'Kombinasi atau indikasi obat yang dikontraindikasikan dengan kondisi pasien.',
        recommendation: 'Hentikan segera dan ganti dengan terapi alternatif yang aman.',
        reference: 'Lexicomp & Pedoman Klinis Kemenkes',
        referenceUrl: 'https://pionas.pom.go.id/'
      },
      {
        name: 'Duplikasi Terapi',
        shortName: 'Duplikasi Terapi',
        count: duplikasiCount,
        severity: 'Sedang',
        color: '#38bdf8',
        mechanism: 'Pemberian dua atau lebih obat dengan kelas farmakologis yang sama.',
        recommendation: 'Hentikan duplikasi dan berikan monoterapi.',
        reference: 'BPOM PIONAS',
        referenceUrl: 'https://pionas.pom.go.id/'
      },
      {
        name: 'Ganti Rx (Konfirmasi Dokter)',
        shortName: 'Ganti Rx',
        count: gantiRxCount,
        severity: 'Sedang',
        color: '#6366f1',
        mechanism: 'Perlu konfirmasi ulang ke dokter peresep terkait dosis, aturan pakai, atau DRP.',
        recommendation: 'Hubungi dokter peresep untuk klarifikasi dan revisi resep.',
        reference: 'Standar Pelayanan Kefarmasian',
        referenceUrl: 'https://pionas.pom.go.id/'
      },
      {
        name: 'Ditolak (Ada DRPs)',
        shortName: 'Ditolak DRPs',
        count: ditolakCount,
        severity: 'Kritis',
        color: '#e11d48',
        mechanism: 'Resep ditolak karena DRPs berat atau ketidakpatuhan standar keselamatan pasien.',
        recommendation: 'Tolak resep dan berikan lembar konseling farmasis.',
        reference: 'Permenkes No. 73 Tahun 2016',
        referenceUrl: 'https://pionas.pom.go.id/'
      }
    ];

    const total = data.reduce((acc, item) => acc + item.count, 0);
    return { drpTrendData: data, lolosCount: lolos, totalDrpThisMonth: total };
  }, [prescriptions]);

  return (
    <div className="space-y-6">
      {/* Welcome Banner + Sidebar Atas Modul Pelayanan & Navigasi Cepat */}
      <div className="bg-gradient-to-r from-slate-900 via-sky-950 to-slate-900 text-white p-5 sm:p-6 rounded-3xl border border-slate-800 shadow-md space-y-4">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
              <span className="text-xs font-mono font-bold text-sky-400 uppercase tracking-widest">
                Sistem Terpadu Aktif
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white mt-1">
              Dashboard Manajemen {pharmacyProfile.name?.trim() || 'Apotek & Klinik Latisha Farma'}
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Lokasi Aktif: <strong className="text-white">{currentBranch.name}</strong> · Sinkronisasi Real-Time Multi-Cabang Berjalan Normal
            </p>
          </div>
        </div>

        {/* Modul Pelayanan & Navigasi Cepat sejajar dengan tombol Kasir POS Farmasi */}
        <div className="pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Modul Pelayanan & Navigasi Cepat">
            <button
              type="button"
              onClick={() => onNavigateTab('rme-pemeriksaan')}
              title="Ruang Periksa Dokter — Input SOAP, ICD-10 & e-resep otomatis"
              className="px-3 py-2 bg-white/10 hover:bg-sky-500/25 text-white border border-white/15 hover:border-sky-400/50 rounded-xl text-[11px] font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Stethoscope className="w-3.5 h-3.5 text-sky-300 shrink-0" />
              <span>Ruang Dokter</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab('pos-resep')}
              title="Antrean E-Resep & Skrining — Skrining klinis & teruskan ke kasir POS"
              className="px-3 py-2 bg-white/10 hover:bg-amber-500/25 text-white border border-white/15 hover:border-amber-400/50 rounded-xl text-[11px] font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileCheck2 className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span>Antrean E-Resep</span>
              {pendingRx > 0 && (
                <span className="px-1.5 py-0.5 bg-amber-400 text-slate-950 font-mono font-black text-[10px] rounded-full leading-none tabular-nums">
                  {pendingRx}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab('fo-online')}
              title="Pendaftaran Online — Verifikasi booking pasien mandiri"
              className="px-3 py-2 bg-white/10 hover:bg-indigo-500/25 text-white border border-white/15 hover:border-indigo-400/50 rounded-xl text-[11px] font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Globe className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
              <span>Pendaftaran Online</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab('inv-defecta')}
              title={`Defecta & Re-Order — ${lowStockCount} obat di bawah buffer min`}
              className="px-3 py-2 bg-white/10 hover:bg-orange-500/25 text-white border border-white/15 hover:border-orange-400/50 rounded-xl text-[11px] font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-orange-300 shrink-0" />
              <span>Defecta</span>
              {lowStockCount > 0 && (
                <span className="px-1.5 py-0.5 bg-orange-400 text-slate-950 font-mono font-black text-[10px] rounded-full leading-none tabular-nums">
                  {lowStockCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab('keuangan-labarugi')}
              title="Laba Rugi Otomatis — Laporan keuangan terintegrasi HPP"
              className="px-3 py-2 bg-white/10 hover:bg-emerald-500/25 text-white border border-white/15 hover:border-emerald-400/50 rounded-xl text-[11px] font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <TrendingUp className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
              <span>Laba Rugi</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab('sys-cabang')}
              title="Multi-Cabang & Transfer — Matriks stok & sync cabang"
              className="px-3 py-2 bg-white/10 hover:bg-cyan-500/25 text-white border border-white/15 hover:border-cyan-400/50 rounded-xl text-[11px] font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Building2 className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              <span>Multi-Cabang</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateTab('fo-antrean')}
              className="px-3.5 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs font-bold transition shadow-sm flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Volume2 className="w-4 h-4 shrink-0" />
              <span>Layar Antrean Suara</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('pos-kasir')}
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition shadow-sm flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Receipt className="w-4 h-4 shrink-0" />
              <span>Kasir POS Farmasi</span>
            </button>
          </div>
        </div>
      </div>

      {/* Top KPI Metrics (Estimasi Laba Kotor & Valuasi Stok HPP hanya untuk APJ / Owner) */}
      <div
        className={`grid grid-cols-1 sm:grid-cols-2 ${
          isOwnerAdmin ? 'lg:grid-cols-4' : 'lg:grid-cols-2'
        } gap-4 text-xs`}
      >
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">
              Total Omzet Penjualan
            </span>
            <select
              aria-label="Filter periode total omzet penjualan"
              value={omzetPeriodFilter}
              onChange={(e) =>
                setOmzetPeriodFilter(e.target.value as 'harian' | 'mingguan' | 'bulanan')
              }
              className="text-[11px] font-bold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg px-2 py-1 outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500 cursor-pointer transition"
            >
              <option value="harian">Harian</option>
              <option value="mingguan">Mingguan</option>
              <option value="bulanan">Bulanan</option>
            </select>
          </div>
          <div className="font-mono tabular-nums font-black text-2xl text-slate-900 mt-1">
            Rp {filteredOmzetSummary.revenue.toLocaleString('id-ID')}
          </div>
          <div
            className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-mono tabular-nums"
            title={`Omzet periode sebelumnya (${filteredOmzetSummary.comparisonLabel.replace(/^vs\s+/i, '')}): Rp ${Math.round(filteredOmzetSummary.previousRevenue).toLocaleString('id-ID')}`}
          >
            {filteredOmzetSummary.deltaDirection === 'up' ? (
              <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                <TrendingUp className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Naik +
                  {Math.abs(filteredOmzetSummary.deltaPercent).toLocaleString('id-ID', {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1
                  })}
                  % (+Rp {Math.round(Math.abs(filteredOmzetSummary.deltaAmount)).toLocaleString('id-ID')})
                </span>
              </span>
            ) : filteredOmzetSummary.deltaDirection === 'down' ? (
              <span className="inline-flex items-center gap-1 font-bold text-rose-700">
                <TrendingDown className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Turun -
                  {Math.abs(filteredOmzetSummary.deltaPercent).toLocaleString('id-ID', {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1
                  })}
                  % (-Rp {Math.round(Math.abs(filteredOmzetSummary.deltaAmount)).toLocaleString('id-ID')})
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-semibold text-slate-500">
                <Minus className="w-3.5 h-3.5 shrink-0" />
                <span>Tetap 0,0% (Rp 0)</span>
              </span>
            )}
            <span className="text-[10px] font-sans font-medium text-slate-400">
              {filteredOmzetSummary.comparisonLabel}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 mt-1.5 pt-1.5 border-t border-slate-100">
            <span className="text-[11px] text-emerald-600 font-bold">
              ✓ {filteredOmzetSummary.receiptCount} Struk Terbayar
            </span>
            <span className="text-[10px] text-slate-400 font-semibold">
              {filteredOmzetSummary.periodLabel}
            </span>
          </div>
        </div>

        {isOwnerAdmin && (
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
              Estimasi Laba Kotor (Profit)
            </span>
            <div className="flex items-baseline gap-2 flex-wrap mt-1">
              <span
                className={`font-mono font-black text-2xl ${
                  filteredOmzetSummary.profit < 0 ? 'text-rose-600' : 'text-emerald-600'
                }`}
              >
                Rp {filteredOmzetSummary.profit.toLocaleString('id-ID')}
              </span>
              <span
                className={`font-mono text-xs font-bold ${
                  filteredOmzetSummary.profit < 0 ? 'text-rose-600' : 'text-emerald-700'
                }`}
                title="Persentase Margin Laba Kotor terhadap Total Omzet pada periode terpilih"
              >
                ({filteredOmzetSummary.profitMarginPct.toLocaleString('id-ID', {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1
                })}%)
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 mt-1">
              <span className="text-[11px] text-slate-500 font-medium">
                Margin Penjualan Farmasi
              </span>
              <span className="text-[10px] text-slate-400 font-semibold">
                {filteredOmzetSummary.periodLabel}
              </span>
            </div>
          </div>
        )}

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
          <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
            Pasien Antrean Hari Ini
          </span>
          <div className="font-mono font-black text-2xl text-sky-800 mt-1">
            {queue.length} Pasien
          </div>
          <span className="text-[11px] text-sky-600 font-bold mt-1 block">
            {queue.filter((q) => q.status === 'Menunggu').length} Menunggu Diperiksa
          </span>
        </div>

        {isOwnerAdmin && (
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
              Valuasi Stok Inventaris (HPP)
            </span>
            <div className="font-mono font-black text-2xl text-slate-900 mt-1">
              Rp {totalAssetHpp.toLocaleString('id-ID')}
            </div>
            <span className="text-[11px] text-slate-500 font-medium mt-1 block">
              {medicines.length} Produk Master Obat
            </span>
          </div>
        )}
      </div>

      {/* ========================================================================= */}
      {/* GRAFIK PERBANDINGAN PENDAPATAN HARIAN (REGULER, KLINIK, FAKTUR MITRA)    */}
      {/* Khusus Dashboard APJ / Owner                                             */}
      {/* ========================================================================= */}
      {isOwnerAdmin && (
      <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-slate-700 shrink-0" />
              <h3 className="font-bold text-base text-slate-900 tracking-tight">
                Perbandingan Pendapatan Harian per Kanal Penjualan
              </h3>
            </div>
            <p className="text-xs text-slate-500">
              Pemantauan omzet harian transaksi selesai antara Penjualan Reguler, Penjualan Klinik, dan Faktur Penjualan Mitra ({revenueRangeDays} hari terakhir).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200">
              {([7, 14, 30] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setRevenueRangeDays(days)}
                  className={`px-3 py-1.5 text-xs font-bold rounded-lg transition whitespace-nowrap shrink-0 cursor-pointer ${
                    revenueRangeDays === days
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {days} Hari
                </button>
              ))}
            </div>

            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setRevenueChartMode('bar')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition whitespace-nowrap shrink-0 cursor-pointer ${
                  revenueChartMode === 'bar'
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Grafik Batang
              </button>
              <button
                type="button"
                onClick={() => setRevenueChartMode('area')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition whitespace-nowrap shrink-0 cursor-pointer ${
                  revenueChartMode === 'area'
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tren Area
              </button>
            </div>
          </div>
        </div>

        {/* Ringkasan Akumulasi Periode */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pb-4 border-b border-slate-100 text-xs">
          <div className="space-y-1">
            <span className="text-slate-500 font-semibold block">
              Total Pendapatan ({revenueRangeDays} Hari)
            </span>
            <div className="font-mono tabular-nums font-black text-lg text-slate-900">
              Rp {dailyRevenueComparison.periodTotal.toLocaleString('id-ID')}
            </div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
              {dailyRevenueComparison.countReguler +
                dailyRevenueComparison.countKlinik +
                dailyRevenueComparison.countMitra}{' '}
              transaksi aktif
            </div>
          </div>

          <div className="space-y-1">
            <span className="text-slate-600 font-semibold flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-green-600 shrink-0" />
              Penjualan Reguler
            </span>
            <div className="font-mono tabular-nums font-black text-lg text-green-700">
              Rp {dailyRevenueComparison.sumReguler.toLocaleString('id-ID')}
            </div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
              {dailyRevenueComparison.countReguler} trx ·{' '}
              {dailyRevenueComparison.periodTotal > 0
                ? `${Math.round((dailyRevenueComparison.sumReguler / dailyRevenueComparison.periodTotal) * 100)}%`
                : '0%'}{' '}
              porsi omzet
            </div>
          </div>

          <div className="space-y-1">
            <span className="text-slate-600 font-semibold flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-red-600 shrink-0" />
              Penjualan Klinik
            </span>
            <div className="font-mono tabular-nums font-black text-lg text-red-700">
              Rp {dailyRevenueComparison.sumKlinik.toLocaleString('id-ID')}
            </div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
              {dailyRevenueComparison.countKlinik} trx ·{' '}
              {dailyRevenueComparison.periodTotal > 0
                ? `${Math.round((dailyRevenueComparison.sumKlinik / dailyRevenueComparison.periodTotal) * 100)}%`
                : '0%'}{' '}
              porsi omzet
            </div>
          </div>

          <div className="space-y-1">
            <span className="text-slate-600 font-semibold flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-blue-600 shrink-0" />
              Faktur Penjualan Mitra
            </span>
            <div className="font-mono tabular-nums font-black text-lg text-blue-700">
              Rp {dailyRevenueComparison.sumMitra.toLocaleString('id-ID')}
            </div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
              {dailyRevenueComparison.countMitra} trx ·{' '}
              {dailyRevenueComparison.periodTotal > 0
                ? `${Math.round((dailyRevenueComparison.sumMitra / dailyRevenueComparison.periodTotal) * 100)}%`
                : '0%'}{' '}
              porsi omzet
            </div>
          </div>
        </div>

        {/* Chart Area */}
        {dailyRevenueComparison.periodTotal === 0 ? (
          <div className="py-12 px-6 text-center bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
            <p className="font-bold text-slate-800 text-sm">
              Belum ada transaksi pendapatan dalam {revenueRangeDays} hari terakhir
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Grafik perbandingan harian otomatis terisi saat ada transaksi kasir Reguler, Klinik, maupun Faktur Penjualan Mitra yang berstatus selesai.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => onNavigateTab('pos-kasir')}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition cursor-pointer"
              >
                Buka Kasir POS
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('pos-riwayat')}
                className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                Buat Faktur Penjualan Mitra
              </button>
            </div>
          </div>
        ) : (
          <div className="h-[320px] w-full pt-1">
            <ResponsiveContainer width="100%" height={320} minWidth={0} debounce={80}>
              {revenueChartMode === 'bar' ? (
                <BarChart
                  data={dailyRevenueComparison.series}
                  margin={REV_CHART_MARGIN}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis
                    dataKey="label"
                    tick={REV_X_AXIS_TICK}
                    tickLine={false}
                    axisLine={REV_X_AXIS_LINE}
                    minTickGap={revenueRangeDays === 30 ? 14 : 4}
                  />
                  <YAxis
                    tick={REV_Y_AXIS_TICK}
                    tickLine={false}
                    axisLine={false}
                    width={68}
                    tickFormatter={formatCompactRupiah}
                  />
                  <Tooltip content={REV_TOOLTIP_CONTENT} isAnimationActive={false} />
                  <Legend
                    wrapperStyle={REV_LEGEND_WRAPPER_STYLE}
                    iconType="square"
                  />
                  <Bar
                    dataKey="reguler"
                    name="Penjualan Reguler"
                    fill="#16a34a"
                    radius={REV_BAR_RADIUS}
                    maxBarSize={24}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="klinik"
                    name="Penjualan Klinik"
                    fill="#dc2626"
                    radius={REV_BAR_RADIUS}
                    maxBarSize={24}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="mitra"
                    name="Faktur Penjualan Mitra"
                    fill="#2563eb"
                    radius={REV_BAR_RADIUS}
                    maxBarSize={24}
                    isAnimationActive={false}
                  />
                </BarChart>
              ) : (
                <AreaChart
                  data={dailyRevenueComparison.series}
                  margin={REV_CHART_MARGIN}
                >
                  <defs>
                    <linearGradient id="revRegulerGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#16a34a" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#16a34a" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="revKlinikGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#dc2626" stopOpacity={0.26} />
                      <stop offset="95%" stopColor="#dc2626" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="revMitraGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563eb" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#2563eb" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis
                    dataKey="label"
                    tick={REV_X_AXIS_TICK}
                    tickLine={false}
                    axisLine={REV_X_AXIS_LINE}
                    minTickGap={revenueRangeDays === 30 ? 14 : 4}
                  />
                  <YAxis
                    tick={REV_Y_AXIS_TICK}
                    tickLine={false}
                    axisLine={false}
                    width={68}
                    tickFormatter={formatCompactRupiah}
                  />
                  <Tooltip content={REV_TOOLTIP_CONTENT} isAnimationActive={false} />
                  <Legend
                    wrapperStyle={REV_LEGEND_WRAPPER_STYLE}
                    iconType="square"
                  />
                  <Area
                    type="monotone"
                    dataKey="reguler"
                    name="Penjualan Reguler"
                    stroke="#16a34a"
                    strokeWidth={2.2}
                    fill="url(#revRegulerGrad)"
                    activeDot={REV_ACTIVE_DOT}
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="klinik"
                    name="Penjualan Klinik"
                    stroke="#dc2626"
                    strokeWidth={2.2}
                    fill="url(#revKlinikGrad)"
                    activeDot={REV_ACTIVE_DOT}
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="mitra"
                    name="Faktur Penjualan Mitra"
                    stroke="#2563eb"
                    strokeWidth={2.2}
                    fill="url(#revMitraGrad)"
                    activeDot={REV_ACTIVE_DOT}
                    isAnimationActive={false}
                  />
                </AreaChart>
              )}
            </ResponsiveContainer>
          </div>
        )}

        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            Tidak termasuk transaksi berstatus dibatalkan atau diretur.
          </span>
          <button
            type="button"
            onClick={() => onNavigateTab('keuangan-labarugi')}
            className="text-slate-800 hover:text-sky-700 font-bold inline-flex items-center gap-1 cursor-pointer transition"
          >
            <span>Lihat Analisis Laba Rugi Lengkap</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      )}

      {/* ========================================================================= */}
      {/* FITUR 1: MODUL NOTIFIKASI OTOMATIS OBAT KEDALUWARSA (< 3 BULAN)         */}
      {/* ========================================================================= */}
      <div className="bg-white rounded-3xl border border-rose-200 shadow-sm overflow-hidden space-y-4">
        {/* Banner Alert Header */}
        <div className="p-6 bg-gradient-to-r from-rose-900 via-rose-950 to-slate-900 text-white flex flex-wrap justify-between items-center gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="p-1.5 bg-rose-500 text-white rounded-lg shadow-sm">
                <AlertTriangle className="w-4 h-4 animate-bounce" />
              </span>
              <span className="text-[11px] font-mono font-black text-rose-300 uppercase tracking-widest">
                Pusat Mitigasi Kerugian Inventaris
              </span>
            </div>
            <h3 className="text-lg font-black tracking-tight text-white">
              Peringatan Otomatis Obat Masa Kedaluwarsa (ED &lt; 3 Bulan)
            </h3>
            <p className="text-xs text-rose-200/90 max-w-2xl">
              Deteksi dini obat yang mendekati atau telah melampaui tanggal kedaluwarsa untuk segera diproses retur ke PBF atau diprioritaskan penjualannya menggunakan prinsip FEFO (First-Expired, First-Out).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="bg-white/10 backdrop-blur-md px-4 py-2 rounded-2xl border border-white/20 text-right">
              <span className="text-[10px] uppercase font-bold text-rose-200 block">
                Total Nilai Terancam Rugi (HPP)
              </span>
              <span className="font-mono font-black text-lg text-amber-300">
                Rp {totalLossHpp.toLocaleString('id-ID')}
              </span>
            </div>

            <button
              onClick={() => onNavigateTab('inv-retur')}
              className="px-4 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-black rounded-xl text-xs flex items-center gap-2 shadow-md transition cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Buat Retur ke PBF</span>
            </button>
          </div>
        </div>

        {/* Filter Status & KPI Mini Badges */}
        <div className="px-6 flex flex-wrap justify-between items-center gap-3 text-xs border-b border-slate-200 pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setEdFilter('all')}
              className={`px-3 py-1.5 rounded-xl font-bold transition cursor-pointer flex items-center gap-1.5 ${
                edFilter === 'all'
                  ? 'bg-rose-700 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <span>Semua Terancam ED (&lt; 90 Hari)</span>
              <span className="px-1.5 py-0.2 bg-white/20 rounded-full font-mono text-[10px]">
                {nearExpMedicines.length}
              </span>
            </button>

            <button
              onClick={() => setEdFilter('critical')}
              className={`px-3 py-1.5 rounded-xl font-bold transition cursor-pointer flex items-center gap-1.5 ${
                edFilter === 'critical'
                  ? 'bg-rose-600 text-white shadow-xs'
                  : 'bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Mendesak (&lt; 30 Hari)</span>
              <span className="px-1.5 py-0.2 bg-rose-600 text-white rounded-full font-mono text-[10px]">
                {criticalCount}
              </span>
            </button>

            <button
              onClick={() => setEdFilter('expired')}
              className={`px-3 py-1.5 rounded-xl font-bold transition cursor-pointer flex items-center gap-1.5 ${
                edFilter === 'expired'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <AlertCircle className="w-3.5 h-3.5 text-rose-500" />
              <span>Sudah Lewat (Expired)</span>
              <span className="px-1.5 py-0.2 bg-slate-800 text-white rounded-full font-mono text-[10px]">
                {expiredCount}
              </span>
            </button>
          </div>

          <div className="text-slate-500 text-[11px] flex items-center gap-2">
            <span>Rincian: <strong>{expiredCount}</strong> expired · <strong>{criticalCount}</strong> &lt; 30 hari · <strong>{warningCount}</strong> 31-90 hari</span>
          </div>
        </div>

        {/* Tabel Interaktif Daftar Obat ED */}
        <div className="px-6 pb-6">
          {filteredExpMedicines.length === 0 ? (
            <div className="p-8 text-center bg-slate-50 rounded-2xl border border-slate-200 text-slate-400 space-y-2">
              <CheckCircle2 className="w-10 h-10 mx-auto text-emerald-500 opacity-60" />
              <p className="font-bold text-slate-700 text-xs">
                Tidak ada stok obat yang terancam kedaluwarsa pada kategori filter ini.
              </p>
              <p className="text-[11px] text-slate-500">
                Seluruh batch obat saat ini berada di atas batas aman 3 bulan (90 hari).
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200 shadow-2xs">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 text-slate-700 uppercase font-black text-[10px] tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="p-3">Nama Produk Obat</th>
                    <th className="p-3">Kategori & Bentuk</th>
                    <th className="p-3">Batch & Rak</th>
                    <th className="p-3 text-center">Tgl Kedaluwarsa</th>
                    <th className="p-3 text-center">Sisa Hari</th>
                    <th className="p-3 text-right">Sisa Stok Fisik</th>
                    <th className="p-3 text-right">Estimasi Nilai HPP</th>
                    <th className="p-3 text-center">Status & Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredExpMedicines.map((m) => {
                    const isExp = m.daysLeft <= 0;
                    const isCrit = m.daysLeft > 0 && m.daysLeft <= 30;

                    return (
                      <tr
                        key={m.rowKey}
                        className={`hover:bg-slate-50/80 transition ${
                          isExp
                            ? 'bg-rose-50/40'
                            : isCrit
                            ? 'bg-amber-50/40'
                            : ''
                        }`}
                      >
                        <td className="p-3 font-extrabold text-slate-900">
                          <div>{m.name}</div>
                          <span className="text-[10px] font-mono text-slate-400">Barcode: {m.barcode}</span>
                        </td>
                        <td className="p-3 text-slate-600">
                          <div className="flex items-center gap-2">
                            <MedicineCategorySymbol category={m.category} size="sm" />
                            <span className="text-[10px] text-slate-400">{m.form}</span>
                          </div>
                        </td>
                        <td className="p-3 font-mono text-[11px] text-slate-700">
                          <div>No: {m.batchNo}</div>
                          <span className="text-[10px] text-slate-500">Rak: {m.rack}</span>
                        </td>
                        <td className="p-3 text-center font-mono font-bold text-slate-800">
                          {m.expDate}
                        </td>
                        <td className="p-3 text-center">
                          <span
                            className={`px-2.5 py-1 rounded-full font-mono font-black text-[10px] ${
                              isExp
                                ? 'bg-rose-600 text-white animate-pulse'
                                : isCrit
                                ? 'bg-rose-100 text-rose-800 border border-rose-300'
                                : 'bg-amber-100 text-amber-900 border border-amber-300'
                            }`}
                          >
                            {isExp ? `LEWAT (${Math.abs(m.daysLeft)}h)` : `${m.daysLeft} hari`}
                          </span>
                        </td>
                        <td className="p-3 text-right font-mono font-black text-slate-900">
                          {m.stock} {m.unit}
                        </td>
                        <td className="p-3 text-right font-mono font-black text-rose-700">
                          Rp {m.valueLossHpp.toLocaleString('id-ID')}
                        </td>
                        <td className="p-3 text-center space-x-1 whitespace-nowrap">
                          <button
                            onClick={() => onNavigateTab('inv-retur')}
                            title="Ajukan retur pembelian ke distributor PBF"
                            className="px-2.5 py-1 bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 rounded-lg text-[10px] font-bold cursor-pointer transition shadow-2xs"
                          >
                            Retur PBF
                          </button>
                          <button
                            onClick={() => onNavigateTab('pos-kasir')}
                            title="Buka kasir untuk cuci gudang / diskon FEFO"
                            className="px-2.5 py-1 bg-white hover:bg-sky-50 text-sky-700 border border-sky-300 rounded-lg text-[10px] font-bold cursor-pointer transition shadow-2xs"
                          >
                            Diskon FEFO
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Middle Row: Daftar Obat Terlaris & Peringatan Stok Rendah (Defecta) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Daftar Obat Terlaris (8 cols) */}
        <div className="lg:col-span-8 bg-white p-6 rounded-3xl border border-slate-200 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="p-1.5 bg-amber-50 text-amber-700 rounded-lg border border-amber-200">
                  <Award className="w-4 h-4 text-amber-600" />
                </span>
                <h3 className="font-extrabold text-sm sm:text-base text-slate-900 tracking-tight">
                  Daftar Obat Terlaris
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-mono font-bold text-[10px] tabular-nums">
                  Top {bestSellingMedicines.topItems.length}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Peringkat penjualan obat terbanyak dari transaksi POS reguler, e-resep klinik, racikan, dan faktur aktif.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <select
                aria-label="Filter periode daftar obat terlaris"
                value={bestSellerPeriod}
                onChange={(e) =>
                  setBestSellerPeriod(e.target.value as 'today' | '7d' | '30d' | 'month' | 'all')
                }
                className="text-xs font-bold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl px-2.5 py-1.5 outline-none focus:border-sky-500 cursor-pointer transition"
              >
                <option value="all">Semua Periode</option>
                <option value="today">Hari Ini</option>
                <option value="7d">7 Hari Terakhir</option>
                <option value="30d">30 Hari Terakhir</option>
                <option value="month">Bulan Ini</option>
              </select>

              <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-xl border border-slate-200 text-[11px]">
                <button
                  type="button"
                  onClick={() => setBestSellerSortBy('qty')}
                  className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer whitespace-nowrap ${
                    bestSellerSortBy === 'qty'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Qty Terbanyak
                </button>
                <button
                  type="button"
                  onClick={() => setBestSellerSortBy('revenue')}
                  className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer whitespace-nowrap ${
                    bestSellerSortBy === 'revenue'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Omzet Tertinggi
                </button>
              </div>
            </div>
          </div>

          {bestSellingMedicines.topItems.length === 0 ? (
            <div className="py-10 px-6 text-center bg-slate-50 rounded-2xl border border-slate-200 space-y-2.5">
              <Award className="w-9 h-9 mx-auto text-slate-300" />
              <p className="font-bold text-slate-700 text-xs">
                Belum ada penjualan obat tercatat pada periode ini.
              </p>
              <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                Data daftar obat terlaris otomatis terisi setelah ada transaksi penjualan obat yang selesai di Kasir POS atau Faktur Penjualan.
              </p>
              <button
                type="button"
                onClick={() => onNavigateTab('pos-kasir')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition cursor-pointer"
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>Buka Kasir POS</span>
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 text-slate-600 uppercase font-extrabold text-[10px] tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 text-center w-10">#</th>
                    <th className="py-2.5 px-3">Nama Obat &amp; Kategori</th>
                    <th className="py-2.5 px-3 text-right">Terjual</th>
                    <th className="py-2.5 px-3 text-right">Transaksi</th>
                    <th className="py-2.5 px-3 text-right">Total Omzet</th>
                    {isOwnerAdmin && <th className="py-2.5 px-3 text-right">Estimasi Laba</th>}
                    <th className="py-2.5 px-3 text-right">Sisa Stok</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {bestSellingMedicines.topItems.map((row, index) => {
                    const rank = index + 1;
                    const isLowStock = row.currentStock !== null && row.currentStock <= row.minStock;
                    const rankBadgeClass =
                      rank === 1
                        ? 'bg-amber-400 text-slate-950'
                        : rank === 2
                        ? 'bg-slate-300 text-slate-900'
                        : rank === 3
                        ? 'bg-orange-200 text-orange-950'
                        : 'bg-slate-100 text-slate-600';

                    return (
                      <tr key={row.key} className="hover:bg-slate-50/80 transition">
                        <td className="py-2.5 px-3 text-center">
                          <span
                            className={`inline-flex items-center justify-center w-6 h-6 rounded-lg font-mono font-black text-[11px] tabular-nums ${rankBadgeClass}`}
                          >
                            {rank}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-slate-900 leading-snug">{row.name}</div>
                          <div className="flex items-center gap-2 mt-0.5">
                            {row.med?.category ? (
                              <MedicineCategorySymbol category={row.med.category} size="sm" />
                            ) : (
                              <span className="text-[10px] text-slate-500">{row.category}</span>
                            )}
                            {row.barcode && row.barcode !== '-' && (
                              <span className="text-[10px] font-mono text-slate-400">
                                {row.barcode}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <strong className="text-slate-900 text-xs">
                            {row.qtySoldSmall.toLocaleString('id-ID')}
                          </strong>{' '}
                          <span className="text-[11px] text-slate-500">{row.unitLabel}</span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {row.txCount} trx
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                          Rp {row.totalRevenue.toLocaleString('id-ID')}
                        </td>
                        {isOwnerAdmin && (
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <span
                              className={`font-bold ${
                                row.grossProfit < 0 ? 'text-rose-600' : 'text-emerald-700'
                              }`}
                            >
                              Rp {row.grossProfit.toLocaleString('id-ID')}
                            </span>
                            <span className="block text-[10px] text-slate-400">
                              {row.marginPct.toFixed(1)}%
                            </span>
                          </td>
                        )}
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {row.currentStock !== null ? (
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md font-bold text-[11px] ${
                                isLowStock
                                  ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              }`}
                            >
                              {row.currentStock.toLocaleString('id-ID')} {row.med?.unit || row.unitLabel}
                            </span>
                          ) : (
                            <span className="text-slate-400 text-[11px]">-</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span className="font-mono tabular-nums">
              Menampilkan {bestSellingMedicines.topItems.length} dari {bestSellingMedicines.totalUniqueCount} produk terjual · Total{' '}
              <strong className="text-slate-700">
                {bestSellingMedicines.totalQtyAll.toLocaleString('id-ID')}
              </strong>{' '}
              unit
            </span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigateTab('inv-master')}
                className="text-slate-700 hover:text-sky-700 font-bold inline-flex items-center gap-1 cursor-pointer transition"
              >
                <span>Master Obat</span>
                <ArrowRight className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('pos-riwayat')}
                className="text-sky-700 hover:text-sky-900 font-bold inline-flex items-center gap-1 cursor-pointer transition"
              >
                <span>Laporan Penjualan</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>

        {/* Right Warnings & FEFO Monitoring (4 cols) */}
        <div className="lg:col-span-4 bg-white p-5 rounded-3xl border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h4 className="font-extrabold text-xs text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-rose-500" />
              Peringatan Stok Rendah (Defecta)
            </h4>
            <span className="text-[10px] font-mono font-bold text-rose-600 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200">
              {lowStockCount} Item Menipis
            </span>
          </div>

          <div className="space-y-2.5 max-h-[380px] overflow-y-auto custom-scrollbar text-xs">
            {lowStockCount === 0 ? (
              <p className="text-slate-400 italic text-center py-8">
                Semua stok obat dalam kondisi aman di atas stok minimum.
              </p>
            ) : (
              medicines
                .filter((m) => m.stock <= m.minStock)
                .map((m) => (
                  <div
                    key={m.id}
                    className="p-3 bg-rose-50/70 border border-rose-200 rounded-xl flex justify-between items-center"
                  >
                    <div>
                      <strong className="text-rose-900 block font-bold">{m.name}</strong>
                      <span className="text-[10px] text-slate-600">
                        Sisa: <strong className="text-rose-700 font-mono">{m.stock} {m.unit}</strong> (Stok Min: {m.minStock})
                      </span>
                    </div>
                    <span className="px-2 py-0.5 bg-rose-200 text-rose-800 rounded font-black text-[9px]">
                      DEFECTA
                    </span>
                  </div>
                ))
            )}
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* POSISI PALING BAWAH: DIAGRAM BATANG TREN INTERAKSI OBAT (DRPs) BULAN INI   */}
      {/* ========================================================================= */}
      <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs space-y-5">
        <div className="flex flex-wrap justify-between items-start border-b border-slate-200 pb-4 gap-3">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="p-1.5 bg-indigo-50 text-indigo-700 rounded-lg">
                <Activity className="w-4 h-4 text-indigo-600" />
              </span>
              <h3 className="font-extrabold text-base text-slate-900 tracking-tight">
                Tren Interaksi Obat (DRPs) Paling Umum Bulan Ini
              </h3>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-indigo-50 text-indigo-700 border border-indigo-200">
                Clinical Decision Support System
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Statistik frekuensi Drug-Related Problems yang berhasil diidentifikasi dan dicegah apoteker berlandaskan standar <strong>BNF 86</strong>, <strong>Lexicomp</strong>, dan <strong>Pedoman Praktik Klinis Kemenkes RI</strong>.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="px-3 py-1.5 bg-slate-50 rounded-xl border border-slate-200 text-right">
              <span className="text-[10px] text-slate-400 font-bold block uppercase">
                Total DRPs Terdeteksi
              </span>
              <span className="font-mono font-black text-slate-900 text-sm">
                {totalDrpThisMonth} Kasus
              </span>
            </div>
            <button
              onClick={() => onNavigateTab('pos-resep')}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <FileCheck2 className="w-3.5 h-3.5" />
              <span>Buka Skrining Resep</span>
            </button>
          </div>
        </div>

        {/* Visual Recharts BarChart & Clinical Highlights */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          {/* BarChart Container (8 cols) */}
          <div className="lg:col-span-8 h-[300px] w-full pt-2">
            <ResponsiveContainer width="100%" height={300} minWidth={0} debounce={80}>
              <BarChart
                data={drpTrendData}
                margin={DRP_CHART_MARGIN}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis
                  dataKey="shortName"
                  tick={DRP_X_AXIS_TICK}
                  interval={0}
                  angle={-15}
                  textAnchor="end"
                />
                <YAxis
                  tick={DRP_Y_AXIS_TICK}
                  allowDecimals={false}
                />
                <Tooltip content={DRP_TOOLTIP_CONTENT} isAnimationActive={false} />
                <Bar dataKey="count" radius={DRP_BAR_RADIUS} barSize={36} isAnimationActive={false}>
                  {drpTrendData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Clinical Insights Card (4 cols) */}
          <div className="lg:col-span-4 bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3 text-xs">
            <h4 className="font-extrabold text-slate-900 text-xs uppercase tracking-wide flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>Efektivitas Skrining Farmasi</span>
            </h4>

            {lolosCount === 0 ? (
              <div className="p-4 bg-white rounded-xl border border-slate-200 text-center text-slate-400 space-y-1">
                <p className="font-bold text-slate-700 text-xs">Belum ada resep yang diloloskan</p>
                <p className="text-[10px] text-slate-500">Data efektivitas skrining resep hanya akan ditampilkan jika terdapat resep yang disetujui/diloloskan.</p>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="p-3 bg-white rounded-xl border border-slate-200">
                  <span className="text-[10px] text-slate-400 font-bold block uppercase">
                    Resep Diloloskan (Aman)
                  </span>
                  <span className="font-extrabold text-emerald-700 text-xs block mt-0.5">
                    {lolosCount} Resep Telah Disetujui
                  </span>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Memenuhi standar administratif, farmasetik, dan klinis tanpa DRP bermakna.
                  </p>
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-slate-200 flex justify-between items-center text-[11px]">
              <span className="text-slate-500">Total Resep Terproses:</span>
              <span className="font-black text-slate-900 font-mono">{prescriptions.length} Kasus</span>
            </div>
          </div>
        </div>

        {/* Legend & Literature Links */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap justify-between items-center gap-3 text-xs text-slate-600">
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-1.5 font-medium">
              <span className="w-3 h-3 rounded-full bg-rose-600" />
              Bahaya Kritis (Alergi / Toksisitas Fatal)
            </span>
            <span className="flex items-center gap-1.5 font-medium">
              <span className="w-3 h-3 rounded-full bg-amber-500" />
              Perhatian Sedang (Interaksi DDI / Indikasi)
            </span>
            <span className="flex items-center gap-1.5 font-medium">
              <span className="w-3 h-3 rounded-full bg-sky-400" />
              Penyesuaian Dosis Lazim
            </span>
          </div>

          <div className="flex items-center gap-2 text-[11px]">
            <span className="text-slate-400">Rujukan Utama:</span>
            <a
              href="https://bnf.nice.org.uk/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-indigo-600 hover:underline font-bold inline-flex items-center gap-0.5"
            >
              <span>BNF NICE UK</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
            <span>·</span>
            <a
              href="https://pionas.pom.go.id/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-indigo-600 hover:underline font-bold inline-flex items-center gap-0.5"
            >
              <span>BPOM PIONAS</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
