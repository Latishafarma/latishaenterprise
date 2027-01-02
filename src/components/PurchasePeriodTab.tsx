import React, { useMemo, useState, useEffect } from 'react';
import {
  Calendar,
  Building2,
  Search,
  RotateCcw,
  Printer,
  Receipt,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  Clock,
  Save,
  Filter
} from 'lucide-react';
import { PurchaseInvoice, Supplier, Branch } from '../types';
import { isDraftPurchaseInvoice } from '../utils/supabaseClient';
import { compareTransactionDateTimeDesc } from '../utils/dateSortHelper';
import { PaginationControls } from './PaginationControls';

interface PurchasePeriodTabProps {
  invoices: PurchaseInvoice[];
  suppliers?: Supplier[];
  currentBranch?: Branch;
}

const MONTH_OPTIONS: { value: string; label: string; shortLabel: string }[] = [
  { value: '01', label: 'Januari', shortLabel: 'Jan' },
  { value: '02', label: 'Februari', shortLabel: 'Feb' },
  { value: '03', label: 'Maret', shortLabel: 'Mar' },
  { value: '04', label: 'April', shortLabel: 'Apr' },
  { value: '05', label: 'Mei', shortLabel: 'Mei' },
  { value: '06', label: 'Juni', shortLabel: 'Jun' },
  { value: '07', label: 'Juli', shortLabel: 'Jul' },
  { value: '08', label: 'Agustus', shortLabel: 'Agu' },
  { value: '09', label: 'September', shortLabel: 'Sep' },
  { value: '10', label: 'Oktober', shortLabel: 'Okt' },
  { value: '11', label: 'November', shortLabel: 'Nov' },
  { value: '12', label: 'Desember', shortLabel: 'Des' }
];

function extractInvoiceDateParts(rawDate?: string): { year: string; month: string; display: string } {
  const s = String(rawDate || '').trim();
  if (!s) return { year: '', month: '', display: '-' };

  // Format YYYY-MM-DD or ISO timestamp
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const year = isoMatch[1];
    const month = isoMatch[2].padStart(2, '0');
    const day = isoMatch[3].padStart(2, '0');
    return { year, month, display: `${day}/${month}/${year}` };
  }

  // Format DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const month = dmyMatch[2].padStart(2, '0');
    const year = dmyMatch[3];
    return { year, month, display: `${day}/${month}/${year}` };
  }

  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    const year = String(parsed.getFullYear());
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const day = String(parsed.getDate()).padStart(2, '0');
    return { year, month, display: `${day}/${month}/${year}` };
  }

  return { year: '', month: '', display: s };
}

