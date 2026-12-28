import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Search,
  History,
  ArrowDownRight,
  ArrowUpRight,
  RotateCcw,
  RefreshCw,
  Loader2,
  Package
} from 'lucide-react';
import { Medicine, StockMutation } from '../types';
import { PaginationControls } from './PaginationControls';
import { fetchStockMutationsByMedicineFromSupabase } from '../utils/supabaseClient';
import { isDemoMode } from '../utils/demoSandbox';
import { getDeletedIdsSet } from '../utils/deletionRegistry';

interface MedicineStockHistoryModalProps {
  medicine: Medicine;
  stockMutations: StockMutation[];
  onSyncStockMutations?: () => Promise<any>;
  onClose: () => void;
}

interface StockHistoryRow {
  mutation: StockMutation;
  oldStock: number;
  delta: number;
  newStock: number;
  unit: string;
  sortTs: number;
  originalIndex: number;
}

const MODAL_PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;

const MUTATION_TYPE_FILTER_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'SEMUA', label: 'Semua Jenis' },
  { value: 'PENJUALAN', label: 'Penjualan' },
  { value: 'PEMBELIAN', label: 'Pembelian' },
  { value: 'STOK_OPNAME', label: 'Stok Opname' },
  { value: 'STOK_AWAL', label: 'Stok Awal' },
  { value: 'PENYESUAIAN', label: 'Penyesuaian' },
  { value: 'RESEP_DOKTER', label: 'Resep Dokter' },
  { value: 'RETUR PEMBELIAN', label: 'Retur Pembelian' },
  { value: 'PEMUSNAHAN', label: 'Pemusnahan' },
  { value: 'MASUK_KONSINYASI', label: 'Masuk Konsinyasi' },
  { value: 'RETUR_KONSINYASI', label: 'Retur Konsinyasi' },
  { value: 'BATAL_JUAL', label: 'Batal Jual' },
  { value: 'BATAL_BELI', label: 'Batal Beli' },
  { value: 'BATAL_OPNAME', label: 'Batal Opname' },
  { value: 'TRANSFER_MASUK', label: 'Transfer Masuk' },
  { value: 'TRANSFER_KELUAR', label: 'Transfer Keluar' }
];

function normalizeNameKey(value?: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function parseMutationTimestampMs(dateStr?: string, timeStr?: string): number {
  const rawDate = String(dateStr || '').trim();
  const rawTime = String(timeStr || '').trim();
  if (!rawDate) return 0;

  let year = 0;
  let month = 0;
  let day = 0;

  const isoMatch = rawDate.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    const idMatch = rawDate.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
    if (idMatch) {
      day = Number(idMatch[1]);
      month = Number(idMatch[2]);
      year = Number(idMatch[3]);
    }
  }

  let hour = 0;
  let minute = 0;
  let second = 0;
  if (rawTime) {
    const timeMatch = rawTime.match(/(\d{1,2})[:.](\d{1,2})(?:[:.](\d{1,2}))?/);
    if (timeMatch) {
      hour = Number(timeMatch[1]) || 0;
      minute = Number(timeMatch[2]) || 0;
      second = Number(timeMatch[3]) || 0;
    }
  }

  if (year > 0 && month > 0 && day > 0) {
    return new Date(year, month - 1, day, hour, minute, second).getTime();
  }

  const fallback = Date.parse(`${rawDate} ${rawTime}`.trim());
  return Number.isFinite(fallback) ? fallback : 0;
}

function getMutationBadgeClass(type: StockMutation['type']): string {
  switch (type) {
    case 'STOK_AWAL':
    case 'PEMBELIAN':
    case 'TRANSFER_MASUK':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'MASUK_KONSINYASI':
      return 'bg-violet-50 text-violet-700 border-violet-200';
    case 'PENJUALAN':
    case 'RESEP_DOKTER':
    case 'TRANSFER_KELUAR':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    case 'PENYESUAIAN':
    case 'BATAL_JUAL':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'STOK_OPNAME':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    case 'RETUR PEMBELIAN':
    case 'RETUR_KONSINYASI':
    case 'PEMUSNAHAN':
    case 'BATAL_OPNAME':
    case 'BATAL_BELI':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-50 text-slate-700 border-slate-200';
  }
}

function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n)
    ? n.toLocaleString('id-ID')
    : n.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

