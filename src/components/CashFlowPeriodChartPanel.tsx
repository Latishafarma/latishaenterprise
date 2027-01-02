import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell
} from 'recharts';
import {
  Award,
  BarChart3,
  Building2,
  ChevronDown,
  ChevronUp,
  PieChart as PieChartIcon,
  TrendingDown
} from 'lucide-react';
import { CashFlowRecord } from '../types';

export const CASH_FLOW_MONTH_OPTIONS = [
  { value: '01', label: 'Januari', short: 'Jan' },
  { value: '02', label: 'Februari', short: 'Feb' },
  { value: '03', label: 'Maret', short: 'Mar' },
  { value: '04', label: 'April', short: 'Apr' },
  { value: '05', label: 'Mei', short: 'Mei' },
  { value: '06', label: 'Juni', short: 'Jun' },
  { value: '07', label: 'Juli', short: 'Jul' },
  { value: '08', label: 'Agustus', short: 'Agu' },
  { value: '09', label: 'September', short: 'Sep' },
  { value: '10', label: 'Oktober', short: 'Okt' },
  { value: '11', label: 'November', short: 'Nov' },
  { value: '12', label: 'Desember', short: 'Des' }
] as const;

export function extractCashFlowDateParts(
  cf: Pick<CashFlowRecord, 'date' | 'createdAt'>
): { year: string; month: string; day: string } | null {
  const candidates = [cf.date, cf.createdAt];
  for (const raw of candidates) {
    if (!raw) continue;
    const str = String(raw).trim();
    const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
      return { year: isoMatch[1], month: isoMatch[2], day: isoMatch[3] };
    }
    const dmyMatch = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
    if (dmyMatch) {
      return {
        year: dmyMatch[3],
        month: dmyMatch[2].padStart(2, '0'),
        day: dmyMatch[1].padStart(2, '0')
      };
    }
  }
  return null;
}

const CHART_COLORS = [
  '#d97706', // amber-600
  '#e11d48', // rose-600
  '#4f46e5', // indigo-600
  '#059669', // emerald-600
  '#0284c7', // sky-600
  '#7c3aed', // violet-600
  '#64748b'  // slate-500
];

const CHART_DOT_CLASSES = [
  'bg-amber-600',
  'bg-rose-600',
  'bg-indigo-600',
  'bg-emerald-600',
  'bg-sky-600',
  'bg-violet-600',
  'bg-slate-500'
];

