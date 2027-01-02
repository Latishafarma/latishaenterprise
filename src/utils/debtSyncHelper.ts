import { CashFlowRecord, DebtPaymentRecord, PurchaseInvoice } from '../types';
import { demoGetItem, demoSetItem } from './demoSandbox';
import { getDeletedIdsSet, getPendingSyncIdsSet, recordRemoteDeletedId } from './deletionRegistry';
import { deleteCachedTableIds } from './supabaseSyncCache';
import {
  DEFAULT_CASH_FLOW_TABLE,
  DEFAULT_DEBT_PAYMENT_TABLE,
  getSupabaseConfig
} from './supabaseClient';

export const CLEANED_DUPLICATE_DEBT_PAYMENT_IDS = [
  'PAY-HUTANG-376646',
  'PAY-HUTANG-543283',
  'PAY-HUTANG-879291'
] as const;

export const CLEANED_DUPLICATE_CASH_FLOW_IDS = [
  'CSH-376647',
  'CSH-543285',
  'CSH-879291'
] as const;

let duplicateLedgerPurgedInSession = false;

/**
 * Ensures known duplicated overpayment entries that were already removed from Supabase
 * are permanently tombstoned and stripped from local browser caches so stale clients
 * cannot re-upload them back into Supabase.
 */
export function purgeCleanedDuplicateDebtAndCashRows(): void {
  if (duplicateLedgerPurgedInSession) return;
  duplicateLedgerPurgedInSession = true;

  const dpSet = new Set<string>(CLEANED_DUPLICATE_DEBT_PAYMENT_IDS);
  const cfSet = new Set<string>(CLEANED_DUPLICATE_CASH_FLOW_IDS);

  CLEANED_DUPLICATE_DEBT_PAYMENT_IDS.forEach((id) => recordRemoteDeletedId('debt_payments', id));
  CLEANED_DUPLICATE_CASH_FLOW_IDS.forEach((id) => recordRemoteDeletedId('cash_flows', id));

  try {
    const { debtPaymentTable, cashFlowTable } = getSupabaseConfig();
    deleteCachedTableIds(debtPaymentTable || DEFAULT_DEBT_PAYMENT_TABLE, [...CLEANED_DUPLICATE_DEBT_PAYMENT_IDS]);
    deleteCachedTableIds(cashFlowTable || DEFAULT_CASH_FLOW_TABLE, [...CLEANED_DUPLICATE_CASH_FLOW_IDS]);
  } catch {}

  const pruneArrayKey = (key: string, badIds: Set<string>) => {
    try {
      const raw = demoGetItem(key);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      const next = parsed.filter((item: any) => item?.id && !badIds.has(String(item.id).trim()));
      if (next.length !== parsed.length) {
        demoSetItem(key, JSON.stringify(next));
      }
    } catch {}
  };

  pruneArrayKey('latisha_debt_payments', dpSet);
  pruneArrayKey('latisha_cash_flow', cfSet);
  pruneArrayKey('latisha_cash_flows', cfSet);
}

export function normalizePurchaseInvoiceSettlementState(inv: PurchaseInvoice): PurchaseInvoice {
  const total = Math.max(0, Number(inv.totalTagihan) || 0);
  if (total <= 0) return inv;

  const rawPaid =
    inv.paidAmount !== undefined && inv.paidAmount !== null
      ? Number(inv.paidAmount) || 0
      : inv.status === 'Lunas'
      ? total
      : 0;
  const rawRemaining =
    inv.remainingAmount !== undefined && inv.remainingAmount !== null
      ? Math.max(0, Number(inv.remainingAmount) || 0)
      : Math.max(0, total - rawPaid);

  const isSettled = inv.status === 'Lunas' || rawRemaining <= 0 || rawPaid >= total;
  if (isSettled) {
    const finalPaid = Math.max(rawPaid, total);
    if (inv.status === 'Lunas' && inv.paidAmount === finalPaid && inv.remainingAmount === 0) {
      return inv;
    }
    return {
      ...inv,
      status: 'Lunas',
      paidAmount: finalPaid,
      remainingAmount: 0
    };
  }

  const nextPaid = Math.max(0, Math.min(total, rawPaid));
  const nextRemaining = Math.max(0, total - nextPaid);
  const nextStatus: PurchaseInvoice['status'] =
    nextRemaining <= 0 ? 'Lunas' : nextPaid > 0 ? 'Sebagian' : 'Belum Lunas';

  if (inv.status === nextStatus && inv.paidAmount === nextPaid && inv.remainingAmount === nextRemaining) {
    return inv;
  }
  return {
    ...inv,
    status: nextStatus,
    paidAmount: nextPaid,
    remainingAmount: nextRemaining
  };
}