export const MedicineStockHistoryModal: React.FC<MedicineStockHistoryModalProps> = React.memo(
  ({ medicine, stockMutations, onSyncStockMutations, onClose }) => {
    const [searchQuery, setSearchQuery] = useState('');
    const [typeFilter, setTypeFilter] = useState<string>('SEMUA');
    const [startDate, setStartDate] = useState('');
    const [endDate, setEndDate] = useState('');
    const [currentPage, setCurrentPage] = useState(1);
    const [pageSize, setPageSize] = useState<number>(20);
    const [isSyncingHistory, setIsSyncingHistory] = useState(false);
    const [fetchedMedicineMutations, setFetchedMedicineMutations] = useState<StockMutation[]>([]);
    const syncedMedicineKeyRef = useRef<string>('');

    // Ultra-low-quota per-medicine fetch: queries ONLY `kartu_stok WHERE medicine_id = eq.<id>` (~2KB)
    // instead of downloading thousands of rows across all medicines.
    useEffect(() => {
      const key = String(medicine.id || '').trim();
      if (!key || isDemoMode()) return;
      if (syncedMedicineKeyRef.current === key) return;
      syncedMedicineKeyRef.current = key;

      let active = true;
      setIsSyncingHistory(true);
      fetchStockMutationsByMedicineFromSupabase(key)
        .then((res) => {
          if (!active) return;
          if (Array.isArray(res.data)) {
            setFetchedMedicineMutations(res.data);
          } else if (onSyncStockMutations && stockMutations.length === 0) {
            return Promise.resolve(onSyncStockMutations());
          }
        })
        .catch(() => {})
        .finally(() => {
          if (active) setIsSyncingHistory(false);
        });
      return () => {
        active = false;
      };
    }, [medicine.id, onSyncStockMutations]);

    const handleManualRefreshHistory = () => {
      if (isSyncingHistory) return;
      const key = String(medicine.id || '').trim();
      if (!key || isDemoMode()) {
        if (onSyncStockMutations) {
          setIsSyncingHistory(true);
          Promise.resolve(onSyncStockMutations())
            .catch(() => {})
            .finally(() => setIsSyncingHistory(false));
        }
        return;
      }
      setIsSyncingHistory(true);
      fetchStockMutationsByMedicineFromSupabase(key, { forceRefresh: true })
        .then((res) => {
          if (Array.isArray(res.data)) {
            setFetchedMedicineMutations(res.data);
          } else if (onSyncStockMutations) {
            return Promise.resolve(onSyncStockMutations());
          }
        })
        .catch(() => {})
        .finally(() => setIsSyncingHistory(false));
    };

    // Close modal with Escape key
    useEffect(() => {
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          onClose();
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }, [onClose]);

    // Reset page when medicine or filters change
    useEffect(() => {
      setCurrentPage(1);
    }, [medicine.id, searchQuery, typeFilter, startDate, endDate]);

    const unitLabel = useMemo(
      () => String(medicine.satuanKecil || medicine.unit || 'Pcs').trim() || 'Pcs',
      [medicine.satuanKecil, medicine.unit]
    );

    // Extract and sort mutations ONLY for this specific medicine (merging local + targeted cloud fetch)
    const medicineHistoryRows = useMemo<StockHistoryRow[]>(() => {
      const targetId = String(medicine.id || '').trim();
      const targetNameKey = normalizeNameKey(medicine.name);
      const deletedSet = getDeletedIdsSet('stock_mutations');
      const dedupeMap = new Map<string, { mutation: StockMutation; originalIndex: number }>();

      const pushIfMatch = (m: StockMutation | null | undefined, idx: number) => {
        if (!m || !m.id) return;
        const cleanMutId = String(m.id).trim();
        if (!cleanMutId || deletedSet.has(cleanMutId)) return;
        const mId = String(m.medicineId || '').trim();
        const isMatch =
          (targetId !== '' && mId === targetId) ||
          (mId === '' && targetNameKey !== '' && normalizeNameKey(m.medicineName) === targetNameKey);
        if (!isMatch) return;
        if (!dedupeMap.has(cleanMutId)) {
          dedupeMap.set(cleanMutId, { mutation: m, originalIndex: idx });
        }
      };

      // Local mutations first so just-created local rows are preserved, then targeted cloud rows
      for (let i = 0; i < stockMutations.length; i++) {
        pushIfMatch(stockMutations[i], i);
      }
      for (let i = 0; i < fetchedMedicineMutations.length; i++) {
        pushIfMatch(fetchedMedicineMutations[i], stockMutations.length + i);
      }

      const matched: StockHistoryRow[] = [];
      dedupeMap.forEach(({ mutation: m, originalIndex }) => {
        const inQty = Number(m.inQty) || 0;
        const outQty = Number(m.outQty) || 0;
        const delta = inQty - outQty;
        const newStock = Number(m.balance) || 0;
        const oldStock = newStock - delta;

        matched.push({
          mutation: m,
          oldStock,
          delta,
          newStock,
          unit: unitLabel,
          sortTs: parseMutationTimestampMs(m.date, m.time),
          originalIndex
        });
      });

      // Sort newest first; preserve original order (App prepends newest items first) on timestamp ties
      matched.sort((a, b) => {
        if (b.sortTs !== a.sortTs) return b.sortTs - a.sortTs;
        return a.originalIndex - b.originalIndex;
      });

      return matched;
    }, [medicine.id, medicine.name, stockMutations, fetchedMedicineMutations, unitLabel]);

    const filteredRows = useMemo(() => {
      const q = searchQuery.trim().toLowerCase();
      if (!q && typeFilter === 'SEMUA' && !startDate && !endDate) {
        return medicineHistoryRows;
      }

      return medicineHistoryRows.filter((row) => {
        const m = row.mutation;
        if (typeFilter !== 'SEMUA') {
          if (typeFilter === 'STOK_OPNAME') {
            const isOpnameInitial =
              m.type === 'STOK_AWAL' &&
              (/^SO-/i.test(m.refNo || '') || /opname/i.test(m.ket || ''));
            if (m.type !== 'STOK_OPNAME' && !isOpnameInitial) return false;
          } else if (m.type !== typeFilter) {
            return false;
          }
        }
        if (startDate && m.date && m.date < startDate) return false;
        if (endDate && m.date && m.date > endDate) return false;
        if (q) {
          const hay = `${m.id} ${m.refNo} ${m.date} ${m.time} ${m.type} ${m.ket} ${m.petugas} ${m.batchNo || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }, [medicineHistoryRows, searchQuery, typeFilter, startDate, endDate]);

    const summary = useMemo(() => {
      let totalIn = 0;
      let totalOut = 0;
      for (let i = 0; i < filteredRows.length; i++) {
        const m = filteredRows[i].mutation;
        totalIn += Number(m.inQty) || 0;
        totalOut += Number(m.outQty) || 0;
      }
      return { totalIn, totalOut };
    }, [filteredRows]);

    const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
    const safePage = Math.min(currentPage, totalPages);

    const paginatedRows = useMemo(() => {
      const start = (safePage - 1) * pageSize;
      return filteredRows.slice(start, start + pageSize);
    }, [filteredRows, safePage, pageSize]);

    const hasActiveFilters = Boolean(
      searchQuery.trim() || typeFilter !== 'SEMUA' || startDate || endDate
    );

    const handleResetFilters = () => {
      setSearchQuery('');
      setTypeFilter('SEMUA');
      setStartDate('');
      setEndDate('');
      setCurrentPage(1);
    };

    const isLowOrNegativeStock = (Number(medicine.stock) || 0) <= (Number(medicine.minStock) || 0);

    return (
      <div
        className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
        onClick={onClose}
        role="dialog"
        aria-modal="true"
        aria-labelledby="medicine-stock-history-title"
      >
        <div
          className="bg-white rounded-2xl w-full max-w-[1160px] max-h-[90vh] shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="px-4 sm:px-5 py-3.5 bg-slate-900 text-white flex items-start justify-between gap-3 shrink-0">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-sky-400 shrink-0" />
                <h3
                  id="medicine-stock-history-title"
                  className="font-extrabold text-xs sm:text-sm uppercase tracking-wide truncate"
                >
                  Riwayat Stok — {medicine.name}
                </h3>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300 font-medium">
                <span className="font-mono">ID: {medicine.id}</span>
                {medicine.barcode && <span className="font-mono">Barcode: {medicine.barcode}</span>}
                {medicine.rack && <span>Rak: {medicine.rack}</span>}
                <span>Satuan: {unitLabel}</span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {onSyncStockMutations && (
                <button
                  type="button"
                  onClick={handleManualRefreshHistory}
                  disabled={isSyncingHistory}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold transition cursor-pointer disabled:opacity-60"
                  title="Muat ulang riwayat stok dari server"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncingHistory ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">
                    {isSyncingHistory ? 'Memuat...' : 'Muat Ulang'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
                aria-label="Tutup riwayat stok"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Summary Strip */}
          <div className="px-4 sm:px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <div
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold ${
                  isLowOrNegativeStock
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                <Package className="w-3.5 h-3.5 shrink-0" />
                <span>Stok Saat Ini:</span>
                <span className="font-black font-mono tabular-nums">
                  {formatNumber(Number(medicine.stock) || 0)} {unitLabel}
                </span>
              </div>

              <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-bold text-emerald-700 font-mono tabular-nums">
                <ArrowDownRight className="w-3.5 h-3.5 shrink-0" />
                <span>Masuk: +{formatNumber(summary.totalIn)}</span>
              </div>

              <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-bold text-rose-700 font-mono tabular-nums">
                <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                <span>Keluar: -{formatNumber(summary.totalOut)}</span>
              </div>
            </div>

            <span className="text-[11px] font-bold text-slate-500 tabular-nums">
              Total Riwayat: <strong className="text-slate-800">{filteredRows.length.toLocaleString('id-ID')}</strong> transaksi
            </span>
          </div>

          {/* Lightweight Filter Bar */}
          <div className="px-4 sm:px-5 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center gap-2 shrink-0 text-xs">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari Id, No Transaksi, Keterangan, Petugas..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 outline-none text-xs font-medium"
              />
            </div>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              aria-label="Filter jenis mutasi"
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-700 focus:border-sky-500 outline-none cursor-pointer"
            >
              {MUTATION_TYPE_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                aria-label="Tanggal mulai"
                className="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-700 focus:border-sky-500 outline-none"
              />
              <span className="text-slate-400 font-bold text-[11px]">–</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                aria-label="Tanggal akhir"
                className="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-700 focus:border-sky-500 outline-none"
              />
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 font-bold text-xs cursor-pointer transition"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            )}
          </div>

          {/* Table Body (Paginated for smooth browser performance) */}
          <div className="flex-1 overflow-auto custom-scrollbar">
            <table className="w-full min-w-[880px] text-left text-xs border-collapse">
              <thead className="bg-slate-100 border-b border-slate-200 sticky top-0 z-10 text-[10px] font-extrabold uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 whitespace-nowrap">Id</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">No Transaksi</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Tanggal Transaksi</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">Stok lama</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">Stok + / -</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">Stok baru</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">Unit</th>
                  <th className="px-3 py-2.5">Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                {paginatedRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-12 text-center text-slate-400">
                      {isSyncingHistory ? (
                        <div className="inline-flex items-center gap-2 text-sky-600 font-bold text-xs">
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Memuat riwayat pergerakan stok terbaru...</span>
                        </div>
                      ) : (
                        <p className="font-bold text-slate-500 text-xs">
                          {medicineHistoryRows.length === 0
                            ? 'Belum ada riwayat pergerakan stok untuk obat ini.'
                            : 'Tidak ada riwayat stok yang cocok dengan filter pencarian.'}
                        </p>
                      )}
                    </td>
                  </tr>
                ) : (
                  paginatedRows.map((row) => {
                    const m = row.mutation;
                    const deltaLabel =
                      row.delta > 0
                        ? `+${formatNumber(row.delta)}`
                        : row.delta < 0
                        ? `${formatNumber(row.delta)}`
                        : '0';
                    const deltaBadgeClass =
                      row.delta > 0
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : row.delta < 0
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200';

                    return (
                      <tr key={m.id} className="hover:bg-sky-50/40 transition-colors align-top">
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap select-all">
                          {m.id}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-mono font-bold text-sky-700 text-[11px]">
                            {m.refNo || '-'}
                          </div>
                          <span
                            className={`inline-block mt-0.5 px-1.5 py-0.2 rounded border text-[9px] font-extrabold uppercase ${getMutationBadgeClass(
                              m.type
                            )}`}
                          >
                            {m.type}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                          <div className="font-bold text-slate-800 text-[11px]">
                            {m.date || '-'}
                          </div>
                          {m.time && (
                            <div className="text-[10px] text-slate-400">{m.time}</div>
                          )}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                            row.oldStock < 0 ? 'text-rose-600' : 'text-slate-600'
                          }`}
                        >
                          {formatNumber(row.oldStock)}
                        </td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          <span
                            className={`inline-block min-w-[44px] px-2 py-0.5 rounded-md border font-mono tabular-nums font-black text-[11px] ${deltaBadgeClass}`}
                          >
                            {deltaLabel}
                          </span>
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono tabular-nums font-black whitespace-nowrap ${
                            row.newStock < 0 ? 'text-rose-700 bg-rose-50/50' : 'text-slate-900 bg-slate-50/70'
                          }`}
                        >
                          {formatNumber(row.newStock)}
                        </td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-bold text-[10px]">
                            {row.unit}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-slate-700 leading-snug max-w-[320px]">
                          <div className="break-words">{m.ket || m.type}</div>
                          {(m.batchNo || m.petugas) && (
                            <div className="mt-0.5 text-[10px] text-slate-400 flex flex-wrap gap-x-2">
                              {m.batchNo && <span>Batch: {m.batchNo}</span>}
                              {m.expDate && <span>ED: {m.expDate}</span>}
                              {m.petugas && <span>Petugas: {m.petugas}</span>}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="shrink-0">
            <PaginationControls
              currentPage={safePage}
              totalPages={totalPages}
              totalCount={filteredRows.length}
              pageSize={pageSize}
              pageSizeOptions={MODAL_PAGE_SIZE_OPTIONS}
              onPageChange={setCurrentPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setCurrentPage(1);
              }}
              itemLabel="riwayat stok"
            />
          </div>
        </div>
      </div>
    );
  }
);

MedicineStockHistoryModal.displayName = 'MedicineStockHistoryModal';