function formatRupiah(amount: number): string {
  return `Rp ${Math.round(Number(amount) || 0).toLocaleString('id-ID')}`;
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const PurchasePeriodTab: React.FC<PurchasePeriodTabProps> = ({
  invoices,
  suppliers = [],
  currentBranch
}) => {
  const [selectedPbf, setSelectedPbf] = useState<string>('ALL');
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [selectedYear, setSelectedYear] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(25);
  const [expandedInvoiceId, setExpandedInvoiceId] = useState<string | null>(null);
  const [showPbfBreakdown, setShowPbfBreakdown] = useState<boolean>(true);

  const now = new Date();
  const currentYearStr = String(now.getFullYear());
  const currentMonthStr = String(now.getMonth() + 1).padStart(2, '0');

  // Daftar opsi Nama PBF (gabungan unik dari faktur tercatat & master supplier)
  const pbfOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const inv of invoices) {
      const name = String(inv.pbfName || '').trim();
      if (name) {
        const key = name.toLowerCase();
        if (!map.has(key)) map.set(key, name);
      }
    }
    for (const sup of suppliers) {
      const name = String(sup.name || '').trim();
      if (name) {
        const key = name.toLowerCase();
        if (!map.has(key)) map.set(key, name);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b, 'id-ID'));
  }, [invoices, suppliers]);

  // Daftar opsi Tahun tersedia
  const yearOptions = useMemo(() => {
    const years = new Set<string>([currentYearStr]);
    for (const inv of invoices) {
      const { year } = extractInvoiceDateParts(inv.invoiceDate || inv.date);
      if (year && /^\d{4}$/.test(year)) {
        years.add(year);
      }
    }
    return Array.from(years).sort((a, b) => Number(b) - Number(a));
  }, [invoices, currentYearStr]);

  // Filter faktur pembelian sesuai Nama PBF, Bulan, Tahun, dan pencarian
  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const targetPbfLower = selectedPbf === 'ALL' ? '' : selectedPbf.trim().toLowerCase();

    const matched = invoices.filter((inv) => {
      if (targetPbfLower) {
        const invPbf = String(inv.pbfName || '').trim().toLowerCase();
        if (invPbf !== targetPbfLower) return false;
      }

      const parts = extractInvoiceDateParts(inv.invoiceDate || inv.date);
      if (selectedYear !== 'ALL' && parts.year !== selectedYear) return false;
      if (selectedMonth !== 'ALL' && parts.month !== selectedMonth) return false;

      if (q) {
        const noMatch = String(inv.invoiceNo || '').toLowerCase().includes(q);
        const pbfMatch = String(inv.pbfName || '').toLowerCase().includes(q);
        const salesMatch = String(inv.salesman || '').toLowerCase().includes(q);
        const poMatch = String(inv.poNumber || '').toLowerCase().includes(q);
        if (!noMatch && !pbfMatch && !salesMatch && !poMatch) return false;
      }
      return true;
    });

    return [...matched].sort((a, b) =>
      compareTransactionDateTimeDesc(
        { date: a.invoiceDate || a.date, tieBreaker: a.processedAt || a.id },
        { date: b.invoiceDate || b.date, tieBreaker: b.processedAt || b.id }
      )
    );
  }, [invoices, selectedPbf, selectedMonth, selectedYear, searchQuery]);

  // Reset halaman ke 1 saat filter berubah
  useEffect(() => {
    setPage(1);
  }, [selectedPbf, selectedMonth, selectedYear, searchQuery]);

  // Ringkasan total nominal pembelian
  const summary = useMemo(() => {
    let totalNominal = 0;
    let totalDpp = 0;
    let totalPpn = 0;
    let totalDiscount = 0;
    let totalItems = 0;
    let ppnInvoiceCount = 0;
    const pbfStatsMap = new Map<
      string,
      { pbfName: string; count: number; totalNominal: number; totalDpp: number; totalPpn: number }
    >();

    for (const inv of filteredInvoices) {
      const nominal = Number(inv.totalTagihan) || 0;
      const dpp = Number(inv.dpp) || 0;
      const ppn = Number(inv.ppn) || 0;
      const discount = Number(inv.totalDiscountAmount) || 0;

      totalNominal += nominal;
      totalDpp += dpp;
      totalPpn += ppn;
      totalDiscount += discount;
      totalItems += Array.isArray(inv.items) ? inv.items.length : 0;
      if (inv.usePpn && ppn > 0) ppnInvoiceCount += 1;

      const pbfName = String(inv.pbfName || 'Tanpa Nama PBF').trim() || 'Tanpa Nama PBF';
      const key = pbfName.toLowerCase();
      const existing = pbfStatsMap.get(key);
      if (existing) {
        existing.count += 1;
        existing.totalNominal += nominal;
        existing.totalDpp += dpp;
        existing.totalPpn += ppn;
      } else {
        pbfStatsMap.set(key, {
          pbfName,
          count: 1,
          totalNominal: nominal,
          totalDpp: dpp,
          totalPpn: ppn
        });
      }
    }

    const pbfBreakdown = Array.from(pbfStatsMap.values()).sort(
      (a, b) => b.totalNominal - a.totalNominal
    );

    return {
      count: filteredInvoices.length,
      totalNominal,
      totalDpp,
      totalPpn,
      totalDiscount,
      totalItems,
      ppnInvoiceCount,
      uniquePbfCount: pbfBreakdown.length,
      avgPerInvoice: filteredInvoices.length > 0 ? totalNominal / filteredInvoices.length : 0,
      pbfBreakdown
    };
  }, [filteredInvoices]);

  const periodLabel = useMemo(() => {
    const monthObj = MONTH_OPTIONS.find((m) => m.value === selectedMonth);
    if (selectedMonth !== 'ALL' && selectedYear !== 'ALL') {
      return `${monthObj?.label || selectedMonth} ${selectedYear}`;
    }
    if (selectedMonth !== 'ALL') {
      return `Bulan ${monthObj?.label || selectedMonth} (Semua Tahun)`;
    }
    if (selectedYear !== 'ALL') {
      return `Tahun ${selectedYear}`;
    }
    return 'Semua Periode';
  }, [selectedMonth, selectedYear]);

  const hasActiveFilters =
    selectedPbf !== 'ALL' ||
    selectedMonth !== 'ALL' ||
    selectedYear !== 'ALL' ||
    searchQuery.trim().length > 0;

  const totalPages = Math.max(1, Math.ceil(filteredInvoices.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedInvoices = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredInvoices.slice(start, start + pageSize);
  }, [filteredInvoices, safePage, pageSize]);

  const handleApplyCurrentMonth = () => {
    setSelectedMonth(currentMonthStr);
    setSelectedYear(currentYearStr);
  };

  const handleResetFilters = () => {
    setSelectedPbf('ALL');
    setSelectedMonth('ALL');
    setSelectedYear('ALL');
    setSearchQuery('');
  };

  const handlePrintRecap = () => {
    const pbfTitle = selectedPbf === 'ALL' ? 'Semua PBF / Distributor' : selectedPbf;
    const branchTitle = currentBranch?.name || 'Apotek';
    const printedAt = new Date().toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });

    const rowsHtml = filteredInvoices
      .map((inv, idx) => {
        const { display } = extractInvoiceDateParts(inv.invoiceDate || inv.date);
        const statusText = isDraftPurchaseInvoice(inv) ? 'Draft' : inv.status;
        return `
          <tr>
            <td style="text-align:center;">${idx + 1}</td>
            <td>${escapeHtml(display)}</td>
            <td style="font-family:monospace;font-weight:700;">${escapeHtml(inv.invoiceNo)}</td>
            <td>${escapeHtml(inv.pbfName)}</td>
            <td style="text-align:center;">${inv.items.length}</td>
            <td style="text-align:right;font-family:monospace;">${escapeHtml(formatRupiah(inv.dpp))}</td>
            <td style="text-align:right;font-family:monospace;">${escapeHtml(formatRupiah(inv.ppn))}</td>
            <td style="text-align:right;font-family:monospace;font-weight:700;">${escapeHtml(formatRupiah(inv.totalTagihan))}</td>
            <td style="text-align:center;">${escapeHtml(statusText)}</td>
          </tr>
        `;
      })
      .join('');

    const html = `
      <!DOCTYPE html>
      <html lang="id">
      <head>
        <meta charset="UTF-8" />
        <title>Rekap Periode Pembelian - ${escapeHtml(periodLabel)}</title>
        <style>
          body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 20px; font-size: 11px; }
          h1 { font-size: 16px; margin: 0 0 4px 0; }
          .meta { color: #475569; margin-bottom: 14px; font-size: 11px; }
          .summary { display: flex; gap: 16px; margin-bottom: 14px; border: 1px solid #cbd5e1; padding: 10px 12px; border-radius: 6px; background: #f8fafc; }
          .summary-item { flex: 1; }
          .summary-label { font-size: 10px; color: #64748b; text-transform: uppercase; font-weight: 700; }
          .summary-value { font-size: 14px; font-weight: 700; font-family: monospace; margin-top: 2px; }
          table { width: 100%; border-collapse: collapse; margin-top: 8px; }
          th, td { border: 1px solid #cbd5e1; padding: 6px 8px; }
          th { background: #f1f5f9; text-align: left; font-size: 10px; text-transform: uppercase; }
          tfoot td { background: #f8fafc; font-weight: 700; font-family: monospace; }
        </style>
      </head>
      <body>
        <h1>Rekap Periode Pembelian Faktur PBF</h1>
        <div class="meta">
          ${escapeHtml(branchTitle)} &middot; Periode: <strong>${escapeHtml(periodLabel)}</strong> &middot;
          PBF: <strong>${escapeHtml(pbfTitle)}</strong> &middot; Dicetak: ${escapeHtml(printedAt)}
        </div>
        <div class="summary">
          <div class="summary-item">
            <div class="summary-label">Total Nominal Pembelian</div>
            <div class="summary-value">${escapeHtml(formatRupiah(summary.totalNominal))}</div>
          </div>
          <div class="summary-item">
            <div class="summary-label">Total DPP (Netto)</div>
            <div class="summary-value">${escapeHtml(formatRupiah(summary.totalDpp))}</div>
          </div>
          <div class="summary-item">
            <div class="summary-label">Total PPN</div>
            <div class="summary-value">${escapeHtml(formatRupiah(summary.totalPpn))}</div>
          </div>
          <div class="summary-item">
            <div class="summary-label">Jumlah Faktur</div>
            <div class="summary-value">${summary.count} Faktur</div>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th style="text-align:center;width:32px;">No</th>
              <th>Tanggal</th>
              <th>No. Faktur</th>
              <th>Nama PBF</th>
              <th style="text-align:center;">Item</th>
              <th style="text-align:right;">DPP (Netto)</th>
              <th style="text-align:right;">PPN</th>
              <th style="text-align:right;">Nominal Faktur</th>
              <th style="text-align:center;">Status</th>
            </tr>
          </thead>
          <tbody>
            ${
              rowsHtml ||
              '<tr><td colspan="9" style="text-align:center;padding:18px;color:#64748b;">Tidak ada faktur pembelian pada filter ini.</td></tr>'
            }
          </tbody>
          <tfoot>
            <tr>
              <td colspan="5" style="text-align:right;">TOTAL PEMBELIAN (${summary.count} FAKTUR)</td>
              <td style="text-align:right;">${escapeHtml(formatRupiah(summary.totalDpp))}</td>
              <td style="text-align:right;">${escapeHtml(formatRupiah(summary.totalPpn))}</td>
              <td style="text-align:right;">${escapeHtml(formatRupiah(summary.totalNominal))}</td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </body>
      </html>
    `;

    const iframe = document.createElement('iframe');
    iframe.className = 'fixed -left-[9999px] -top-[9999px] w-0 h-0 border-0';
    iframe.srcdoc = html;
    document.body.appendChild(iframe);
    const cleanup = () => {
      try {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      } catch {}
    };
    iframe.onload = () => {
      try {
        const win = iframe.contentWindow;
        if (win) {
          win.onafterprint = cleanup;
          win.focus();
          win.print();
        }
      } catch {
        cleanup();
      }
      window.setTimeout(cleanup, 60000);
    };
  };

  return (
    <div className="space-y-4">
      {/* Filter Bar: Nama PBF, Periode Bulan & Tahun, Pencarian */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Filter Periode Pembelian PBF
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Periode aktif: <span className="font-semibold text-slate-700">{periodLabel}</span>
              <span aria-hidden="true"> · </span>
              <span>{selectedPbf === 'ALL' ? 'Semua PBF' : selectedPbf}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleApplyCurrentMonth}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Bulan Ini
            </button>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Filter</span>
              </button>
            )}
            <button
              type="button"
              onClick={handlePrintRecap}
              disabled={filteredInvoices.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Cetak Rekap</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
          {/* Filter Nama PBF */}
          <div className="lg:col-span-4">
            <label
              htmlFor="purchase-period-pbf-filter"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Nama PBF (Distributor)
            </label>
            <div className="relative">
              <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                id="purchase-period-pbf-filter"
                value={selectedPbf}
                onChange={(e) => setSelectedPbf(e.target.value)}
                className="w-full pl-9 pr-8 py-2 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500 focus:outline-none"
              >
                <option value="ALL">Semua PBF / Distributor ({pbfOptions.length})</option>
                {pbfOptions.map((pbf) => (
                  <option key={pbf} value={pbf}>
                    {pbf}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Filter Bulan */}
          <div className="lg:col-span-3">
            <label
              htmlFor="purchase-period-month-filter"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Periode Bulan
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                id="purchase-period-month-filter"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="w-full pl-9 pr-8 py-2 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500 focus:outline-none"
              >
                <option value="ALL">Semua Bulan</option>
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Filter Tahun */}
          <div className="lg:col-span-2">
            <label
              htmlFor="purchase-period-year-filter"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Tahun
            </label>
            <div className="relative">
              <Filter className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                id="purchase-period-year-filter"
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="w-full pl-9 pr-8 py-2 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500 focus:outline-none"
              >
                <option value="ALL">Semua Tahun</option>
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Pencarian No. Faktur / Salesman */}
          <div className="lg:col-span-3">
            <label
              htmlFor="purchase-period-search"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Cari No. Faktur / PO
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="purchase-period-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="No. Faktur, PO, Salesman..."
                className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:ring-2 focus:ring-teal-500 focus:border-teal-500 focus:outline-none"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Ringkasan Total Nominal Pembelian (Single-Elevation Metric Strip) */}
      <div className="bg-white rounded-2xl border border-slate-200 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        <div className="p-4 sm:p-5">
          <div className="text-xs font-semibold text-slate-500">Total Nominal Pembelian</div>
          <div className="mt-1.5 text-xl font-bold text-teal-700 font-mono tabular-nums tracking-tight">
            {formatRupiah(summary.totalNominal)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            <span className="font-mono tabular-nums font-semibold text-slate-700">{summary.count}</span> faktur tercatat
            <span aria-hidden="true"> · </span>
            <span className="font-mono tabular-nums">{summary.totalItems}</span> item
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="text-xs font-semibold text-slate-500">Total DPP (Netto)</div>
          <div className="mt-1.5 text-lg font-bold text-slate-900 font-mono tabular-nums">
            {formatRupiah(summary.totalDpp)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {summary.totalDiscount > 0 ? (
              <span>
                Diskon faktur:{' '}
                <span className="font-mono tabular-nums text-rose-600 font-medium">
                  -{formatRupiah(summary.totalDiscount)}
                </span>
              </span>
            ) : (
              <span>Tanpa potongan diskon</span>
            )}
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="text-xs font-semibold text-slate-500">Total PPN Pembelian</div>
          <div className="mt-1.5 text-lg font-bold text-slate-900 font-mono tabular-nums">
            {formatRupiah(summary.totalPpn)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            <span className="font-mono tabular-nums font-semibold text-slate-700">
              {summary.ppnInvoiceCount}
            </span>{' '}
            faktur dikenakan PPN
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="text-xs font-semibold text-slate-500">Rata-Rata / Faktur</div>
          <div className="mt-1.5 text-lg font-bold text-slate-900 font-mono tabular-nums">
            {formatRupiah(summary.avgPerInvoice)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Dari{' '}
            <span className="font-mono tabular-nums font-semibold text-slate-700">
              {summary.uniquePbfCount}
            </span>{' '}
            PBF distributor
          </div>
        </div>
      </div>

      {/* Ringkasan per PBF (muncul saat Semua PBF & ada lebih dari 1 PBF untuk klik-filter cepat) */}
      {selectedPbf === 'ALL' && summary.pbfBreakdown.length > 1 && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowPbfBreakdown((prev) => !prev)}
            className="w-full px-5 py-3 flex items-center justify-between text-left hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2 text-xs">
              <span className="font-bold text-slate-800">Ringkasan Pembelian per PBF</span>
              <span className="text-slate-400" aria-hidden="true">·</span>
              <span className="text-slate-500">
                {summary.pbfBreakdown.length} distributor (klik nama PBF untuk memfilter)
              </span>
            </div>
            {showPbfBreakdown ? (
              <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
            )}
          </button>

          {showPbfBreakdown && (
            <div className="border-t border-slate-100 overflow-x-auto">
              <table className="w-full min-w-[600px] text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-4">Nama PBF (Distributor)</th>
                    <th className="py-2 px-4 text-right">Jumlah Faktur</th>
                    <th className="py-2 px-4 text-right">DPP (Netto)</th>
                    <th className="py-2 px-4 text-right">PPN</th>
                    <th className="py-2 px-4 text-right">Total Pembelian</th>
                    <th className="py-2 px-4 text-right">Porsi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.pbfBreakdown.map((row) => {
                    const sharePct =
                      summary.totalNominal > 0
                        ? ((row.totalNominal / summary.totalNominal) * 100).toFixed(1)
                        : '0.0';
                    return (
                      <tr
                        key={row.pbfName}
                        onClick={() => setSelectedPbf(row.pbfName)}
                        className="hover:bg-teal-50/50 transition-colors cursor-pointer"
                      >
                        <td className="py-2.5 px-4 font-semibold text-teal-800">{row.pbfName}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                          {row.count} faktur
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                          {formatRupiah(row.totalDpp)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                          {formatRupiah(row.totalPpn)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900">
                          {formatRupiah(row.totalNominal)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                          {sharePct}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tabel Daftar Faktur Pembelian Periode Terpilih */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Daftar Faktur Pembelian</h3>
            <p className="text-xs text-slate-500">
              Menampilkan <span className="font-mono tabular-nums font-semibold text-slate-700">{filteredInvoices.length}</span> faktur
              <span aria-hidden="true"> · </span>
              Klik baris faktur untuk melihat rincian item obat
            </p>
          </div>
          <div className="text-xs text-slate-600 font-mono tabular-nums">
            Total Nominal:{' '}
            <span className="text-sm font-bold text-teal-700">
              {formatRupiah(summary.totalNominal)}
            </span>
          </div>
        </div>

        <div className="overflow-x-auto w-full custom-scrollbar">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 text-center w-12">No</th>
                <th className="py-2.5 px-3">Tgl Faktur</th>
                <th className="py-2.5 px-3">No. Faktur</th>
                <th className="py-2.5 px-3">Nama PBF (Distributor)</th>
                <th className="py-2.5 px-3 text-right">Item</th>
                <th className="py-2.5 px-3 text-right">DPP (Netto)</th>
                <th className="py-2.5 px-3 text-right">PPN</th>
                <th className="py-2.5 px-3 text-right">Nominal Pembelian</th>
                <th className="py-2.5 px-3 text-left">Status</th>
                <th className="py-2.5 px-3 text-center w-10"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {paginatedInvoices.length === 0 ? (
                <tr>
                  <td colSpan={10} className="p-10 text-center">
                    <Receipt className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    <p className="text-sm font-semibold text-slate-700">
                      Tidak ada faktur pembelian yang sesuai filter.
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Ubah filter Nama PBF, Bulan, atau Tahun untuk melihat catatan faktur lainnya.
                    </p>
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={handleResetFilters}
                        className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Tampilkan Semua Periode</span>
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                paginatedInvoices.map((inv, idx) => {
                  const rowNum = (safePage - 1) * pageSize + idx + 1;
                  const dateParts = extractInvoiceDateParts(inv.invoiceDate || inv.date);
                  const receiveParts =
                    inv.invoiceDate && inv.date && inv.invoiceDate !== inv.date
                      ? extractInvoiceDateParts(inv.date)
                      : null;
                  const isExpanded = expandedInvoiceId === inv.id;
                  const isDraft = isDraftPurchaseInvoice(inv);

                  return (
                    <React.Fragment key={inv.id}>
                      <tr
                        onClick={() => setExpandedInvoiceId(isExpanded ? null : inv.id)}
                        className={`transition-colors cursor-pointer ${
                          isExpanded ? 'bg-teal-50/40' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-500">
                          {rowNum}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-slate-800">{dateParts.display}</div>
                          {receiveParts && (
                            <div className="text-[11px] text-slate-500">
                              Terima: {receiveParts.display}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                          <div className="font-bold text-teal-700">{inv.invoiceNo}</div>
                          {inv.poNumber && (
                            <div className="text-[11px] text-slate-500">PO: {inv.poNumber}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900">{inv.pbfName}</div>
                          <div className="text-[11px] text-slate-500">
                            {inv.term}
                            {inv.salesman ? ` · ${inv.salesman}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {inv.items.length} item
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {formatRupiah(inv.dpp)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {inv.usePpn ? formatRupiah(inv.ppn) : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                          {formatRupiah(inv.totalTagihan)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {isDraft ? (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700">
                              <Save className="w-3.5 h-3.5 shrink-0" />
                              <span>Draft</span>
                            </span>
                          ) : inv.status === 'Lunas' ? (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Lunas</span>
                            </span>
                          ) : inv.status === 'Sebagian' ? (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              <span>Sebagian</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700">
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              <span>Belum Lunas</span>
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center text-slate-400">
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4 mx-auto" />
                          ) : (
                            <ChevronDown className="w-4 h-4 mx-auto" />
                          )}
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={10} className="px-5 py-3.5 border-t border-slate-100">
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 text-xs text-slate-600">
                              <div>
                                <span className="font-semibold text-slate-800">Rincian Item Faktur {inv.invoiceNo}</span>
                                <span aria-hidden="true"> · </span>
                                <span>Jatuh Tempo: <span className="font-mono tabular-nums font-semibold text-slate-800">{inv.dueDate || '-'}</span></span>
                                {inv.totalDiscountAmount > 0 && (
                                  <>
                                    <span aria-hidden="true"> · </span>
                                    <span>Diskon: <span className="font-mono tabular-nums text-rose-600 font-semibold">-{formatRupiah(inv.totalDiscountAmount)}</span></span>
                                  </>
                                )}
                              </div>
                            </div>
                            <div className="overflow-x-auto">
                              <table className="w-full text-left text-xs border border-slate-200 bg-white">
                                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                                  <tr>
                                    <th className="py-1.5 px-3">Nama Produk</th>
                                    <th className="py-1.5 px-3">Batch / ED</th>
                                    <th className="py-1.5 px-3 text-right">Qty</th>
                                    <th className="py-1.5 px-3 text-right">Harga Beli</th>
                                    <th className="py-1.5 px-3 text-right">Diskon</th>
                                    <th className="py-1.5 px-3 text-right">Subtotal</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {inv.items.map((item, itemIdx) => (
                                    <tr key={`${inv.id}-item-${itemIdx}`}>
                                      <td className="py-1.5 px-3 font-medium text-slate-800">
                                        {item.name}
                                      </td>
                                      <td className="py-1.5 px-3 font-mono tabular-nums text-slate-500">
                                        {item.batchNo || '-'} / {item.expDate || '-'}
                                      </td>
                                      <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-700">
                                        {item.qty} {item.unit}
                                      </td>
                                      <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-700">
                                        {formatRupiah(item.price)}
                                      </td>
                                      <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-500">
                                        {item.disc ? `${item.disc}%` : '-'}
                                      </td>
                                      <td className="py-1.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                                        {formatRupiah(item.subtotal)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
            {filteredInvoices.length > 0 && (
              <tfoot className="bg-slate-50 border-t-2 border-slate-200 text-xs">
                <tr>
                  <td colSpan={5} className="py-3 px-3 text-right font-bold text-slate-800">
                    Total Nominal Pembelian ({summary.count} Faktur)
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums font-bold text-slate-800 whitespace-nowrap">
                    {formatRupiah(summary.totalDpp)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums font-bold text-slate-700 whitespace-nowrap">
                    {formatRupiah(summary.totalPpn)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums font-bold text-teal-700 text-sm whitespace-nowrap">
                    {formatRupiah(summary.totalNominal)}
                  </td>
                  <td colSpan={2} className="py-3 px-3"></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        <PaginationControls
          currentPage={safePage}
          totalPages={totalPages}
          totalCount={filteredInvoices.length}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(sz) => {
            setPageSize(sz);
            setPage(1);
          }}
          itemLabel="faktur periode pembelian"
        />
      </div>
    </div>
  );
};