/**
 * Resolves the canonical Supplier Invoice Date (Tanggal Faktur) for a PurchaseInvoice.
 * Always prioritizes `invoiceDate` (Tanggal Faktur) over `date` (Tanggal Penerimaan),
 * falling back to `date` only for legacy records where `invoiceDate` was not yet stored.
 */
export function resolvePurchaseInvoiceDate(
  inv?: Pick<PurchaseInvoice, 'invoiceDate' | 'date'> | null
): string {
  if (!inv) return '';
  const invDate = (inv.invoiceDate || '').trim();
  if (invDate) return invDate;
  return (inv.date || '').trim();
}

/**
 * Protects settled (`Lunas`), more-progressed local payment states, and unsynced
 * local invoice date edits (`invoiceDate`, `date`, `dueDate`) from being overwritten
 * by stale remote snapshots during inbound sync or realtime updates.
 */
export function mergePurchaseInvoiceProtectingLunas(
  remoteInv: PurchaseInvoice,
  localInv?: PurchaseInvoice
): { merged: PurchaseInvoice; needsUpload: boolean } {
  const normRemote = normalizePurchaseInvoiceSettlementState(remoteInv);
  if (!localInv) {
    return { merged: normRemote, needsUpload: false };
  }
  const normLocal = normalizePurchaseInvoiceSettlementState(localInv);

  // Never downgrade a locally confirmed PROCESSED invoice back to a stale remote DRAFT
  if (normLocal.processingStatus !== 'DRAFT' && normRemote.processingStatus === 'DRAFT') {
    return {
      merged: normLocal,
      needsUpload: true
    };
  }

  const sameTotal = Math.abs((Number(normRemote.totalTagihan) || 0) - (Number(normLocal.totalTagihan) || 0)) < 1;
  const hasLocalPendingSync = getPendingSyncIdsSet('purchase_invoices').has(normLocal.id);

  // Preserve locally-known invoiceDate if remote snapshot does not carry one yet
  const localInvDate = (normLocal.invoiceDate || '').trim();
  const remoteInvDate = (normRemote.invoiceDate || '').trim();
  const localDatesEditedPending =
    hasLocalPendingSync &&
    (localInvDate !== remoteInvDate ||
      (normLocal.date || '').trim() !== (normRemote.date || '').trim() ||
      (normLocal.dueDate || '').trim() !== (normRemote.dueDate || '').trim());

  const datePreservedBase: PurchaseInvoice =
    localDatesEditedPending
      ? {
          ...normRemote,
          ...(localInvDate ? { invoiceDate: localInvDate } : {}),
          date: normLocal.date,
          dueDate: normLocal.dueDate
        }
      : !remoteInvDate && localInvDate
      ? {
          ...normRemote,
          invoiceDate: localInvDate
        }
      : normRemote;
  const needsDateUpload = localDatesEditedPending || (!remoteInvDate && Boolean(localInvDate));

  if (hasLocalPendingSync && sameTotal && normLocal.status === 'Lunas' && normRemote.status !== 'Lunas') {
    return {
      merged: {
        ...datePreservedBase,
        status: 'Lunas',
        paidAmount: Math.max(Number(normLocal.paidAmount) || 0, Number(normRemote.totalTagihan) || 0),
        remainingAmount: 0
      },
      needsUpload: true
    };
  }

  const remotePaid = Number(normRemote.paidAmount) || 0;
  const localPaid = Number(normLocal.paidAmount) || 0;
  if (hasLocalPendingSync && sameTotal && localPaid > remotePaid && normLocal.processingStatus !== 'DRAFT') {
    const total = Number(normRemote.totalTagihan) || 0;
    const nextRemaining = Math.max(0, total - localPaid);
    return {
      merged: {
        ...datePreservedBase,
        status: nextRemaining <= 0 && total > 0 ? 'Lunas' : localPaid > 0 ? 'Sebagian' : 'Belum Lunas',
        paidAmount: localPaid,
        remainingAmount: nextRemaining
      },
      needsUpload: true
    };
  }

  return { merged: datePreservedBase, needsUpload: needsDateUpload };
}