function formatCompactRupiah(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    return `${sign}Rp ${(abs / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (abs >= 1_000_000) {
    return `${sign}Rp ${(abs / 1_000_000).toFixed(1).replace(/\.0$/, '')}jt`;
  }
  if (abs >= 1_000) {
    return `${sign}Rp ${Math.round(abs / 1_000)}rb`;
  }
  return `${sign}Rp ${Math.round(abs)}`;
}

function truncateLabel(text: string, maxLen = 20): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function isPbfPaymentCashFlow(cf: CashFlowRecord): boolean {
  if (cf.type !== 'OUT') return false;
  const cat = (cf.category || '').toLowerCase();
  if (cat === 'pembayaran hutang pbf' || cat.includes('hutang')) return true;
  const desc = (cf.description || '').toLowerCase();
  if (desc.includes('faktur pbf') || desc.includes('hutang pbf') || desc.includes('distributor')) {
    return true;
  }
  return false;
}

interface CashFlowPeriodChartPanelProps {
  records: CashFlowRecord[];
  periodMonth: string; // 'ALL' | '01'..'12'
  periodYear: string; // 'ALL' | 'YYYY'
  cashTypeFilter: 'ALL' | 'IN' | 'OUT';
}

export const CashFlowPeriodChartPanel: React.FC<CashFlowPeriodChartPanelProps> = React.memo(
  ({ records, periodMonth, periodYear, cashTypeFilter }) => {
    const [showCharts, setShowCharts] = useState<boolean>(true);
    const [mainChartMode, setMainChartMode] = useState<'by_pbf' | 'trend'>('by_pbf');
    const [donutMode, setDonutMode] = useState<'pbf' | 'method'>('pbf');

    const periodLabel = useMemo(() => {
      const mObj = CASH_FLOW_MONTH_OPTIONS.find((m) => m.value === periodMonth);
      if (periodMonth !== 'ALL' && periodYear !== 'ALL') {
        return `${mObj?.label || periodMonth} ${periodYear}`;
      }
      if (periodMonth !== 'ALL') {
        return `Bulan ${mObj?.label || periodMonth} (Semua Tahun)`;
      }
      if (periodYear !== 'ALL') {
        return `Tahun ${periodYear}`;
      }
      return 'Semua Periode';
    }, [periodMonth, periodYear]);

    // Filter strictly to PBF payment transactions in-memory (0 Supabase queries)
    const pbfPayments = useMemo(() => records.filter(isPbfPaymentCashFlow), [records]);

    const pbfSummary = useMemo(() => {
      const byPbf = new Map<string, { name: string; total: number; count: number }>();
      let grandTotal = 0;

      for (const cf of pbfPayments) {
        const amt = Math.max(0, Number(cf.amount) || 0);
        const rawName = (cf.partyName || 'Tanpa Nama PBF').trim() || 'Tanpa Nama PBF';
        const key = rawName.toLowerCase();
        const cur = byPbf.get(key) || { name: rawName, total: 0, count: 0 };
        cur.total += amt;
        cur.count += 1;
        grandTotal += amt;
        byPbf.set(key, cur);
      }

      const ranked = Array.from(byPbf.values())
        .sort((a, b) => b.total - a.total)
        .map((item, idx) => ({
          ...item,
          shortName: truncateLabel(item.name, 22),
          pct: grandTotal > 0 ? (item.total / grandTotal) * 100 : 0,
          color: CHART_COLORS[idx % CHART_COLORS.length],
          dotClass: CHART_DOT_CLASSES[idx % CHART_DOT_CLASSES.length]
        }));

      return {
        grandTotal,
        txCount: pbfPayments.length,
        pbfCount: ranked.length,
        avgPerTx: pbfPayments.length > 0 ? grandTotal / pbfPayments.length : 0,
        topPbf: ranked[0] || null,
        ranked,
        top10Bars: ranked.slice(0, 10)
      };
    }, [pbfPayments]);

    // Adaptive PBF payment trend series computed strictly in-memory
    const trendData = useMemo(() => {
      if (periodMonth !== 'ALL' && periodYear !== 'ALL') {
        const dayMap = new Map<
          string,
          { label: string; fullLabel: string; total: number; count: number; pbfCount: number; pbfs: Set<string> }
        >();
        for (const cf of pbfPayments) {
          const parts = extractCashFlowDateParts(cf);
          if (!parts) continue;
          const dayKey = parts.day;
          const cur = dayMap.get(dayKey) || {
            label: `${Number(dayKey)}`,
            fullLabel: `${dayKey}/${parts.month}/${parts.year}`,
            total: 0,
            count: 0,
            pbfCount: 0,
            pbfs: new Set<string>()
          };
          cur.total += Math.max(0, Number(cf.amount) || 0);
          cur.count += 1;
          if (cf.partyName) cur.pbfs.add(cf.partyName.trim().toLowerCase());
          cur.pbfCount = cur.pbfs.size;
          dayMap.set(dayKey, cur);
        }
        return {
          modeLabel: `Tren Harian Pembayaran PBF (${periodLabel})`,
          points: Array.from(dayMap.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([, v]) => ({
              label: v.label,
              fullLabel: v.fullLabel,
              total: v.total,
              count: v.count,
              pbfCount: v.pbfCount
            }))
        };
      }

      if (periodMonth === 'ALL' && periodYear !== 'ALL') {
        const byMonth = new Map<string, { total: number; count: number; pbfs: Set<string> }>();
        for (const cf of pbfPayments) {
          const parts = extractCashFlowDateParts(cf);
          if (!parts) continue;
          const cur = byMonth.get(parts.month) || { total: 0, count: 0, pbfs: new Set<string>() };
          cur.total += Math.max(0, Number(cf.amount) || 0);
          cur.count += 1;
          if (cf.partyName) cur.pbfs.add(cf.partyName.trim().toLowerCase());
          byMonth.set(parts.month, cur);
        }
        return {
          modeLabel: `Tren Bulanan Pembayaran PBF (${periodLabel})`,
          points: CASH_FLOW_MONTH_OPTIONS.map((m) => {
            const agg = byMonth.get(m.value);
            return {
              label: m.short,
              fullLabel: `${m.label} ${periodYear}`,
              total: agg?.total || 0,
              count: agg?.count || 0,
              pbfCount: agg?.pbfs.size || 0
            };
          })
        };
      }

      if (periodMonth !== 'ALL' && periodYear === 'ALL') {
        const mObj = CASH_FLOW_MONTH_OPTIONS.find((m) => m.value === periodMonth);
        const byYear = new Map<string, { total: number; count: number; pbfs: Set<string> }>();
        for (const cf of pbfPayments) {
          const parts = extractCashFlowDateParts(cf);
          if (!parts) continue;
          const cur = byYear.get(parts.year) || { total: 0, count: 0, pbfs: new Set<string>() };
          cur.total += Math.max(0, Number(cf.amount) || 0);
          cur.count += 1;
          if (cf.partyName) cur.pbfs.add(cf.partyName.trim().toLowerCase());
          byYear.set(parts.year, cur);
        }
        return {
          modeLabel: `Perbandingan Tahunan Pembayaran PBF (${mObj?.label || periodMonth})`,
          points: Array.from(byYear.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([yr, agg]) => ({
              label: yr,
              fullLabel: `${mObj?.label || periodMonth} ${yr}`,
              total: agg.total,
              count: agg.count,
              pbfCount: agg.pbfs.size
            }))
        };
      }

      const byYm = new Map<
        string,
        { label: string; fullLabel: string; total: number; count: number; pbfs: Set<string> }
      >();
      for (const cf of pbfPayments) {
        const parts = extractCashFlowDateParts(cf);
        if (!parts) continue;
        const ymKey = `${parts.year}-${parts.month}`;
        const mObj = CASH_FLOW_MONTH_OPTIONS.find((m) => m.value === parts.month);
        const cur = byYm.get(ymKey) || {
          label: `${mObj?.short || parts.month} '${parts.year.slice(-2)}`,
          fullLabel: `${mObj?.label || parts.month} ${parts.year}`,
          total: 0,
          count: 0,
          pbfs: new Set<string>()
        };
        cur.total += Math.max(0, Number(cf.amount) || 0);
        cur.count += 1;
        if (cf.partyName) cur.pbfs.add(cf.partyName.trim().toLowerCase());
        byYm.set(ymKey, cur);
      }

      return {
        modeLabel: 'Tren Bulanan Pembayaran PBF (Maks. 12 Bulan Terakhir)',
        points: Array.from(byYm.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .slice(-12)
          .map(([, v]) => ({
            label: v.label,
            fullLabel: v.fullLabel,
            total: v.total,
            count: v.count,
            pbfCount: v.pbfs.size
          }))
      };
    }, [pbfPayments, periodMonth, periodYear, periodLabel]);

    const donutData = useMemo(() => {
      if (donutMode === 'pbf') {
        const sorted = pbfSummary.ranked;
        let slices = sorted.map((r) => ({ name: r.name, value: r.total, count: r.count }));
        if (slices.length > 6) {
          const top5 = slices.slice(0, 5);
          const rest = slices.slice(5);
          slices = [
            ...top5,
            {
              name: `PBF Lainnya (${rest.length})`,
              value: rest.reduce((s, r) => s + r.value, 0),
              count: rest.reduce((s, r) => s + r.count, 0)
            }
          ];
        }
        return slices.map((item, idx) => ({
          ...item,
          pct: pbfSummary.grandTotal > 0 ? (item.value / pbfSummary.grandTotal) * 100 : 0,
          color: CHART_COLORS[idx % CHART_COLORS.length],
          dotClass: CHART_DOT_CLASSES[idx % CHART_DOT_CLASSES.length]
        }));
      }

      const methodMap = new Map<string, { name: string; value: number; count: number }>();
      for (const cf of pbfPayments) {
        const key = (cf.paymentMethod || 'Lainnya').trim() || 'Lainnya';
        const amt = Math.max(0, Number(cf.amount) || 0);
        if (amt <= 0) continue;
        const cur = methodMap.get(key) || { name: key, value: 0, count: 0 };
        cur.value += amt;
        cur.count += 1;
        methodMap.set(key, cur);
      }
      const sorted = Array.from(methodMap.values()).sort((a, b) => b.value - a.value);
      let slices = sorted;
      if (sorted.length > 6) {
        const top5 = sorted.slice(0, 5);
        const rest = sorted.slice(5);
        slices = [
          ...top5,
          {
            name: 'Metode Lainnya',
            value: rest.reduce((s, r) => s + r.value, 0),
            count: rest.reduce((s, r) => s + r.count, 0)
          }
        ];
      }
      return slices.map((item, idx) => ({
        ...item,
        pct: pbfSummary.grandTotal > 0 ? (item.value / pbfSummary.grandTotal) * 100 : 0,
        color: CHART_COLORS[idx % CHART_COLORS.length],
        dotClass: CHART_DOT_CLASSES[idx % CHART_DOT_CLASSES.length]
      }));
    }, [donutMode, pbfSummary, pbfPayments]);

    const barChartHeight = useMemo(() => {
      if (mainChartMode === 'by_pbf') {
        return Math.max(220, pbfSummary.top10Bars.length * 34 + 28);
      }
      return 240;
    }, [mainChartMode, pbfSummary.top10Bars.length]);

    return (
      <div className="border-b border-slate-200 bg-slate-50/40">
        <div className="px-6 py-3.5 flex flex-col gap-3">
          {/* Header + Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
              <Building2 className="w-4 h-4 text-amber-600" />
              <span>Grafik Pembayaran ke PBF — {periodLabel}</span>
            </div>
            <button
              type="button"
              onClick={() => setShowCharts((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-600 transition cursor-pointer"
            >
              {showCharts ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>Sembunyikan Grafik</span>
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  <span>Tampilkan Grafik</span>
                </>
              )}
            </button>
          </div>

          {/* 3 Compact PBF Payment KPIs */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="bg-white rounded-xl border border-amber-200 px-4 py-3 flex items-center justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-wider text-amber-700">
                  Total Pembayaran PBF ({periodLabel})
                </p>
                <p className="text-base font-black font-mono text-slate-900 mt-0.5">
                  Rp {pbfSummary.grandTotal.toLocaleString('id-ID')}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {pbfSummary.txCount} transaksi pembayaran hutang
                </p>
              </div>
              <div className="p-2 rounded-lg bg-amber-50 text-amber-600 border border-amber-100">
                <TrendingDown className="w-4 h-4" />
              </div>
            </div>

            <div className="bg-white rounded-xl border border-indigo-200 px-4 py-3 flex items-center justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-wider text-indigo-700">
                  Jumlah PBF Terbayar
                </p>
                <p className="text-base font-black font-mono text-indigo-800 mt-0.5">
                  {pbfSummary.pbfCount} Distributor PBF
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Rata-rata Rp {Math.round(pbfSummary.avgPerTx).toLocaleString('id-ID')} / bayar
                </p>
              </div>
              <div className="p-2 rounded-lg bg-indigo-50 text-indigo-600 border border-indigo-100">
                <Building2 className="w-4 h-4" />
              </div>
            </div>

            <div className="bg-white rounded-xl border border-rose-200 px-4 py-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-wider text-rose-700">
                  PBF Pembayaran Terbesar
                </p>
                {pbfSummary.topPbf ? (
                  <>
                    <p
                      className="text-sm font-black text-slate-900 mt-0.5 truncate"
                      title={pbfSummary.topPbf.name}
                    >
                      {pbfSummary.topPbf.name}
                    </p>
                    <p className="text-[11px] text-rose-700 font-mono font-bold mt-0.5">
                      Rp {pbfSummary.topPbf.total.toLocaleString('id-ID')}{' '}
                      <span className="text-slate-500 font-sans font-normal">
                        ({pbfSummary.topPbf.pct.toFixed(1)}% &bull; {pbfSummary.topPbf.count}x)
                      </span>
                    </p>
                  </>
                ) : (
                  <p className="text-xs font-semibold text-slate-400 mt-1">Belum ada data</p>
                )}
              </div>
              <div className="p-2 rounded-lg bg-rose-50 text-rose-600 border border-rose-100 shrink-0">
                <Award className="w-4 h-4" />
              </div>
            </div>
          </div>

          {showCharts && (
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 pt-1">
              {/* Left (2 cols): Grafik Pembayaran per PBF / Tren Periode */}
              <div className="xl:col-span-2 bg-white rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div>
                    <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                      <BarChart3 className="w-3.5 h-3.5 text-amber-600" />
                      <span>
                        {mainChartMode === 'by_pbf'
                          ? 'Realisasi Pembayaran per PBF (Top 10)'
                          : 'Tren Pembayaran ke PBF'}
                      </span>
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      {mainChartMode === 'by_pbf'
                        ? `Total nominal dibayarkan ke masing-masing PBF (${periodLabel})`
                        : trendData.modeLabel}
                    </p>
                  </div>

                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[10px] font-bold">
                    <button
                      type="button"
                      onClick={() => setMainChartMode('by_pbf')}
                      className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                        mainChartMode === 'by_pbf'
                          ? 'bg-amber-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Per PBF
                    </button>
                    <button
                      type="button"
                      onClick={() => setMainChartMode('trend')}
                      className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                        mainChartMode === 'trend'
                          ? 'bg-amber-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Tren Waktu
                    </button>
                  </div>
                </div>

                {pbfPayments.length === 0 ? (
                  <div className="h-[220px] flex flex-col items-center justify-center text-slate-400 text-xs text-center px-4">
                    <Building2 className="w-7 h-7 mb-1.5 opacity-35" />
                    {cashTypeFilter === 'IN' ? (
                      <span>
                        Filter arus kas sedang diatur ke <strong>Kas Masuk (Piutang)</strong>. Pilih{' '}
                        <strong>Semua Arus Kas</strong> atau <strong>Kas Keluar (Hutang)</strong> untuk melihat grafik pembayaran PBF.
                      </span>
                    ) : (
                      <span>Belum ada data pembayaran ke PBF pada periode ini.</span>
                    )}
                  </div>
                ) : mainChartMode === 'by_pbf' ? (
                  <div className="w-full">
                    <ResponsiveContainer width="100%" height={barChartHeight} minWidth={0} debounce={80}>
                      <BarChart
                        data={pbfSummary.top10Bars}
                        layout="vertical"
                        margin={{ top: 4, right: 20, left: 4, bottom: 4 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                        <XAxis
                          type="number"
                          tickFormatter={formatCompactRupiah}
                          tick={{ fontSize: 10, fill: '#64748b' }}
                          axisLine={{ stroke: '#cbd5e1' }}
                          tickLine={false}
                        />
                        <YAxis
                          type="category"
                          dataKey="shortName"
                          width={145}
                          tick={{ fontSize: 11, fill: '#334155', fontWeight: 700 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          cursor={{ fill: '#fef3c7', fillOpacity: 0.4 }}
                          content={({ active, payload }) => {
                            if (!active || !payload || payload.length === 0) return null;
                            const row = payload[0]?.payload as {
                              name: string;
                              total: number;
                              count: number;
                              pct: number;
                            };
                            return (
                              <div className="bg-slate-900 text-white rounded-xl px-3.5 py-2.5 shadow-lg text-[11px] space-y-1 border border-slate-700">
                                <div className="font-bold text-amber-300 border-b border-slate-700 pb-1">
                                  {row.name}
                                </div>
                                <div className="flex items-center justify-between gap-4">
                                  <span className="text-slate-300">Total Dibayar:</span>
                                  <span className="font-mono font-bold text-white">
                                    Rp {row.total.toLocaleString('id-ID')}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-4">
                                  <span className="text-slate-300">Frekuensi Bayar:</span>
                                  <span className="font-bold text-slate-100">{row.count} transaksi</span>
                                </div>
                                <div className="flex items-center justify-between gap-4">
                                  <span className="text-slate-300">Porsi Pembayaran:</span>
                                  <span className="font-bold text-amber-300">{row.pct.toFixed(1)}%</span>
                                </div>
                              </div>
                            );
                          }}
                        />
                        <Bar
                          dataKey="total"
                          name="Total Bayar PBF"
                          radius={[0, 6, 6, 0]}
                          maxBarSize={24}
                        >
                          {pbfSummary.top10Bars.map((entry, idx) => (
                            <Cell key={`${entry.name}-${idx}`} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="w-full h-[240px]">
                    <ResponsiveContainer width="100%" height={240} minWidth={0} debounce={80}>
                      <BarChart
                        data={trendData.points}
                        margin={{ top: 8, right: 12, left: 4, bottom: 4 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis
                          dataKey="label"
                          tick={{ fontSize: 11, fill: '#475569', fontWeight: 600 }}
                          axisLine={{ stroke: '#cbd5e1' }}
                          tickLine={false}
                        />
                        <YAxis
                          tickFormatter={formatCompactRupiah}
                          tick={{ fontSize: 10, fill: '#64748b' }}
                          axisLine={false}
                          tickLine={false}
                          width={74}
                        />
                        <Tooltip
                          cursor={{ fill: '#f1f5f9' }}
                          content={({ active, payload }) => {
                            if (!active || !payload || payload.length === 0) return null;
                            const row = payload[0]?.payload as {
                              fullLabel: string;
                              total: number;
                              count: number;
                              pbfCount: number;
                            };
                            return (
                              <div className="bg-slate-900 text-white rounded-xl px-3.5 py-2.5 shadow-lg text-[11px] space-y-1 border border-slate-700">
                                <div className="font-bold text-slate-200 border-b border-slate-700 pb-1">
                                  {row.fullLabel}
                                </div>
                                <div className="flex items-center justify-between gap-4">
                                  <span className="text-amber-300">Total Bayar PBF:</span>
                                  <span className="font-mono font-bold text-amber-300">
                                    Rp {(row.total || 0).toLocaleString('id-ID')}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-4">
                                  <span className="text-slate-300">Transaksi / PBF:</span>
                                  <span className="font-bold text-slate-100">
                                    {row.count}x ({row.pbfCount} PBF)
                                  </span>
                                </div>
                              </div>
                            );
                          }}
                        />
                        <Bar
                          dataKey="total"
                          name="Pembayaran ke PBF"
                          fill="#d97706"
                          radius={[5, 5, 0, 0]}
                          maxBarSize={36}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              {/* Right (1 col): Proporsi Pembayaran per PBF / Metode Bayar PBF */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                    <PieChartIcon className="w-3.5 h-3.5 text-amber-600" />
                    <span>Proporsi Bayar PBF</span>
                  </h4>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[10px] font-bold">
                    <button
                      type="button"
                      onClick={() => setDonutMode('pbf')}
                      className={`px-2 py-0.5 rounded-md transition cursor-pointer ${
                        donutMode === 'pbf'
                          ? 'bg-amber-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Per PBF
                    </button>
                    <button
                      type="button"
                      onClick={() => setDonutMode('method')}
                      className={`px-2 py-0.5 rounded-md transition cursor-pointer ${
                        donutMode === 'method'
                          ? 'bg-amber-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Metode
                    </button>
                  </div>
                </div>

                {donutData.length === 0 ? (
                  <div className="h-[220px] flex flex-col items-center justify-center text-slate-400 text-xs">
                    <PieChartIcon className="w-7 h-7 mb-1.5 opacity-35" />
                    <span>Belum ada proporsi pembayaran PBF.</span>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    <div className="w-full h-[145px]">
                      <ResponsiveContainer width="100%" height={145} minWidth={0} debounce={80}>
                        <PieChart>
                          <Pie
                            data={donutData}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={38}
                            outerRadius={62}
                            paddingAngle={2}
                          >
                            {donutData.map((entry, idx) => (
                              <Cell key={`${entry.name}-${idx}`} fill={entry.color} />
                            ))}
                          </Pie>
                          <Tooltip
                            content={({ active, payload }) => {
                              if (!active || !payload || payload.length === 0) return null;
                              const item = payload[0]?.payload as {
                                name: string;
                                value: number;
                                count: number;
                                pct: number;
                              };
                              return (
                                <div className="bg-slate-900 text-white rounded-lg px-3 py-2 text-[11px] shadow-lg border border-slate-700">
                                  <div className="font-bold text-slate-100">{item.name}</div>
                                  <div className="font-mono font-bold text-amber-300 mt-0.5">
                                    Rp {item.value.toLocaleString('id-ID')}
                                  </div>
                                  <div className="text-slate-300 text-[10px]">
                                    {item.pct.toFixed(1)}% &bull; {item.count} transaksi
                                  </div>
                                </div>
                              );
                            }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>

                    <div className="space-y-1.5 max-h-[110px] overflow-y-auto pr-1">
                      {donutData.map((item) => (
                        <div
                          key={item.name}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`w-2.5 h-2.5 rounded-full shrink-0 ${item.dotClass}`}
                            />
                            <span className="truncate font-semibold text-slate-700" title={item.name}>
                              {item.name}
                            </span>
                          </div>
                          <div className="shrink-0 font-mono text-right">
                            <span className="font-bold text-slate-800">
                              {formatCompactRupiah(item.value)}
                            </span>
                            <span className="text-slate-400 ml-1">({item.pct.toFixed(0)}%)</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
);

CashFlowPeriodChartPanel.displayName = 'CashFlowPeriodChartPanel';
