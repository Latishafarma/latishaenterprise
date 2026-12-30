import { AccountingEntry, CashierShiftSession } from '../types';

export interface SalesCashProcurementItemSummary {
  id: string;
  description: string;
  category: string;
  petugas: string;
  paymentMethod: string;
  amount: number;
  referenceNo?: string;
}

export interface ShiftProcurementDeductionSummary {
  approvedItems: SalesCashProcurementItemSummary[];
  todayTotalDeduction: number;
  alreadyAccountedDeduction: number;
  currentShiftDeduction: number;
  pendingItems: SalesCashProcurementItemSummary[];
  pendingTotalAmount: number;
}

export function normalizeDateToYMD(dateStr?: string | null): string {
  if (!dateStr) return '';
  const clean = String(dateStr).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(clean)) return clean.slice(0, 10);
  const idMatch = clean.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (idMatch) {
    const [, d, m, y] = idMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return clean.slice(0, 10);
}

/**
 * Checks whether a procurement payment method draws cash directly from the POS sales drawer ("Kas Penjualan").
 * Explicitly excludes "Kas Apotek (Tunai)" / petty cash, Transfer Bank, QRIS, etc.
 */
export function isSalesCashDrawerPaymentMethod(paymentMethod?: string | null): boolean {
  const normalized = String(paymentMethod || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!normalized) return false;
  return (
    normalized.includes('kas penjualan') ||
    normalized.includes('kas laci') ||
    normalized.includes('laci kasir')
  );
}

/**
 * Resolves the effective cash-out date (YYYY-MM-DD) for a procurement entry.
 * For approved procurements, cash leaves the drawer on the approval date (if recorded),
 * falling back cleanly to the request date.
 */
export function getEffectiveProcurementCashDateYMD(entry: AccountingEntry): string {
  if (entry.procurementStatus === 'APPROVED' && entry.procurementReviewedAt) {
    const reviewedYmd = normalizeDateToYMD(entry.procurementReviewedAt);
    if (/^\d{4}-\d{2}-\d{2}$/.test(reviewedYmd)) {
      return reviewedYmd;
    }
  }
  return normalizeDateToYMD(entry.date);
}

export function getEffectiveProcurementAmount(entry: AccountingEntry): number {
  const raw = entry.procurementApprovedAmount ?? entry.amount ?? 0;
  return Math.max(0, Math.round(Number(raw) || 0));
}

/**
 * Reads or backward-compatibly derives the sales-cash procurement deduction recorded on a shift.
 * Requires 0 new SQL columns in Supabase `cashier_shifts` because it can always be inferred from
 * `openingFloat + systemCashSales - expectedCashInDrawer` when synced across devices.
 */
export function resolveShiftProcurementDeduction(shift: CashierShiftSession): number {
  if (
    typeof shift.salesCashProcurementDeduction === 'number' &&
    Number.isFinite(shift.salesCashProcurementDeduction) &&
    shift.salesCashProcurementDeduction >= 0
  ) {
    return Math.round(shift.salesCashProcurementDeduction);
  }
  if (shift.status === 'Aktif') return 0;
  const opening = Number(shift.openingFloat) || 0;
  const cashSales = Number(shift.systemCashSales) || 0;
  const expected = Number(shift.expectedCashInDrawer) || 0;
  const derived = Math.round(opening + cashSales - expected);
  return derived > 0 ? derived : 0;
}

/**
 * Computes today's approved "Kas Penjualan" procurement deductions for the active cashier shift,
 * subtracting any deduction already accounted for by earlier closed shifts on the same day.
 * Only inspects `PENGAJUAN_PENGADAAN` entries (never `BIAYA_LAIN`) to guarantee zero double-counting.
 */
export function computeSalesCashProcurementDeductionForShift(params: {
  accountingEntries: AccountingEntry[];
  closedTodayShifts: CashierShiftSession[];
  todayYMD: string;
  branchId?: string;
}): ShiftProcurementDeductionSummary {
  const { accountingEntries, closedTodayShifts, todayYMD, branchId } = params;
  const cleanBranch = String(branchId || '').trim();

  const approvedItems: SalesCashProcurementItemSummary[] = [];
  const pendingItems: SalesCashProcurementItemSummary[] = [];

  for (const entry of accountingEntries || []) {
    if (!entry || entry.entryType !== 'PENGAJUAN_PENGADAAN') continue;
    if (cleanBranch && entry.branchId && String(entry.branchId).trim() !== cleanBranch) {
      continue;
    }
    if (!isSalesCashDrawerPaymentMethod(entry.paymentMethod)) continue;

    if (entry.procurementStatus === 'APPROVED') {
      const effectiveDate = getEffectiveProcurementCashDateYMD(entry);
      if (effectiveDate !== todayYMD) continue;
      const amt = getEffectiveProcurementAmount(entry);
      if (amt <= 0) continue;
      approvedItems.push({
        id: entry.id,
        description: entry.description || 'Pengadaan Operasional',
        category: entry.category || 'Lain-Lain',
        petugas: entry.petugas || 'Petugas',
        paymentMethod: entry.paymentMethod || 'Kas Penjualan',
        amount: amt,
        referenceNo: entry.referenceNo
      });
    } else if (entry.procurementStatus === 'PENDING') {
      const reqDate = normalizeDateToYMD(entry.date);
      if (reqDate !== todayYMD) continue;
      const amt = Math.max(0, Math.round(Number(entry.amount) || 0));
      if (amt <= 0) continue;
      pendingItems.push({
        id: entry.id,
        description: entry.description || 'Pengadaan Operasional',
        category: entry.category || 'Lain-Lain',
        petugas: entry.petugas || 'Petugas',
        paymentMethod: entry.paymentMethod || 'Kas Penjualan',
        amount: amt,
        referenceNo: entry.referenceNo
      });
    }
  }

  const todayTotalDeduction = approvedItems.reduce((sum, item) => sum + item.amount, 0);
  const alreadyAccountedDeduction = (closedTodayShifts || []).reduce(
    (sum, s) => sum + resolveShiftProcurementDeduction(s),
    0
  );
  const currentShiftDeduction = Math.max(0, todayTotalDeduction - alreadyAccountedDeduction);
  const pendingTotalAmount = pendingItems.reduce((sum, item) => sum + item.amount, 0);

  return {
    approvedItems,
    todayTotalDeduction,
    alreadyAccountedDeduction,
    currentShiftDeduction,
    pendingItems,
    pendingTotalAmount
  };
}