/**
 * Ensures invoice settlement fields stay consistent with recorded `pembayaran_hutang` entries
 * so an invoice already paid in full is never left as `Belum Lunas` or `Sebagian`.
 */
export function reconcilePurchaseInvoicesWithPayments(
  invoices: PurchaseInvoice[],
  debtPayments: DebtPaymentRecord[]
): { invoices: PurchaseInvoice[]; repairedInvoices: PurchaseInvoice[] } {
  const deletedDp = getDeletedIdsSet('debt_payments');
  const paidSumByInvoice = new Map<string, number>();

  for (const dp of debtPayments) {
    const invId = String(dp?.invoiceId || '').trim();
    const dpId = String(dp?.id || '').trim();
    if (!invId || !dpId || deletedDp.has(dpId)) continue;
    const amt = Math.max(0, Number(dp.amount) || 0);
    if (amt <= 0) continue;
    paidSumByInvoice.set(invId, (paidSumByInvoice.get(invId) || 0) + amt);
  }

  const repairedInvoices: PurchaseInvoice[] = [];
  const nextInvoices = invoices.map((rawInv) => {
    const inv = normalizePurchaseInvoiceSettlementState(rawInv);
    if (inv.processingStatus === 'DRAFT') return inv;
    const total = Math.max(0, Number(inv.totalTagihan) || 0);
    if (total <= 0) return inv;

    const recordedSum = paidSumByInvoice.get(inv.id) || 0;
    if (recordedSum <= 0) return inv;

    const currentPaid = Number(inv.paidAmount) || 0;
    if (inv.status === 'Lunas' && currentPaid >= total && inv.remainingAmount === 0) {
      return inv;
    }

    if (recordedSum > currentPaid || (recordedSum >= total && inv.status !== 'Lunas')) {
      const nextPaid = Math.max(currentPaid, Math.min(total, recordedSum));
      const nextRemaining = Math.max(0, total - nextPaid);
      const nextStatus: PurchaseInvoice['status'] =
        nextRemaining <= 0 ? 'Lunas' : nextPaid > 0 ? 'Sebagian' : 'Belum Lunas';

      const repaired: PurchaseInvoice = {
        ...inv,
        status: nextStatus,
        paidAmount: nextPaid,
        remainingAmount: nextRemaining
      };
      repairedInvoices.push(repaired);
      return repaired;
    }

    return inv;
  });

  return { invoices: nextInvoices, repairedInvoices };
}

function normalizeTimeForSort(rawTime?: string): string {
  const clean = String(rawTime || '').trim().replace(/\./g, ':');
  const match = clean.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return clean;
  return `${match[1].padStart(2, '0')}:${match[2]}:${(match[3] || '00').padStart(2, '0')}`;
}

function parseTimestampMs(raw?: string): number {
  if (!raw) return 0;
  const ms = Date.parse(String(raw).trim());
  return Number.isNaN(ms) ? 0 : ms;
}

function getDebtPaymentFreshnessMs(rec?: DebtPaymentRecord | null): number {
  if (!rec) return 0;
  const upd = parseTimestampMs(rec.updatedAt);
  const crt = parseTimestampMs(rec.createdAt);
  return Math.max(upd, crt);
}

const RECENT_DEBT_PAYMENT_MUTATION_TTL_MS = 45_000;
let debtPaymentMutationEpoch = 0;

interface RecentDebtPaymentMutationEntry {
  op: 'upsert' | 'delete';
  record?: DebtPaymentRecord;
  mutatedAtMs: number;
  epoch: number;
}

const recentDebtPaymentMutations = new Map<string, RecentDebtPaymentMutationEntry>();

function pruneExpiredRecentDebtPaymentMutations(nowMs: number): void {
  for (const [id, entry] of recentDebtPaymentMutations.entries()) {
    if (nowMs - entry.mutatedAtMs > RECENT_DEBT_PAYMENT_MUTATION_TTL_MS) {
      recentDebtPaymentMutations.delete(id);
    }
  }
}

export function getDebtPaymentMutationEpoch(): number {
  return debtPaymentMutationEpoch;
}

export function recordLocalDebtPaymentMutation(
  records: DebtPaymentRecord[],
  op: 'upsert' | 'delete',
  deletedIds?: string[]
): number {
  const nowMs = Date.now();
  pruneExpiredRecentDebtPaymentMutations(nowMs);
  debtPaymentMutationEpoch += 1;

  if (op === 'upsert') {
    for (const rec of records) {
      const id = String(rec?.id || '').trim();
      if (!id) continue;
      recentDebtPaymentMutations.set(id, {
        op: 'upsert',
        record: rec,
        mutatedAtMs: nowMs,
        epoch: debtPaymentMutationEpoch
      });
    }
  } else {
    const ids = deletedIds || records.map((r) => r?.id).filter(Boolean);
    for (const rawId of ids) {
      const id = String(rawId || '').trim();
      if (!id) continue;
      recentDebtPaymentMutations.set(id, {
        op: 'delete',
        mutatedAtMs: nowMs,
        epoch: debtPaymentMutationEpoch
      });
    }
  }
  return debtPaymentMutationEpoch;
}

export function mergeDebtPaymentLists(params: {
  remote: DebtPaymentRecord[];
  local: DebtPaymentRecord[];
  pendingIds: Set<string>;
  deletedIds: Set<string>;
  syncedOnce: boolean;
  isDemoId?: (id?: string) => boolean;
  fetchStartedAtEpoch?: number;
}): {
  merged: DebtPaymentRecord[];
  localToUpload: DebtPaymentRecord[];
} {
  const {
    remote,
    local,
    pendingIds,
    deletedIds,
    syncedOnce,
    isDemoId = (id?: string) => !id || id === 'PAY-HUTANG-001',
    fetchStartedAtEpoch
  } = params;

  const nowMs = Date.now();
  pruneExpiredRecentDebtPaymentMutations(nowMs);

  const isDeletedOrRecentlyDeleted = (id: string): boolean => {
    if (deletedIds.has(id)) return true;
    const recent = recentDebtPaymentMutations.get(id);
    return Boolean(recent && recent.op === 'delete');
  };

  const localValid = (local || []).filter((p) => {
    const id = String(p?.id || '').trim();
    return Boolean(id) && !isDemoId(id) && !isDeletedOrRecentlyDeleted(id);
  });

  const remoteValid = (remote || []).filter((p) => {
    const id = String(p?.id || '').trim();
    return Boolean(id) && !isDemoId(id) && !isDeletedOrRecentlyDeleted(id);
  });

  // Safeguard: Jangan pernah mengosongkan data lokal jika cloud mengembalikan array kosong transien
  if (remoteValid.length === 0 && localValid.length > 0 && syncedOnce) {
    const localToUpload = localValid.filter((p) => pendingIds.has(String(p.id).trim()));
    return {
      merged: deduplicateDebtPayments(localValid),
      localToUpload
    };
  }

  const localById = new Map<string, DebtPaymentRecord>();
  for (const p of localValid) {
    const id = String(p.id).trim();
    const existing = localById.get(id);
    if (!existing || getDebtPaymentFreshnessMs(p) >= getDebtPaymentFreshnessMs(existing)) {
      localById.set(id, p);
    }
  }

  // Ensure very recent local upserts (even if state closure was slightly behind) are present in localById
  for (const [id, entry] of recentDebtPaymentMutations.entries()) {
    if (entry.op !== 'upsert' || !entry.record || isDemoId(id) || deletedIds.has(id)) continue;
    const existing = localById.get(id);
    if (!existing || getDebtPaymentFreshnessMs(entry.record) >= getDebtPaymentFreshnessMs(existing)) {
      localById.set(id, entry.record);
    }
  }

  const remoteIds = new Set(remoteValid.map((p) => String(p.id).trim()));
  const remoteHasData = remoteIds.size > 0;

  const localToUpload: DebtPaymentRecord[] = [];
  for (const p of localById.values()) {
    const id = String(p.id).trim();
    if (pendingIds.has(id) || (!syncedOnce && !remoteHasData && !remoteIds.has(id))) {
      localToUpload.push(p);
    }
  }

  const mergedMap = new Map<string, DebtPaymentRecord>();

  // 1. Seed protected local records (pendingSync, initial local seed, or recent local mutations
  //    that happened during/after an in-flight fetch so confirmCloudSync race can never drop them)
  for (const [id, localRec] of localById.entries()) {
    const recent = recentDebtPaymentMutations.get(id);
    const isProtectedRecent = Boolean(
      recent &&
        recent.op === 'upsert' &&
        (fetchStartedAtEpoch === undefined || recent.epoch > fetchStartedAtEpoch || nowMs - recent.mutatedAtMs <= RECENT_DEBT_PAYMENT_MUTATION_TTL_MS)
    );
    if (
      pendingIds.has(id) ||
      (!syncedOnce && !remoteHasData) ||
      isProtectedRecent
    ) {
      mergedMap.set(id, localRec);
    }
  }

  // 2. Merge remote records monotonically (never let an older remote/cached row overwrite a newer local row)
  for (const remoteRec of remoteValid) {
    const id = String(remoteRec.id).trim();
    const localRec = localById.get(id);

    if (pendingIds.has(id) && localRec) {
      mergedMap.set(id, localRec);
      continue;
    }

    const recent = recentDebtPaymentMutations.get(id);
    if (recent && recent.op === 'upsert' && localRec) {
      const remoteMs = getDebtPaymentFreshnessMs(remoteRec);
      const localMs = getDebtPaymentFreshnessMs(localRec);
      const mutatedAfterFetchStarted =
        fetchStartedAtEpoch !== undefined && recent.epoch > fetchStartedAtEpoch;
      if (mutatedAfterFetchStarted || localMs >= remoteMs) {
        mergedMap.set(id, localRec);
        continue;
      }
    }

    if (localRec) {
      const remoteMs = getDebtPaymentFreshnessMs(remoteRec);
      const localMs = getDebtPaymentFreshnessMs(localRec);
      if (localMs > remoteMs) {
        // Local record has a strictly newer updatedAt/createdAt than the incoming snapshot
        mergedMap.set(id, localRec);
        continue;
      }
    }

    mergedMap.set(id, remoteRec);
  }

  return {
    merged: deduplicateDebtPayments(Array.from(mergedMap.values())),
    localToUpload
  };
}

export function deduplicateDebtPayments(list: DebtPaymentRecord[]): DebtPaymentRecord[] {
  const deleted = getDeletedIdsSet('debt_payments');
  const map = new Map<string, DebtPaymentRecord>();
  for (const item of list) {
    const id = String(item?.id || '').trim();
    if (!id || deleted.has(id)) continue;
    const existing = map.get(id);
    if (!existing || getDebtPaymentFreshnessMs(item) >= getDebtPaymentFreshnessMs(existing)) {
      map.set(id, item);
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    const dateDiff = String(b.paymentDate || '').localeCompare(String(a.paymentDate || ''));
    if (dateDiff !== 0) return dateDiff;
    const tsDiff = parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt);
    if (tsDiff !== 0) return tsDiff;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });
}

export function deduplicateCashFlows(list: CashFlowRecord[]): CashFlowRecord[] {
  const deleted = getDeletedIdsSet('cash_flows');
  const map = new Map<string, CashFlowRecord>();
  for (const item of list) {
    const id = String(item?.id || '').trim();
    if (!id || deleted.has(id)) continue;
    const existing = map.get(id);
    const itemMs = Math.max(parseTimestampMs(item.updatedAt), parseTimestampMs(item.createdAt));
    const existingMs = existing
      ? Math.max(parseTimestampMs(existing.updatedAt), parseTimestampMs(existing.createdAt))
      : 0;
    if (!existing || itemMs >= existingMs) {
      map.set(id, item);
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    const dateDiff = String(b.date || '').localeCompare(String(a.date || ''));
    if (dateDiff !== 0) return dateDiff;
    const timeDiff = normalizeTimeForSort(b.time).localeCompare(normalizeTimeForSort(a.time));
    if (timeDiff !== 0) return timeDiff;
    const tsDiff = parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt);
    if (tsDiff !== 0) return tsDiff;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });
}
