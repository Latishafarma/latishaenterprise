import React, { useState, useMemo, useEffect, useRef, useDeferredValue } from 'react';
import {
  CreditCard,
  TrendingDown,
  TrendingUp,
  AlertTriangle,
  Clock,
  CheckCircle2,
  Search,
  Filter,
  DollarSign,
  ArrowUpRight,
  ArrowDownLeft,
  Calendar,
  Building2,
  User,
  FileText,
  Printer,
  X,
  Plus,
  RefreshCw,
  Wallet,
  Receipt,
  ExternalLink,
  Database,
  Copy,
  Check,
  Code2,
  AlertCircle,
  Edit2,
  Trash2,
  Landmark,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ChevronDown,
  ChevronUp,
  Eye,
  Package
} from 'lucide-react';
import {
  PurchaseInvoice,
  Transaction,
  DebtPaymentRecord,
  ReceivablePaymentRecord,
  CashFlowRecord,
  Supplier,
  Mitra,
  Branch,
  ConsignmentSaleLedgerEntry,
  ConsignmentSettlementRecord
} from '../types';
import { ConsignmentSettlementPayload } from './ConsignmentView';
import { useFacilityProfiles, formatPharmacyAddress } from '../utils/facilityProfileHelper';
import {
  buildRegisteredPaymentMethodOptions,
  getReceivablePaymentMethods
} from '../utils/paymentMethodHelper';
import { openPrintWindow } from '../utils/printHelper';
import { PaginationControls } from './PaginationControls';
import { demoGetItem, demoSetItem, getScopedStorageKey, isDemoMode } from '../utils/demoSandbox';
import { getEffectiveQuotaPolicy } from '../utils/supabaseQuotaConfig';
import {
  getSupabaseClient,
  getSupabaseConfig,
  DEFAULT_DEBT_PAYMENT_TABLE,
  getMonotonicRowTimestamp,
  fetchPurchaseInvoicesFromSupabase,
  syncPurchaseInvoiceToSupabase,
  seedPurchaseInvoicesToSupabase,
  deletePurchaseInvoiceFromSupabase,
  isDemoPurchaseInvoiceId,
  isOpeningDebtInvoice,
  isOpeningReceivableTransaction,
  fetchTransactionsFromSupabase,
  syncTransactionToSupabase,
  seedTransactionsToSupabase,
  deleteTransactionsFromSupabase,
  fetchDebtPaymentsFromSupabase,
  syncDebtPaymentToSupabase,
  seedDebtPaymentsToSupabase,
  deleteDebtPaymentFromSupabase,
  subscribeDebtPaymentsRealtime,
  isDemoDebtPaymentId,
  fetchReceivablePaymentsFromSupabase,
  syncReceivablePaymentToSupabase,
  seedReceivablePaymentsToSupabase,
  deleteReceivablePaymentFromSupabase,
  subscribeReceivablePaymentsRealtime,
  isDemoReceivablePaymentId,
  fetchCashFlowsFromSupabase,
  syncCashFlowToSupabase,
  seedCashFlowsToSupabase,
  deleteCashFlowFromSupabase,
  subscribeCashFlowsRealtime,
  isDemoCashFlowId,
  clearSupabaseTableSchemaCache,
  SUPABASE_DEBT_RECEIVABLE_SQL_SCHEMA
} from '../utils/supabaseClient';
import {
  getCachedTableItems,
  upsertCachedTableItem,
  deleteCachedTableIds
} from '../utils/supabaseSyncCache';
import {
  confirmCloudDeletes,
  confirmCloudSync,
  getDeletedIdsSet,
  getPendingDeleteIds,
  getPendingSyncIdsSet,
  hasCompletedInitialCloudSync,
  markInitialCloudSyncCompleted,
  markIdsDeleted,
  markIdsPendingSync,
  recordRemoteDeletedId
} from '../utils/deletionRegistry';
import {
  purgeCleanedDuplicateDebtAndCashRows,
  mergePurchaseInvoiceProtectingLunas,
  reconcilePurchaseInvoicesWithPayments,
  resolvePurchaseInvoiceDate,
  deduplicateDebtPayments,
  deduplicateCashFlows,
  getDebtPaymentMutationEpoch,
  recordLocalDebtPaymentMutation,
  mergeDebtPaymentLists
} from '../utils/debtSyncHelper';
import { useIsOwnerAdmin } from '../utils/roleAccess';
import {
  CashFlowCorrectionModal,
  CashFlowCorrectionPayload
} from './CashFlowCorrectionModal';
import {
  CashFlowPeriodChartPanel,
  CASH_FLOW_MONTH_OPTIONS,
  extractCashFlowDateParts
} from './CashFlowPeriodChartPanel';

interface DebtReceivableViewProps {
  purchaseInvoices: PurchaseInvoice[];
  transactions: Transaction[];
  suppliers?: Supplier[];
  mitraList?: Mitra[];
  branches?: Branch[];
  currentBranch?: Branch;
  onUpdatePurchaseInvoices: (
    invoices: PurchaseInvoice[],
    options?: { skipRemoteUpload?: boolean }
  ) => void;
  onDeleteOpeningDebtRecord?: (id: string) => void;
  onUpdateTransactions: (
    transactions: Transaction[],
    options?: { skipRemoteUpload?: boolean }
  ) => void;
  onDeleteOpeningReceivableRecord?: (id: string) => void;
  userName?: string;
  onAddAuditLog?: (module: string, action: string) => void;
  isDemoSandbox?: boolean;
  consignmentSalesLedger?: ConsignmentSaleLedgerEntry[];
  consignmentSettlements?: ConsignmentSettlementRecord[];
  onSettleConsignment?: (payload: ConsignmentSettlementPayload) => Promise<void> | void;
  onNavigateToConsignment?: () => void;
}

export const DebtReceivableView: React.FC<DebtReceivableViewProps> = ({
  purchaseInvoices,
  transactions,
  suppliers = [],
  mitraList = [],
  branches = [],
  currentBranch,
  onUpdatePurchaseInvoices,
  onDeleteOpeningDebtRecord,
  onUpdateTransactions,
  onDeleteOpeningReceivableRecord,
  userName = 'apt. Mardin, S.Farm',
  onAddAuditLog,
  isDemoSandbox = false,
  consignmentSalesLedger = [],
  consignmentSettlements = [],
  onSettleConsignment,
  onNavigateToConsignment
}) => {
  const { pharmacyProfile } = useFacilityProfiles();
  const pharmacyFullAddress = formatPharmacyAddress(pharmacyProfile);
  const receivablePaymentOptions = useMemo(
    () => buildRegisteredPaymentMethodOptions(getReceivablePaymentMethods(pharmacyProfile)),
    [pharmacyProfile]
  );
  // Navigation sub-tab
  const [activeTab, setActiveTab] = useState<'hutang' | 'piutang' | 'konsinyasi' | 'riwayat'>('hutang');
  const [consignmentSelectedIds, setConsignmentSelectedIds] = useState<string[]>([]);
  const [consignmentPayModalOpen, setConsignmentPayModalOpen] = useState(false);
  const [consignmentPayAmount, setConsignmentPayAmount] = useState(0);
  const [consignmentPayMethod, setConsignmentPayMethod] = useState<string>(
    () => buildRegisteredPaymentMethodOptions(getReceivablePaymentMethods(pharmacyProfile))[0]?.value || ''
  );
  const [consignmentPayRef, setConsignmentPayRef] = useState('');
  const [consignmentPayNotes, setConsignmentPayNotes] = useState('');
  const [consignmentPayDate, setConsignmentPayDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [consignmentFeedback, setConsignmentFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (receivablePaymentOptions.length === 0) {
      if (consignmentPayMethod) setConsignmentPayMethod('');
      return;
    }
    if (!receivablePaymentOptions.some((o) => o.value === consignmentPayMethod)) {
      setConsignmentPayMethod(receivablePaymentOptions[0].value);
    }
  }, [receivablePaymentOptions, consignmentPayMethod]);

  const activeConsignmentLedger = useMemo(
    () => (consignmentSalesLedger || []).filter((l) => l.transactionStatus !== 'DIBATALKAN'),
    [consignmentSalesLedger]
  );
  const unpaidConsignmentLedger = useMemo(
    () => activeConsignmentLedger.filter((l) => l.paymentStatus !== 'Lunas' && l.remainingAmount > 0),
    [activeConsignmentLedger]
  );
  const totalUnpaidConsignment = useMemo(
    () => unpaidConsignmentLedger.reduce((sum, l) => sum + Math.max(0, Number(l.remainingAmount) || 0), 0),
    [unpaidConsignmentLedger]
  );
  const selectedConsignmentEntries = useMemo(
    () => unpaidConsignmentLedger.filter((l) => consignmentSelectedIds.includes(l.id)),
    [unpaidConsignmentLedger, consignmentSelectedIds]
  );
  const selectedConsignmentSum = useMemo(
    () => selectedConsignmentEntries.reduce((sum, l) => sum + Math.max(0, Number(l.remainingAmount) || 0), 0),
    [selectedConsignmentEntries]
  );

  useEffect(() => {
    const refreshCashFlowFromStorage = () => {
      try {
        purgeCleanedDuplicateDebtAndCashRows();
        const raw = demoGetItem('latisha_cash_flow');
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setCashFlowRecords(deduplicateCashFlows(parsed));
        }
      } catch {}
    };
    const handleStorageSync = (e: StorageEvent) => {
      if (!e.key) return;
      purgeCleanedDuplicateDebtAndCashRows();
      const debtKey = getScopedStorageKey('latisha_debt_payments');
      const recKey = getScopedStorageKey('latisha_receivable_payments');
      const cfKey = getScopedStorageKey('latisha_cash_flow');
      if (e.key === debtKey && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) setDebtPayments(deduplicateDebtPayments(parsed));
        } catch {}
      } else if (e.key === recKey && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) setReceivablePayments(parsed);
        } catch {}
      } else if (e.key === cfKey && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) setCashFlowRecords(deduplicateCashFlows(parsed));
        } catch {}
      }
    };
    window.addEventListener('latisha-cashflow-updated', refreshCashFlowFromStorage);
    window.addEventListener('storage', handleStorageSync);
    return () => {
      window.removeEventListener('latisha-cashflow-updated', refreshCashFlowFromStorage);
      window.removeEventListener('storage', handleStorageSync);
    };
  }, []);

  // Search and filters
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'belum_lunas' | 'sebagian' | 'lunas' | 'overdue'>('all');
  const [debtSourceFilter, setDebtSourceFilter] = useState<'all' | 'purchase' | 'opening'>('all');
  const [receivableSourceFilter, setReceivableSourceFilter] = useState<'all' | 'sales' | 'opening'>('all');
  const [cashSearchTerm, setCashSearchTerm] = useState('');
  const [cashTypeFilter, setCashTypeFilter] = useState<'ALL' | 'IN' | 'OUT'>('ALL');
  const [cashPeriodMonth, setCashPeriodMonth] = useState<string>('ALL');
  const [cashPeriodYear, setCashPeriodYear] = useState<string>('ALL');
  const deferredCashSearch = useDeferredValue(cashSearchTerm);
  const [debtSortKey, setDebtSortKey] = useState<'date' | 'dueDate' | null>(null);
  const [debtSortOrder, setDebtSortOrder] = useState<'asc' | 'desc'>('asc');
  const [showPbfSummaryPanel, setShowPbfSummaryPanel] = useState<boolean>(true);

  // Local storage + IndexedDB cache for payment history and cash flow ledger
  const [debtPayments, setDebtPayments] = useState<DebtPaymentRecord[]>(() => {
    try {
      purgeCleanedDuplicateDebtAndCashRows();
      let localList: DebtPaymentRecord[] = [];
      const saved = demoGetItem('latisha_debt_payments');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          localList = deduplicateDebtPayments(parsed.filter((p) => p?.id && p.id !== 'PAY-HUTANG-001'));
        }
      }
      if (!isDemoMode()) {
        const dpTableName = getSupabaseConfig().debtPaymentTable || DEFAULT_DEBT_PAYMENT_TABLE;
        const cachedList = getCachedTableItems<DebtPaymentRecord>(dpTableName).filter(
          (p) => p?.id && !isDemoDebtPaymentId(p.id)
        );
        if (cachedList.length > 0) {
          const { merged } = mergeDebtPaymentLists({
            remote: cachedList,
            local: localList,
            pendingIds: getPendingSyncIdsSet('debt_payments'),
            deletedIds: getDeletedIdsSet('debt_payments'),
            syncedOnce: hasCompletedInitialCloudSync('debt_payments'),
            isDemoId: isDemoDebtPaymentId
          });
          return merged;
        }
      }
      return localList;
    } catch (e) {}
    return [];
  });
  const debtPaymentsRef = useRef<DebtPaymentRecord[]>(debtPayments);
  debtPaymentsRef.current = debtPayments;

  const [receivablePayments, setReceivablePayments] = useState<ReceivablePaymentRecord[]>(() => {
    try {
      const saved = demoGetItem('latisha_receivable_payments');
      if (saved) {
        const list: ReceivablePaymentRecord[] = JSON.parse(saved);
        const deletedRp = getDeletedIdsSet('receivable_payments');
        return list.filter((p) => p.id !== 'PAY-PIUTANG-001' && !deletedRp.has(String(p.id).trim()));
      }
    } catch (e) {}
    return [];
  });

  const [cashFlowRecords, setCashFlowRecords] = useState<CashFlowRecord[]>(() => {
    try {
      purgeCleanedDuplicateDebtAndCashRows();
      const saved = demoGetItem('latisha_cash_flow');
      if (saved) {
        const list: CashFlowRecord[] = JSON.parse(saved);
        return deduplicateCashFlows(list.filter((c) => !['CSH-001', 'CSH-002'].includes(c.id)));
      }
    } catch (e) {}
    return [];
  });

  // Supabase Sync & Table Setup State
  const [isSyncingSupabase, setIsSyncingSupabase] = useState<boolean>(false);
  const [isProcessingDebtPayment, setIsProcessingDebtPayment] = useState<boolean>(false);
  const isOwnerAdmin = useIsOwnerAdmin();
  const [needsTableSetup, setNeedsTableSetup] = useState<boolean>(false);
  const [showSqlModal, setShowSqlModal] = useState<boolean>(false);
  const [copiedSql, setCopiedSql] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');
  const [paymentError, setPaymentError] = useState<string | null>(null);

  // Persist local ledger state safely (never overwrite populated localStorage with stale empty [] on mount)
  const didMountLedgerPersistRef = useRef(false);
  useEffect(() => {
    if (!didMountLedgerPersistRef.current) return;
    try {
      if (debtPayments.length === 0) {
        const existingRaw = demoGetItem('latisha_debt_payments');
        const deletedSet = getDeletedIdsSet('debt_payments');
        if (existingRaw) {
          const parsed = JSON.parse(existingRaw);
          if (
            Array.isArray(parsed) &&
            parsed.some((p: any) => p?.id && !isDemoDebtPaymentId(p.id) && !deletedSet.has(String(p.id).trim()))
          ) {
            return;
          }
        }
      }
      demoSetItem('latisha_debt_payments', JSON.stringify(debtPayments));
    } catch {}
  }, [debtPayments]);

  useEffect(() => {
    if (!didMountLedgerPersistRef.current) return;
    try {
      if (receivablePayments.length === 0) {
        const existingRaw = demoGetItem('latisha_receivable_payments');
        const deletedSet = getDeletedIdsSet('receivable_payments');
        if (existingRaw) {
          const parsed = JSON.parse(existingRaw);
          if (
            Array.isArray(parsed) &&
            parsed.some((p: any) => p?.id && !isDemoReceivablePaymentId(p.id) && !deletedSet.has(String(p.id).trim()))
          ) {
            return;
          }
        }
      }
      demoSetItem('latisha_receivable_payments', JSON.stringify(receivablePayments));
    } catch {}
  }, [receivablePayments]);

  useEffect(() => {
    if (!didMountLedgerPersistRef.current) {
      didMountLedgerPersistRef.current = true;
      return;
    }
    try {
      if (cashFlowRecords.length === 0) {
        const existingRaw = demoGetItem('latisha_cash_flow');
        const deletedSet = getDeletedIdsSet('cash_flows');
        if (existingRaw) {
          const parsed = JSON.parse(existingRaw);
          if (
            Array.isArray(parsed) &&
            parsed.some((c: any) => c?.id && !isDemoCashFlowId(c.id) && !deletedSet.has(String(c.id).trim()))
          ) {
            return;
          }
        }
      }
      demoSetItem('latisha_cash_flow', JSON.stringify(cashFlowRecords));
    } catch {}
  }, [cashFlowRecords]);

  // Listen to background sync from App.tsx so DebtReceivableView stays 100% live across all accounts
  useEffect(() => {
    const handleGlobalDebtReceivableSynced = () => {
      try {
        const deletedDp = getDeletedIdsSet('debt_payments');
        const deletedRp = getDeletedIdsSet('receivable_payments');
        const deletedCf = getDeletedIdsSet('cash_flows');

        let incomingDp: DebtPaymentRecord[] | null = null;
        if (!isDemoMode()) {
          const dpTableName = getSupabaseConfig().debtPaymentTable || DEFAULT_DEBT_PAYMENT_TABLE;
          const cachedDp = getCachedTableItems<DebtPaymentRecord>(dpTableName).filter(
            (p) => p?.id && !isDemoDebtPaymentId(p.id)
          );
          if (cachedDp.length > 0) {
            incomingDp = cachedDp;
          }
        }
        if (!incomingDp) {
          const rawDp = demoGetItem('latisha_debt_payments');
          if (rawDp) {
            const parsedDp: DebtPaymentRecord[] = JSON.parse(rawDp);
            if (Array.isArray(parsedDp)) incomingDp = parsedDp;
          }
        }
        if (incomingDp) {
          const pendingDp = getPendingSyncIdsSet('debt_payments');
          const syncedDpOnce = hasCompletedInitialCloudSync('debt_payments');
          setDebtPayments((prev) => {
            const { merged } = mergeDebtPaymentLists({
              remote: incomingDp!,
              local: prev,
              pendingIds: pendingDp,
              deletedIds: deletedDp,
              syncedOnce: syncedDpOnce,
              isDemoId: isDemoDebtPaymentId
            });
            if (
              merged.length === 0 &&
              prev.some((p) => p?.id && !isDemoDebtPaymentId(p.id) && !deletedDp.has(String(p.id).trim()))
            ) {
              return prev;
            }
            return JSON.stringify(prev) === JSON.stringify(merged) ? prev : merged;
          });
        }

        const rawRp = demoGetItem('latisha_receivable_payments');
        if (rawRp) {
          const parsedRp: ReceivablePaymentRecord[] = JSON.parse(rawRp);
          if (Array.isArray(parsedRp)) {
            const filteredRp = parsedRp
              .filter((p) => p?.id && p.id !== 'PAY-PIUTANG-001' && !deletedRp.has(String(p.id).trim()))
              .sort((a, b) => (b.createdAt || b.paymentDate || '').localeCompare(a.createdAt || a.paymentDate || ''));
            setReceivablePayments((prev) => {
              if (
                filteredRp.length === 0 &&
                prev.some((p) => p?.id && !isDemoReceivablePaymentId(p.id) && !deletedRp.has(String(p.id).trim()))
              ) {
                return prev;
              }
              return JSON.stringify(prev) === JSON.stringify(filteredRp) ? prev : filteredRp;
            });
          }
        }

        const rawCf = demoGetItem('latisha_cash_flow');
        if (rawCf) {
          const parsedCf: CashFlowRecord[] = JSON.parse(rawCf);
          if (Array.isArray(parsedCf)) {
            const filteredCf = deduplicateCashFlows(
              parsedCf.filter(
                (c) => c?.id && !['CSH-001', 'CSH-002'].includes(c.id) && !deletedCf.has(String(c.id).trim())
              )
            );
            setCashFlowRecords((prev) => {
              if (
                filteredCf.length === 0 &&
                prev.some((c) => c?.id && !isDemoCashFlowId(c.id) && !deletedCf.has(String(c.id).trim()))
              ) {
                return prev;
              }
              return JSON.stringify(prev) === JSON.stringify(filteredCf) ? prev : filteredCf;
            });
          }
        }

        setLastSyncedAt(
          new Date().toLocaleTimeString('id-ID', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
          })
        );
      } catch {}
    };

    window.addEventListener('latisha_debt_receivable_synced', handleGlobalDebtReceivableSynced);
    return () => {
      window.removeEventListener('latisha_debt_receivable_synced', handleGlobalDebtReceivableSynced);
    };
  }, []);

  // Two-way Supabase Real-Time Integration for Hutang, Piutang & Buku Kas (disabled in Demo Mode)
  useEffect(() => {
    if (isDemoSandbox || isDemoMode()) return;
    const client = getSupabaseClient();
    if (!client) return;

    purgeCleanedDuplicateDebtAndCashRows();

    let cancelled = false;
    let debtPayChannel: ReturnType<typeof subscribeDebtPaymentsRealtime> = null;
    let recPayChannel: ReturnType<typeof subscribeReceivablePaymentsRealtime> = null;
    let cashFlowChannel: ReturnType<typeof subscribeCashFlowsRealtime> = null;

    // 1. Sync Riwayat Pembayaran Hutang PBF (pembayaran_hutang) — verifikasi fingerprint ringan
    void (async () => {
      try {
        const pendingDeleteDpIds = getPendingDeleteIds('debt_payments');
        if (pendingDeleteDpIds.length > 0) {
          await Promise.all(
            pendingDeleteDpIds.map((delId) =>
              deleteDebtPaymentFromSupabase(delId)
                .then((dRes) => {
                  if (dRes.success) confirmCloudDeletes('debt_payments', [delId]);
                })
                .catch(() => {})
            )
          );
        }
        if (cancelled || isDemoMode()) return;

        const mountDpFetchEpoch = getDebtPaymentMutationEpoch();
        const res = await fetchDebtPaymentsFromSupabase({ forceRefresh: true });
        if (cancelled || isDemoMode()) return;
        if (res.needsTableSetup) setNeedsTableSetup(true);

        const deletedDpSet = getDeletedIdsSet('debt_payments');
        const pendingDpSet = getPendingSyncIdsSet('debt_payments');
        const syncedDpOnce = hasCompletedInitialCloudSync('debt_payments');
        const latestLocalDp = debtPaymentsRef.current;

        if (res.data && res.data.length > 0) {
          const { merged, localToUpload } = mergeDebtPaymentLists({
            remote: res.data,
            local: latestLocalDp,
            pendingIds: pendingDpSet,
            deletedIds: deletedDpSet,
            syncedOnce: syncedDpOnce,
            isDemoId: isDemoDebtPaymentId,
            fetchStartedAtEpoch: mountDpFetchEpoch
          });
          if (localToUpload.length > 0) {
            seedDebtPaymentsToSupabase(localToUpload)
              .then((seedRes) => {
                if (seedRes.success) confirmCloudSync('debt_payments', localToUpload.map((d) => d.id));
              })
              .catch(() => {});
          }
          setDebtPayments((prev) => {
            const { merged: finalMerged } = mergeDebtPaymentLists({
              remote: merged,
              local: prev,
              pendingIds: getPendingSyncIdsSet('debt_payments'),
              deletedIds: getDeletedIdsSet('debt_payments'),
              syncedOnce: true,
              isDemoId: isDemoDebtPaymentId,
              fetchStartedAtEpoch: mountDpFetchEpoch
            });
            try {
              demoSetItem('latisha_debt_payments', JSON.stringify(finalMerged));
            } catch {}
            return JSON.stringify(prev) === JSON.stringify(finalMerged) ? prev : finalMerged;
          });
          markInitialCloudSyncCompleted('debt_payments');
          setLastSyncedAt(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        } else if (res.isEmpty && !res.needsTableSetup && !syncedDpOnce) {
          const localValid = latestLocalDp.filter(
            (d) => d.id && !isDemoDebtPaymentId(d.id) && !deletedDpSet.has(d.id)
          );
          if (localValid.length > 0) {
            seedDebtPaymentsToSupabase(localValid)
              .then((seedRes) => {
                if (seedRes.success) confirmCloudSync('debt_payments', localValid.map((d) => d.id));
              })
              .catch(() => {});
            markInitialCloudSyncCompleted('debt_payments');
          }
        }

        if (!res.needsTableSetup && !cancelled) {
          debtPayChannel = subscribeDebtPaymentsRealtime(
            (newRec) => {
              if (isDemoMode() || isDemoDebtPaymentId(newRec.id)) return;
              if (getDeletedIdsSet('debt_payments').has(newRec.id)) return;
              setDebtPayments((prev) => {
                if (prev.some((r) => r.id === newRec.id)) {
                  return prev.map((r) => (r.id === newRec.id ? newRec : r));
                }
                return [newRec, ...prev];
              });
            },
            (updatedRec) => {
              if (isDemoMode() || isDemoDebtPaymentId(updatedRec.id)) return;
              if (getDeletedIdsSet('debt_payments').has(updatedRec.id)) return;
              setDebtPayments((prev) => prev.map((r) => (r.id === updatedRec.id ? updatedRec : r)));
            },
            (delId) => {
              if (isDemoMode()) return;
              recordRemoteDeletedId('debt_payments', delId);
              setDebtPayments((prev) => prev.filter((r) => r.id !== delId));
            }
          );
        }
      } catch {}
    })();

    // 2. Sync Riwayat Pelunasan Piutang POS (pelunasan_piutang)
    fetchReceivablePaymentsFromSupabase().then((res) => {
      if (cancelled || isDemoMode()) return;
      if (res.needsTableSetup) setNeedsTableSetup(true);

      const deletedRpSet = getDeletedIdsSet('receivable_payments');
      const pendingRpSet = getPendingSyncIdsSet('receivable_payments');
      const syncedRpOnce = hasCompletedInitialCloudSync('receivable_payments');
      const localValid = receivablePayments.filter(
        (r) => r.id && !isDemoReceivablePaymentId(r.id) && !deletedRpSet.has(r.id)
      );
      if (res.data && res.data.length > 0) {
        const remoteValid = res.data.filter((r) => r.id && !deletedRpSet.has(r.id));
        const remoteIds = new Set(remoteValid.map((r) => r.id));
        const localOnly = localValid.filter((r) => pendingRpSet.has(r.id));
        if (localOnly.length > 0) {
          seedReceivablePaymentsToSupabase(localOnly)
            .then((seedRes) => {
              if (seedRes.success) confirmCloudSync('receivable_payments', localOnly.map((r) => r.id));
            })
            .catch(() => {});
        }
        setReceivablePayments((prev) => {
          const map = new Map<string, ReceivablePaymentRecord>();
          prev
            .filter(
              (r) =>
                !isDemoReceivablePaymentId(r.id) &&
                !deletedRpSet.has(r.id) &&
                (remoteIds.has(r.id) || pendingRpSet.has(r.id))
            )
            .forEach((r) => map.set(r.id, r));
          remoteValid.forEach((r) => {
            if (!pendingRpSet.has(r.id) || !map.has(r.id)) {
              map.set(r.id, r);
            }
          });
          return Array.from(map.values()).sort((a, b) =>
            (b.createdAt || b.paymentDate).localeCompare(a.createdAt || a.paymentDate)
          );
        });
        markInitialCloudSyncCompleted('receivable_payments');
        setLastSyncedAt(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      } else if (res.isEmpty && !res.needsTableSetup && localValid.length > 0 && !syncedRpOnce) {
        seedReceivablePaymentsToSupabase(localValid)
          .then((seedRes) => {
            if (seedRes.success) confirmCloudSync('receivable_payments', localValid.map((r) => r.id));
          })
          .catch(() => {});
        markInitialCloudSyncCompleted('receivable_payments');
      }

      if (!res.needsTableSetup && !cancelled) {
        recPayChannel = subscribeReceivablePaymentsRealtime(
          (newRec) => {
            if (isDemoMode() || isDemoReceivablePaymentId(newRec.id)) return;
            if (getDeletedIdsSet('receivable_payments').has(newRec.id)) return;
            setReceivablePayments((prev) => {
              if (prev.some((r) => r.id === newRec.id)) {
                return prev.map((r) => (r.id === newRec.id ? newRec : r));
              }
              return [newRec, ...prev];
            });
          },
          (updatedRec) => {
            if (isDemoMode() || isDemoReceivablePaymentId(updatedRec.id)) return;
            if (getDeletedIdsSet('receivable_payments').has(updatedRec.id)) return;
            setReceivablePayments((prev) => prev.map((r) => (r.id === updatedRec.id ? updatedRec : r)));
          },
          (delId) => {
            if (isDemoMode()) return;
            recordRemoteDeletedId('receivable_payments', delId);
            setReceivablePayments((prev) => prev.filter((r) => r.id !== delId));
          }
        );
      }
    });

    // 3. Sync Buku Kas & Mutasi (buku_kas_mutasi)
    fetchCashFlowsFromSupabase().then((res) => {
      if (cancelled || isDemoMode()) return;
      if (res.needsTableSetup) setNeedsTableSetup(true);

      const deletedCfSet = getDeletedIdsSet('cash_flows');
      const pendingCfSet = getPendingSyncIdsSet('cash_flows');
      const syncedCfOnce = hasCompletedInitialCloudSync('cash_flows');
      let latestLocalCf: CashFlowRecord[] = [];
      try {
        const rawLocal = demoGetItem('latisha_cash_flow');
        if (rawLocal) {
          const parsed = JSON.parse(rawLocal);
          if (Array.isArray(parsed)) latestLocalCf = parsed;
        }
      } catch {}
      const localValid = latestLocalCf.filter(
        (c) => c?.id && !isDemoCashFlowId(c.id) && !deletedCfSet.has(String(c.id).trim())
      );
      if (res.data && res.data.length > 0) {
        const remoteValid = res.data.filter((c) => c.id && !deletedCfSet.has(c.id));
        const remoteIds = new Set(remoteValid.map((c) => c.id));
        const localOnly = localValid.filter((c) => pendingCfSet.has(c.id));
        if (localOnly.length > 0) {
          seedCashFlowsToSupabase(localOnly)
            .then((seedRes) => {
              if (seedRes.success) confirmCloudSync('cash_flows', localOnly.map((c) => c.id));
            })
            .catch(() => {});
        }
        setCashFlowRecords((prev) => {
          const map = new Map<string, CashFlowRecord>();
          prev
            .filter(
              (c) =>
                !isDemoCashFlowId(c.id) &&
                !deletedCfSet.has(c.id) &&
                (remoteIds.has(c.id) || pendingCfSet.has(c.id))
            )
            .forEach((c) => map.set(c.id, c));
          remoteValid.forEach((c) => {
            if (!pendingCfSet.has(c.id) || !map.has(c.id)) {
              map.set(c.id, c);
            }
          });
          const next = deduplicateCashFlows(Array.from(map.values()));
          return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
        });
        markInitialCloudSyncCompleted('cash_flows');
        setLastSyncedAt(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      } else if (res.isEmpty && !res.needsTableSetup && localValid.length > 0 && !syncedCfOnce) {
        seedCashFlowsToSupabase(localValid)
          .then((seedRes) => {
            if (seedRes.success) confirmCloudSync('cash_flows', localValid.map((c) => c.id));
          })
          .catch(() => {});
        markInitialCloudSyncCompleted('cash_flows');
      }

      if (!res.needsTableSetup && !cancelled) {
        cashFlowChannel = subscribeCashFlowsRealtime(
          (newCf) => {
            if (isDemoMode() || isDemoCashFlowId(newCf.id)) return;
            if (getDeletedIdsSet('cash_flows').has(newCf.id)) return;
            setCashFlowRecords((prev) => {
              if (prev.some((c) => c.id === newCf.id)) {
                return prev.map((c) => (c.id === newCf.id ? newCf : c));
              }
              return [newCf, ...prev];
            });
          },
          (updatedCf) => {
            if (isDemoMode() || isDemoCashFlowId(updatedCf.id)) return;
            if (getDeletedIdsSet('cash_flows').has(updatedCf.id)) return;
            setCashFlowRecords((prev) => prev.map((c) => (c.id === updatedCf.id ? updatedCf : c)));
          },
          (delId) => {
            if (isDemoMode()) return;
            recordRemoteDeletedId('cash_flows', delId);
            setCashFlowRecords((prev) => prev.filter((c) => c.id !== delId));
          }
        );
      }
    });

    return () => {
      cancelled = true;
      const activeClient = getSupabaseClient();
      if (activeClient) {
        if (debtPayChannel) activeClient.removeChannel(debtPayChannel);
        if (recPayChannel) activeClient.removeChannel(recPayChannel);
        if (cashFlowChannel) activeClient.removeChannel(cashFlowChannel);
      }
    };
  }, [isDemoSandbox]);

  // Lightweight throttled delta-sync when switching to Buku Kas sub-tab (0 wasted egress when unchanged)
  const lastCashSubTabSyncAtRef = useRef<number>(0);
  useEffect(() => {
    if (activeTab !== 'riwayat' || isDemoSandbox || isDemoMode()) return;
    const now = Date.now();
    const subTabCooldownMs = getEffectiveQuotaPolicy().debtSubTabCooldownMs;
    if (now - lastCashSubTabSyncAtRef.current < subTabCooldownMs) return;
    lastCashSubTabSyncAtRef.current = now;

    let cancelled = false;
    fetchCashFlowsFromSupabase()
      .then((res) => {
        if (cancelled || isDemoMode() || res.error || !res.data || res.data.length === 0) return;
        const deletedCfSet = getDeletedIdsSet('cash_flows');
        const pendingCfSet = getPendingSyncIdsSet('cash_flows');
        const remoteValid = res.data.filter((c) => c.id && !deletedCfSet.has(c.id));
        const remoteIds = new Set(remoteValid.map((c) => c.id));
        setCashFlowRecords((prev) => {
          const map = new Map<string, CashFlowRecord>();
          prev
            .filter(
              (c) =>
                !isDemoCashFlowId(c.id) &&
                !deletedCfSet.has(c.id) &&
                (remoteIds.has(c.id) || pendingCfSet.has(c.id))
            )
            .forEach((c) => map.set(c.id, c));
          remoteValid.forEach((c) => {
            if (!pendingCfSet.has(c.id) || !map.has(c.id)) {
              map.set(c.id, c);
            }
          });
          const next = deduplicateCashFlows(Array.from(map.values()));
          return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
        });
        setLastSyncedAt(
          new Date().toLocaleTimeString('id-ID', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
          })
        );
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [activeTab, isDemoSandbox]);

  // Manual 2-way synchronization handler for all Hutang & Piutang tables
  const handleManualSyncSupabase = async () => {
    if (isDemoSandbox || isDemoMode()) {
      showToast('Mode Demo / Sandbox aktif. Sinkronisasi Supabase produksi dinonaktifkan.');
      return;
    }

    setIsSyncingSupabase(true);
    try {
      clearSupabaseTableSchemaCache();

      // Replay pending deletes first so deleted records never resurrect
      const pendingDeleteInvIds = getPendingDeleteIds('purchase_invoices');
      if (pendingDeleteInvIds.length > 0) {
        for (const delId of pendingDeleteInvIds) {
          const delRes = await deletePurchaseInvoiceFromSupabase(delId).catch(() => ({
            success: false
          }));
          if (delRes.success) confirmCloudDeletes('purchase_invoices', [delId]);
        }
      }

      const pendingDeleteTrxIds = getPendingDeleteIds('transactions');
      if (pendingDeleteTrxIds.length > 0) {
        const delTrxRes = await deleteTransactionsFromSupabase(pendingDeleteTrxIds).catch(() => ({
          success: false
        }));
        if (delTrxRes.success) confirmCloudDeletes('transactions', pendingDeleteTrxIds);
      }

      const pendingDeleteDpIds = getPendingDeleteIds('debt_payments');
      if (pendingDeleteDpIds.length > 0) {
        await Promise.all(
          pendingDeleteDpIds.map((delId) =>
            deleteDebtPaymentFromSupabase(delId)
              .then((res) => {
                if (res.success) confirmCloudDeletes('debt_payments', [delId]);
              })
              .catch(() => {})
          )
        );
      }

      const pendingDeleteRpIds = getPendingDeleteIds('receivable_payments');
      if (pendingDeleteRpIds.length > 0) {
        await Promise.all(
          pendingDeleteRpIds.map((delId) =>
            deleteReceivablePaymentFromSupabase(delId)
              .then((res) => {
                if (res.success) confirmCloudDeletes('receivable_payments', [delId]);
              })
              .catch(() => {})
          )
        );
      }

      const pendingDeleteCfIds = getPendingDeleteIds('cash_flows');
      if (pendingDeleteCfIds.length > 0) {
        await Promise.all(
          pendingDeleteCfIds.map((delId) =>
            deleteCashFlowFromSupabase(delId)
              .then((res) => {
                if (res.success) confirmCloudDeletes('cash_flows', [delId]);
              })
              .catch(() => {})
          )
        );
      }

      const manualDpFetchEpoch = getDebtPaymentMutationEpoch();
      const [invRes, trxRes, debtPayRes, recPayRes, cfRes] = await Promise.all([
        fetchPurchaseInvoicesFromSupabase({ forceRefresh: true, forceFull: false }),
        fetchTransactionsFromSupabase({ forceRefresh: true, forceFull: false }),
        fetchDebtPaymentsFromSupabase({ forceRefresh: true, forceFull: true }),
        fetchReceivablePaymentsFromSupabase({ forceRefresh: true, forceFull: true }),
        fetchCashFlowsFromSupabase({ forceRefresh: true, forceFull: true })
      ]);

      const anyMissingTable = Boolean(
        invRes.needsTableSetup ||
          debtPayRes.needsTableSetup ||
          recPayRes.needsTableSetup ||
          cfRes.needsTableSetup
      );
      setNeedsTableSetup(anyMissingTable);

      if (anyMissingTable) {
        setShowSqlModal(true);
        setIsSyncingSupabase(false);
        return;
      }

      // 1. Merge & seed PurchaseInvoices (faktur_pembelian) secara tombstone-safe
      const deletedInvSet = getDeletedIdsSet('purchase_invoices');
      const pendingInvSyncSet = getPendingSyncIdsSet('purchase_invoices');
      const syncedOnceBefore = hasCompletedInitialCloudSync('purchase_invoices');
      const remoteInvAll = invRes.data || [];

      const stubbornInvIds = remoteInvAll
        .filter((inv) => inv.id && deletedInvSet.has(inv.id))
        .map((inv) => inv.id);
      if (stubbornInvIds.length > 0) {
        await Promise.all(
          stubbornInvIds.map((sid) =>
            deletePurchaseInvoiceFromSupabase(sid)
              .then((dRes) => {
                if (dRes.success) confirmCloudDeletes('purchase_invoices', [sid]);
              })
              .catch(() => {})
          )
        );
      }

      purgeCleanedDuplicateDebtAndCashRows();

      const remoteInvClean = remoteInvAll.filter(
        (inv) => inv.id && !isDemoPurchaseInvoiceId(inv.id) && !deletedInvSet.has(inv.id)
      );
      const remoteInvIds = new Set(remoteInvClean.map((inv) => inv.id));
      const localInvValid = purchaseInvoices.filter(
        (inv) => inv.id && !isDemoPurchaseInvoiceId(inv.id) && !deletedInvSet.has(inv.id)
      );
      const localInvMap = new Map<string, PurchaseInvoice>();
      localInvValid.forEach((inv) => localInvMap.set(inv.id, inv));

      const downgradedToReupload: PurchaseInvoice[] = [];
      const invMap = new Map<string, PurchaseInvoice>();
      remoteInvClean.forEach((inv) => {
        const { merged, needsUpload } = mergePurchaseInvoiceProtectingLunas(inv, localInvMap.get(inv.id));
        invMap.set(inv.id, merged);
        if (needsUpload) downgradedToReupload.push(merged);
      });

      const localInvUploadMap = new Map<string, PurchaseInvoice>();
      localInvValid
        .filter((inv) => pendingInvSyncSet.has(inv.id) || (!syncedOnceBefore && !remoteInvIds.has(inv.id)))
        .forEach((inv) => localInvUploadMap.set(inv.id, inv));
      downgradedToReupload.forEach((inv) => {
        if (!localInvUploadMap.has(inv.id)) localInvUploadMap.set(inv.id, inv);
      });

      const localInvToUpload = Array.from(localInvUploadMap.values());
      if (localInvToUpload.length > 0) {
        const seedInvRes = await seedPurchaseInvoicesToSupabase(localInvToUpload);
        if (seedInvRes.needsTableSetup) {
          setNeedsTableSetup(true);
          setShowSqlModal(true);
          setIsSyncingSupabase(false);
          return;
        }
        if (seedInvRes.success) {
          confirmCloudSync(
            'purchase_invoices',
            localInvToUpload.map((inv) => inv.id)
          );
        }
      }

      localInvToUpload.forEach((inv) => {
        if (!invMap.has(inv.id) || pendingInvSyncSet.has(inv.id)) {
          invMap.set(inv.id, inv);
        }
      });
      let mergedInvoices = Array.from(invMap.values()).sort((a, b) =>
        (b.date || '').localeCompare(a.date || '')
      );
      markInitialCloudSyncCompleted('purchase_invoices');

      // 2. Merge & seed Transactions (riwayat_penjualan) secara tombstone-safe & preserve shippingFee
      if (trxRes.data) {
        const deletedTrxSet = getDeletedIdsSet('transactions');
        const pendingTrxSyncSet = getPendingSyncIdsSet('transactions');
        const localTrxMap = new Map<string, Transaction>();
        transactions
          .filter((t) => t.id && !deletedTrxSet.has(t.id))
          .forEach((t) => localTrxMap.set(t.id, t));

        const pendingLocalTrx = Array.from(localTrxMap.values()).filter((t) =>
          pendingTrxSyncSet.has(t.id)
        );
        if (pendingLocalTrx.length > 0) {
          const seedTrxRes = await seedTransactionsToSupabase(pendingLocalTrx).catch(() => ({
            success: false
          }));
          if (seedTrxRes.success) {
            confirmCloudSync(
              'transactions',
              pendingLocalTrx.map((t) => t.id)
            );
          }
        }

        const trxMap = new Map<string, Transaction>(localTrxMap);
        trxRes.data.forEach((remoteTrx) => {
          if (!remoteTrx.id || deletedTrxSet.has(remoteTrx.id)) return;
          if (pendingTrxSyncSet.has(remoteTrx.id) && localTrxMap.has(remoteTrx.id)) {
            trxMap.set(remoteTrx.id, localTrxMap.get(remoteTrx.id)!);
            return;
          }
          const localMatch = localTrxMap.get(remoteTrx.id);
          trxMap.set(remoteTrx.id, {
            ...remoteTrx,
            shippingFee:
              remoteTrx.shippingFee !== undefined
                ? remoteTrx.shippingFee
                : localMatch?.shippingFee
          });
        });
        const mergedTrx = Array.from(trxMap.values());
        onUpdateTransactions(mergedTrx, { skipRemoteUpload: true });
      }

      // 3. Merge & seed DebtPayments (pembayaran_hutang) secara tombstone-safe & monotonik
      const deletedDpSet = getDeletedIdsSet('debt_payments');
      const pendingDpSet = getPendingSyncIdsSet('debt_payments');
      const syncedDpOnce = hasCompletedInitialCloudSync('debt_payments');
      const { merged: mergedDebtPays, localToUpload: dpLocalToUpload } = mergeDebtPaymentLists({
        remote: debtPayRes.data || [],
        local: debtPaymentsRef.current,
        pendingIds: pendingDpSet,
        deletedIds: deletedDpSet,
        syncedOnce: syncedDpOnce,
        isDemoId: isDemoDebtPaymentId,
        fetchStartedAtEpoch: manualDpFetchEpoch
      });
      if (dpLocalToUpload.length > 0) {
        const seedDpRes = await seedDebtPaymentsToSupabase(dpLocalToUpload);
        if (seedDpRes.success) {
          confirmCloudSync('debt_payments', dpLocalToUpload.map((d) => d.id));
        }
      }
      setDebtPayments(mergedDebtPays);
      try {
        demoSetItem('latisha_debt_payments', JSON.stringify(mergedDebtPays));
      } catch {}
      markInitialCloudSyncCompleted('debt_payments');

      // Reconcile any invoice whose pembayaran_hutang already equals or exceeds totalTagihan
      if (mergedDebtPays.length > 0 && mergedInvoices.length > 0) {
        const reconciled = reconcilePurchaseInvoicesWithPayments(mergedInvoices, mergedDebtPays);
        mergedInvoices = reconciled.invoices;
        if (reconciled.repairedInvoices.length > 0) {
          const repairedIds = reconciled.repairedInvoices.map((i) => i.id).filter(Boolean);
          const repRes = await seedPurchaseInvoicesToSupabase(reconciled.repairedInvoices);
          if (repRes.success && repairedIds.length > 0) {
            confirmCloudSync('purchase_invoices', repairedIds);
          }
        }
      }
      onUpdatePurchaseInvoices(mergedInvoices, { skipRemoteUpload: true });

      // 4. Merge & seed ReceivablePayments (pelunasan_piutang) secara tombstone-safe
      const deletedRpSet = getDeletedIdsSet('receivable_payments');
      const pendingRpSet = getPendingSyncIdsSet('receivable_payments');
      const syncedRpOnce = hasCompletedInitialCloudSync('receivable_payments');
      const remoteRpValid = (recPayRes.data || []).filter((r) => r.id && !deletedRpSet.has(r.id));
      const remoteRpIds = new Set(remoteRpValid.map((r) => r.id));
      const remoteRpHasData = remoteRpIds.size > 0;
      const rpLocalToUpload = receivablePayments.filter(
        (r) =>
          r.id &&
          !isDemoReceivablePaymentId(r.id) &&
          !deletedRpSet.has(r.id) &&
          (pendingRpSet.has(r.id) || (!syncedRpOnce && !remoteRpHasData && !remoteRpIds.has(r.id)))
      );
      if (rpLocalToUpload.length > 0) {
        const seedRpRes = await seedReceivablePaymentsToSupabase(rpLocalToUpload);
        if (seedRpRes.success) {
          confirmCloudSync('receivable_payments', rpLocalToUpload.map((r) => r.id));
        }
      }
      const rpMap = new Map<string, ReceivablePaymentRecord>();
      rpLocalToUpload.forEach((r) => rpMap.set(r.id, r));
      remoteRpValid.forEach((r) => {
        if (!pendingRpSet.has(r.id) || !rpMap.has(r.id)) {
          rpMap.set(r.id, r);
        }
      });
      const mergedRecPays = Array.from(rpMap.values()).sort((a, b) =>
        (b.createdAt || b.paymentDate).localeCompare(a.createdAt || a.paymentDate)
      );
      setReceivablePayments(mergedRecPays);
      markInitialCloudSyncCompleted('receivable_payments');

      // 5. Merge & seed CashFlowRecords (buku_kas_mutasi) secara tombstone-safe & anti-empty-wipe
      const deletedCfSet = getDeletedIdsSet('cash_flows');
      const pendingCfSet = getPendingSyncIdsSet('cash_flows');
      const syncedCfOnce = hasCompletedInitialCloudSync('cash_flows');
      const remoteCfValid = (cfRes.data || []).filter((c) => c.id && !deletedCfSet.has(c.id));
      const localCfValid = cashFlowRecords.filter(
        (c) => c.id && !isDemoCashFlowId(c.id) && !deletedCfSet.has(c.id)
      );
      let mergedCashFlows: CashFlowRecord[];
      if (remoteCfValid.length === 0 && localCfValid.length > 0 && syncedCfOnce && !cfRes.error) {
        // Safeguard: cegah wipe saat cloud mengembalikan kosong transien
        mergedCashFlows = deduplicateCashFlows(localCfValid);
      } else {
        const remoteCfIds = new Set(remoteCfValid.map((c) => c.id));
        const remoteCfHasData = remoteCfIds.size > 0;
        const cfLocalToUpload = localCfValid.filter(
          (c) =>
            pendingCfSet.has(c.id) || (!syncedCfOnce && !remoteCfHasData && !remoteCfIds.has(c.id))
        );
        if (cfLocalToUpload.length > 0) {
          const seedCfRes = await seedCashFlowsToSupabase(cfLocalToUpload);
          if (seedCfRes.success) {
            confirmCloudSync('cash_flows', cfLocalToUpload.map((c) => c.id));
          }
        }
        const cfMap = new Map<string, CashFlowRecord>();
        cfLocalToUpload.forEach((c) => cfMap.set(c.id, c));
        remoteCfValid.forEach((c) => {
          if (!pendingCfSet.has(c.id) || !cfMap.has(c.id)) {
            cfMap.set(c.id, c);
          }
        });
        mergedCashFlows = deduplicateCashFlows(Array.from(cfMap.values()));
        setCashFlowRecords(mergedCashFlows);
        if (remoteCfValid.length > 0 || cfLocalToUpload.length > 0) {
          markInitialCloudSyncCompleted('cash_flows');
        }
      }

      setLastSyncedAt(
        new Date().toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit'
        })
      );
      showToast(
        `Sinkronisasi Supabase berhasil! ${mergedInvoices.length} Hutang/Faktur PBF, ${mergedDebtPays.length} Bayar Hutang, ${mergedRecPays.length} Pelunasan Piutang & ${mergedCashFlows.length} Buku Kas tersinkronisasi.`
      );
    } catch (err: any) {
      showToast(`Gagal sinkronisasi Supabase: ${err?.message || String(err)}`);
    } finally {
      setIsSyncingSupabase(false);
    }
  };

  // Modal States
  const [selectedInvoiceForPay, setSelectedInvoiceForPay] = useState<PurchaseInvoice | null>(null);
  const [selectedTrxForPay, setSelectedTrxForPay] = useState<Transaction | null>(null);
  const [receiptData, setReceiptData] = useState<{
    type: 'HUTANG' | 'PIUTANG';
    title: string;
    receiptNo: string;
    date: string;
    partyName: string;
    referenceNo: string;
    amount: number;
    paymentMethod: string;
    petugas: string;
    notes: string;
    previousBalance: number;
    remainingBalance: number;
  } | null>(null);

  // APJ / Owner CashFlow Correction Modal States (lazy-mounted only when open)
  const [editingCashFlow, setEditingCashFlow] = useState<CashFlowRecord | null>(null);
  const [isSavingCashFlowCorrection, setIsSavingCashFlowCorrection] = useState<boolean>(false);

  // Opening Distributor Debt (Hutang Awal) Modal States
  const [isOpeningDebtModalOpen, setIsOpeningDebtModalOpen] = useState(false);
  const [editingOpeningDebtId, setEditingOpeningDebtId] = useState<string | null>(null);
  const [openingDebtError, setOpeningDebtError] = useState<string | null>(null);
  const [isSavingOpeningDebt, setIsSavingOpeningDebt] = useState(false);
  const [deleteOpeningTarget, setDeleteOpeningTarget] = useState<PurchaseInvoice | null>(null);

  // Opening Receivable (Piutang Awal) Modal States
  const [isOpeningReceivableModalOpen, setIsOpeningReceivableModalOpen] = useState(false);
  const [editingOpeningReceivableId, setEditingOpeningReceivableId] = useState<string | null>(null);
  const [openingReceivableError, setOpeningReceivableError] = useState<string | null>(null);
  const [isSavingOpeningReceivable, setIsSavingOpeningReceivable] = useState(false);
  const [deleteOpeningReceivableTarget, setDeleteOpeningReceivableTarget] = useState<Transaction | null>(null);

  // Searchable Mitra Faskes combobox states for Opening Receivable Modal
  const openingMitraContainerRef = useRef<HTMLDivElement | null>(null);
  const [openingMitraSearch, setOpeningMitraSearch] = useState('');
  const [isOpeningMitraDropdownOpen, setIsOpeningMitraDropdownOpen] = useState(false);
  const [isMitraSearchFiltering, setIsMitraSearchFiltering] = useState(false);
  const [activeMitraIndex, setActiveMitraIndex] = useState(0);

  const [openingReceivableForm, setOpeningReceivableForm] = useState<{
    customerMode: 'mitra' | 'custom';
    selectedMitraId: string;
    customerName: string;
    customerPhone: string;
    customerAddress: string;
    referenceNo: string;
    date: string;
    term: string;
    dueDate: string;
    totalTagihan: number;
    priorPaidAmount: number;
    branchId: string;
    notes: string;
  }>({
    customerMode: mitraList.length > 0 ? 'mitra' : 'custom',
    selectedMitraId: '',
    customerName: '',
    customerPhone: '',
    customerAddress: '',
    referenceNo: '',
    date: new Date().toISOString().split('T')[0],
    term: '30 Hari',
    dueDate: '',
    totalTagihan: 0,
    priorPaidAmount: 0,
    branchId: currentBranch?.id || branches[0]?.id || 'BR-01',
    notes: ''
  });

  const filteredOpeningMitra = useMemo(() => {
    const q = isMitraSearchFiltering ? openingMitraSearch.trim().toLowerCase() : '';
    if (!q) return mitraList;
    return mitraList.filter((m) => {
      return (
        m.name.toLowerCase().includes(q) ||
        (m.picName || '').toLowerCase().includes(q) ||
        (m.phone || '').toLowerCase().includes(q) ||
        (m.address || '').toLowerCase().includes(q) ||
        (m.category || '').toLowerCase().includes(q)
      );
    });
  }, [mitraList, openingMitraSearch, isMitraSearchFiltering]);

  const selectedOpeningMitra = useMemo(
    () => mitraList.find((m) => m.id === openingReceivableForm.selectedMitraId) || null,
    [mitraList, openingReceivableForm.selectedMitraId]
  );

  useEffect(() => {
    if (!isOpeningMitraDropdownOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        openingMitraContainerRef.current &&
        !openingMitraContainerRef.current.contains(event.target as Node)
      ) {
        setIsOpeningMitraDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpeningMitraDropdownOpen]);

  // Multi-select Checkbox States (Hutang PBF & Piutang)
  const [selectedDebtIds, setSelectedDebtIds] = useState<string[]>([]);
  const [isBulkPayDebtModalOpen, setIsBulkPayDebtModalOpen] = useState(false);
  const [bulkDebtAmounts, setBulkDebtAmounts] = useState<Record<string, number>>({});
  const [bulkDebtForm, setBulkDebtForm] = useState({
    paymentMethod: '',
    paymentDate: new Date().toISOString().split('T')[0],
    referenceNo: '',
    notes: ''
  });
  const [bulkDebtError, setBulkDebtError] = useState<string | null>(null);

  const [selectedReceivableIds, setSelectedReceivableIds] = useState<string[]>([]);
  const [detailReceivableTrxId, setDetailReceivableTrxId] = useState<string | null>(null);
  const [isBulkPayReceivableModalOpen, setIsBulkPayReceivableModalOpen] = useState(false);
  const [bulkReceivableAmounts, setBulkReceivableAmounts] = useState<Record<string, number>>({});
  const [bulkReceivableForm, setBulkReceivableForm] = useState({
    paymentMethod: '',
    paymentDate: new Date().toISOString().split('T')[0],
    referenceNo: '',
    notes: ''
  });
  const [bulkReceivableError, setBulkReceivableError] = useState<string | null>(null);
  // Custom Termin Tempo Options (default + user-added persisted locally)
  const DEFAULT_DEBT_TERMS = useMemo(
    () => [
      { label: 'Cash / COD', days: 0 },
      { label: '14 Hari', days: 14 },
      { label: '30 Hari', days: 30 },
      { label: '60 Hari', days: 60 }
    ],
    []
  );
  const [customDebtTerms, setCustomDebtTerms] = useState<{ label: string; days: number }[]>(() => {
    try {
      const saved = demoGetItem('latisha_custom_debt_terms_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter(
            (t: any) => t && typeof t.label === 'string' && t.label.trim() && Number.isFinite(Number(t.days))
          );
        }
      }
    } catch {}
    return [];
  });
  const [isAddingCustomTerm, setIsAddingCustomTerm] = useState(false);
  const [newCustomTermLabel, setNewCustomTermLabel] = useState('');
  const [newCustomTermDays, setNewCustomTermDays] = useState<number>(45);
  const [customTermError, setCustomTermError] = useState<string | null>(null);

  useEffect(() => {
    try {
      demoSetItem('latisha_custom_debt_terms_v1', JSON.stringify(customDebtTerms));
      if (!isDemoSandbox && !isDemoMode()) {
        const savedPharm = demoGetItem('latisha_pharmacy_profile');
        if (savedPharm) {
          const parsedPharm = JSON.parse(savedPharm);
          if (JSON.stringify(parsedPharm.customDebtTerms || []) !== JSON.stringify(customDebtTerms)) {
            const nextPharm = { ...parsedPharm, customDebtTerms };
            demoSetItem('latisha_pharmacy_profile', JSON.stringify(nextPharm));
            if (typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent('latisha_custom_metadata_updated', {
                  detail: { customDebtTerms }
                })
              );
            }
          }
        }
      }
    } catch {}
  }, [customDebtTerms, isDemoSandbox]);

  useEffect(() => {
    const syncTermsFromStorage = () => {
      try {
        const saved = demoGetItem('latisha_custom_debt_terms_v1');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) {
            const cleaned = parsed.filter(
              (t: any) => t && typeof t.label === 'string' && t.label.trim() && Number.isFinite(Number(t.days))
            );
            setCustomDebtTerms((prev) =>
              JSON.stringify(prev) === JSON.stringify(cleaned) ? prev : cleaned
            );
          }
        }
      } catch {}
    };
    window.addEventListener('latisha_profile_updated', syncTermsFromStorage);
    window.addEventListener('storage', syncTermsFromStorage);
    return () => {
      window.removeEventListener('latisha_profile_updated', syncTermsFromStorage);
      window.removeEventListener('storage', syncTermsFromStorage);
    };
  }, []);

  // Searchable Distributor / PBF combobox states for Opening Debt Modal
  const openingSupplierContainerRef = useRef<HTMLDivElement | null>(null);
  const [openingSupplierSearch, setOpeningSupplierSearch] = useState('');
  const [isOpeningSupplierDropdownOpen, setIsOpeningSupplierDropdownOpen] = useState(false);
  const [isSupplierSearchFiltering, setIsSupplierSearchFiltering] = useState(false);
  const [activeSupplierIndex, setActiveSupplierIndex] = useState(0);

  const [openingDebtForm, setOpeningDebtForm] = useState<{
    supplierMode: 'master' | 'custom';
    selectedSupplierId: string;
    pbfName: string;
    invoiceNo: string;
    date: string;
    term: PurchaseInvoice['term'];
    dueDate: string;
    salesman: string;
    totalTagihan: number;
    priorPaidAmount: number;
    branchId: string;
    notes: string;
  }>({
    supplierMode: suppliers.length > 0 ? 'master' : 'custom',
    selectedSupplierId: '',
    pbfName: '',
    invoiceNo: '',
    date: new Date().toISOString().split('T')[0],
    term: '30 Hari',
    dueDate: '',
    salesman: '',
    totalTagihan: 0,
    priorPaidAmount: 0,
    branchId: currentBranch?.id || branches[0]?.id || 'BR-01',
    notes: ''
  });

  const filteredOpeningSuppliers = useMemo(() => {
    const q = isSupplierSearchFiltering ? openingSupplierSearch.trim().toLowerCase() : '';
    if (!q) return suppliers;
    return suppliers.filter((sup) => {
      const nameMatch = sup.name.toLowerCase().includes(q);
      const picMatch = (sup.picName || '').toLowerCase().includes(q);
      const phoneMatch = (sup.phone || '').toLowerCase().includes(q);
      const addrMatch = (sup.address || '').toLowerCase().includes(q);
      const idMatch = (sup.id || '').toLowerCase().includes(q);
      const licenseMatch = (sup.licenseNo || '').toLowerCase().includes(q);
      return nameMatch || picMatch || phoneMatch || addrMatch || idMatch || licenseMatch;
    });
  }, [suppliers, openingSupplierSearch, isSupplierSearchFiltering]);

  const selectedOpeningSupplier = useMemo(
    () => suppliers.find((s) => s.id === openingDebtForm.selectedSupplierId) || null,
    [suppliers, openingDebtForm.selectedSupplierId]
  );

  useEffect(() => {
    if (!isOpeningSupplierDropdownOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        openingSupplierContainerRef.current &&
        !openingSupplierContainerRef.current.contains(event.target as Node)
      ) {
        setIsOpeningSupplierDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpeningSupplierDropdownOpen]);

  const parseTermDays = (termStr: string, customList = customDebtTerms): number => {
    const clean = (termStr || '').trim();
    if (!clean) return 0;
    let storedCustom: { label: string; days: number }[] = [];
    try {
      const saved = demoGetItem('latisha_custom_debt_terms_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          storedCustom = parsed.filter(
            (t: any) => t && typeof t.label === 'string' && t.label.trim() && Number.isFinite(Number(t.days))
          );
        }
      }
    } catch {}
    const allKnown = [...DEFAULT_DEBT_TERMS, ...customList, ...storedCustom];
    const matched = allKnown.find((t) => t.label.trim().toLowerCase() === clean.toLowerCase());
    if (matched) return Math.max(0, Number(matched.days) || 0);
    if (/cod|cash|tunai/i.test(clean)) return 0;
    const dayMatch = clean.match(/(\d+)\s*hari/i);
    if (dayMatch) return parseInt(dayMatch[1], 10);
    const netMatch = clean.match(/net\s*(\d+)/i);
    if (netMatch) return parseInt(netMatch[1], 10);
    const weekMatch = clean.match(/(\d+)\s*minggu/i);
    if (weekMatch) return parseInt(weekMatch[1], 10) * 7;
    const monthMatch = clean.match(/(\d+)\s*bulan/i);
    if (monthMatch) return parseInt(monthMatch[1], 10) * 30;
    return 0;
  };

  const allDebtTermOptions = useMemo(() => {
    const map = new Map<string, { label: string; days: number }>();
    [...DEFAULT_DEBT_TERMS, ...customDebtTerms].forEach((t) => {
      const key = t.label.trim().toLowerCase();
      if (key) map.set(key, { label: t.label.trim(), days: Math.max(0, Number(t.days) || 0) });
    });
    const curTerm = (openingDebtForm.term || '').trim();
    if (curTerm && !map.has(curTerm.toLowerCase())) {
      map.set(curTerm.toLowerCase(), { label: curTerm, days: parseTermDays(curTerm) });
    }
    return Array.from(map.values());
  }, [DEFAULT_DEBT_TERMS, customDebtTerms, openingDebtForm.term]);

  // Metode Pembayaran Hutang PBF mengikuti daftar terdaftar di Menu Metode Pembayaran (tanpa daftar bawaan statis)
  const DEFAULT_DEBT_PAYMENT_METHODS = useMemo(
    () =>
      receivablePaymentOptions.map((opt) => ({
        value: opt.value,
        label: opt.optionLabel
      })),
    [receivablePaymentOptions]
  );
  const [customDebtPaymentMethods, setCustomDebtPaymentMethods] = useState<string[]>(() => {
    try {
      const saved = demoGetItem('latisha_custom_debt_payment_methods_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed
            .filter((m: unknown): m is string => typeof m === 'string' && m.trim().length > 0)
            .map((m) => m.trim());
        }
      }
    } catch {}
    return [];
  });
  const [hiddenDefaultDebtPaymentMethods, setHiddenDefaultDebtPaymentMethods] = useState<string[]>(() => {
    try {
      const saved = demoGetItem('latisha_hidden_debt_payment_methods_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed
            .filter((m: unknown): m is string => typeof m === 'string' && m.trim().length > 0)
            .map((m) => m.trim());
        }
      }
    } catch {}
    return [];
  });
  const paymentMethodDropdownRef = useRef<HTMLDivElement | null>(null);
  const [isPaymentMethodDropdownOpen, setIsPaymentMethodDropdownOpen] = useState(false);
  const [isAddingCustomPaymentMethod, setIsAddingCustomPaymentMethod] = useState(false);
  const [newCustomPaymentMethodName, setNewCustomPaymentMethodName] = useState('');
  const [customPaymentMethodError, setCustomPaymentMethodError] = useState<string | null>(null);

  useEffect(() => {
    try {
      demoSetItem('latisha_custom_debt_payment_methods_v1', JSON.stringify(customDebtPaymentMethods));
    } catch {}
  }, [customDebtPaymentMethods]);

  useEffect(() => {
    try {
      demoSetItem(
        'latisha_hidden_debt_payment_methods_v1',
        JSON.stringify(hiddenDefaultDebtPaymentMethods)
      );
    } catch {}
  }, [hiddenDefaultDebtPaymentMethods]);

  useEffect(() => {
    if (!isPaymentMethodDropdownOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        paymentMethodDropdownRef.current &&
        !paymentMethodDropdownRef.current.contains(event.target as Node)
      ) {
        setIsPaymentMethodDropdownOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsPaymentMethodDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isPaymentMethodDropdownOpen]);

  // Form State for Payment
  const [paymentForm, setPaymentForm] = useState({
    amount: 0,
    paymentMethod: '',
    paymentDate: new Date().toISOString().split('T')[0],
    referenceNo: '',
    notes: ''
  });

  useEffect(() => {
    if (receivablePaymentOptions.length === 0) {
      if (bulkReceivableForm.paymentMethod) {
        setBulkReceivableForm((prev) => ({ ...prev, paymentMethod: '' }));
      }
      return;
    }
    if (
      bulkReceivableForm.paymentMethod &&
      !receivablePaymentOptions.some((o) => o.value === bulkReceivableForm.paymentMethod)
    ) {
      setBulkReceivableForm((prev) => ({
        ...prev,
        paymentMethod: receivablePaymentOptions[0].value
      }));
    }
  }, [receivablePaymentOptions, bulkReceivableForm.paymentMethod]);

  const allDebtPaymentMethodOptions = useMemo(() => {
    const hiddenSet = new Set(hiddenDefaultDebtPaymentMethods.map((m) => m.trim().toLowerCase()));
    const map = new Map<string, { value: string; label: string; isDefault?: boolean }>();
    DEFAULT_DEBT_PAYMENT_METHODS.forEach((m) => {
      if (!hiddenSet.has(m.value.toLowerCase())) {
        map.set(m.value.toLowerCase(), { ...m, isDefault: true });
      }
    });
    customDebtPaymentMethods.forEach((m) => {
      const clean = m.trim();
      const key = clean.toLowerCase();
      if (key && !map.has(key)) {
        map.set(key, { value: clean, label: clean, isDefault: false });
      }
    });
    const curMethod = (paymentForm.paymentMethod || '').trim();
    if (curMethod && !map.has(curMethod.toLowerCase()) && !hiddenSet.has(curMethod.toLowerCase())) {
      map.set(curMethod.toLowerCase(), { value: curMethod, label: curMethod, isDefault: false });
    }
    return Array.from(map.values());
  }, [
    DEFAULT_DEBT_PAYMENT_METHODS,
    customDebtPaymentMethods,
    hiddenDefaultDebtPaymentMethods,
    paymentForm.paymentMethod
  ]);

  // Toast / Feedback notification
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4500);
  };

  // Helper: check if a date is overdue
  const isOverdue = (dueDateStr?: string) => {
    if (!dueDateStr) return false;
    const due = new Date(dueDateStr).getTime();
    const today = new Date().setHours(0, 0, 0, 0);
    return due < today;
  };

  // Helper: days remaining
  const getDaysRemaining = (dueDateStr?: string) => {
    if (!dueDateStr) return null;
    const due = new Date(dueDateStr).getTime();
    const today = new Date().setHours(0, 0, 0, 0);
    const diff = Math.ceil((due - today) / (1000 * 60 * 60 * 24));
    return diff;
  };

  // 1. DATA HUTANG (Dari purchaseInvoices yang sudah diproses, kecualikan yang sudah dihapus, sinkronkan dengan pembayaran_hutang)
  const debtItems = useMemo(() => {
    const deletedInvIds = getDeletedIdsSet('purchase_invoices');
    const deletedDpIds = getDeletedIdsSet('debt_payments');
    const paidFromLedgerByInv = new Map<string, number>();
    debtPayments.forEach((dp) => {
      if (!dp?.invoiceId || !dp?.id || deletedDpIds.has(String(dp.id).trim())) return;
      const amt = Math.max(0, Number(dp.amount) || 0);
      if (amt > 0) {
        paidFromLedgerByInv.set(dp.invoiceId, (paidFromLedgerByInv.get(dp.invoiceId) || 0) + amt);
      }
    });

    return purchaseInvoices
      .filter(
        (inv) =>
          inv?.id &&
          !deletedInvIds.has(String(inv.id).trim()) &&
          inv.processingStatus !== 'DRAFT'
      )
      .map((inv) => {
        const total = Math.max(0, Number(inv.totalTagihan) || 0);
        const rawPaid =
          inv.paidAmount !== undefined
            ? Number(inv.paidAmount) || 0
            : inv.status === 'Lunas'
            ? total
            : 0;
        const ledgerPaid = paidFromLedgerByInv.get(inv.id) || 0;
        const paid =
          inv.status === 'Lunas'
            ? Math.max(rawPaid, ledgerPaid, total)
            : Math.max(rawPaid, Math.min(total, ledgerPaid));
        const rawRemaining =
          inv.remainingAmount !== undefined
            ? Math.max(0, Number(inv.remainingAmount) || 0)
            : Math.max(0, total - paid);
        const remaining =
          inv.status === 'Lunas' || (total > 0 && paid >= total)
            ? 0
            : Math.min(rawRemaining, Math.max(0, total - paid));
        const effectiveStatus: PurchaseInvoice['status'] =
          inv.status === 'Lunas' || (total > 0 && remaining <= 0)
            ? 'Lunas'
            : paid > 0
            ? 'Sebagian'
            : 'Belum Lunas';
        const overdue = effectiveStatus !== 'Lunas' && remaining > 0 && isOverdue(inv.dueDate);
        const days = getDaysRemaining(inv.dueDate);

        return {
          ...inv,
          status: effectiveStatus,
          paidAmount: paid,
          remainingAmount: remaining,
          calculatedPaid: paid,
          calculatedRemaining: remaining,
          isOverdue: overdue,
          daysRemaining: days
        };
      });
  }, [purchaseInvoices, debtPayments]);

  // 2. DATA PIUTANG (Dari transactions & Pencatatan Piutang Awal, kecualikan yang dihapus/dibatalkan/diretur)
  // Menangkap transaksi tempo, faktur penjualan mitra, piutang awal, atau transaksi dengan sisa piutang > 0
  const receivableItems = useMemo(() => {
    const deletedTrxIds = getDeletedIdsSet('transactions');
    return transactions
      .filter((trx) => {
        if (!trx?.id || deletedTrxIds.has(String(trx.id).trim())) return false;
        if (trx.status === 'Draft' || trx.status === 'Dibatalkan' || trx.status === 'Diretur') return false;
        if (isOpeningReceivableTransaction(trx)) return true;
        const isTempoMethod =
          trx.paymentMethod?.toLowerCase().includes('tempo') ||
          trx.paymentMethod?.toLowerCase().includes('piutang') ||
          trx.paymentMethod?.toLowerCase().includes('kredit');
        const isFaktur = trx.type === 'FAKTUR_PENJUALAN' || trx.type === 'MITRA';
        const hasUnpaid = trx.paymentStatus === 'Belum Lunas' || trx.paymentStatus === 'Sebagian' || trx.paymentStatus === 'Tempo';
        const isNotFullyPaid = (trx.remainingAmount !== undefined && trx.remainingAmount > 0) || (trx.payAmount < trx.total && isTempoMethod);

        return isTempoMethod || isFaktur || hasUnpaid || isNotFullyPaid || trx.dueDate;
      })
      .map((trx) => {
        const total = trx.total;
        let paid = trx.paidAmount !== undefined ? trx.paidAmount : (trx.payAmount || 0);
        if (trx.paymentStatus === 'Lunas') {
          paid = total;
        }
        const remaining = trx.remainingAmount !== undefined ? trx.remainingAmount : Math.max(0, total - paid);
        const overdue = remaining > 0 && isOverdue(trx.dueDate);
        const days = getDaysRemaining(trx.dueDate);

        let finalStatus = trx.paymentStatus || 'Belum Lunas';
        if (remaining <= 0) {
          finalStatus = 'Lunas';
        } else if (paid > 0) {
          finalStatus = 'Sebagian';
        }

        return {
          ...trx,
          calculatedPaid: paid,
          calculatedRemaining: remaining,
          calculatedStatus: finalStatus,
          isOverdue: overdue,
          daysRemaining: days
        };
      });
  }, [transactions]);

  // KPI Calculations
  const totalDebtUnpaid = useMemo(() => {
    return debtItems.reduce((acc, it) => acc + (it.status !== 'Lunas' ? it.calculatedRemaining : 0), 0);
  }, [debtItems]);

  const totalDebtCount = useMemo(() => {
    return debtItems.filter((it) => it.status !== 'Lunas').length;
  }, [debtItems]);

  const debtOverdueCount = useMemo(() => {
    return debtItems.filter((it) => it.status !== 'Lunas' && it.isOverdue).length;
  }, [debtItems]);

  const totalReceivableUnpaid = useMemo(() => {
    return receivableItems.reduce((acc, it) => acc + (it.calculatedStatus !== 'Lunas' ? it.calculatedRemaining : 0), 0);
  }, [receivableItems]);

  const totalReceivableCount = useMemo(() => {
    return receivableItems.filter((it) => it.calculatedStatus !== 'Lunas').length;
  }, [receivableItems]);

  const receivableOverdueCount = useMemo(() => {
    return receivableItems.filter((it) => it.calculatedStatus !== 'Lunas' && it.isOverdue).length;
  }, [receivableItems]);

  const openingDebtCount = useMemo(() => {
    return debtItems.filter((it) => isOpeningDebtInvoice(it)).length;
  }, [debtItems]);

  const openingReceivableCount = useMemo(() => {
    return receivableItems.filter((it) => isOpeningReceivableTransaction(it)).length;
  }, [receivableItems]);

  // Ringkasan hutang aktif per PBF (jatuh tempo <= 30 hari ke depan, terlambat, dan total keseluruhan)
  const pbfDebtSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        pbfName: string;
        dueIn30DaysDebt: number;
        dueIn30DaysCount: number;
        overdueDebt: number;
        overdueCount: number;
        totalDebt: number;
        invoiceCount: number;
      }
    >();

    let grandDueIn30DaysDebt = 0;
    let grandOverdueDebt = 0;
    let grandTotalDebt = 0;
    let grandInvoiceCount = 0;

    debtItems.forEach((it) => {
      if (it.status === 'Lunas' || it.calculatedRemaining <= 0) return;

      const displayName = (it.pbfName || 'Tanpa Nama PBF').trim() || 'Tanpa Nama PBF';
      const key = displayName.toLowerCase();
      const remaining = Number(it.calculatedRemaining) || 0;
      const isLate = Boolean(it.isOverdue) || (it.daysRemaining !== null && it.daysRemaining < 0);
      const isDueWithin30Days =
        !isLate && it.daysRemaining !== null && it.daysRemaining >= 0 && it.daysRemaining <= 30;

      const existing = map.get(key) || {
        pbfName: displayName,
        dueIn30DaysDebt: 0,
        dueIn30DaysCount: 0,
        overdueDebt: 0,
        overdueCount: 0,
        totalDebt: 0,
        invoiceCount: 0
      };

      existing.totalDebt += remaining;
      existing.invoiceCount += 1;
      grandTotalDebt += remaining;
      grandInvoiceCount += 1;

      if (isLate) {
        existing.overdueDebt += remaining;
        existing.overdueCount += 1;
        grandOverdueDebt += remaining;
      } else if (isDueWithin30Days) {
        existing.dueIn30DaysDebt += remaining;
        existing.dueIn30DaysCount += 1;
        grandDueIn30DaysDebt += remaining;
      }

      map.set(key, existing);
    });

    const rows = Array.from(map.values()).sort((a, b) => {
      if (b.overdueDebt !== a.overdueDebt) return b.overdueDebt - a.overdueDebt;
      if (b.dueIn30DaysDebt !== a.dueIn30DaysDebt) return b.dueIn30DaysDebt - a.dueIn30DaysDebt;
      return b.totalDebt - a.totalDebt;
    });

    return {
      rows,
      grandDueIn30DaysDebt,
      grandOverdueDebt,
      grandTotalDebt,
      grandInvoiceCount
    };
  }, [debtItems]);

  const debtPaymentStatsByInvoiceId = useMemo(() => {
    const map = new Map<string, { count: number; totalPaid: number }>();
    debtPayments.forEach((p) => {
      if (!p.invoiceId) return;
      const cur = map.get(p.invoiceId) || { count: 0, totalPaid: 0 };
      map.set(p.invoiceId, {
        count: cur.count + 1,
        totalPaid: cur.totalPaid + (Number(p.amount) || 0)
      });
    });
    return map;
  }, [debtPayments]);

  const receivablePaymentStatsByTrxId = useMemo(() => {
    const map = new Map<string, { count: number; totalPaid: number }>();
    receivablePayments.forEach((p) => {
      if (!p.transactionId) return;
      const cur = map.get(p.transactionId) || { count: 0, totalPaid: 0 };
      map.set(p.transactionId, {
        count: cur.count + 1,
        totalPaid: cur.totalPaid + (Number(p.amount) || 0)
      });
    });
    return map;
  }, [receivablePayments]);

  const receivableDetailHistoryByTrxId = useMemo(() => {
    const map = new Map<string, ReceivablePaymentRecord[]>();
    const seenIdsByTrx = new Map<string, Set<string>>();

    receivablePayments.forEach((p) => {
      if (!p.transactionId) return;
      const list = map.get(p.transactionId) || [];
      const seen = seenIdsByTrx.get(p.transactionId) || new Set<string>();
      if (!seen.has(p.id)) {
        seen.add(p.id);
        list.push(p);
        map.set(p.transactionId, list);
        seenIdsByTrx.set(p.transactionId, seen);
      }
    });

    // Fallback: lengkapi dari cashFlowRecords (type === 'IN') jika ada mutasi yang tidak punya entri receivablePayments terpisah
    cashFlowRecords.forEach((cf) => {
      if (cf.type !== 'IN') return;
      const trxId = (cf.referenceId || cf.referenceNo || '').trim();
      if (!trxId) return;
      const existing = map.get(trxId);
      if (existing && existing.length > 0) return;

      const list = existing || [];
      const seen = seenIdsByTrx.get(trxId) || new Set<string>();
      if (seen.has(cf.id)) return;
      seen.add(cf.id);
      list.push({
        id: cf.id,
        transactionId: trxId,
        customerName: cf.partyName || '-',
        paymentDate: cf.date || '',
        amount: Number(cf.amount) || 0,
        paymentMethod: cf.paymentMethod || '-',
        referenceNo: cf.referenceNo || undefined,
        notes: cf.description || undefined,
        petugas: cf.petugas || '-',
        previousBalance: Number(cf.amount) || 0,
        remainingBalance: 0,
        createdAt: cf.createdAt || ''
      });
      map.set(trxId, list);
      seenIdsByTrx.set(trxId, seen);
    });

    map.forEach((list) => {
      list.sort((a, b) => {
        const keyB = `${b.paymentDate || ''}|${b.createdAt || ''}`;
        const keyA = `${a.paymentDate || ''}|${a.createdAt || ''}`;
        return keyB.localeCompare(keyA);
      });
    });

    return map;
  }, [receivablePayments, cashFlowRecords]);

  const branchNameById = useMemo(() => {
    const map = new Map<string, string>();
    branches.forEach((b) => {
      if (b?.id) map.set(b.id, b.name);
    });
    return map;
  }, [branches]);

  const toDebtSortTimestamp = (dateStr?: string): number | null => {
    const raw = (dateStr || '').trim();
    if (!raw) return null;
    const dmyMatch = raw.match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/);
    if (dmyMatch) {
      const ts = new Date(`${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}T00:00:00`).getTime();
      return Number.isNaN(ts) ? null : ts;
    }
    const ymdPrefix = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (ymdPrefix) {
      const ts = new Date(`${ymdPrefix[1]}-${ymdPrefix[2]}-${ymdPrefix[3]}T00:00:00`).getTime();
      return Number.isNaN(ts) ? null : ts;
    }
    const parsed = Date.parse(raw);
    return Number.isNaN(parsed) ? null : parsed;
  };

  const handleToggleDebtSort = (key: 'date' | 'dueDate') => {
    if (debtSortKey === key) {
      setDebtSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setDebtSortKey(key);
      // Tgl Faktur default terbaru dulu (desc), Jatuh Tempo default terdekat/lewat tempo dulu (asc)
      setDebtSortOrder(key === 'dueDate' ? 'asc' : 'desc');
    }
    setDebtPage(1);
  };

  // Filtered & Sorted Debt List
  const filteredDebtList = useMemo(() => {
    const filtered = debtItems.filter((inv) => {
      if (debtSourceFilter === 'opening' && !isOpeningDebtInvoice(inv)) return false;
      if (debtSourceFilter === 'purchase' && isOpeningDebtInvoice(inv)) return false;

      const q = searchTerm.toLowerCase();
      const matchSearch =
        inv.invoiceNo.toLowerCase().includes(q) ||
        inv.pbfName.toLowerCase().includes(q) ||
        (inv.salesman && inv.salesman.toLowerCase().includes(q)) ||
        (inv.notes && inv.notes.toLowerCase().includes(q));

      if (!matchSearch) return false;

      if (statusFilter === 'all') return true;
      if (statusFilter === 'belum_lunas') return inv.status === 'Belum Lunas' && inv.calculatedPaid === 0;
      if (statusFilter === 'sebagian') return inv.status === 'Sebagian' || (inv.calculatedPaid > 0 && inv.calculatedRemaining > 0);
      if (statusFilter === 'lunas') return inv.status === 'Lunas';
      if (statusFilter === 'overdue') return inv.isOverdue && inv.status !== 'Lunas';

      return true;
    });

    if (!debtSortKey) return filtered;

    return [...filtered].sort((a, b) => {
      const tsA = toDebtSortTimestamp(
        debtSortKey === 'dueDate' ? a.dueDate : resolvePurchaseInvoiceDate(a)
      );
      const tsB = toDebtSortTimestamp(
        debtSortKey === 'dueDate' ? b.dueDate : resolvePurchaseInvoiceDate(b)
      );

      if (tsA === null && tsB === null) {
        return (a.invoiceNo || '').localeCompare(b.invoiceNo || '');
      }
      if (tsA === null) return 1;
      if (tsB === null) return -1;

      if (tsA !== tsB) {
        return debtSortOrder === 'asc' ? tsA - tsB : tsB - tsA;
      }
      return (a.invoiceNo || '').localeCompare(b.invoiceNo || '');
    });
  }, [debtItems, debtSourceFilter, searchTerm, statusFilter, debtSortKey, debtSortOrder]);

  // Filtered Receivable List
  const filteredReceivableList = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return receivableItems.filter((trx) => {
      if (receivableSourceFilter === 'opening' && !isOpeningReceivableTransaction(trx)) return false;
      if (receivableSourceFilter === 'sales' && isOpeningReceivableTransaction(trx)) return false;

      if (q) {
        const paymentsForTrx = receivableDetailHistoryByTrxId.get(trx.id) || [];
        const matchDirect =
          trx.id.toLowerCase().includes(q) ||
          trx.customerName.toLowerCase().includes(q) ||
          (trx.customerPhone && trx.customerPhone.toLowerCase().includes(q)) ||
          (trx.rmId && trx.rmId.toLowerCase().includes(q)) ||
          (trx.kasir && trx.kasir.toLowerCase().includes(q)) ||
          (trx.paymentMethod && trx.paymentMethod.toLowerCase().includes(q)) ||
          (trx.term && trx.term.toLowerCase().includes(q)) ||
          (trx.description && trx.description.toLowerCase().includes(q));
        const matchCollector = paymentsForTrx.some(
          (p) =>
            (p.petugas || '').toLowerCase().includes(q) ||
            (p.paymentMethod || '').toLowerCase().includes(q) ||
            (p.referenceNo || '').toLowerCase().includes(q)
        );
        if (!matchDirect && !matchCollector) return false;
      }

      if (statusFilter === 'all') return true;
      if (statusFilter === 'belum_lunas') return trx.calculatedStatus === 'Belum Lunas' || (trx.calculatedPaid === 0 && trx.calculatedRemaining > 0);
      if (statusFilter === 'sebagian') return trx.calculatedStatus === 'Sebagian' || (trx.calculatedPaid > 0 && trx.calculatedRemaining > 0);
      if (statusFilter === 'lunas') return trx.calculatedStatus === 'Lunas';
      if (statusFilter === 'overdue') return trx.isOverdue && trx.calculatedStatus !== 'Lunas';

      return true;
    });
  }, [receivableItems, receivableSourceFilter, searchTerm, statusFilter, receivableDetailHistoryByTrxId]);

  const selectedReceivableForDetail = useMemo(() => {
    if (!detailReceivableTrxId) return null;
    return receivableItems.find((t) => t.id === detailReceivableTrxId) || null;
  }, [detailReceivableTrxId, receivableItems]);

  const [debtPage, setDebtPage] = useState(1);
  const [debtPageSize, setDebtPageSize] = useState<number>(25);
  const [receivablePage, setReceivablePage] = useState(1);
  const [receivablePageSize, setReceivablePageSize] = useState<number>(25);
  const [cashPage, setCashPage] = useState(1);
  const [cashPageSize, setCashPageSize] = useState<number>(25);

  useEffect(() => {
    setDebtPage(1);
    setReceivablePage(1);
  }, [searchTerm, statusFilter, debtSourceFilter, receivableSourceFilter]);

  useEffect(() => {
    setCashPage(1);
  }, [deferredCashSearch, cashTypeFilter, cashPeriodMonth, cashPeriodYear]);

  const cashYearOptions = useMemo(() => {
    const years = new Set<number>([new Date().getFullYear()]);
    for (const cf of cashFlowRecords) {
      const parts = extractCashFlowDateParts(cf);
      if (parts) {
        const y = Number(parts.year);
        if (Number.isFinite(y) && y >= 2000 && y <= 2100) years.add(y);
      }
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [cashFlowRecords]);

  const filteredCashFlowRecords = useMemo(() => {
    const q = deferredCashSearch.trim().toLowerCase();
    const hasPeriodFilter = cashPeriodMonth !== 'ALL' || cashPeriodYear !== 'ALL';
    if (!q && cashTypeFilter === 'ALL' && !hasPeriodFilter) {
      return cashFlowRecords;
    }

    return cashFlowRecords.filter((cf) => {
      if (cashTypeFilter !== 'ALL' && cf.type !== cashTypeFilter) {
        return false;
      }
      if (hasPeriodFilter) {
        const parts = extractCashFlowDateParts(cf);
        if (!parts) return false;
        if (cashPeriodYear !== 'ALL' && parts.year !== cashPeriodYear) return false;
        if (cashPeriodMonth !== 'ALL' && parts.month !== cashPeriodMonth) return false;
      }
      if (!q) return true;

      const typeLabel = cf.type === 'IN' ? 'kas masuk' : 'kas keluar';
      const amountRaw = String(cf.amount ?? '');
      const amountFormatted = (cf.amount ?? 0).toLocaleString('id-ID');

      return (
        (cf.partyName || '').toLowerCase().includes(q) ||
        (cf.referenceNo || '').toLowerCase().includes(q) ||
        (cf.category || '').toLowerCase().includes(q) ||
        (cf.paymentMethod || '').toLowerCase().includes(q) ||
        (cf.petugas || '').toLowerCase().includes(q) ||
        (cf.date || '').toLowerCase().includes(q) ||
        (cf.time || '').toLowerCase().includes(q) ||
        (cf.description || '').toLowerCase().includes(q) ||
        (cf.id || '').toLowerCase().includes(q) ||
        typeLabel.includes(q) ||
        amountRaw.includes(q) ||
        amountFormatted.toLowerCase().includes(q)
      );
    });
  }, [cashFlowRecords, deferredCashSearch, cashTypeFilter, cashPeriodMonth, cashPeriodYear]);

  const debtTotalPages = Math.max(1, Math.ceil(filteredDebtList.length / debtPageSize));
  const safeDebtPage = Math.min(debtPage, debtTotalPages);
  const paginatedDebtList = useMemo(() => {
    const start = (safeDebtPage - 1) * debtPageSize;
    return filteredDebtList.slice(start, start + debtPageSize);
  }, [filteredDebtList, safeDebtPage, debtPageSize]);

  const receivableTotalPages = Math.max(1, Math.ceil(filteredReceivableList.length / receivablePageSize));
  const safeReceivablePage = Math.min(receivablePage, receivableTotalPages);
  const paginatedReceivableList = useMemo(() => {
    const start = (safeReceivablePage - 1) * receivablePageSize;
    return filteredReceivableList.slice(start, start + receivablePageSize);
  }, [filteredReceivableList, safeReceivablePage, receivablePageSize]);

  const cashTotalPages = Math.max(1, Math.ceil(filteredCashFlowRecords.length / cashPageSize));
  const safeCashPage = Math.min(cashPage, cashTotalPages);
  const paginatedCashFlowRecords = useMemo(() => {
    const start = (safeCashPage - 1) * cashPageSize;
    return filteredCashFlowRecords.slice(start, start + cashPageSize);
  }, [filteredCashFlowRecords, safeCashPage, cashPageSize]);

  // Auto-prune selected debt/receivable IDs if an item becomes fully paid or removed
  useEffect(() => {
    const unpaidIds = new Set(
      debtItems
        .filter((inv) => !(inv.status === 'Lunas' || inv.calculatedRemaining <= 0))
        .map((inv) => inv.id)
    );
    setSelectedDebtIds((prev) => {
      const next = prev.filter((id) => unpaidIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [debtItems]);

  useEffect(() => {
    const unpaidIds = new Set(
      receivableItems
        .filter((trx) => !(trx.calculatedStatus === 'Lunas' || trx.calculatedRemaining <= 0))
        .map((trx) => trx.id)
    );
    setSelectedReceivableIds((prev) => {
      const next = prev.filter((id) => unpaidIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [receivableItems]);

  const selectedDebtItems = useMemo(() => {
    const idSet = new Set(selectedDebtIds);
    return debtItems.filter(
      (inv) => idSet.has(inv.id) && !(inv.status === 'Lunas' || inv.calculatedRemaining <= 0)
    );
  }, [debtItems, selectedDebtIds]);

  const selectedDebtTotalRemaining = useMemo(
    () => selectedDebtItems.reduce((sum, inv) => sum + inv.calculatedRemaining, 0),
    [selectedDebtItems]
  );

  const selectableDebtPageItems = useMemo(
    () =>
      paginatedDebtList.filter(
        (inv) => !(inv.status === 'Lunas' || inv.calculatedRemaining <= 0)
      ),
    [paginatedDebtList]
  );

  const allDebtPageSelected =
    selectableDebtPageItems.length > 0 &&
    selectableDebtPageItems.every((inv) => selectedDebtIds.includes(inv.id));
  const someDebtPageSelected =
    selectableDebtPageItems.some((inv) => selectedDebtIds.includes(inv.id)) &&
    !allDebtPageSelected;

  const toggleSelectDebtId = (id: string) => {
    setSelectedDebtIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllDebtPage = () => {
    const pageIds = selectableDebtPageItems.map((inv) => inv.id);
    if (allDebtPageSelected) {
      const pageSet = new Set(pageIds);
      setSelectedDebtIds((prev) => prev.filter((id) => !pageSet.has(id)));
    } else {
      setSelectedDebtIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const selectedReceivableItems = useMemo(() => {
    const idSet = new Set(selectedReceivableIds);
    return receivableItems.filter(
      (trx) => idSet.has(trx.id) && !(trx.calculatedStatus === 'Lunas' || trx.calculatedRemaining <= 0)
    );
  }, [receivableItems, selectedReceivableIds]);

  const selectedReceivableTotalRemaining = useMemo(
    () => selectedReceivableItems.reduce((sum, trx) => sum + trx.calculatedRemaining, 0),
    [selectedReceivableItems]
  );

  const selectableReceivablePageItems = useMemo(
    () =>
      paginatedReceivableList.filter(
        (trx) => !(trx.calculatedStatus === 'Lunas' || trx.calculatedRemaining <= 0)
      ),
    [paginatedReceivableList]
  );

  const allReceivablePageSelected =
    selectableReceivablePageItems.length > 0 &&
    selectableReceivablePageItems.every((trx) => selectedReceivableIds.includes(trx.id));
  const someReceivablePageSelected =
    selectableReceivablePageItems.some((trx) => selectedReceivableIds.includes(trx.id)) &&
    !allReceivablePageSelected;

  const toggleSelectReceivableId = (id: string) => {
    setSelectedReceivableIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllReceivablePage = () => {
    const pageIds = selectableReceivablePageItems.map((trx) => trx.id);
    if (allReceivablePageSelected) {
      const pageSet = new Set(pageIds);
      setSelectedReceivableIds((prev) => prev.filter((id) => !pageSet.has(id)));
    } else {
      setSelectedReceivableIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  // ACTION: Buka Modal Bayar Hutang (PBF)
  const handleOpenPayDebt = (inv: PurchaseInvoice & { calculatedRemaining: number; calculatedPaid: number }) => {
    setPaymentError(null);
    setCustomPaymentMethodError(null);
    setNewCustomPaymentMethodName('');
    setIsAddingCustomPaymentMethod(false);
    setIsPaymentMethodDropdownOpen(false);
    const defaultChoice =
      allDebtPaymentMethodOptions[0]?.value ||
      receivablePaymentOptions[0]?.value ||
      '';
    setSelectedInvoiceForPay(inv);
    setPaymentForm({
      amount: inv.calculatedRemaining,
      paymentMethod: defaultChoice,
      paymentDate: new Date().toISOString().split('T')[0],
      referenceNo: `TRF-${Date.now().toString().slice(-6)}`,
      notes: `Pelunasan faktur pembelian #${inv.invoiceNo} ke ${inv.pbfName}`
    });
  };

  const handleSaveCustomDebtPaymentMethod = () => {
    setCustomPaymentMethodError(null);
    const clean = newCustomPaymentMethodName.trim();
    if (!clean) {
      setCustomPaymentMethodError('Nama jenis metode pembayaran wajib diisi.');
      return;
    }
    const matchedDefault = DEFAULT_DEBT_PAYMENT_METHODS.find(
      (m) => m.value.toLowerCase() === clean.toLowerCase() || m.label.toLowerCase() === clean.toLowerCase()
    );
    const targetValue = matchedDefault ? matchedDefault.value : clean;

    if (matchedDefault) {
      setHiddenDefaultDebtPaymentMethods((prev) =>
        prev.filter((m) => m.trim().toLowerCase() !== matchedDefault.value.toLowerCase())
      );
    } else {
      setCustomDebtPaymentMethods((prev) => [
        ...prev.filter((m) => m.trim().toLowerCase() !== clean.toLowerCase()),
        clean
      ]);
    }
    setPaymentForm((prev) => ({ ...prev, paymentMethod: targetValue }));
    setIsAddingCustomPaymentMethod(false);
    setNewCustomPaymentMethodName('');
    showToast(`Metode pembayaran "${targetValue}" berhasil ditambahkan.`);
  };

  const handleDeleteDebtPaymentMethod = (methodValue: string, methodLabel: string) => {
    const remainingOptions = allDebtPaymentMethodOptions.filter(
      (opt) => opt.value.toLowerCase() !== methodValue.toLowerCase()
    );
    if (remainingOptions.length === 0) {
      showToast('Minimal 1 metode pembayaran harus tetap tersedia.');
      return;
    }

    const isDefault = DEFAULT_DEBT_PAYMENT_METHODS.some(
      (m) => m.value.toLowerCase() === methodValue.toLowerCase()
    );
    if (isDefault) {
      setHiddenDefaultDebtPaymentMethods((prev) =>
        prev.some((m) => m.toLowerCase() === methodValue.toLowerCase()) ? prev : [...prev, methodValue]
      );
    } else {
      setCustomDebtPaymentMethods((prev) =>
        prev.filter((m) => m.trim().toLowerCase() !== methodValue.toLowerCase())
      );
    }

    if (paymentForm.paymentMethod.toLowerCase() === methodValue.toLowerCase()) {
      setPaymentForm((prev) => ({
        ...prev,
        paymentMethod: remainingOptions[0]?.value || ''
      }));
    }
    showToast(`Metode pembayaran "${methodLabel}" dihapus dari daftar.`);
  };

  const handleRestoreDefaultDebtPaymentMethods = () => {
    setHiddenDefaultDebtPaymentMethods([]);
    showToast('Metode pembayaran bawaan berhasil dipulihkan.');
  };

  // ACTION: Buka Modal Bayar Piutang (POS / Pasien / Mitra)
  const handleOpenPayReceivable = (trx: Transaction & { calculatedRemaining: number; calculatedPaid: number }) => {
    setPaymentError(null);
    setSelectedTrxForPay(trx);
    setPaymentForm({
      amount: trx.calculatedRemaining,
      paymentMethod: receivablePaymentOptions[0]?.value || '',
      paymentDate: new Date().toISOString().split('T')[0],
      referenceNo: `KWT-${Date.now().toString().slice(-6)}`,
      notes: `Penerimaan pelunasan piutang transaksi #${trx.id} a/n ${trx.customerName}`
    });
  };

  // EKSEKUSI PEMBAYARAN HUTANG (PBF)
  const handleProcessDebtPayment = async () => {
    if (!selectedInvoiceForPay || isProcessingDebtPayment) return;
    setPaymentError(null);

    const latestInv =
      purchaseInvoices.find((inv) => inv.id === selectedInvoiceForPay.id) || selectedInvoiceForPay;
    const ledgerPaidAlready = debtPayments
      .filter((dp) => dp.invoiceId === latestInv.id)
      .reduce((s, dp) => s + Math.max(0, Number(dp.amount) || 0), 0);
    const totalInv = Math.max(0, Number(latestInv.totalTagihan) || 0);
    const recordedPaid = Math.max(
      latestInv.paidAmount !== undefined ? Number(latestInv.paidAmount) || 0 : 0,
      ledgerPaidAlready
    );
    const currentRemaining =
      latestInv.status === 'Lunas'
        ? 0
        : latestInv.remainingAmount !== undefined
        ? Math.min(Math.max(0, Number(latestInv.remainingAmount) || 0), Math.max(0, totalInv - recordedPaid))
        : Math.max(0, totalInv - recordedPaid);

    if (latestInv.status === 'Lunas' || (totalInv > 0 && currentRemaining <= 0)) {
      setPaymentError(
        `Faktur #${latestInv.invoiceNo} sudah berstatus LUNAS sehingga tidak dapat dibayar ulang.`
      );
      return;
    }

    const payAmount = Number(paymentForm.amount);
    if (payAmount <= 0) {
      setPaymentError('Nominal pembayaran harus lebih dari 0!');
      return;
    }

    if (payAmount > currentRemaining) {
      setPaymentError(`Nominal pembayaran (Rp ${payAmount.toLocaleString('id-ID')}) melebihi sisa hutang (Rp ${currentRemaining.toLocaleString('id-ID')})!`);
      return;
    }

    setIsProcessingDebtPayment(true);
    try {
      const newPaid = recordedPaid + payAmount;
      const newRemaining = Math.max(0, currentRemaining - payAmount);
      const newStatus: 'Lunas' | 'Sebagian' | 'Belum Lunas' = newRemaining <= 0 ? 'Lunas' : 'Sebagian';

      const updatedTargetInvoice: PurchaseInvoice = {
        ...latestInv,
        status: newStatus,
        paidAmount: newPaid,
        remainingAmount: newRemaining
      };

      // 1. UPDATE TABEL UTAMA PEMBELIAN & FAKTUR PBF (with pending sync lock)
      const updatedInvoices = purchaseInvoices.map((inv) =>
        inv.id === latestInv.id ? updatedTargetInvoice : inv
      );

      if (!isDemoSandbox && !isDemoMode() && !isDemoPurchaseInvoiceId(updatedTargetInvoice.id)) {
        markIdsPendingSync('purchase_invoices', [updatedTargetInvoice.id]);
      }
      onUpdatePurchaseInvoices(updatedInvoices, { skipRemoteUpload: true });

      // 2. CATAT KE RIWAYAT PEMBAYARAN HUTANG
      const paymentRecordId = `PAY-HUTANG-${Date.now().toString().slice(-6)}`;
      const dpTableName = getSupabaseConfig().debtPaymentTable || DEFAULT_DEBT_PAYMENT_TABLE;
      const dpNowIso = getMonotonicRowTimestamp(dpTableName);
      const newDebtPayment: DebtPaymentRecord = {
        id: paymentRecordId,
        invoiceId: latestInv.id,
        invoiceNo: latestInv.invoiceNo,
        pbfName: latestInv.pbfName,
        paymentDate: paymentForm.paymentDate,
        amount: payAmount,
        paymentMethod: paymentForm.paymentMethod,
        referenceNo: paymentForm.referenceNo || undefined,
        notes: paymentForm.notes || undefined,
        petugas: userName,
        previousBalance: currentRemaining,
        remainingBalance: newRemaining,
        createdAt: dpNowIso,
        updatedAt: dpNowIso
      };

      if (!isDemoSandbox && !isDemoMode()) {
        markIdsPendingSync('debt_payments', [paymentRecordId]);
      }
      recordLocalDebtPaymentMutation([newDebtPayment], 'upsert');
      upsertCachedTableItem(dpTableName, paymentRecordId, newDebtPayment, { flushIdbImmediately: true });

      const nextDebtPayments = deduplicateDebtPayments([newDebtPayment, ...debtPaymentsRef.current]);
      setDebtPayments(nextDebtPayments);
      try {
        demoSetItem('latisha_debt_payments', JSON.stringify(nextDebtPayments));
      } catch (e) {}

      // 3. CATAT KE BUKU KAS (CASH FLOW RECORD - KELUAR)
      const cashFlowId = `CSH-${Date.now().toString().slice(-6)}`;
      const newCashFlow: CashFlowRecord = {
        id: cashFlowId,
        date: paymentForm.paymentDate,
        time: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        type: 'OUT',
        category: 'Pembayaran Hutang PBF',
        amount: payAmount,
        referenceId: latestInv.id,
        referenceNo: latestInv.invoiceNo,
        partyName: latestInv.pbfName,
        paymentMethod: paymentForm.paymentMethod,
        description:
          paymentForm.notes ||
          `Pembayaran hutang ${isOpeningDebtInvoice(latestInv) ? 'awal distributor' : 'faktur PBF'} #${latestInv.invoiceNo}`,
        petugas: userName,
        createdAt: new Date().toISOString()
      };

      const nextCashFlow = deduplicateCashFlows([newCashFlow, ...cashFlowRecords]);
      setCashFlowRecords(nextCashFlow);
      try {
        demoSetItem('latisha_cash_flow', JSON.stringify(nextCashFlow));
      } catch (e) {}

      // 3b. SINKRONISASI REAL-TIME KE SUPABASE (AWAIT AGAR STATUS FAKTUR TERKONFIRMASI)
      let invoiceSyncedOk = true;
      let invoiceSyncErr = '';
      if (!isDemoSandbox && !isDemoMode()) {
        markIdsPendingSync('debt_payments', [paymentRecordId]);
        markIdsPendingSync('cash_flows', [cashFlowId]);

        const [invSyncRes, dpSyncRes, cfSyncRes] = await Promise.all([
          syncPurchaseInvoiceToSupabase(updatedTargetInvoice).catch((err) => ({
            success: false,
            error: err?.message || String(err),
            needsTableSetup: false
          })),
          syncDebtPaymentToSupabase(newDebtPayment).catch((err) => ({
            success: false,
            error: err?.message || String(err),
            needsTableSetup: false
          })),
          syncCashFlowToSupabase(newCashFlow).catch((err) => ({
            success: false,
            error: err?.message || String(err),
            needsTableSetup: false
          }))
        ]);

        if (invSyncRes.needsTableSetup || dpSyncRes.needsTableSetup || cfSyncRes.needsTableSetup) {
          setNeedsTableSetup(true);
        }
        if (invSyncRes.success && !isDemoPurchaseInvoiceId(updatedTargetInvoice.id)) {
          confirmCloudSync('purchase_invoices', [updatedTargetInvoice.id]);
        } else if (!invSyncRes.success) {
          invoiceSyncedOk = false;
          invoiceSyncErr = invSyncRes.error || 'Gagal memperbarui status faktur ke Supabase';
        }
        if (dpSyncRes.success) {
          confirmCloudSync('debt_payments', [paymentRecordId]);
        }
        if (cfSyncRes.success) {
          confirmCloudSync('cash_flows', [cashFlowId]);
        }

        setLastSyncedAt(
          new Date().toLocaleTimeString('id-ID', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
          })
        );
      }

      // 4. CATAT AUDIT LOG
      if (onAddAuditLog) {
        onAddAuditLog(
          'Hutang & Piutang',
          `Pembayaran hutang faktur #${latestInv.invoiceNo} (${latestInv.pbfName}) sebesar Rp ${payAmount.toLocaleString('id-ID')} via ${paymentForm.paymentMethod}. Status: ${newStatus}`
        );
      }

      // 5. TAMPILKAN KUITANSI
      setReceiptData({
        type: 'HUTANG',
        title: 'BUKTI PENGELUARAN KAS / PEMBAYARAN HUTANG PBF',
        receiptNo: paymentRecordId,
        date: paymentForm.paymentDate,
        partyName: latestInv.pbfName,
        referenceNo: latestInv.invoiceNo,
        amount: payAmount,
        paymentMethod: paymentForm.paymentMethod,
        petugas: userName,
        notes: paymentForm.notes,
        previousBalance: currentRemaining,
        remainingBalance: newRemaining
      });

      setSelectedInvoiceForPay(null);
      if (invoiceSyncedOk) {
        showToast(
          `Pembayaran hutang faktur #${latestInv.invoiceNo} sebesar Rp ${payAmount.toLocaleString('id-ID')} berhasil disimpan & disinkronkan! Status faktur diperbarui menjadi ${newStatus}.`
        );
      } else {
        showToast(
          `Pembayaran #${latestInv.invoiceNo} tersimpan lokal (antre sinkronisasi status faktur: ${invoiceSyncErr}).`
        );
      }
    } finally {
      setIsProcessingDebtPayment(false);
    }
  };

  // EKSEKUSI PENERIMAAN / PELUNASAN PIUTANG (POS)
  const handleProcessReceivablePayment = () => {
    if (!selectedTrxForPay) return;
    setPaymentError(null);

    if (
      !paymentForm.paymentMethod ||
      !receivablePaymentOptions.some((o) => o.value === paymentForm.paymentMethod)
    ) {
      setPaymentError(
        'Belum ada metode penerimaan aktif yang dipilih. Silakan daftarkan di menu Setup & Pengaturan -> Metode Pembayaran.'
      );
      return;
    }

    const payAmount = Number(paymentForm.amount);
    if (payAmount <= 0) {
      setPaymentError('Nominal pelunasan piutang harus lebih dari 0!');
      return;
    }

    const currentRemaining = selectedTrxForPay.remainingAmount !== undefined
      ? selectedTrxForPay.remainingAmount
      : Math.max(0, selectedTrxForPay.total - (selectedTrxForPay.paidAmount !== undefined ? selectedTrxForPay.paidAmount : (selectedTrxForPay.payAmount || 0)));

    if (payAmount > currentRemaining) {
      setPaymentError(`Nominal pembayaran (Rp ${payAmount.toLocaleString('id-ID')}) melebihi sisa piutang (Rp ${currentRemaining.toLocaleString('id-ID')})!`);
      return;
    }

    const currentPaid = selectedTrxForPay.paidAmount !== undefined
      ? selectedTrxForPay.paidAmount
      : (selectedTrxForPay.payAmount || 0);

    const newPaid = currentPaid + payAmount;
    const newRemaining = Math.max(0, currentRemaining - payAmount);
    const newStatus: 'Lunas' | 'Sebagian' | 'Belum Lunas' = newRemaining <= 0 ? 'Lunas' : 'Sebagian';

    const updatedTargetTrx: Transaction = {
      ...selectedTrxForPay,
      paymentStatus: newStatus,
      paidAmount: newPaid,
      payAmount: newPaid,
      remainingAmount: newRemaining,
      status: newStatus === 'Lunas' ? ('Selesai' as const) : selectedTrxForPay.status
    };

    // 1. UPDATE TABEL UTAMA TRANSAKSI PENJUALAN POS
    const updatedTransactions = transactions.map((trx) =>
      trx.id === selectedTrxForPay.id ? updatedTargetTrx : trx
    );

    onUpdateTransactions(updatedTransactions);
    try {
      demoSetItem('latisha_transactions', JSON.stringify(updatedTransactions));
    } catch (e) {}

    // 2. CATAT KE RIWAYAT PENERIMAAN PIUTANG
    const paymentRecordId = `PAY-PIUTANG-${Date.now().toString().slice(-6)}`;
    const newReceivablePayment: ReceivablePaymentRecord = {
      id: paymentRecordId,
      transactionId: selectedTrxForPay.id,
      customerName: selectedTrxForPay.customerName,
      paymentDate: paymentForm.paymentDate,
      amount: payAmount,
      paymentMethod: paymentForm.paymentMethod,
      referenceNo: paymentForm.referenceNo || undefined,
      notes: paymentForm.notes || undefined,
      petugas: userName,
      previousBalance: currentRemaining,
      remainingBalance: newRemaining,
      createdAt: new Date().toISOString()
    };

    const nextReceivablePayments = [newReceivablePayment, ...receivablePayments];
    setReceivablePayments(nextReceivablePayments);
    try {
      demoSetItem('latisha_receivable_payments', JSON.stringify(nextReceivablePayments));
    } catch (e) {}

    // 3. CATAT KE BUKU KAS (CASH FLOW RECORD - MASUK)
    const newCashFlow: CashFlowRecord = {
      id: `CSH-${Date.now().toString().slice(-6)}`,
      date: paymentForm.paymentDate,
      time: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
      type: 'IN',
      category: 'Pelunasan Piutang POS',
      amount: payAmount,
      referenceId: selectedTrxForPay.id,
      referenceNo: selectedTrxForPay.id,
      partyName: selectedTrxForPay.customerName,
      paymentMethod: paymentForm.paymentMethod,
      description: paymentForm.notes || `Penerimaan pelunasan piutang #${selectedTrxForPay.id}`,
      petugas: userName,
      createdAt: new Date().toISOString()
    };

    const nextCashFlow = deduplicateCashFlows([newCashFlow, ...cashFlowRecords]);
    setCashFlowRecords(nextCashFlow);
    try {
      demoSetItem('latisha_cash_flow', JSON.stringify(nextCashFlow));
    } catch (e) {}

    // 3b. SINKRONISASI REAL-TIME KE SUPABASE (dengan pendingSync lock agar tidak hilang saat background sync berjalan)
    if (!isDemoSandbox && !isDemoMode()) {
      markIdsPendingSync('receivable_payments', [paymentRecordId]);
      markIdsPendingSync('cash_flows', [newCashFlow.id]);
      syncTransactionToSupabase(updatedTargetTrx).catch(() => {});
      syncReceivablePaymentToSupabase(newReceivablePayment)
        .then((res) => {
          if (res.needsTableSetup) setNeedsTableSetup(true);
          if (res.success) confirmCloudSync('receivable_payments', [paymentRecordId]);
        })
        .catch(() => {});
      syncCashFlowToSupabase(newCashFlow)
        .then((res) => {
          if (res.needsTableSetup) setNeedsTableSetup(true);
          if (res.success) confirmCloudSync('cash_flows', [newCashFlow.id]);
        })
        .catch(() => {});
      setLastSyncedAt(
        new Date().toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit'
        })
      );
    }

    // 4. CATAT AUDIT LOG
    if (onAddAuditLog) {
      onAddAuditLog(
        'Hutang & Piutang',
        `Penerimaan pelunasan piutang transaksi #${selectedTrxForPay.id} (${selectedTrxForPay.customerName}) sebesar Rp ${payAmount.toLocaleString('id-ID')} via ${paymentForm.paymentMethod}. Status: ${newStatus}`
      );
    }

    // 5. TAMPILKAN KUITANSI
    setReceiptData({
      type: 'PIUTANG',
      title: 'KUITANSI RESMI PENERIMAAN KAS / PELUNASAN PIUTANG',
      receiptNo: paymentRecordId,
      date: paymentForm.paymentDate,
      partyName: selectedTrxForPay.customerName,
      referenceNo: selectedTrxForPay.id,
      amount: payAmount,
      paymentMethod: paymentForm.paymentMethod,
      petugas: userName,
      notes: paymentForm.notes,
      previousBalance: currentRemaining,
      remainingBalance: newRemaining
    });

    setSelectedTrxForPay(null);
    showToast(
      `Pelunasan piutang transaksi #${selectedTrxForPay.id} sebesar Rp ${payAmount.toLocaleString('id-ID')} berhasil dicatat & disinkronkan! Status transaksi POS diperbarui menjadi ${newStatus}.`
    );
  };

  // HELPER: Cari relasi Faktur Hutang PBF / Piutang POS & Riwayat Pembayaran untuk sebuah baris Buku Kas
  const resolveCashFlowLinkedContext = (cf: CashFlowRecord) => {
    const cfId = String(cf.id || '').trim();
    const refId = String(cf.referenceId || '').trim();
    const refNo = String(cf.referenceNo || '').trim();
    const cfAmount = Math.max(0, Number(cf.amount) || 0);
    const cfTs = Date.parse(cf.createdAt || '') || 0;

    let linkedInvoice: PurchaseInvoice | null = null;
    let linkedDebtPayment: DebtPaymentRecord | null = null;
    let linkedInvoiceCurrentPaid = 0;

    if (cf.type === 'OUT' && cf.category === 'Pembayaran Hutang PBF') {
      linkedInvoice =
        purchaseInvoices.find((inv) => refId && inv.id === refId) ||
        purchaseInvoices.find(
          (inv) =>
            refNo &&
            inv.invoiceNo === refNo &&
            (!cf.partyName || inv.pbfName.toLowerCase() === cf.partyName.toLowerCase())
        ) ||
        null;

      const expectedDpId = cfId.startsWith('CSH-') ? `PAY-HUTANG-${cfId.slice(4)}` : '';
      linkedDebtPayment =
        (expectedDpId && debtPayments.find((dp) => dp.id === expectedDpId)) || null;

      if (!linkedDebtPayment) {
        const candidates = debtPayments.filter((dp) => {
          const sameInv =
            (linkedInvoice && dp.invoiceId === linkedInvoice.id) ||
            (refId && dp.invoiceId === refId) ||
            (refNo && dp.invoiceNo === refNo);
          if (!sameInv) return false;
          return dp.paymentDate === cf.date && Math.abs((Number(dp.amount) || 0) - cfAmount) < 0.01;
        });
        if (candidates.length > 0) {
          candidates.sort(
            (a, b) =>
              Math.abs((Date.parse(a.createdAt || '') || 0) - cfTs) -
              Math.abs((Date.parse(b.createdAt || '') || 0) - cfTs)
          );
          linkedDebtPayment = candidates[0];
        }
      }

      if (linkedInvoice) {
        const total = Math.max(0, Number(linkedInvoice.totalTagihan) || 0);
        const ledgerSum = debtPayments
          .filter((dp) => dp.invoiceId === linkedInvoice!.id)
          .reduce((s, dp) => s + Math.max(0, Number(dp.amount) || 0), 0);
        const rawPaid =
          linkedInvoice.paidAmount !== undefined
            ? Number(linkedInvoice.paidAmount) || 0
            : linkedInvoice.status === 'Lunas'
            ? total
            : 0;
        linkedInvoiceCurrentPaid =
          linkedInvoice.status === 'Lunas'
            ? Math.max(rawPaid, ledgerSum, total)
            : Math.max(rawPaid, Math.min(total, ledgerSum));
      }
    }

    let linkedTransaction: Transaction | null = null;
    let linkedReceivablePayment: ReceivablePaymentRecord | null = null;
    let linkedTrxCurrentPaid = 0;

    if (cf.type === 'IN' && cf.category === 'Pelunasan Piutang POS') {
      linkedTransaction =
        transactions.find((t) => (refId && t.id === refId) || (refNo && t.id === refNo)) || null;

      const expectedRpId = cfId.startsWith('CSH-') ? `PAY-PIUTANG-${cfId.slice(4)}` : '';
      linkedReceivablePayment =
        (expectedRpId && receivablePayments.find((rp) => rp.id === expectedRpId)) || null;

      if (!linkedReceivablePayment) {
        const candidates = receivablePayments.filter((rp) => {
          const sameTrx =
            (linkedTransaction && rp.transactionId === linkedTransaction.id) ||
            (refId && rp.transactionId === refId) ||
            (refNo && rp.transactionId === refNo);
          if (!sameTrx) return false;
          return rp.paymentDate === cf.date && Math.abs((Number(rp.amount) || 0) - cfAmount) < 0.01;
        });
        if (candidates.length > 0) {
          candidates.sort(
            (a, b) =>
              Math.abs((Date.parse(a.createdAt || '') || 0) - cfTs) -
              Math.abs((Date.parse(b.createdAt || '') || 0) - cfTs)
          );
          linkedReceivablePayment = candidates[0];
        }
      }

      if (linkedTransaction) {
        const total = Math.max(0, Number(linkedTransaction.total) || 0);
        linkedTrxCurrentPaid =
          linkedTransaction.paymentStatus === 'Lunas'
            ? total
            : linkedTransaction.paidAmount !== undefined
            ? Math.max(0, Number(linkedTransaction.paidAmount) || 0)
            : Math.max(0, Number(linkedTransaction.payAmount) || 0);
      }
    }

    return {
      linkedInvoice,
      linkedDebtPayment,
      linkedInvoiceCurrentPaid,
      linkedTransaction,
      linkedReceivablePayment,
      linkedTrxCurrentPaid
    };
  };

  // APJ / OWNER ONLY: Simpan koreksi mutasi Buku Kas dengan sinkronisasi Supabase baris tunggal (hemat kuota)
  const handleSaveCashFlowCorrection = async (payload: CashFlowCorrectionPayload) => {
    if (!isOwnerAdmin || !editingCashFlow || isSavingCashFlowCorrection) return;
    setIsSavingCashFlowCorrection(true);

    try {
      const original = editingCashFlow;
      const oldAmount = Math.max(0, Number(original.amount) || 0);
      const newAmount = Math.max(0, Number(payload.amount) || 0);
      const ctx = resolveCashFlowLinkedContext(original);

      const nowIso = new Date().toISOString();
      const updatedCf: CashFlowRecord = {
        ...original,
        date: payload.date,
        time: payload.time,
        type: payload.type,
        category: payload.category,
        amount: newAmount,
        partyName: payload.partyName,
        referenceNo: payload.referenceNo,
        paymentMethod: payload.paymentMethod,
        petugas: payload.petugas,
        description: payload.description,
        updatedAt: nowIso
      };

      // 1. Update state & localStorage Buku Kas
      const nextCashFlows = deduplicateCashFlows(
        cashFlowRecords.map((c) => (c.id === original.id ? updatedCf : c))
      );
      setCashFlowRecords(nextCashFlows);
      try {
        demoSetItem('latisha_cash_flow', JSON.stringify(nextCashFlows));
      } catch {}

      const syncTasks: Promise<{ ok: boolean; needsSetup?: boolean; err?: string }>[] = [];
      const shouldSyncCloud = !isDemoSandbox && !isDemoMode();

      if (shouldSyncCloud && !isDemoCashFlowId(updatedCf.id)) {
        markIdsPendingSync('cash_flows', [updatedCf.id]);
        syncTasks.push(
          syncCashFlowToSupabase(updatedCf)
            .then((res) => {
              if (res.success) confirmCloudSync('cash_flows', [updatedCf.id]);
              return { ok: Boolean(res.success), needsSetup: res.needsTableSetup, err: res.error };
            })
            .catch((err) => ({ ok: false, err: err?.message || String(err) }))
        );
      }

      // 2. Selaraskan Pembayaran Hutang PBF & Faktur terkait (jika ada)
      if (ctx.linkedInvoice) {
        const inv = ctx.linkedInvoice;
        const total = Math.max(0, Number(inv.totalTagihan) || 0);
        const otherPaid = Math.max(0, ctx.linkedInvoiceCurrentPaid - oldAmount);
        const nextPaid = total > 0 ? Math.min(total, otherPaid + newAmount) : otherPaid + newAmount;
        const nextRemaining = Math.max(0, total - nextPaid);
        const nextStatus: PurchaseInvoice['status'] =
          total > 0 && nextRemaining <= 0 ? 'Lunas' : nextPaid > 0 ? 'Sebagian' : 'Belum Lunas';

        if (ctx.linkedDebtPayment) {
          const dpTableName = getSupabaseConfig().debtPaymentTable || DEFAULT_DEBT_PAYMENT_TABLE;
          const monotonicEditIso = getMonotonicRowTimestamp(dpTableName, nowIso);
          const updatedDp: DebtPaymentRecord = {
            ...ctx.linkedDebtPayment,
            invoiceNo: payload.referenceNo || ctx.linkedDebtPayment.invoiceNo,
            pbfName: payload.partyName || ctx.linkedDebtPayment.pbfName,
            paymentDate: payload.date,
            amount: newAmount,
            paymentMethod: payload.paymentMethod,
            notes: payload.description || ctx.linkedDebtPayment.notes,
            petugas: payload.petugas,
            remainingBalance: nextRemaining,
            updatedAt: monotonicEditIso
          };
          if (shouldSyncCloud && !isDemoDebtPaymentId(updatedDp.id)) {
            markIdsPendingSync('debt_payments', [updatedDp.id]);
          }
          recordLocalDebtPaymentMutation([updatedDp], 'upsert');
          upsertCachedTableItem(dpTableName, updatedDp.id, updatedDp, { flushIdbImmediately: true });

          const nextDebtPayments = deduplicateDebtPayments(
            debtPaymentsRef.current.map((dp) => (dp.id === updatedDp.id ? updatedDp : dp))
          );
          setDebtPayments(nextDebtPayments);
          try {
            demoSetItem('latisha_debt_payments', JSON.stringify(nextDebtPayments));
          } catch {}

          if (shouldSyncCloud && !isDemoDebtPaymentId(updatedDp.id)) {
            syncTasks.push(
              syncDebtPaymentToSupabase(updatedDp)
                .then((res) => {
                  if (res.success) confirmCloudSync('debt_payments', [updatedDp.id]);
                  return { ok: Boolean(res.success), needsSetup: res.needsTableSetup, err: res.error };
                })
                .catch((err) => ({ ok: false, err: err?.message || String(err) }))
            );
          }
        }

        if (
          newAmount !== oldAmount ||
          inv.status !== nextStatus ||
          Number(inv.paidAmount ?? -1) !== nextPaid ||
          Number(inv.remainingAmount ?? -1) !== nextRemaining
        ) {
          const updatedInv: PurchaseInvoice = {
            ...inv,
            status: nextStatus,
            paidAmount: nextPaid,
            remainingAmount: nextRemaining
          };
          const nextInvoices = purchaseInvoices.map((i) => (i.id === inv.id ? updatedInv : i));
          if (shouldSyncCloud && !isDemoPurchaseInvoiceId(updatedInv.id)) {
            markIdsPendingSync('purchase_invoices', [updatedInv.id]);
          }
          onUpdatePurchaseInvoices(nextInvoices, { skipRemoteUpload: true });
          if (shouldSyncCloud && !isDemoPurchaseInvoiceId(updatedInv.id)) {
            syncTasks.push(
              syncPurchaseInvoiceToSupabase(updatedInv)
                .then((res) => {
                  if (res.success) confirmCloudSync('purchase_invoices', [updatedInv.id]);
                  return { ok: Boolean(res.success), needsSetup: res.needsTableSetup, err: res.error };
                })
                .catch((err) => ({ ok: false, err: err?.message || String(err) }))
            );
          }
        }
      }

      // 3. Selaraskan Pelunasan Piutang POS & Transaksi terkait (jika ada)
      if (ctx.linkedTransaction) {
        const trx = ctx.linkedTransaction;
        const total = Math.max(0, Number(trx.total) || 0);
        const otherPaid = Math.max(0, ctx.linkedTrxCurrentPaid - oldAmount);
        const nextPaid = total > 0 ? Math.min(total, otherPaid + newAmount) : otherPaid + newAmount;
        const nextRemaining = Math.max(0, total - nextPaid);
        const nextStatus: 'Lunas' | 'Sebagian' | 'Belum Lunas' =
          total > 0 && nextRemaining <= 0 ? 'Lunas' : nextPaid > 0 ? 'Sebagian' : 'Belum Lunas';

        if (ctx.linkedReceivablePayment) {
          const updatedRp: ReceivablePaymentRecord = {
            ...ctx.linkedReceivablePayment,
            customerName: payload.partyName || ctx.linkedReceivablePayment.customerName,
            paymentDate: payload.date,
            amount: newAmount,
            paymentMethod: payload.paymentMethod,
            notes: payload.description || ctx.linkedReceivablePayment.notes,
            petugas: payload.petugas,
            remainingBalance: nextRemaining,
            updatedAt: nowIso
          };
          const nextReceivablePayments = receivablePayments.map((rp) =>
            rp.id === updatedRp.id ? updatedRp : rp
          );
          setReceivablePayments(nextReceivablePayments);
          try {
            demoSetItem('latisha_receivable_payments', JSON.stringify(nextReceivablePayments));
          } catch {}

          if (shouldSyncCloud && !isDemoReceivablePaymentId(updatedRp.id)) {
            markIdsPendingSync('receivable_payments', [updatedRp.id]);
            syncTasks.push(
              syncReceivablePaymentToSupabase(updatedRp)
                .then((res) => {
                  if (res.success) confirmCloudSync('receivable_payments', [updatedRp.id]);
                  return { ok: Boolean(res.success), needsSetup: res.needsTableSetup, err: res.error };
                })
                .catch((err) => ({ ok: false, err: err?.message || String(err) }))
            );
          }
        }

        if (
          newAmount !== oldAmount ||
          trx.paymentStatus !== nextStatus ||
          Number(trx.paidAmount ?? -1) !== nextPaid ||
          Number(trx.remainingAmount ?? -1) !== nextRemaining
        ) {
          const updatedTrx: Transaction = {
            ...trx,
            paymentStatus: nextStatus,
            paidAmount: nextPaid,
            payAmount: nextPaid,
            remainingAmount: nextRemaining,
            status: nextStatus === 'Lunas' ? 'Selesai' : trx.status
          };
          const nextTrxList = transactions.map((t) => (t.id === trx.id ? updatedTrx : t));
          if (shouldSyncCloud) {
            markIdsPendingSync('transactions', [updatedTrx.id]);
          }
          onUpdateTransactions(nextTrxList, { skipRemoteUpload: true });
          try {
            demoSetItem('latisha_transactions', JSON.stringify(nextTrxList));
          } catch {}
          if (shouldSyncCloud) {
            syncTasks.push(
              syncTransactionToSupabase(updatedTrx)
                .then((res) => {
                  if (res.success) confirmCloudSync('transactions', [updatedTrx.id]);
                  return { ok: Boolean(res.success), needsSetup: false, err: res.error };
                })
                .catch((err) => ({ ok: false, err: err?.message || String(err) }))
            );
          }
        }
      }

      let allCloudOk = true;
      if (syncTasks.length > 0) {
        const results = await Promise.all(syncTasks);
        if (results.some((r) => r.needsSetup)) setNeedsTableSetup(true);
        allCloudOk = results.every((r) => r.ok);
        setLastSyncedAt(
          new Date().toLocaleTimeString('id-ID', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
          })
        );
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('latisha-cashflow-updated'));
      }

      if (onAddAuditLog) {
        onAddAuditLog(
          'Hutang & Piutang',
          `Koreksi Buku Kas #${original.id} (${payload.partyName}) oleh APJ/Owner: Nominal Rp ${oldAmount.toLocaleString('id-ID')} -> Rp ${newAmount.toLocaleString('id-ID')}, Tgl ${original.date} -> ${payload.date}, Metode ${original.paymentMethod} -> ${payload.paymentMethod}. Alasan: ${payload.correctionReason}`
        );
      }

      setEditingCashFlow(null);
      showToast(
        shouldSyncCloud
          ? allCloudOk
            ? `Koreksi mutasi #${original.id} berhasil disimpan & tersinkron ke Supabase.`
            : `Koreksi mutasi #${original.id} tersimpan lokal (antre sinkronisasi cloud otomatis).`
          : `Koreksi mutasi #${original.id} berhasil disimpan.`
      );
    } finally {
      setIsSavingCashFlowCorrection(false);
    }
  };

  // APJ / OWNER ONLY: Batalkan & Hapus mutasi Buku Kas (beserta rollback saldo faktur/piutang terkait)
  const handleDeleteCashFlowCorrection = async (reason: string) => {
    if (!isOwnerAdmin || !editingCashFlow || isSavingCashFlowCorrection) return;
    setIsSavingCashFlowCorrection(true);

    try {
      const original = editingCashFlow;
      const oldAmount = Math.max(0, Number(original.amount) || 0);
      const ctx = resolveCashFlowLinkedContext(original);
      const shouldSyncCloud = !isDemoSandbox && !isDemoMode();

      // 1. Hapus dari Buku Kas + tombstone
      markIdsDeleted('cash_flows', [original.id]);
      const nextCashFlows = deduplicateCashFlows(
        cashFlowRecords.filter((c) => c.id !== original.id)
      );
      setCashFlowRecords(nextCashFlows);
      try {
        demoSetItem('latisha_cash_flow', JSON.stringify(nextCashFlows));
      } catch {}

      const syncTasks: Promise<{ ok: boolean; needsSetup?: boolean; err?: string }>[] = [];
      if (shouldSyncCloud && !isDemoCashFlowId(original.id)) {
        syncTasks.push(
          deleteCashFlowFromSupabase(original.id)
            .then((res) => {
              if (res.success) confirmCloudDeletes('cash_flows', [original.id]);
              return { ok: Boolean(res.success), needsSetup: res.needsTableSetup, err: res.error };
            })
            .catch((err) => ({ ok: false, err: err?.message || String(err) }))
        );
      } else {
        confirmCloudDeletes('cash_flows', [original.id]);
      }

      // 2. Rollback Pembayaran Hutang PBF & Faktur terkait (jika ada)
      if (ctx.linkedDebtPayment) {
        const dpId = ctx.linkedDebtPayment.id;
        const dpTableName = getSupabaseConfig().debtPaymentTable || DEFAULT_DEBT_PAYMENT_TABLE;
        markIdsDeleted('debt_payments', [dpId]);
        recordLocalDebtPaymentMutation([], 'delete', [dpId]);
        deleteCachedTableIds(dpTableName, [dpId]);

        const nextDebtPayments = deduplicateDebtPayments(
          debtPaymentsRef.current.filter((dp) => dp.id !== dpId)
        );
        setDebtPayments(nextDebtPayments);
        try {
          demoSetItem('latisha_debt_payments', JSON.stringify(nextDebtPayments));
        } catch {}

        if (shouldSyncCloud && !isDemoDebtPaymentId(dpId)) {
          syncTasks.push(
            deleteDebtPaymentFromSupabase(dpId)
              .then((res) => {
                if (res.success) confirmCloudDeletes('debt_payments', [dpId]);
                return { ok: Boolean(res.success), needsSetup: res.needsTableSetup, err: res.error };
              })
              .catch((err) => ({ ok: false, err: err?.message || String(err) }))
          );
        } else {
          confirmCloudDeletes('debt_payments', [dpId]);
        }
      }

      if (ctx.linkedInvoice) {
        const inv = ctx.linkedInvoice;
        const total = Math.max(0, Number(inv.totalTagihan) || 0);
        const nextPaid = Math.max(0, ctx.linkedInvoiceCurrentPaid - oldAmount);
        const nextRemaining = Math.max(0, total - nextPaid);
        const nextStatus: PurchaseInvoice['status'] =
          total > 0 && nextRemaining <= 0 ? 'Lunas' : nextPaid > 0 ? 'Sebagian' : 'Belum Lunas';

        const updatedInv: PurchaseInvoice = {
          ...inv,
          status: nextStatus,
          paidAmount: nextPaid,
          remainingAmount: nextRemaining
        };
        const nextInvoices = purchaseInvoices.map((i) => (i.id === inv.id ? updatedInv : i));
        if (shouldSyncCloud && !isDemoPurchaseInvoiceId(updatedInv.id)) {
          markIdsPendingSync('purchase_invoices', [updatedInv.id]);
        }
        onUpdatePurchaseInvoices(nextInvoices, { skipRemoteUpload: true });
        if (shouldSyncCloud && !isDemoPurchaseInvoiceId(updatedInv.id)) {
          syncTasks.push(
            syncPurchaseInvoiceToSupabase(updatedInv)
              .then((res) => {
                if (res.success) confirmCloudSync('purchase_invoices', [updatedInv.id]);
                return { ok: Boolean(res.success), needsSetup: res.needsTableSetup, err: res.error };
              })
              .catch((err) => ({ ok: false, err: err?.message || String(err) }))
          );
        }
      }

      // 3. Rollback Pelunasan Piutang POS & Transaksi terkait (jika ada)
      if (ctx.linkedReceivablePayment) {
        const rpId = ctx.linkedReceivablePayment.id;
        markIdsDeleted('receivable_payments', [rpId]);
        const nextReceivablePayments = receivablePayments.filter((rp) => rp.id !== rpId);
        setReceivablePayments(nextReceivablePayments);
        try {
          demoSetItem('latisha_receivable_payments', JSON.stringify(nextReceivablePayments));
        } catch {}

        if (shouldSyncCloud && !isDemoReceivablePaymentId(rpId)) {
          syncTasks.push(
            deleteReceivablePaymentFromSupabase(rpId)
              .then((res) => {
                if (res.success) confirmCloudDeletes('receivable_payments', [rpId]);
                return { ok: Boolean(res.success), needsSetup: res.needsTableSetup, err: res.error };
              })
              .catch((err) => ({ ok: false, err: err?.message || String(err) }))
          );
        } else {
          confirmCloudDeletes('receivable_payments', [rpId]);
        }
      }

      if (ctx.linkedTransaction) {
        const trx = ctx.linkedTransaction;
        const total = Math.max(0, Number(trx.total) || 0);
        const nextPaid = Math.max(0, ctx.linkedTrxCurrentPaid - oldAmount);
        const nextRemaining = Math.max(0, total - nextPaid);
        const nextStatus: 'Lunas' | 'Sebagian' | 'Belum Lunas' =
          total > 0 && nextRemaining <= 0 ? 'Lunas' : nextPaid > 0 ? 'Sebagian' : 'Belum Lunas';

        const updatedTrx: Transaction = {
          ...trx,
          paymentStatus: nextStatus,
          paidAmount: nextPaid,
          payAmount: nextPaid,
          remainingAmount: nextRemaining
        };
        const nextTrxList = transactions.map((t) => (t.id === trx.id ? updatedTrx : t));
        if (shouldSyncCloud) {
          markIdsPendingSync('transactions', [updatedTrx.id]);
        }
        onUpdateTransactions(nextTrxList, { skipRemoteUpload: true });
        try {
          demoSetItem('latisha_transactions', JSON.stringify(nextTrxList));
        } catch {}
        if (shouldSyncCloud) {
          syncTasks.push(
            syncTransactionToSupabase(updatedTrx)
              .then((res) => {
                if (res.success) confirmCloudSync('transactions', [updatedTrx.id]);
                return { ok: Boolean(res.success), needsSetup: false, err: res.error };
              })
              .catch((err) => ({ ok: false, err: err?.message || String(err) }))
          );
        }
      }

      let allCloudOk = true;
      if (syncTasks.length > 0) {
        const results = await Promise.all(syncTasks);
        if (results.some((r) => r.needsSetup)) setNeedsTableSetup(true);
        allCloudOk = results.every((r) => r.ok);
        setLastSyncedAt(
          new Date().toLocaleTimeString('id-ID', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
          })
        );
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('latisha-cashflow-updated'));
      }

      if (onAddAuditLog) {
        onAddAuditLog(
          'Hutang & Piutang',
          `Hapus/Batalkan Buku Kas #${original.id} (${original.partyName}, Ref: ${original.referenceNo}) sebesar Rp ${oldAmount.toLocaleString('id-ID')} oleh APJ/Owner. Alasan: ${reason}`
        );
      }

      setEditingCashFlow(null);
      showToast(
        shouldSyncCloud
          ? allCloudOk
            ? `Mutasi #${original.id} berhasil dibatalkan/dihapus & saldo terkait telah disinkronkan ke Supabase.`
            : `Mutasi #${original.id} dihapus lokal (antre penghapusan otomatis ke Supabase).`
          : `Mutasi #${original.id} berhasil dibatalkan & dihapus.`
      );
    } finally {
      setIsSavingCashFlowCorrection(false);
    }
  };

  // Helper: Hitung jatuh tempo otomatis dari tanggal + termin
  const calculateDueDateByTerm = (
    baseDateStr: string,
    term: PurchaseInvoice['term'],
    customList = customDebtTerms
  ) => {
    const base = baseDateStr ? new Date(baseDateStr) : new Date();
    if (Number.isNaN(base.getTime())) return baseDateStr;
    const days = parseTermDays(String(term || ''), customList);
    base.setDate(base.getDate() + days);
    return base.toISOString().split('T')[0];
  };

  const handleSaveCustomDebtTerm = () => {
    setCustomTermError(null);
    const daysVal = Math.round(Number(newCustomTermDays));
    if (!Number.isFinite(daysVal) || daysVal < 0) {
      setCustomTermError('Waktu termin (jumlah hari) harus berupa angka 0 atau lebih.');
      return;
    }
    const labelClean =
      newCustomTermLabel.trim() || (daysVal === 0 ? 'Cash / COD' : `${daysVal} Hari`);

    const nextCustomList = [
      ...customDebtTerms.filter((t) => t.label.trim().toLowerCase() !== labelClean.toLowerCase()),
      ...(DEFAULT_DEBT_TERMS.some((t) => t.label.toLowerCase() === labelClean.toLowerCase())
        ? []
        : [{ label: labelClean, days: daysVal }])
    ];

    setCustomDebtTerms(nextCustomList);
    setOpeningDebtForm((prev) => ({
      ...prev,
      term: labelClean,
      dueDate: calculateDueDateByTerm(prev.date, labelClean, nextCustomList)
    }));
    setIsAddingCustomTerm(false);
    setNewCustomTermLabel('');
    showToast(`Jenis termin "${labelClean}" (${daysVal} hari) berhasil ditambahkan.`);
  };

  const generateOpeningDebtRefNo = (baseDateStr?: string) => {
    const cleanDate = (baseDateStr || new Date().toISOString().split('T')[0]).replace(/-/g, '');
    const suffix = Math.floor(100 + Math.random() * 900);
    return `AWAL-PBF-${cleanDate}-${suffix}`;
  };

  const handleSelectOpeningSupplier = (sup: Supplier) => {
    const supplierTerm = (sup.paymentTerm || '').trim();
    setOpeningDebtForm((prev) => {
      const prevMatched = suppliers.find((s) => s.id === prev.selectedSupplierId);
      const shouldUpdateSalesman =
        !prev.salesman.trim() || prev.salesman === (prevMatched?.picName || '');
      const nextTerm = supplierTerm || prev.term;
      return {
        ...prev,
        supplierMode: 'master',
        selectedSupplierId: sup.id,
        pbfName: sup.name,
        salesman: shouldUpdateSalesman ? sup.picName || '' : prev.salesman,
        term: nextTerm,
        dueDate: supplierTerm ? calculateDueDateByTerm(prev.date, nextTerm) : prev.dueDate
      };
    });
    setOpeningSupplierSearch(sup.name);
    setIsSupplierSearchFiltering(false);
    setIsOpeningSupplierDropdownOpen(false);
  };

  const handleOpenAddOpeningDebt = () => {
    const today = new Date().toISOString().split('T')[0];
    setOpeningDebtError(null);
    setCustomTermError(null);
    setIsAddingCustomTerm(false);
    setOpeningSupplierSearch('');
    setIsOpeningSupplierDropdownOpen(false);
    setIsSupplierSearchFiltering(false);
    setActiveSupplierIndex(0);
    setEditingOpeningDebtId(null);
    setOpeningDebtForm({
      supplierMode: suppliers.length > 0 ? 'master' : 'custom',
      selectedSupplierId: '',
      pbfName: '',
      invoiceNo: '',
      date: today,
      term: '30 Hari',
      dueDate: calculateDueDateByTerm(today, '30 Hari'),
      salesman: '',
      totalTagihan: 0,
      priorPaidAmount: 0,
      branchId: currentBranch?.id || branches[0]?.id || 'BR-01',
      notes: ''
    });
    setIsOpeningDebtModalOpen(true);
  };

  const handleOpenEditOpeningDebt = (inv: PurchaseInvoice) => {
    setOpeningDebtError(null);
    setCustomTermError(null);
    setIsAddingCustomTerm(false);
    setIsOpeningSupplierDropdownOpen(false);
    setIsSupplierSearchFiltering(false);
    setActiveSupplierIndex(0);
    setEditingOpeningDebtId(inv.id);
    const matchedSupplier = suppliers.find(
      (s) => s.name.trim().toLowerCase() === inv.pbfName.trim().toLowerCase()
    );
    setOpeningSupplierSearch(matchedSupplier ? matchedSupplier.name : inv.pbfName || '');
    const appPaid = debtPaymentStatsByInvoiceId.get(inv.id)?.totalPaid || 0;
    const totalPaid =
      inv.paidAmount !== undefined
        ? Number(inv.paidAmount)
        : inv.status === 'Lunas'
        ? Number(inv.totalTagihan)
        : 0;
    const priorPaid = Math.max(0, totalPaid - appPaid);

    const resolvedInvDate = resolvePurchaseInvoiceDate(inv) || new Date().toISOString().split('T')[0];
    setOpeningDebtForm({
      supplierMode: matchedSupplier ? 'master' : 'custom',
      selectedSupplierId: matchedSupplier?.id || '',
      pbfName: inv.pbfName || '',
      invoiceNo: inv.invoiceNo || '',
      date: resolvedInvDate,
      term: inv.term || '30 Hari',
      dueDate: inv.dueDate || resolvedInvDate || '',
      salesman: inv.salesman || '',
      totalTagihan: Number(inv.totalTagihan) || 0,
      priorPaidAmount: priorPaid,
      branchId: inv.branchId || currentBranch?.id || branches[0]?.id || 'BR-01',
      notes: inv.notes || ''
    });
    setIsOpeningDebtModalOpen(true);
  };

  const handleSaveOpeningDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    setOpeningDebtError(null);

    const pbfNameClean = openingDebtForm.pbfName.trim();
    const invoiceNoClean = openingDebtForm.invoiceNo.trim();
    const totalVal = Math.round(Number(openingDebtForm.totalTagihan) || 0);
    const priorPaidVal = Math.max(0, Math.round(Number(openingDebtForm.priorPaidAmount) || 0));

    if (!pbfNameClean) {
      setOpeningDebtError('Nama Distributor / PBF wajib diisi atau dipilih.');
      return;
    }
    if (!invoiceNoClean) {
      setOpeningDebtError('No. Faktur / Nomor Referensi hutang awal wajib diisi.');
      return;
    }
    if (!openingDebtForm.date) {
      setOpeningDebtError('Tanggal hutang awal wajib diisi.');
      return;
    }
    if (totalVal <= 0) {
      setOpeningDebtError('Total nilai hutang awal harus lebih dari Rp 0.');
      return;
    }

    const appPaid = editingOpeningDebtId
      ? debtPaymentStatsByInvoiceId.get(editingOpeningDebtId)?.totalPaid || 0
      : 0;
    const combinedPaid = priorPaidVal + appPaid;

    if (combinedPaid > totalVal) {
      setOpeningDebtError(
        `Total sudah dibayar (Rp ${combinedPaid.toLocaleString('id-ID')}) melebihi total hutang awal (Rp ${totalVal.toLocaleString('id-ID')}).`
      );
      return;
    }
    if (!editingOpeningDebtId && priorPaidVal >= totalVal) {
      setOpeningDebtError(
        'Nominal sudah terbayar sebelumnya harus lebih kecil dari Total Hutang Awal agar masih ada sisa hutang aktif yang dicatat.'
      );
      return;
    }

    const duplicate = purchaseInvoices.find(
      (inv) =>
        inv.id !== editingOpeningDebtId &&
        inv.invoiceNo.trim().toLowerCase() === invoiceNoClean.toLowerCase() &&
        inv.pbfName.trim().toLowerCase() === pbfNameClean.toLowerCase()
    );
    if (duplicate) {
      setOpeningDebtError(
        `No. Faktur/Referensi "${invoiceNoClean}" untuk distributor "${pbfNameClean}" sudah tercatat sebelumnya.`
      );
      return;
    }

    const remainingVal = Math.max(0, totalVal - combinedPaid);
    const computedStatus: PurchaseInvoice['status'] =
      remainingVal <= 0 ? 'Lunas' : combinedPaid > 0 ? 'Sebagian' : 'Belum Lunas';

    const recordId =
      editingOpeningDebtId ||
      `HTG-AWAL-${Date.now().toString().slice(-6)}-${Math.random()
        .toString(36)
        .slice(2, 5)
        .toUpperCase()}`;

    const record: PurchaseInvoice = {
      id: recordId,
      pbfName: pbfNameClean,
      invoiceNo: invoiceNoClean,
      invoiceDate: openingDebtForm.date,
      date: openingDebtForm.date,
      dueDate: openingDebtForm.dueDate || openingDebtForm.date,
      salesman: openingDebtForm.salesman.trim(),
      term: openingDebtForm.term,
      usePpn: false,
      items: [],
      grossDpp: 0,
      totalDiscountAmount: 0,
      dpp: 0,
      ppn: 0,
      totalTagihan: totalVal,
      paidAmount: combinedPaid,
      remainingAmount: remainingVal,
      status: computedStatus,
      branchId: openingDebtForm.branchId || currentBranch?.id || 'BR-01',
      recordType: 'OPENING_DEBT',
      notes: openingDebtForm.notes.trim() || undefined
    };

    const nextList = editingOpeningDebtId
      ? purchaseInvoices.map((inv) => (inv.id === editingOpeningDebtId ? record : inv))
      : [record, ...purchaseInvoices];

    setIsSavingOpeningDebt(true);
    try {
      if (!isDemoSandbox && !isDemoMode()) {
        markIdsPendingSync('purchase_invoices', [record.id]);
      }
      onUpdatePurchaseInvoices(nextList, { skipRemoteUpload: true });

      if (onAddAuditLog) {
        onAddAuditLog(
          'Hutang & Piutang',
          `${editingOpeningDebtId ? 'Edit' : 'Catat'} hutang awal distributor #${record.invoiceNo} (${record.pbfName}) total Rp ${totalVal.toLocaleString('id-ID')} · Sisa Rp ${remainingVal.toLocaleString('id-ID')}`
        );
      }

      if (!isDemoSandbox && !isDemoMode()) {
        const syncRes = await syncPurchaseInvoiceToSupabase(record);
        if (syncRes.needsTableSetup) {
          setNeedsTableSetup(true);
          showToast(
            `Hutang awal #${record.invoiceNo} disimpan lokal. Tabel Supabase belum tersedia — klik Setup Tabel SQL lalu Sinkronkan.`
          );
        } else if (syncRes.success) {
          confirmCloudSync('purchase_invoices', [record.id]);
          setLastSyncedAt(
            new Date().toLocaleTimeString('id-ID', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit'
            })
          );
          showToast(
            `Hutang awal distributor ${record.pbfName} (#${record.invoiceNo}) berhasil ${editingOpeningDebtId ? 'diperbarui' : 'dicatat'} & tersinkron ke Supabase!`
          );
        } else {
          showToast(
            `Hutang awal #${record.invoiceNo} tersimpan lokal (antre sinkronisasi Supabase: ${syncRes.error || 'offline'}).`
          );
        }
      } else {
        showToast(
          `Hutang awal distributor ${record.pbfName} (#${record.invoiceNo}) berhasil ${editingOpeningDebtId ? 'diperbarui' : 'dicatat'}.`
        );
      }

      setIsOpeningDebtModalOpen(false);
      setEditingOpeningDebtId(null);
    } finally {
      setIsSavingOpeningDebt(false);
    }
  };

  const handleConfirmDeleteOpeningDebt = () => {
    if (!deleteOpeningTarget) return;
    const target = deleteOpeningTarget;
    if (onDeleteOpeningDebtRecord) {
      onDeleteOpeningDebtRecord(target.id);
    } else {
      const next = purchaseInvoices.filter((inv) => inv.id !== target.id);
      onUpdatePurchaseInvoices(next, { skipRemoteUpload: true });
      if (!isDemoSandbox && !isDemoMode()) {
        deletePurchaseInvoiceFromSupabase(target.id).catch(() => {});
      }
    }
    setDeleteOpeningTarget(null);
    showToast(`Pencatatan hutang awal #${target.invoiceNo} (${target.pbfName}) berhasil dihapus.`);
  };

  // =========================================================================
  // HANDLERS: PEMBAYARAN MULTI-FAKTUR HUTANG PBF (CHECKBOX BULK PAYMENT)
  // =========================================================================
  const handleOpenBulkPayDebt = () => {
    if (selectedDebtItems.length === 0) return;
    setBulkDebtError(null);
    const initialAmounts: Record<string, number> = {};
    selectedDebtItems.forEach((inv) => {
      initialAmounts[inv.id] = inv.calculatedRemaining;
    });
    setBulkDebtAmounts(initialAmounts);
    const defaultChoice =
      allDebtPaymentMethodOptions[0]?.value ||
      receivablePaymentOptions[0]?.value ||
      '';
    const distinctPbfs = Array.from(new Set(selectedDebtItems.map((i) => i.pbfName)));
    setBulkDebtForm({
      paymentMethod: defaultChoice,
      paymentDate: new Date().toISOString().split('T')[0],
      referenceNo: `TRF-BULK-${Date.now().toString().slice(-6)}`,
      notes: `Pembayaran gabungan ${selectedDebtItems.length} faktur (${
        distinctPbfs.length === 1 ? distinctPbfs[0] : `${distinctPbfs.length} Distributor`
      })`
    });
    setIsBulkPayDebtModalOpen(true);
  };

  const handleProcessBulkDebtPayment = async () => {
    if (isProcessingDebtPayment) return;
    if (selectedDebtItems.length === 0) {
      setIsBulkPayDebtModalOpen(false);
      return;
    }
    setBulkDebtError(null);

    // Validasi setiap faktur yang dipilih (blokir yang sudah lunas / nominal melebihi sisa)
    const plan: Array<{
      inv: (typeof selectedDebtItems)[number];
      payAmount: number;
      currentRemaining: number;
      newPaid: number;
      newRemaining: number;
      newStatus: 'Lunas' | 'Sebagian' | 'Belum Lunas';
    }> = [];

    for (const inv of selectedDebtItems) {
      if (inv.status === 'Lunas' || inv.calculatedRemaining <= 0) {
        setBulkDebtError(`Faktur #${inv.invoiceNo} sudah berstatus LUNAS dan tidak dapat dibayar ulang.`);
        return;
      }
      const payAmount = Math.round(Number(bulkDebtAmounts[inv.id]) || 0);
      const currentRemaining = inv.calculatedRemaining;
      if (payAmount <= 0) {
        setBulkDebtError(`Nominal pembayaran untuk faktur #${inv.invoiceNo} harus lebih dari Rp 0.`);
        return;
      }
      if (payAmount > currentRemaining) {
        setBulkDebtError(
          `Nominal pembayaran faktur #${inv.invoiceNo} (Rp ${payAmount.toLocaleString('id-ID')}) melebihi sisa hutang (Rp ${currentRemaining.toLocaleString('id-ID')}).`
        );
        return;
      }
      const newPaid = inv.calculatedPaid + payAmount;
      const newRemaining = Math.max(0, currentRemaining - payAmount);
      const newStatus: 'Lunas' | 'Sebagian' | 'Belum Lunas' = newRemaining <= 0 ? 'Lunas' : 'Sebagian';
      plan.push({ inv, payAmount, currentRemaining, newPaid, newRemaining, newStatus });
    }

    setIsProcessingDebtPayment(true);
    try {
      const updatedById = new Map<string, PurchaseInvoice>();
      const newDebtPays: DebtPaymentRecord[] = [];
      const newCashFlows: CashFlowRecord[] = [];
      const tsBase = Date.now();
      const nowTime = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      const nowIso = new Date().toISOString();

      plan.forEach((entry, idx) => {
        const { inv, payAmount, currentRemaining, newPaid, newRemaining, newStatus } = entry;
        const updatedInv: PurchaseInvoice = {
          ...inv,
          status: newStatus,
          paidAmount: newPaid,
          remainingAmount: newRemaining
        };
        // Strip helper fields before saving
        delete (updatedInv as any).calculatedPaid;
        delete (updatedInv as any).calculatedRemaining;
        delete (updatedInv as any).isOverdue;
        delete (updatedInv as any).daysRemaining;
        updatedById.set(inv.id, updatedInv);

        const dpTableName = getSupabaseConfig().debtPaymentTable || DEFAULT_DEBT_PAYMENT_TABLE;
        const bulkDpIso = getMonotonicRowTimestamp(dpTableName, nowIso);
        const suffix = `${tsBase.toString().slice(-6)}-${idx + 1}`;
        const payId = `PAY-HUTANG-${suffix}`;
        newDebtPays.push({
          id: payId,
          invoiceId: inv.id,
          invoiceNo: inv.invoiceNo,
          pbfName: inv.pbfName,
          paymentDate: bulkDebtForm.paymentDate,
          amount: payAmount,
          paymentMethod: bulkDebtForm.paymentMethod,
          referenceNo: bulkDebtForm.referenceNo || undefined,
          notes:
            bulkDebtForm.notes ||
            `Pembayaran gabungan faktur #${inv.invoiceNo} ke ${inv.pbfName}`,
          petugas: userName,
          previousBalance: currentRemaining,
          remainingBalance: newRemaining,
          createdAt: bulkDpIso,
          updatedAt: bulkDpIso
        });

        newCashFlows.push({
          id: `CSH-${suffix}`,
          date: bulkDebtForm.paymentDate,
          time: nowTime,
          type: 'OUT',
          category: 'Pembayaran Hutang PBF',
          amount: payAmount,
          referenceId: inv.id,
          referenceNo: inv.invoiceNo,
          partyName: inv.pbfName,
          paymentMethod: bulkDebtForm.paymentMethod,
          description:
            bulkDebtForm.notes ||
            `Pembayaran gabungan hutang ${isOpeningDebtInvoice(inv) ? 'awal distributor' : 'faktur PBF'} #${inv.invoiceNo}`,
          petugas: userName,
          createdAt: nowIso
        });
      });

      const updatedInvoices = purchaseInvoices.map((inv) => updatedById.get(inv.id) || inv);
      const changedInvoices = Array.from(updatedById.values());
      const changedIds = changedInvoices
        .map((i) => i.id)
        .filter((id) => Boolean(id) && !isDemoPurchaseInvoiceId(id));

      if (!isDemoSandbox && !isDemoMode() && changedIds.length > 0) {
        markIdsPendingSync('purchase_invoices', changedIds);
      }
      onUpdatePurchaseInvoices(updatedInvoices, { skipRemoteUpload: true });

      const bulkDpTableName = getSupabaseConfig().debtPaymentTable || DEFAULT_DEBT_PAYMENT_TABLE;
      if (!isDemoSandbox && !isDemoMode() && newDebtPays.length > 0) {
        markIdsPendingSync('debt_payments', newDebtPays.map((d) => d.id));
      }
      recordLocalDebtPaymentMutation(newDebtPays, 'upsert');
      newDebtPays.forEach((dp) => {
        upsertCachedTableItem(bulkDpTableName, dp.id, dp, { flushIdbImmediately: true });
      });

      const nextDebtPayments = deduplicateDebtPayments([...newDebtPays, ...debtPaymentsRef.current]);
      setDebtPayments(nextDebtPayments);
      try {
        demoSetItem('latisha_debt_payments', JSON.stringify(nextDebtPayments));
      } catch {}

      const nextCashFlow = deduplicateCashFlows([...newCashFlows, ...cashFlowRecords]);
      setCashFlowRecords(nextCashFlow);
      try {
        demoSetItem('latisha_cash_flow', JSON.stringify(nextCashFlow));
      } catch {}

      let invoiceSyncedOk = true;
      let invoiceSyncErr = '';
      if (!isDemoSandbox && !isDemoMode()) {
        const dpIds = newDebtPays.map((d) => d.id);
        const cfIds = newCashFlows.map((c) => c.id);
        markIdsPendingSync('debt_payments', dpIds);
        markIdsPendingSync('cash_flows', cfIds);

        const [invSyncRes, dpSyncRes, cfSyncRes] = await Promise.all([
          changedInvoices.length > 0
            ? seedPurchaseInvoicesToSupabase(changedInvoices).catch((err) => ({
                success: false,
                error: err?.message || String(err),
                needsTableSetup: false
              }))
            : Promise.resolve({ success: true, needsTableSetup: false }),
          seedDebtPaymentsToSupabase(newDebtPays).catch((err) => ({
            success: false,
            error: err?.message || String(err),
            needsTableSetup: false
          })),
          seedCashFlowsToSupabase(newCashFlows).catch((err) => ({
            success: false,
            error: err?.message || String(err),
            needsTableSetup: false
          }))
        ]);

        if (invSyncRes.needsTableSetup || dpSyncRes.needsTableSetup || cfSyncRes.needsTableSetup) {
          setNeedsTableSetup(true);
        }
        if (invSyncRes.success && changedIds.length > 0) {
          confirmCloudSync('purchase_invoices', changedIds);
        } else if (!invSyncRes.success && changedInvoices.length > 0) {
          invoiceSyncedOk = false;
          invoiceSyncErr = (invSyncRes as any).error || 'Gagal memperbarui status faktur ke Supabase';
        }
        if (dpSyncRes.success) confirmCloudSync('debt_payments', dpIds);
        if (cfSyncRes.success) confirmCloudSync('cash_flows', cfIds);

        setLastSyncedAt(
          new Date().toLocaleTimeString('id-ID', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
          })
        );
      }

      const totalPrevBalance = plan.reduce((s, p) => s + p.currentRemaining, 0);
      const totalPaidNow = plan.reduce((s, p) => s + p.payAmount, 0);
      const totalRemAfter = plan.reduce((s, p) => s + p.newRemaining, 0);
      const distinctPbfs = Array.from(new Set(plan.map((p) => p.inv.pbfName)));
      const refSummary = plan.map((p) => p.inv.invoiceNo).join(', ');

      if (onAddAuditLog) {
        onAddAuditLog(
          'Hutang & Piutang',
          `Pembayaran massal ${plan.length} faktur hutang PBF (${refSummary}) sebesar Rp ${totalPaidNow.toLocaleString('id-ID')} via ${bulkDebtForm.paymentMethod}.`
        );
      }

      setReceiptData({
        type: 'HUTANG',
        title: `BUKTI PENGELUARAN KAS / PEMBAYARAN GABUNGAN (${plan.length} FAKTUR PBF)`,
        receiptNo: bulkDebtForm.referenceNo || `PAY-BULK-${tsBase.toString().slice(-6)}`,
        date: bulkDebtForm.paymentDate,
        partyName:
          distinctPbfs.length === 1
            ? distinctPbfs[0]
            : `${distinctPbfs[0]} (+${distinctPbfs.length - 1} PBF lainnya)`,
        referenceNo: refSummary,
        amount: totalPaidNow,
        paymentMethod: bulkDebtForm.paymentMethod,
        petugas: userName,
        notes: bulkDebtForm.notes,
        previousBalance: totalPrevBalance,
        remainingBalance: totalRemAfter
      });

      setIsBulkPayDebtModalOpen(false);
      setSelectedDebtIds([]);
      if (invoiceSyncedOk) {
        showToast(
          `Pembayaran gabungan ${plan.length} faktur hutang PBF sebesar Rp ${totalPaidNow.toLocaleString('id-ID')} berhasil disimpan & disinkronkan!`
        );
      } else {
        showToast(
          `Pembayaran gabungan ${plan.length} faktur tersimpan lokal (antre sinkronisasi status faktur: ${invoiceSyncErr}).`
        );
      }
    } finally {
      setIsProcessingDebtPayment(false);
    }
  };

  // =========================================================================
  // HANDLERS: PELUNASAN MULTI-TAGIHAN PIUTANG (CHECKBOX BULK RECEIVABLE)
  // =========================================================================
  const handleOpenBulkPayReceivable = () => {
    if (selectedReceivableItems.length === 0) return;
    setBulkReceivableError(null);
    const initialAmounts: Record<string, number> = {};
    selectedReceivableItems.forEach((trx) => {
      initialAmounts[trx.id] = trx.calculatedRemaining;
    });
    setBulkReceivableAmounts(initialAmounts);
    const distinctParties = Array.from(new Set(selectedReceivableItems.map((t) => t.customerName)));
    setBulkReceivableForm({
      paymentMethod: receivablePaymentOptions[0]?.value || '',
      paymentDate: new Date().toISOString().split('T')[0],
      referenceNo: `KWT-BULK-${Date.now().toString().slice(-6)}`,
      notes: `Pelunasan gabungan ${selectedReceivableItems.length} tagihan piutang (${
        distinctParties.length === 1 ? distinctParties[0] : `${distinctParties.length} Pelanggan/Mitra`
      })`
    });
    setIsBulkPayReceivableModalOpen(true);
  };

  const handleProcessBulkReceivablePayment = () => {
    if (selectedReceivableItems.length === 0) {
      setIsBulkPayReceivableModalOpen(false);
      return;
    }
    setBulkReceivableError(null);

    if (
      !bulkReceivableForm.paymentMethod ||
      !receivablePaymentOptions.some((o) => o.value === bulkReceivableForm.paymentMethod)
    ) {
      setBulkReceivableError(
        'Belum ada metode penerimaan aktif yang dipilih. Silakan daftarkan di menu Setup & Pengaturan -> Metode Pembayaran.'
      );
      return;
    }

    const plan: Array<{
      trx: (typeof selectedReceivableItems)[number];
      payAmount: number;
      currentRemaining: number;
      newPaid: number;
      newRemaining: number;
      newStatus: 'Lunas' | 'Sebagian' | 'Belum Lunas';
    }> = [];

    for (const trx of selectedReceivableItems) {
      const payAmount = Math.round(Number(bulkReceivableAmounts[trx.id]) || 0);
      const currentRemaining = trx.calculatedRemaining;
      if (payAmount <= 0) {
        setBulkReceivableError(`Nominal pelunasan untuk tagihan #${trx.id} harus lebih dari Rp 0.`);
        return;
      }
      if (payAmount > currentRemaining) {
        setBulkReceivableError(
          `Nominal pelunasan #${trx.id} (Rp ${payAmount.toLocaleString('id-ID')}) melebihi sisa piutang (Rp ${currentRemaining.toLocaleString('id-ID')}).`
        );
        return;
      }
      const newPaid = trx.calculatedPaid + payAmount;
      const newRemaining = Math.max(0, currentRemaining - payAmount);
      const newStatus: 'Lunas' | 'Sebagian' | 'Belum Lunas' = newRemaining <= 0 ? 'Lunas' : 'Sebagian';
      plan.push({ trx, payAmount, currentRemaining, newPaid, newRemaining, newStatus });
    }

    const updatedById = new Map<string, Transaction>();
    const newRecPays: ReceivablePaymentRecord[] = [];
    const newCashFlows: CashFlowRecord[] = [];
    const tsBase = Date.now();
    const nowTime = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    const nowIso = new Date().toISOString();

    plan.forEach((entry, idx) => {
      const { trx, payAmount, currentRemaining, newPaid, newRemaining, newStatus } = entry;
      const updatedTrx: Transaction = {
        ...trx,
        paymentStatus: newStatus,
        paidAmount: newPaid,
        payAmount: newPaid,
        remainingAmount: newRemaining,
        status: newStatus === 'Lunas' ? ('Selesai' as const) : trx.status
      };
      delete (updatedTrx as any).calculatedPaid;
      delete (updatedTrx as any).calculatedRemaining;
      delete (updatedTrx as any).calculatedStatus;
      delete (updatedTrx as any).isOverdue;
      delete (updatedTrx as any).daysRemaining;
      updatedById.set(trx.id, updatedTrx);

      const suffix = `${tsBase.toString().slice(-6)}-${idx + 1}`;
      const payId = `PAY-PIUTANG-${suffix}`;
      newRecPays.push({
        id: payId,
        transactionId: trx.id,
        customerName: trx.customerName,
        paymentDate: bulkReceivableForm.paymentDate,
        amount: payAmount,
        paymentMethod: bulkReceivableForm.paymentMethod,
        referenceNo: bulkReceivableForm.referenceNo || undefined,
        notes:
          bulkReceivableForm.notes ||
          `Pelunasan gabungan piutang #${trx.id} a/n ${trx.customerName}`,
        petugas: userName,
        previousBalance: currentRemaining,
        remainingBalance: newRemaining,
        createdAt: nowIso
      });

      newCashFlows.push({
        id: `CSH-${suffix}`,
        date: bulkReceivableForm.paymentDate,
        time: nowTime,
        type: 'IN',
        category: 'Pelunasan Piutang POS',
        amount: payAmount,
        referenceId: trx.id,
        referenceNo: trx.id,
        partyName: trx.customerName,
        paymentMethod: bulkReceivableForm.paymentMethod,
        description:
          bulkReceivableForm.notes ||
          `Penerimaan gabungan pelunasan ${isOpeningReceivableTransaction(trx) ? 'piutang awal' : 'piutang'} #${trx.id}`,
        petugas: userName,
        createdAt: nowIso
      });
    });

    const updatedTransactions = transactions.map((t) => updatedById.get(t.id) || t);
    onUpdateTransactions(updatedTransactions);
    try {
      demoSetItem('latisha_transactions', JSON.stringify(updatedTransactions));
    } catch {}

    const nextReceivablePayments = [...newRecPays, ...receivablePayments];
    setReceivablePayments(nextReceivablePayments);
    try {
      demoSetItem('latisha_receivable_payments', JSON.stringify(nextReceivablePayments));
    } catch {}

    const nextCashFlow = deduplicateCashFlows([...newCashFlows, ...cashFlowRecords]);
    setCashFlowRecords(nextCashFlow);
    try {
      demoSetItem('latisha_cash_flow', JSON.stringify(nextCashFlow));
    } catch {}

    if (!isDemoSandbox && !isDemoMode()) {
      const rpIds = newRecPays.map((r) => r.id).filter(Boolean);
      const cfIds = newCashFlows.map((c) => c.id).filter(Boolean);
      if (rpIds.length > 0) markIdsPendingSync('receivable_payments', rpIds);
      if (cfIds.length > 0) markIdsPendingSync('cash_flows', cfIds);

      seedReceivablePaymentsToSupabase(newRecPays)
        .then((res) => {
          if (res.needsTableSetup) setNeedsTableSetup(true);
          if (res.success && rpIds.length > 0) confirmCloudSync('receivable_payments', rpIds);
        })
        .catch(() => {});
      seedCashFlowsToSupabase(newCashFlows)
        .then((res) => {
          if (res.needsTableSetup) setNeedsTableSetup(true);
          if (res.success && cfIds.length > 0) confirmCloudSync('cash_flows', cfIds);
        })
        .catch(() => {});
      setLastSyncedAt(
        new Date().toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit'
        })
      );
    }

    const totalPrevBalance = plan.reduce((s, p) => s + p.currentRemaining, 0);
    const totalPaidNow = plan.reduce((s, p) => s + p.payAmount, 0);
    const totalRemAfter = plan.reduce((s, p) => s + p.newRemaining, 0);
    const distinctParties = Array.from(new Set(plan.map((p) => p.trx.customerName)));
    const refSummary = plan.map((p) => p.trx.id).join(', ');

    if (onAddAuditLog) {
      onAddAuditLog(
        'Hutang & Piutang',
        `Pelunasan massal ${plan.length} tagihan piutang (${refSummary}) sebesar Rp ${totalPaidNow.toLocaleString('id-ID')} via ${bulkReceivableForm.paymentMethod}.`
      );
    }

    setReceiptData({
      type: 'PIUTANG',
      title: `KUITANSI PENERIMAAN KAS / PELUNASAN GABUNGAN (${plan.length} TAGIHAN PIUTANG)`,
      receiptNo: bulkReceivableForm.referenceNo || `KWT-BULK-${tsBase.toString().slice(-6)}`,
      date: bulkReceivableForm.paymentDate,
      partyName:
        distinctParties.length === 1
          ? distinctParties[0]
          : `${distinctParties[0]} (+${distinctParties.length - 1} pihak lainnya)`,
      referenceNo: refSummary,
      amount: totalPaidNow,
      paymentMethod: bulkReceivableForm.paymentMethod,
      petugas: userName,
      notes: bulkReceivableForm.notes,
      previousBalance: totalPrevBalance,
      remainingBalance: totalRemAfter
    });

    setIsBulkPayReceivableModalOpen(false);
    setSelectedReceivableIds([]);
    showToast(
      `Pelunasan gabungan ${plan.length} tagihan piutang sebesar Rp ${totalPaidNow.toLocaleString('id-ID')} berhasil dicatat & disinkronkan!`
    );
  };

  // =========================================================================
  // HANDLERS: CATAT / EDIT / HAPUS PIUTANG AWAL (SALDO AWAL PELANGGAN / MITRA)
  // =========================================================================
  const generateOpeningReceivableRefNo = (baseDateStr?: string) => {
    const cleanDate = (baseDateStr || new Date().toISOString().split('T')[0]).replace(/-/g, '');
    const suffix = Math.floor(100 + Math.random() * 900);
    return `PTG-AWAL-${cleanDate}-${suffix}`;
  };

  const handleSelectOpeningMitra = (mitra: Mitra) => {
    setOpeningReceivableForm((prev) => ({
      ...prev,
      customerMode: 'mitra',
      selectedMitraId: mitra.id,
      customerName: mitra.name,
      customerPhone: mitra.phone || prev.customerPhone,
      customerAddress: mitra.address || prev.customerAddress
    }));
    setOpeningMitraSearch(mitra.name);
    setIsMitraSearchFiltering(false);
    setIsOpeningMitraDropdownOpen(false);
  };

  const handleOpenAddOpeningReceivable = () => {
    const today = new Date().toISOString().split('T')[0];
    setOpeningReceivableError(null);
    setOpeningMitraSearch('');
    setIsOpeningMitraDropdownOpen(false);
    setIsMitraSearchFiltering(false);
    setActiveMitraIndex(0);
    setEditingOpeningReceivableId(null);
    setOpeningReceivableForm({
      customerMode: mitraList.length > 0 ? 'mitra' : 'custom',
      selectedMitraId: '',
      customerName: '',
      customerPhone: '',
      customerAddress: '',
      referenceNo: generateOpeningReceivableRefNo(today),
      date: today,
      term: '30 Hari',
      dueDate: calculateDueDateByTerm(today, '30 Hari'),
      totalTagihan: 0,
      priorPaidAmount: 0,
      branchId: currentBranch?.id || branches[0]?.id || 'BR-01',
      notes: ''
    });
    setIsOpeningReceivableModalOpen(true);
  };

  const handleOpenEditOpeningReceivable = (trx: Transaction) => {
    setOpeningReceivableError(null);
    setIsOpeningMitraDropdownOpen(false);
    setIsMitraSearchFiltering(false);
    setActiveMitraIndex(0);
    setEditingOpeningReceivableId(trx.id);
    const matchedMitra = mitraList.find(
      (m) => m.name.trim().toLowerCase() === (trx.customerName || '').trim().toLowerCase()
    );
    setOpeningMitraSearch(matchedMitra ? matchedMitra.name : trx.customerName || '');
    const appPaid = receivablePaymentStatsByTrxId.get(trx.id)?.totalPaid || 0;
    const totalPaid =
      trx.paidAmount !== undefined
        ? Number(trx.paidAmount)
        : trx.paymentStatus === 'Lunas'
        ? Number(trx.total)
        : Number(trx.payAmount) || 0;
    const priorPaid = Math.max(0, totalPaid - appPaid);

    setOpeningReceivableForm({
      customerMode: matchedMitra ? 'mitra' : 'custom',
      selectedMitraId: matchedMitra?.id || '',
      customerName: trx.customerName || '',
      customerPhone: trx.customerPhone || '',
      customerAddress: trx.customerAddress || '',
      referenceNo: trx.id,
      date: (trx.date || new Date().toISOString().split('T')[0]).split(' ')[0],
      term: trx.term || '30 Hari',
      dueDate: trx.dueDate || (trx.date || '').split(' ')[0] || '',
      totalTagihan: Number(trx.total) || 0,
      priorPaidAmount: priorPaid,
      branchId: trx.branchId || currentBranch?.id || branches[0]?.id || 'BR-01',
      notes: trx.description || ''
    });
    setIsOpeningReceivableModalOpen(true);
  };

  const handleSaveOpeningReceivable = async (e: React.FormEvent) => {
    e.preventDefault();
    setOpeningReceivableError(null);

    const customerClean = openingReceivableForm.customerName.trim();
    const refNoClean = openingReceivableForm.referenceNo.trim();
    const totalVal = Math.round(Number(openingReceivableForm.totalTagihan) || 0);
    const priorPaidVal = Math.max(0, Math.round(Number(openingReceivableForm.priorPaidAmount) || 0));

    if (!customerClean) {
      setOpeningReceivableError('Nama Pelanggan / Pasien / Mitra Faskes wajib diisi atau dipilih.');
      return;
    }
    if (!refNoClean) {
      setOpeningReceivableError('No. Faktur / Nomor Referensi piutang awal wajib diisi.');
      return;
    }
    if (!openingReceivableForm.date) {
      setOpeningReceivableError('Tanggal piutang awal wajib diisi.');
      return;
    }
    if (totalVal <= 0) {
      setOpeningReceivableError('Total nilai piutang awal harus lebih dari Rp 0.');
      return;
    }

    const appPaid = editingOpeningReceivableId
      ? receivablePaymentStatsByTrxId.get(editingOpeningReceivableId)?.totalPaid || 0
      : 0;
    const combinedPaid = priorPaidVal + appPaid;

    if (combinedPaid > totalVal) {
      setOpeningReceivableError(
        `Total sudah diterima (Rp ${combinedPaid.toLocaleString('id-ID')}) melebihi total piutang awal (Rp ${totalVal.toLocaleString('id-ID')}).`
      );
      return;
    }
    if (!editingOpeningReceivableId && priorPaidVal >= totalVal) {
      setOpeningReceivableError(
        'Nominal sudah diterima sebelumnya harus lebih kecil dari Total Piutang Awal agar masih ada sisa piutang aktif yang dicatat.'
      );
      return;
    }

    const recordId = editingOpeningReceivableId || refNoClean;
    if (!editingOpeningReceivableId) {
      const duplicate = transactions.find(
        (t) => t.id.trim().toLowerCase() === recordId.toLowerCase()
      );
      if (duplicate) {
        setOpeningReceivableError(
          `No. Faktur/Referensi "${recordId}" sudah tercatat sebelumnya. Gunakan nomor lain atau klik Isi Nomor Otomatis.`
        );
        return;
      }
    }

    const remainingVal = Math.max(0, totalVal - combinedPaid);
    const computedStatus: 'Lunas' | 'Sebagian' | 'Belum Lunas' =
      remainingVal <= 0 ? 'Lunas' : combinedPaid > 0 ? 'Sebagian' : 'Belum Lunas';

    const record: Transaction = {
      id: recordId,
      date: openingReceivableForm.date,
      type: 'PIUTANG_AWAL',
      kasir: userName,
      customerName: customerClean,
      customerPhone: openingReceivableForm.customerPhone.trim() || undefined,
      customerAddress: openingReceivableForm.customerAddress.trim() || undefined,
      dueDate: openingReceivableForm.dueDate || openingReceivableForm.date,
      term: openingReceivableForm.term || '30 Hari',
      usePpn: false,
      status: 'Selesai',
      subtotal: totalVal,
      discount: 0,
      chargeCC: 0,
      total: totalVal,
      payAmount: combinedPaid,
      change: 0,
      hppTotal: 0,
      profit: 0,
      paymentMethod: 'Tempo / Piutang Awal',
      description:
        openingReceivableForm.notes.trim() ||
        `Saldo awal piutang ${customerClean}`,
      paymentStatus: computedStatus,
      paidAmount: combinedPaid,
      remainingAmount: remainingVal,
      items: [],
      branchId: openingReceivableForm.branchId || currentBranch?.id || 'BR-01',
      recordType: 'OPENING_RECEIVABLE'
    };

    const nextList = editingOpeningReceivableId
      ? transactions.map((t) => (t.id === editingOpeningReceivableId ? record : t))
      : [record, ...transactions];

    setIsSavingOpeningReceivable(true);
    try {
      if (!isDemoSandbox && !isDemoMode()) {
        markIdsPendingSync('transactions', [record.id]);
      }
      onUpdateTransactions(nextList, { skipRemoteUpload: true });
      try {
        demoSetItem('latisha_transactions', JSON.stringify(nextList));
      } catch {}

      if (onAddAuditLog) {
        onAddAuditLog(
          'Hutang & Piutang',
          `${editingOpeningReceivableId ? 'Edit' : 'Catat'} piutang awal #${record.id} (${record.customerName}) total Rp ${totalVal.toLocaleString('id-ID')} · Sisa Rp ${remainingVal.toLocaleString('id-ID')}`
        );
      }

      if (!isDemoSandbox && !isDemoMode()) {
        const syncRes = await syncTransactionToSupabase(record);
        if (syncRes.needsTableSetup) {
          setNeedsTableSetup(true);
          showToast(
            `Piutang awal #${record.id} disimpan lokal. Tabel Supabase belum tersedia — klik Setup Tabel SQL lalu Sinkronkan.`
          );
        } else if (syncRes.success) {
          confirmCloudSync('transactions', [record.id]);
          setLastSyncedAt(
            new Date().toLocaleTimeString('id-ID', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit'
            })
          );
          showToast(
            `Piutang awal ${record.customerName} (#${record.id}) berhasil ${editingOpeningReceivableId ? 'diperbarui' : 'dicatat'} & tersinkron ke Supabase!`
          );
        } else {
          showToast(
            `Piutang awal #${record.id} tersimpan lokal (antre sinkronisasi Supabase: ${syncRes.error || 'offline'}).`
          );
        }
      } else {
        showToast(
          `Piutang awal ${record.customerName} (#${record.id}) berhasil ${editingOpeningReceivableId ? 'diperbarui' : 'dicatat'}.`
        );
      }

      setIsOpeningReceivableModalOpen(false);
      setEditingOpeningReceivableId(null);
    } finally {
      setIsSavingOpeningReceivable(false);
    }
  };

  const handleConfirmDeleteOpeningReceivable = () => {
    if (!deleteOpeningReceivableTarget) return;
    const target = deleteOpeningReceivableTarget;
    if (onDeleteOpeningReceivableRecord) {
      onDeleteOpeningReceivableRecord(target.id);
    } else {
      const next = transactions.filter((t) => t.id !== target.id);
      onUpdateTransactions(next, { skipRemoteUpload: true });
      try {
        demoSetItem('latisha_transactions', JSON.stringify(next));
      } catch {}
      if (!isDemoSandbox && !isDemoMode()) {
        deleteTransactionsFromSupabase([target.id]).catch(() => {});
      }
    }
    setDeleteOpeningReceivableTarget(null);
    showToast(`Pencatatan piutang awal #${target.id} (${target.customerName}) berhasil dihapus.`);
  };

  // Cetak Kuitansi
  const handlePrintReceiptWindow = () => {
    if (selectedTrxForPay) {
      openPrintWindow(
        'kwitansi-penjualan',
        { trxId: selectedTrxForPay.id },
        selectedTrxForPay
      );
    } else if (typeof window !== 'undefined' && window.self === window.top) {
      try {
        window.print();
      } catch (e) {}
    }
  };

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-20 right-6 z-50 bg-emerald-700 text-white px-5 py-3 rounded-2xl shadow-xl flex items-center gap-3 border border-emerald-500 animate-slide-in">
          <CheckCircle2 className="w-5 h-5 text-emerald-200 shrink-0" />
          <span className="text-xs font-bold leading-relaxed">{toastMessage}</span>
          <button
            onClick={() => setToastMessage(null)}
            className="ml-2 hover:bg-emerald-800 p-1 rounded-lg text-emerald-200 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 p-6 rounded-3xl text-white shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <div className="p-2.5 bg-amber-500/20 text-amber-400 rounded-2xl border border-amber-500/30">
              <CreditCard className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-black tracking-tight">Manajemen Hutang & Piutang</h1>
              <p className="text-xs text-slate-300">
                Pencatatan real-time hutang dagang faktur PBF, piutang penjualan POS/mitra, dan mutasi arus kas apotek
              </p>
            </div>
          </div>
        </div>

        {/* Action / Sync Button */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            className={`px-3 py-1.5 rounded-xl border text-[11px] font-bold flex items-center gap-1.5 ${
              isDemoSandbox || isDemoMode()
                ? 'bg-amber-500/15 border-amber-400/30 text-amber-300'
                : needsTableSetup
                ? 'bg-rose-500/20 border-rose-400/40 text-rose-200'
                : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>
              {isDemoSandbox || isDemoMode()
                ? 'Sandbox Lokal'
                : needsTableSetup
                ? 'Tabel Supabase Belum Dibuat'
                : `Supabase Live${lastSyncedAt ? ` · ${lastSyncedAt}` : ''}`}
            </span>
          </div>

          <button
            type="button"
            onClick={handleManualSyncSupabase}
            disabled={isSyncingSupabase}
            className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 border border-indigo-400/30 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncingSupabase ? 'animate-spin' : ''}`} />
            <span>{isSyncingSupabase ? 'Menyinkronkan...' : 'Sinkronkan Supabase'}</span>
          </button>

          {isOwnerAdmin && (
            <button
              type="button"
              onClick={() => setShowSqlModal(true)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition cursor-pointer ${
                needsTableSetup
                  ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 border-amber-300'
                  : 'bg-slate-800/80 hover:bg-slate-700 text-slate-200 border-slate-700'
              }`}
              title="Skema SQL Tabel Hutang & Piutang Supabase"
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Setup Tabel SQL</span>
            </button>
          )}

          <div className="px-3.5 py-1.5 rounded-xl bg-slate-800/80 border border-slate-700 text-xs font-mono flex items-center gap-2 text-slate-300">
            <Clock className="w-3.5 h-3.5 text-amber-400" />
            <span>Petugas: <strong className="text-white">{userName}</strong></span>
          </div>
        </div>
      </div>

      {/* Banner peringatan jika tabel Supabase belum dibuat (APJ / Owner Only) */}
      {isOwnerAdmin && needsTableSetup && !isDemoSandbox && !isDemoMode() && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-black text-amber-900">
                Tabel Database Hutang & Piutang Belum Tersedia di Supabase
              </p>
              <p className="text-amber-800 mt-0.5">
                Jalankan skrip SQL untuk membuat tabel <code className="font-mono font-bold">faktur_pembelian</code>,{' '}
                <code className="font-mono font-bold">pembayaran_hutang</code>,{' '}
                <code className="font-mono font-bold">pelunasan_piutang</code>, dan{' '}
                <code className="font-mono font-bold">buku_kas_mutasi</code> agar seluruh transaksi hutang & piutang tersimpan secara real-time di cloud.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowSqlModal(true)}
            className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold shrink-0 flex items-center gap-1.5 cursor-pointer"
          >
            <Code2 className="w-4 h-4" />
            <span>Lihat Skrip SQL</span>
          </button>
        </div>
      )}

      {/* KPI Cards Overview */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* KPI 1: Total Hutang PBF */}
        <div className="bg-white p-5 rounded-2xl border border-rose-200 shadow-xs relative overflow-hidden">
          <div className="flex justify-between items-start mb-2">
            <div>
              <p className="text-[11px] font-black uppercase tracking-wider text-rose-700">Total Hutang PBF</p>
              <h3 className="text-xl font-black font-mono text-slate-900 mt-1">
                Rp {totalDebtUnpaid.toLocaleString('id-ID')}
              </h3>
            </div>
            <div className="p-2.5 bg-rose-50 text-rose-600 rounded-xl border border-rose-100">
              <TrendingDown className="w-5 h-5" />
            </div>
          </div>
          <div className="flex items-center justify-between text-xs pt-2 border-t border-rose-100">
            <span className="text-slate-500 font-medium">{totalDebtCount} Faktur Belum Lunas</span>
            {debtOverdueCount > 0 ? (
              <span className="text-rose-600 font-bold flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                {debtOverdueCount} Lewat Tempo
              </span>
            ) : (
              <span className="text-emerald-600 font-semibold text-[11px]">Jatuh Tempo Aman</span>
            )}
          </div>
        </div>

        {/* KPI 2: Total Piutang POS */}
        <div className="bg-white p-5 rounded-2xl border border-teal-200 shadow-xs relative overflow-hidden">
          <div className="flex justify-between items-start mb-2">
            <div>
              <p className="text-[11px] font-black uppercase tracking-wider text-teal-700">Total Piutang Penjualan</p>
              <h3 className="text-xl font-black font-mono text-slate-900 mt-1">
                Rp {totalReceivableUnpaid.toLocaleString('id-ID')}
              </h3>
            </div>
            <div className="p-2.5 bg-teal-50 text-teal-600 rounded-xl border border-teal-100">
              <TrendingUp className="w-5 h-5" />
            </div>
          </div>
          <div className="flex items-center justify-between text-xs pt-2 border-t border-teal-100">
            <span className="text-slate-500 font-medium">{totalReceivableCount} Tagihan Piutang</span>
            {receivableOverdueCount > 0 ? (
              <span className="text-rose-600 font-bold flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                {receivableOverdueCount} Lewat Tempo
              </span>
            ) : (
              <span className="text-emerald-600 font-semibold text-[11px]">Tagihan Terkendali</span>
            )}
          </div>
        </div>

        {/* KPI 3: Mutasi Kas Keluar (Bayar Hutang) */}
        <div className="bg-white p-5 rounded-2xl border border-amber-200 shadow-xs">
          <div className="flex justify-between items-start mb-2">
            <div>
              <p className="text-[11px] font-black uppercase tracking-wider text-amber-700">Realisasi Bayar Hutang</p>
              <h3 className="text-xl font-black font-mono text-slate-900 mt-1">
                Rp {debtPayments.reduce((acc, it) => acc + it.amount, 0).toLocaleString('id-ID')}
              </h3>
            </div>
            <div className="p-2.5 bg-amber-50 text-amber-600 rounded-xl border border-amber-100">
              <ArrowDownLeft className="w-5 h-5" />
            </div>
          </div>
          <div className="flex items-center justify-between text-xs pt-2 border-t border-amber-100 text-slate-500">
            <span>{debtPayments.length} Transaksi Pembayaran</span>
            <span className="text-amber-700 font-bold font-mono">Buku Kas Out</span>
          </div>
        </div>

        {/* KPI 4: Mutasi Kas Masuk (Pelunasan Piutang) */}
        <div className="bg-white p-5 rounded-2xl border border-indigo-200 shadow-xs">
          <div className="flex justify-between items-start mb-2">
            <div>
              <p className="text-[11px] font-black uppercase tracking-wider text-indigo-700">Realisasi Pelunasan Piutang</p>
              <h3 className="text-xl font-black font-mono text-slate-900 mt-1">
                Rp {receivablePayments.reduce((acc, it) => acc + it.amount, 0).toLocaleString('id-ID')}
              </h3>
            </div>
            <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100">
              <ArrowUpRight className="w-5 h-5" />
            </div>
          </div>
          <div className="flex items-center justify-between text-xs pt-2 border-t border-indigo-100 text-slate-500">
            <span>{receivablePayments.length} Transaksi Pelunasan</span>
            <span className="text-indigo-700 font-bold font-mono">Buku Kas In</span>
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setActiveTab('hutang');
              setStatusFilter('all');
            }}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'hutang'
                ? 'bg-rose-700 text-white shadow-md'
                : 'bg-white hover:bg-slate-100 text-slate-600 border border-slate-200'
            }`}
          >
            <TrendingDown className="w-4 h-4" />
            <span>Manajemen Hutang (Faktur PBF)</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                activeTab === 'hutang' ? 'bg-rose-900 text-rose-100' : 'bg-rose-100 text-rose-800'
              }`}
            >
              {totalDebtCount}
            </span>
          </button>

          <button
            onClick={() => {
              setActiveTab('piutang');
              setStatusFilter('all');
            }}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'piutang'
                ? 'bg-teal-700 text-white shadow-md'
                : 'bg-white hover:bg-slate-100 text-slate-600 border border-slate-200'
            }`}
          >
            <TrendingUp className="w-4 h-4" />
            <span>Manajemen Piutang (Penjualan POS)</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                activeTab === 'piutang' ? 'bg-teal-900 text-teal-100' : 'bg-teal-100 text-teal-800'
              }`}
            >
              {totalReceivableCount}
            </span>
          </button>

          <button
            onClick={() => {
              setActiveTab('konsinyasi');
              setStatusFilter('all');
            }}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'konsinyasi'
                ? 'bg-violet-700 text-white shadow-md'
                : 'bg-white hover:bg-slate-100 text-slate-600 border border-slate-200'
            }`}
          >
            <Wallet className="w-4 h-4" />
            <span>Hutang Konsinyasi (Penitip)</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                activeTab === 'konsinyasi'
                  ? 'bg-violet-900 text-violet-100'
                  : 'bg-violet-100 text-violet-800'
              }`}
            >
              {unpaidConsignmentLedger.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('riwayat')}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'riwayat'
                ? 'bg-indigo-700 text-white shadow-md'
                : 'bg-white hover:bg-slate-100 text-slate-600 border border-slate-200'
            }`}
          >
            <Receipt className="w-4 h-4" />
            <span>Buku Kas & Riwayat Mutasi</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                activeTab === 'riwayat' ? 'bg-indigo-900 text-indigo-100' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {cashFlowRecords.length}
            </span>
          </button>
        </div>

        {/* Search & Filter Bar */}
        {activeTab !== 'riwayat' && activeTab !== 'konsinyasi' && (
          <div className="flex items-center gap-2 w-full md:w-auto">
            <div className="relative flex-1 md:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder={
                  activeTab === 'hutang'
                    ? 'Cari No. Faktur / PBF / Sales...'
                    : 'Cari No. Trx / Pasien / Petugas Jual / Penerima...'
                }
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-slate-400"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-400"
            >
              <option value="all">Semua Status</option>
              <option value="belum_lunas">Belum Lunas (0%)</option>
              <option value="sebagian">Sebagian (Dicicil)</option>
              <option value="overdue">Lewat Jatuh Tempo</option>
              <option value="lunas">Lunas</option>
            </select>
          </div>
        )}
      </div>

      {/* TAB CONTENT 1: MANAJEMEN HUTANG (FAKTUR PBF & HUTANG AWAL DISTRIBUTOR) */}
      {activeTab === 'hutang' && (
        <div className="space-y-4">
          {/* PANEL RINGKASAN HUTANG PER PBF */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-6 py-4 bg-gradient-to-r from-slate-50 via-white to-indigo-50/40 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <Landmark className="w-4 h-4 text-indigo-700" />
                  <span>Ringkasan Hutang per PBF / Distributor</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-100 text-indigo-800 border border-indigo-200">
                    {pbfDebtSummary.rows.length} PBF Aktif
                  </span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Rekap sisa hutang aktif per distributor untuk jatuh tempo 30 hari ke depan, hutang terlambat, dan total keseluruhan
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-xs">
                  <span className="text-[10px] font-bold uppercase text-amber-700 block">
                    Jatuh Tempo &le; 30 Hari
                  </span>
                  <span className="font-mono font-black text-amber-900">
                    Rp {pbfDebtSummary.grandDueIn30DaysDebt.toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-xs">
                  <span className="text-[10px] font-bold uppercase text-rose-700 block">
                    Hutang Terlambat
                  </span>
                  <span className="font-mono font-black text-rose-900">
                    Rp {pbfDebtSummary.grandOverdueDebt.toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="px-3 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 text-xs">
                  <span className="text-[10px] font-bold uppercase text-indigo-700 block">
                    Total Keseluruhan
                  </span>
                  <span className="font-mono font-black text-indigo-950">
                    Rp {pbfDebtSummary.grandTotalDebt.toLocaleString('id-ID')}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setShowPbfSummaryPanel((prev) => !prev)}
                  className="px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1 transition cursor-pointer"
                >
                  <span>{showPbfSummaryPanel ? 'Tutup Panel' : 'Buka Panel'}</span>
                  {showPbfSummaryPanel ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {showPbfSummaryPanel && (
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-100/90 text-slate-700 uppercase font-bold text-[10px] tracking-wider border-b border-slate-200 sticky top-0 z-10">
                    <tr>
                      <th className="p-3 text-center w-10">No</th>
                      <th className="p-3">Distributor / PBF</th>
                      <th className="p-3 text-right text-amber-800">Jatuh Tempo 30 Hari Ke Depan</th>
                      <th className="p-3 text-right text-rose-800">Hutang Terlambat</th>
                      <th className="p-3 text-right text-indigo-900">Total Hutang Keseluruhan</th>
                      <th className="p-3 text-center w-28">Filter</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium">
                    {pbfDebtSummary.rows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-slate-400">
                          <CheckCircle2 className="w-6 h-6 mx-auto mb-1.5 text-emerald-500 opacity-70" />
                          <p className="font-bold text-slate-500">Tidak ada saldo hutang PBF aktif yang belum lunas.</p>
                        </td>
                      </tr>
                    ) : (
                      pbfDebtSummary.rows.map((row, idx) => {
                        const isFilteredToPbf =
                          searchTerm.trim().toLowerCase() === row.pbfName.trim().toLowerCase();
                        return (
                          <tr
                            key={row.pbfName}
                            className={`transition-colors ${
                              isFilteredToPbf ? 'bg-indigo-50/70' : 'hover:bg-slate-50/80'
                            }`}
                          >
                            <td className="p-3 text-center font-mono text-slate-400">{idx + 1}</td>
                            <td className="p-3">
                              <div className="font-bold text-slate-900">{row.pbfName}</div>
                              <div className="text-[10px] text-slate-500">
                                {row.invoiceCount} tagihan aktif
                              </div>
                            </td>
                            <td className="p-3 text-right font-mono">
                              <div
                                className={
                                  row.dueIn30DaysDebt > 0
                                    ? 'font-bold text-amber-700'
                                    : 'text-slate-400'
                                }
                              >
                                Rp {row.dueIn30DaysDebt.toLocaleString('id-ID')}
                              </div>
                              {row.dueIn30DaysCount > 0 && (
                                <div className="text-[10px] text-amber-600 font-sans">
                                  {row.dueIn30DaysCount} faktur (&le; 30 hr)
                                </div>
                              )}
                            </td>
                            <td className="p-3 text-right font-mono">
                              <div
                                className={
                                  row.overdueDebt > 0
                                    ? 'font-black text-rose-700'
                                    : 'text-slate-400'
                                }
                              >
                                Rp {row.overdueDebt.toLocaleString('id-ID')}
                              </div>
                              {row.overdueCount > 0 && (
                                <div className="text-[10px] text-rose-600 font-sans font-semibold">
                                  {row.overdueCount} faktur lewat tempo
                                </div>
                              )}
                            </td>
                            <td className="p-3 text-right font-mono font-black text-slate-900">
                              Rp {row.totalDebt.toLocaleString('id-ID')}
                            </td>
                            <td className="p-3 text-center">
                              <button
                                type="button"
                                onClick={() =>
                                  setSearchTerm(isFilteredToPbf ? '' : row.pbfName)
                                }
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                                  isFilteredToPbf
                                    ? 'bg-indigo-700 text-white border-indigo-700'
                                    : 'bg-white hover:bg-indigo-50 text-indigo-700 border-indigo-200'
                                }`}
                              >
                                {isFilteredToPbf ? 'Reset' : 'Lihat Detail'}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  {pbfDebtSummary.rows.length > 0 && (
                    <tfoot className="bg-slate-100 border-t-2 border-slate-200 font-black text-xs text-slate-900">
                      <tr>
                        <td colSpan={2} className="p-3">
                          TOTAL KESELURUHAN ({pbfDebtSummary.rows.length} PBF · {pbfDebtSummary.grandInvoiceCount} Tagihan Aktif)
                        </td>
                        <td className="p-3 text-right font-mono text-amber-800">
                          Rp {pbfDebtSummary.grandDueIn30DaysDebt.toLocaleString('id-ID')}
                        </td>
                        <td className="p-3 text-right font-mono text-rose-800">
                          Rp {pbfDebtSummary.grandOverdueDebt.toLocaleString('id-ID')}
                        </td>
                        <td className="p-3 text-right font-mono text-indigo-950">
                          Rp {pbfDebtSummary.grandTotalDebt.toLocaleString('id-ID')}
                        </td>
                        <td className="p-3" />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap justify-between items-center gap-3">
            <div>
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <Building2 className="w-4 h-4 text-rose-700" />
                <span>Daftar Hutang Pembelian & Saldo Awal Distributor / PBF</span>
              </h3>
              <p className="text-[11px] text-slate-500">
                Terintegrasi real-time dengan Faktur Pembelian PBF, Pencatatan Hutang Awal Distributor, dan Supabase Cloud
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center bg-white border border-slate-200 rounded-xl p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setDebtSourceFilter('all')}
                  className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    debtSourceFilter === 'all'
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Semua ({debtItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDebtSourceFilter('purchase')}
                  className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    debtSourceFilter === 'purchase'
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Faktur PBF ({debtItems.length - openingDebtCount})
                </button>
                <button
                  type="button"
                  onClick={() => setDebtSourceFilter('opening')}
                  className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    debtSourceFilter === 'opening'
                      ? 'bg-indigo-700 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Hutang Awal ({openingDebtCount})
                </button>
              </div>

              <button
                type="button"
                onClick={handleOpenAddOpeningDebt}
                className="px-3.5 py-2 bg-indigo-700 hover:bg-indigo-800 text-white rounded-xl font-bold text-xs shadow-xs flex items-center gap-1.5 transition active:scale-95 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Catat Hutang Awal Distributor</span>
              </button>
            </div>
          </div>

          {/* Bulk Selection Action Bar for Hutang PBF */}
          {selectedDebtItems.length > 0 && (
            <div className="px-6 py-3 bg-rose-50 border-b border-rose-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-700 text-white font-black">
                  <Check className="w-3.5 h-3.5" />
                  <span>{selectedDebtItems.length} Faktur Dipilih</span>
                </span>
                <span className="text-slate-700 font-semibold">
                  Total Sisa Hutang Terpilih:{' '}
                  <strong className="font-mono font-black text-rose-800 text-sm">
                    Rp {selectedDebtTotalRemaining.toLocaleString('id-ID')}
                  </strong>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedDebtIds([])}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-bold text-xs transition cursor-pointer"
                >
                  Batal Pilih
                </button>
                <button
                  type="button"
                  onClick={handleOpenBulkPayDebt}
                  className="px-4 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-black text-xs shadow-xs flex items-center gap-1.5 transition active:scale-95 cursor-pointer"
                >
                  <DollarSign className="w-3.5 h-3.5" />
                  <span>Bayar Faktur Terpilih ({selectedDebtItems.length})</span>
                </button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100/75 text-slate-700 uppercase font-bold text-[10px] tracking-wider border-b border-slate-200">
                <tr>
                  <th className="p-3 text-center w-10">
                    <input
                      type="checkbox"
                      aria-label="Pilih semua faktur hutang belum lunas di halaman ini"
                      title={
                        selectableDebtPageItems.length === 0
                          ? 'Tidak ada faktur belum lunas di halaman ini'
                          : 'Pilih semua faktur belum lunas di halaman ini'
                      }
                      disabled={selectableDebtPageItems.length === 0}
                      checked={allDebtPageSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = someDebtPageSelected;
                      }}
                      onChange={toggleSelectAllDebtPage}
                      className="w-4 h-4 rounded border-slate-300 text-rose-700 focus:ring-rose-500 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed accent-rose-700"
                    />
                  </th>
                  <th className="p-3 text-center w-10">No</th>
                  <th className="p-3">No. Faktur PBF</th>
                  <th className="p-3">Distributor / PBF</th>
                  <th
                    className="p-3"
                    aria-sort={
                      debtSortKey === 'date'
                        ? debtSortOrder === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleDebtSort('date')}
                      title="Urutkan berdasarkan Tanggal Faktur"
                      className={`inline-flex items-center gap-1 uppercase font-bold tracking-wider transition cursor-pointer hover:text-rose-700 ${
                        debtSortKey === 'date' ? 'text-rose-700' : 'text-slate-700'
                      }`}
                    >
                      <span>Tgl Faktur</span>
                      {debtSortKey === 'date' ? (
                        debtSortOrder === 'asc' ? (
                          <ArrowUp className="w-3.5 h-3.5 text-rose-700" />
                        ) : (
                          <ArrowDown className="w-3.5 h-3.5 text-rose-700" />
                        )
                      ) : (
                        <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                  </th>
                  <th
                    className="p-3"
                    aria-sort={
                      debtSortKey === 'dueDate'
                        ? debtSortOrder === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleDebtSort('dueDate')}
                      title="Urutkan berdasarkan Tanggal Jatuh Tempo"
                      className={`inline-flex items-center gap-1 uppercase font-bold tracking-wider transition cursor-pointer hover:text-rose-700 ${
                        debtSortKey === 'dueDate' ? 'text-rose-700' : 'text-slate-700'
                      }`}
                    >
                      <span>Jatuh Tempo</span>
                      {debtSortKey === 'dueDate' ? (
                        debtSortOrder === 'asc' ? (
                          <ArrowUp className="w-3.5 h-3.5 text-rose-700" />
                        ) : (
                          <ArrowDown className="w-3.5 h-3.5 text-rose-700" />
                        )
                      ) : (
                        <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                  </th>
                  <th className="p-3 text-right">Total Tagihan</th>
                  <th className="p-3 text-right">Sudah Dibayar</th>
                  <th className="p-3 text-right">Sisa Hutang</th>
                  <th className="p-3 text-center">Status</th>
                  <th className="p-3 text-center w-32">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {paginatedDebtList.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="p-8 text-center text-slate-400">
                      <FileText className="w-8 h-8 mx-auto mb-2 opacity-40" />
                      <p className="font-bold">Tidak ada data faktur hutang yang cocok dengan filter.</p>
                    </td>
                  </tr>
                ) : (
                  paginatedDebtList.map((inv, idx) => {
                    const isFullyPaid = inv.status === 'Lunas' || inv.calculatedRemaining <= 0;
                    const isChecked = !isFullyPaid && selectedDebtIds.includes(inv.id);
                    const rowNum = (safeDebtPage - 1) * debtPageSize + idx + 1;
                    const isOpening = isOpeningDebtInvoice(inv);
                    const payStat = debtPaymentStatsByInvoiceId.get(inv.id);
                    const hasAppPayments = (payStat?.count || 0) > 0;
                    return (
                      <tr
                        key={inv.id}
                        className={`transition-colors ${
                          isChecked ? 'bg-rose-50/70 hover:bg-rose-50' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="p-3 text-center">
                          <input
                            type="checkbox"
                            aria-label={`Pilih faktur ${inv.invoiceNo}`}
                            title={
                              isFullyPaid
                                ? 'Faktur sudah lunas'
                                : `Pilih faktur ${inv.invoiceNo} untuk pembayaran gabungan`
                            }
                            disabled={isFullyPaid}
                            checked={isChecked}
                            onChange={() => toggleSelectDebtId(inv.id)}
                            className="w-4 h-4 rounded border-slate-300 text-rose-700 focus:ring-rose-500 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed accent-rose-700"
                          />
                        </td>
                        <td className="p-3 text-center font-mono text-slate-400">{rowNum}</td>
                        <td className="p-3 font-mono font-bold text-slate-900">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{inv.invoiceNo}</span>
                            {isOpening && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 border border-indigo-200 font-sans text-[9px] font-black uppercase tracking-wide">
                                Hutang Awal
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400 font-normal">ID: {inv.id}</div>
                        </td>
                        <td className="p-3">
                          <div className="font-bold text-slate-800">{inv.pbfName}</div>
                          <div className="text-[10px] text-slate-500">Sales: {inv.salesman || '-'}</div>
                          {inv.notes && (
                            <div className="text-[10px] text-indigo-700 italic mt-0.5 line-clamp-1" title={inv.notes}>
                              {inv.notes}
                            </div>
                          )}
                        </td>
                        <td className="p-3 font-mono text-slate-700">
                          <div className="font-bold text-slate-800">
                            {resolvePurchaseInvoiceDate(inv) || '-'}
                          </div>
                          {!isOpening &&
                            inv.invoiceDate &&
                            inv.date &&
                            inv.invoiceDate.trim() !== inv.date.trim() && (
                              <div className="text-[10px] text-slate-400 font-normal">
                                Terima: {inv.date}
                              </div>
                            )}
                        </td>
                        <td className="p-3 font-mono">
                          <div className={inv.isOverdue ? 'text-rose-700 font-bold' : 'text-slate-800'}>
                            {inv.dueDate || '-'}
                          </div>
                          {!isFullyPaid && inv.daysRemaining !== null && (
                            <div className="text-[10px]">
                              {inv.daysRemaining < 0 ? (
                                <span className="text-rose-600 font-bold">
                                  Lewat {Math.abs(inv.daysRemaining)} hari!
                                </span>
                              ) : inv.daysRemaining <= 5 ? (
                                <span className="text-amber-600 font-bold">
                                  Sisa {inv.daysRemaining} hari
                                </span>
                              ) : (
                                <span className="text-slate-400">Sisa {inv.daysRemaining} hari</span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="p-3 text-right font-mono font-bold text-slate-900">
                          Rp {inv.totalTagihan.toLocaleString('id-ID')}
                        </td>
                        <td className="p-3 text-right font-mono text-emerald-700 font-semibold">
                          Rp {inv.calculatedPaid.toLocaleString('id-ID')}
                        </td>
                        <td className="p-3 text-right font-mono font-black text-rose-700 text-sm">
                          Rp {inv.calculatedRemaining.toLocaleString('id-ID')}
                        </td>
                        <td className="p-3 text-center">
                          {isFullyPaid ? (
                            <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                              Lunas
                            </span>
                          ) : inv.calculatedPaid > 0 ? (
                            <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300">
                              Sebagian
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300">
                              Belum Lunas
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            {!isFullyPaid ? (
                              <button
                                type="button"
                                onClick={() => handleOpenPayDebt(inv)}
                                className="px-2.5 py-1.5 bg-rose-700 hover:bg-rose-800 text-white rounded-xl text-[11px] font-bold shadow-xs flex items-center gap-1 transition active:scale-95 cursor-pointer whitespace-nowrap"
                              >
                                <DollarSign className="w-3.5 h-3.5" />
                                <span>Bayar</span>
                              </button>
                            ) : (
                              <span className="text-[11px] text-emerald-600 font-bold flex items-center justify-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Selesai</span>
                              </span>
                            )}
                            {isOpening && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditOpeningDebt(inv)}
                                  title="Edit Hutang Awal Distributor"
                                  className="p-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 transition cursor-pointer"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (hasAppPayments) {
                                      showToast(
                                        `Hutang awal #${inv.invoiceNo} sudah memiliki ${payStat?.count} riwayat pembayaran di Buku Kas dan tidak dapat dihapus demi integritas kas.`
                                      );
                                      return;
                                    }
                                    setDeleteOpeningTarget(inv);
                                  }}
                                  title={
                                    hasAppPayments
                                      ? 'Tidak dapat dihapus karena sudah ada transaksi pembayaran di Buku Kas'
                                      : 'Hapus Pencatatan Hutang Awal'
                                  }
                                  className={`p-1.5 rounded-lg border transition ${
                                    hasAppPayments
                                      ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-60'
                                      : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200 cursor-pointer'
                                  }`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <PaginationControls
            currentPage={safeDebtPage}
            totalPages={debtTotalPages}
            totalCount={filteredDebtList.length}
            pageSize={debtPageSize}
            onPageChange={setDebtPage}
            onPageSizeChange={(sz) => {
              setDebtPageSize(sz);
              setDebtPage(1);
            }}
            itemLabel="faktur hutang"
          />
          </div>
        </div>
      )}

      {/* TAB CONTENT 2: MANAJEMEN PIUTANG (PENJUALAN POS & PIUTANG AWAL) */}
      {activeTab === 'piutang' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap justify-between items-center gap-3">
            <div>
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <User className="w-4 h-4 text-teal-700" />
                <span>Daftar Piutang Pasien, Pelanggan, & Mitra Faskes (Penjualan POS & Saldo Awal)</span>
              </h3>
              <p className="text-[11px] text-slate-500">
                Terintegrasi langsung dengan riwayat penjualan POS, pencatatan piutang awal, dan Supabase Cloud
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center bg-white border border-slate-200 rounded-xl p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setReceivableSourceFilter('all')}
                  className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    receivableSourceFilter === 'all'
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Semua ({receivableItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setReceivableSourceFilter('sales')}
                  className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    receivableSourceFilter === 'sales'
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Penjualan POS ({receivableItems.length - openingReceivableCount})
                </button>
                <button
                  type="button"
                  onClick={() => setReceivableSourceFilter('opening')}
                  className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    receivableSourceFilter === 'opening'
                      ? 'bg-indigo-700 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Piutang Awal ({openingReceivableCount})
                </button>
              </div>

              <button
                type="button"
                onClick={handleOpenAddOpeningReceivable}
                className="px-3.5 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl font-bold text-xs shadow-xs flex items-center gap-1.5 transition active:scale-95 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Catat Piutang Awal</span>
              </button>
            </div>
          </div>

          {/* Bulk Selection Action Bar for Piutang */}
          {selectedReceivableItems.length > 0 && (
            <div className="px-6 py-3 bg-teal-50 border-b border-teal-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-700 text-white font-black">
                  <Check className="w-3.5 h-3.5" />
                  <span>{selectedReceivableItems.length} Tagihan Dipilih</span>
                </span>
                <span className="text-slate-700 font-semibold">
                  Total Sisa Piutang Terpilih:{' '}
                  <strong className="font-mono font-black text-teal-800 text-sm">
                    Rp {selectedReceivableTotalRemaining.toLocaleString('id-ID')}
                  </strong>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedReceivableIds([])}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-bold text-xs transition cursor-pointer"
                >
                  Batal Pilih
                </button>
                <button
                  type="button"
                  onClick={handleOpenBulkPayReceivable}
                  className="px-4 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-black text-xs shadow-xs flex items-center gap-1.5 transition active:scale-95 cursor-pointer"
                >
                  <DollarSign className="w-3.5 h-3.5" />
                  <span>Terima Pelunasan Terpilih ({selectedReceivableItems.length})</span>
                </button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100/75 text-slate-700 uppercase font-bold text-[10px] tracking-wider border-b border-slate-200">
                <tr>
                  <th className="p-3 text-center w-10">
                    <input
                      type="checkbox"
                      aria-label="Pilih semua piutang belum lunas di halaman ini"
                      title={
                        selectableReceivablePageItems.length === 0
                          ? 'Tidak ada piutang belum lunas di halaman ini'
                          : 'Pilih semua piutang belum lunas di halaman ini'
                      }
                      disabled={selectableReceivablePageItems.length === 0}
                      checked={allReceivablePageSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = someReceivablePageSelected;
                      }}
                      onChange={toggleSelectAllReceivablePage}
                      className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-500 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed accent-teal-700"
                    />
                  </th>
                  <th className="p-3 text-center w-10">No</th>
                  <th className="p-3">No. Trx / Faktur</th>
                  <th className="p-3">Pelanggan / Pasien / Mitra</th>
                  <th className="p-3">Tgl Transaksi</th>
                  <th className="p-3">Jatuh Tempo</th>
                  <th className="p-3 text-right">Total Transaksi</th>
                  <th className="p-3 text-right">Sudah Diterima</th>
                  <th className="p-3 text-right">Sisa Piutang</th>
                  <th className="p-3 text-center">Status</th>
                  <th className="p-3 text-center w-40">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {paginatedReceivableList.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="p-8 text-center text-slate-400">
                      <FileText className="w-8 h-8 mx-auto mb-2 opacity-40" />
                      <p className="font-bold">Tidak ada data piutang yang cocok dengan filter.</p>
                    </td>
                  </tr>
                ) : (
                  paginatedReceivableList.map((trx, idx) => {
                    const isFullyPaid = trx.calculatedStatus === 'Lunas' || trx.calculatedRemaining <= 0;
                    const isChecked = !isFullyPaid && selectedReceivableIds.includes(trx.id);
                    const isOpeningRec = isOpeningReceivableTransaction(trx);
                    const recPayStat = receivablePaymentStatsByTrxId.get(trx.id);
                    const hasRecAppPayments = (recPayStat?.count || 0) > 0;
                    const recPaymentHistory = receivableDetailHistoryByTrxId.get(trx.id) || [];
                    const uniqueCollectors = Array.from(
                      new Set(recPaymentHistory.map((p) => (p.petugas || '').trim()).filter(Boolean))
                    );
                    const rowNum = (safeReceivablePage - 1) * receivablePageSize + idx + 1;
                    return (
                      <tr
                        key={trx.id}
                        className={`transition-colors ${
                          isChecked ? 'bg-teal-50/70 hover:bg-teal-50' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="p-3 text-center">
                          <input
                            type="checkbox"
                            aria-label={`Pilih piutang ${trx.id}`}
                            title={
                              isFullyPaid
                                ? 'Piutang sudah lunas'
                                : `Pilih tagihan ${trx.id} untuk pelunasan gabungan`
                            }
                            disabled={isFullyPaid}
                            checked={isChecked}
                            onChange={() => toggleSelectReceivableId(trx.id)}
                            className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-500 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed accent-teal-700"
                          />
                        </td>
                        <td className="p-3 text-center font-mono text-slate-400">{rowNum}</td>
                        <td className="p-3 font-mono font-bold text-slate-900">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailReceivableTrxId(trx.id)}
                              title="Klik untuk melihat detail transaksi & riwayat penerimaan piutang"
                              className="text-left hover:text-teal-700 hover:underline cursor-pointer"
                            >
                              {trx.id}
                            </button>
                            {isOpeningRec && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 border border-indigo-200 font-sans text-[9px] font-black uppercase tracking-wide">
                                Piutang Awal
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400 font-normal font-sans flex flex-wrap items-center gap-1.5 mt-0.5">
                            <span>{isOpeningRec ? 'Saldo Awal Piutang' : trx.type}</span>
                            {!isOpeningRec && trx.items && trx.items.length > 0 && (
                              <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 font-semibold">
                                {trx.items.length} item
                              </span>
                            )}
                            {(trx.term || trx.paymentMethod) && (
                              <span className="text-slate-400">· {trx.term || trx.paymentMethod}</span>
                            )}
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="font-bold text-slate-800">{trx.customerName}</div>
                          {(trx.customerPhone || trx.rmId) && (
                            <div className="text-[10px] text-slate-500 font-mono">
                              {[trx.customerPhone, trx.rmId ? `RM: ${trx.rmId}` : ''].filter(Boolean).join(' · ')}
                            </div>
                          )}
                          <div className="mt-1 space-y-0.5 text-[10px]">
                            <div className="text-slate-600">
                              <span className="text-slate-400">
                                {isOpeningRec ? 'Pencatat Saldo:' : 'Petugas Jual:'}
                              </span>{' '}
                              <span className="font-semibold text-slate-700">{trx.kasir || '-'}</span>
                            </div>
                            <div className="text-slate-600">
                              <span className="text-slate-400">Penerima Piutang:</span>{' '}
                              {uniqueCollectors.length > 0 ? (
                                <span
                                  className="font-semibold text-teal-700"
                                  title={uniqueCollectors.join(', ')}
                                >
                                  {uniqueCollectors[0]}
                                  {uniqueCollectors.length > 1 ? ` (+${uniqueCollectors.length - 1} lainnya)` : ''}
                                </span>
                              ) : trx.calculatedPaid > 0 ? (
                                <span className="font-semibold text-amber-700">
                                  {isOpeningRec ? 'Cicilan Sebelum Aplikasi' : 'DP / Pembayaran Awal POS'}
                                </span>
                              ) : (
                                <span className="text-slate-400 italic">Belum ada pelunasan</span>
                              )}
                            </div>
                          </div>
                          {isOpeningRec && trx.description && (
                            <div className="text-[10px] text-teal-700 italic mt-0.5 line-clamp-1" title={trx.description}>
                              {trx.description}
                            </div>
                          )}
                        </td>
                        <td className="p-3 font-mono text-slate-600">{trx.date.split(' ')[0]}</td>
                        <td className="p-3 font-mono">
                          <div className={trx.isOverdue ? 'text-rose-700 font-bold' : 'text-slate-800'}>
                            {trx.dueDate || '-'}
                          </div>
                          {!isFullyPaid && trx.daysRemaining !== null && (
                            <div className="text-[10px]">
                              {trx.daysRemaining < 0 ? (
                                <span className="text-rose-600 font-bold">
                                  Lewat {Math.abs(trx.daysRemaining)} hari!
                                </span>
                              ) : trx.daysRemaining <= 5 ? (
                                <span className="text-amber-600 font-bold">
                                  Sisa {trx.daysRemaining} hari
                                </span>
                              ) : (
                                <span className="text-slate-400">Sisa {trx.daysRemaining} hari</span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="p-3 text-right font-mono font-bold text-slate-900">
                          Rp {trx.total.toLocaleString('id-ID')}
                        </td>
                        <td className="p-3 text-right font-mono text-emerald-700 font-semibold">
                          <div>Rp {trx.calculatedPaid.toLocaleString('id-ID')}</div>
                          {recPaymentHistory.length > 0 && (
                            <div className="text-[10px] font-sans font-medium text-slate-400">
                              {recPaymentHistory.length}x pelunasan
                            </div>
                          )}
                        </td>
                        <td className="p-3 text-right font-mono font-black text-teal-800 text-sm">
                          Rp {trx.calculatedRemaining.toLocaleString('id-ID')}
                        </td>
                        <td className="p-3 text-center">
                          {isFullyPaid ? (
                            <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                              Lunas
                            </span>
                          ) : trx.calculatedPaid > 0 ? (
                            <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300">
                              Sebagian
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-teal-100 text-teal-800 border border-teal-300">
                              Belum Lunas
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailReceivableTrxId(trx.id)}
                              title="Lihat detail transaksi, petugas penjualan, petugas penerima piutang & riwayat bayar"
                              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-xl text-[11px] font-bold flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Detail</span>
                            </button>
                            {!isFullyPaid ? (
                              <button
                                type="button"
                                onClick={() => handleOpenPayReceivable(trx)}
                                className="px-2.5 py-1.5 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-[11px] font-bold shadow-xs flex items-center gap-1 transition active:scale-95 cursor-pointer whitespace-nowrap"
                              >
                                <DollarSign className="w-3.5 h-3.5" />
                                <span>Bayar</span>
                              </button>
                            ) : (
                              <span className="text-[11px] text-emerald-600 font-bold flex items-center justify-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Lunas</span>
                              </span>
                            )}
                            {isOpeningRec && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditOpeningReceivable(trx)}
                                  title="Edit Piutang Awal"
                                  className="p-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 transition cursor-pointer"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (hasRecAppPayments) {
                                      showToast(
                                        `Piutang awal #${trx.id} sudah memiliki ${recPayStat?.count} riwayat pelunasan di Buku Kas dan tidak dapat dihapus demi integritas kas.`
                                      );
                                      return;
                                    }
                                    setDeleteOpeningReceivableTarget(trx);
                                  }}
                                  title={
                                    hasRecAppPayments
                                      ? 'Tidak dapat dihapus karena sudah ada transaksi pelunasan di Buku Kas'
                                      : 'Hapus Pencatatan Piutang Awal'
                                  }
                                  className={`p-1.5 rounded-lg border transition ${
                                    hasRecAppPayments
                                      ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-60'
                                      : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200 cursor-pointer'
                                  }`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <PaginationControls
            currentPage={safeReceivablePage}
            totalPages={receivableTotalPages}
            totalCount={filteredReceivableList.length}
            pageSize={receivablePageSize}
            onPageChange={setReceivablePage}
            onPageSizeChange={(sz) => {
              setReceivablePageSize(sz);
              setReceivablePage(1);
            }}
            itemLabel="piutang"
          />
        </div>
      )}

      {/* TAB CONTENT 3: BUKU KAS & RIWAYAT MUTASI */}
      {activeTab === 'riwayat' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <Wallet className="w-4 h-4 text-indigo-700" />
                <span>Buku Kas & Log Mutasi Pelunasan Hutang-Piutang</span>
              </h3>
              <p className="text-[11px] text-slate-500">
                Catatan mutasi kas masuk (pelunasan piutang) dan kas keluar (pembayaran hutang PBF)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto lg:justify-end">
              {/* Filter Periode Bulan & Tahun (100% lokal / 0 kuota Supabase) */}
              <div className="flex items-center gap-1.5 border border-slate-200 rounded-xl px-2.5 py-1.5 bg-white">
                <Calendar className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                <select
                  value={cashPeriodMonth}
                  onChange={(e) => setCashPeriodMonth(e.target.value)}
                  aria-label="Filter Bulan Buku Kas"
                  className="bg-transparent font-bold text-slate-700 outline-none text-xs cursor-pointer pr-1"
                >
                  <option value="ALL">Semua Bulan</option>
                  {CASH_FLOW_MONTH_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <select
                  value={cashPeriodYear}
                  onChange={(e) => setCashPeriodYear(e.target.value)}
                  aria-label="Filter Tahun Buku Kas"
                  className="bg-transparent font-bold text-slate-700 outline-none text-xs cursor-pointer border-l border-slate-200 pl-2"
                >
                  <option value="ALL">Semua Tahun</option>
                  {cashYearOptions.map((yr) => (
                    <option key={yr} value={String(yr)}>
                      {yr}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => {
                  const now = new Date();
                  setCashPeriodMonth(String(now.getMonth() + 1).padStart(2, '0'));
                  setCashPeriodYear(String(now.getFullYear()));
                }}
                className="px-2.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-bold transition cursor-pointer whitespace-nowrap"
                title="Tampilkan mutasi bulan berjalan"
              >
                Bulan Ini
              </button>

              <div className="relative flex-1 min-w-[210px] sm:w-64 lg:w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={cashSearchTerm}
                  onChange={(e) => setCashSearchTerm(e.target.value)}
                  placeholder="Cari pihak, no. referensi, metode, petugas..."
                  className="w-full pl-9 pr-8 py-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                />
                {cashSearchTerm && (
                  <button
                    type="button"
                    onClick={() => setCashSearchTerm('')}
                    aria-label="Hapus pencarian mutasi kas"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <select
                value={cashTypeFilter}
                onChange={(e) => setCashTypeFilter(e.target.value as 'ALL' | 'IN' | 'OUT')}
                className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-400"
              >
                <option value="ALL">Semua Arus Kas</option>
                <option value="IN">Kas Masuk (Piutang)</option>
                <option value="OUT">Kas Keluar (Hutang)</option>
              </select>

              {(cashSearchTerm.trim() ||
                cashTypeFilter !== 'ALL' ||
                cashPeriodMonth !== 'ALL' ||
                cashPeriodYear !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setCashSearchTerm('');
                    setCashTypeFilter('ALL');
                    setCashPeriodMonth('ALL');
                    setCashPeriodYear('ALL');
                  }}
                  className="px-2.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer whitespace-nowrap"
                >
                  Reset Filter
                </button>
              )}

              <div className="text-xs text-slate-500 whitespace-nowrap pl-1">
                {cashSearchTerm.trim() ||
                cashTypeFilter !== 'ALL' ||
                cashPeriodMonth !== 'ALL' ||
                cashPeriodYear !== 'ALL' ? (
                  <>
                    Menampilkan <strong>{filteredCashFlowRecords.length}</strong> dari{' '}
                    <strong>{cashFlowRecords.length}</strong> mutasi
                  </>
                ) : (
                  <>
                    Total <strong>{cashFlowRecords.length}</strong> transaksi kas tercatat
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Ringkasan Periode & Grafik Interaktif Buku Kas (100% client-side, 0 kuota Supabase) */}
          <CashFlowPeriodChartPanel
            records={filteredCashFlowRecords}
            periodMonth={cashPeriodMonth}
            periodYear={cashPeriodYear}
            cashTypeFilter={cashTypeFilter}
          />

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100/75 text-slate-700 uppercase font-bold text-[10px] tracking-wider border-b border-slate-200">
                <tr>
                  <th className="p-3 text-center w-10">No</th>
                  <th className="p-3">Waktu & Tanggal</th>
                  <th className="p-3">Jenis Arus Kas</th>
                  <th className="p-3">Kategori</th>
                  <th className="p-3">Pihak Terkait</th>
                  <th className="p-3">No. Referensi</th>
                  <th className="p-3">Metode Pembayaran</th>
                  <th className="p-3 text-right">Nominal Mutasi</th>
                  <th className="p-3">Petugas</th>
                  <th className="p-3 text-center">{isOwnerAdmin ? 'Bukti & Koreksi' : 'Bukti'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {paginatedCashFlowRecords.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="p-8 text-center text-slate-400">
                      <Receipt className="w-8 h-8 mx-auto mb-2 opacity-40" />
                      {cashFlowRecords.length === 0 ? (
                        <p className="font-bold">Belum ada riwayat mutasi pembayaran atau pelunasan.</p>
                      ) : (
                        <div className="space-y-2">
                          <p className="font-bold text-slate-500">
                            Tidak ada mutasi kas yang cocok dengan periode, pencarian, atau filter saat ini.
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setCashSearchTerm('');
                              setCashTypeFilter('ALL');
                              setCashPeriodMonth('ALL');
                              setCashPeriodYear('ALL');
                            }}
                            className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold transition cursor-pointer"
                          >
                            Reset Filter
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ) : (
                  paginatedCashFlowRecords.map((cf, idx) => (
                    <tr key={cf.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="p-3 text-center font-mono text-slate-400">
                        {(safeCashPage - 1) * cashPageSize + idx + 1}
                      </td>
                      <td className="p-3 font-mono">
                        <div className="font-bold text-slate-800">{cf.date}</div>
                        <div className="text-[10px] text-slate-400">{cf.time}</div>
                      </td>
                      <td className="p-3">
                        {cf.type === 'IN' ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1 w-max">
                            <ArrowUpRight className="w-3 h-3" />
                            <span>Kas Masuk</span>
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300 flex items-center gap-1 w-max">
                            <ArrowDownLeft className="w-3 h-3" />
                            <span>Kas Keluar</span>
                          </span>
                        )}
                      </td>
                      <td className="p-3 font-semibold text-slate-800">{cf.category}</td>
                      <td className="p-3 font-bold text-slate-900">{cf.partyName}</td>
                      <td className="p-3 font-mono text-slate-600">{cf.referenceNo}</td>
                      <td className="p-3 text-slate-700">{cf.paymentMethod}</td>
                      <td
                        className={`p-3 text-right font-mono font-black text-sm ${
                          cf.type === 'IN' ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {cf.type === 'IN' ? '+' : '-'} Rp {cf.amount.toLocaleString('id-ID')}
                      </td>
                      <td className="p-3 text-slate-600 font-mono text-[11px]">{cf.petugas}</td>
                      <td className="p-3 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setReceiptData({
                                type: cf.type === 'IN' ? 'PIUTANG' : 'HUTANG',
                                title:
                                  cf.type === 'IN'
                                    ? 'KUITANSI PENERIMAAN KAS / PELUNASAN PIUTANG'
                                    : 'BUKTI PENGELUARAN KAS / PEMBAYARAN HUTANG PBF',
                                receiptNo: cf.id,
                                date: cf.date,
                                partyName: cf.partyName,
                                referenceNo: cf.referenceNo,
                                amount: cf.amount,
                                paymentMethod: cf.paymentMethod,
                                petugas: cf.petugas,
                                notes: cf.description,
                                previousBalance: cf.amount,
                                remainingBalance: 0
                              });
                            }}
                            className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[10px] font-bold border border-slate-300 flex items-center gap-1 transition cursor-pointer"
                          >
                            <Printer className="w-3 h-3" />
                            <span>Kuitansi</span>
                          </button>
                          {isOwnerAdmin && (
                            <button
                              type="button"
                              onClick={() => setEditingCashFlow(cf)}
                              title="Koreksi / Batalkan mutasi kas (Khusus APJ / Owner)"
                              className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 rounded-lg text-[10px] font-bold border border-amber-300 flex items-center gap-1 transition cursor-pointer"
                            >
                              <Edit2 className="w-3 h-3" />
                              <span>Koreksi</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <PaginationControls
            currentPage={safeCashPage}
            totalPages={cashTotalPages}
            totalCount={filteredCashFlowRecords.length}
            pageSize={cashPageSize}
            onPageChange={setCashPage}
            onPageSizeChange={(sz) => {
              setCashPageSize(sz);
              setCashPage(1);
            }}
            itemLabel="mutasi kas"
          />
        </div>
      )}

      {/* TAB CONTENT 4: HUTANG KONSINYASI (KEWAJIBAN SETOR KE PENITIP) */}
      {activeTab === 'konsinyasi' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-violet-200 p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h3 className="font-black text-sm text-violet-950 flex items-center gap-2">
                <Wallet className="w-4 h-4 text-violet-600" />
                Kewajiban Pembayaran Konsinyasi ke Penitip (Terpisah dari Hutang PBF Reguler)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Hanya produk konsinyasi yang sudah terjual di POS yang muncul sebagai kewajiban bayar di sini. Total sisa belum lunas:{' '}
                <strong className="text-rose-600 font-mono">
                  Rp {totalUnpaidConsignment.toLocaleString('id-ID')}
                </strong>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onNavigateToConsignment && (
                <button
                  type="button"
                  onClick={onNavigateToConsignment}
                  className="px-3.5 py-2 rounded-xl border border-violet-200 bg-violet-50 hover:bg-violet-100 text-violet-800 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Buka Modul Konsinyasi</span>
                </button>
              )}
              {onSettleConsignment && (
                <button
                  type="button"
                  disabled={selectedConsignmentEntries.length === 0}
                  onClick={() => {
                    setConsignmentPayAmount(selectedConsignmentSum);
                    setConsignmentPayDate(new Date().toISOString().split('T')[0]);
                    setConsignmentPayRef('');
                    setConsignmentPayNotes('');
                    setConsignmentPayModalOpen(true);
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    Lunasi Terpilih ({selectedConsignmentEntries.length}) · Rp{' '}
                    {selectedConsignmentSum.toLocaleString('id-ID')}
                  </span>
                </button>
              )}
            </div>
          </div>

          {consignmentFeedback && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold flex items-center justify-between">
              <span>{consignmentFeedback}</span>
              <button
                type="button"
                onClick={() => setConsignmentFeedback(null)}
                className="p-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase font-black text-slate-500">
                  <tr>
                    <th className="p-3 w-10 text-center">Pilih</th>
                    <th className="p-3">Tanggal &amp; Transaksi</th>
                    <th className="p-3">Penitip</th>
                    <th className="p-3">Produk &amp; Qty</th>
                    <th className="p-3 text-right">Nilai Setor</th>
                    <th className="p-3 text-right">Komisi Apotek</th>
                    <th className="p-3 text-right">Terbayar</th>
                    <th className="p-3 text-right">Sisa Kewajiban</th>
                    <th className="p-3 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeConsignmentLedger.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-10 text-center text-slate-400">
                        Belum ada kewajiban pembayaran konsinyasi (belum ada penjualan produk konsinyasi di POS).
                      </td>
                    </tr>
                  ) : (
                    activeConsignmentLedger.map((entry) => {
                      const isSelectable = entry.remainingAmount > 0 && entry.paymentStatus !== 'Lunas';
                      const checked = consignmentSelectedIds.includes(entry.id);
                      return (
                        <tr
                          key={entry.id}
                          className={checked ? 'bg-emerald-50/50' : 'hover:bg-slate-50/70'}
                        >
                          <td className="p-3 text-center">
                            <input
                              type="checkbox"
                              disabled={!isSelectable || !onSettleConsignment}
                              checked={checked}
                              onChange={() => {
                                if (!isSelectable) return;
                                setConsignmentSelectedIds((prev) => {
                                  if (prev.includes(entry.id)) {
                                    return prev.filter((id) => id !== entry.id);
                                  }
                                  if (prev.length > 0) {
                                    const first = activeConsignmentLedger.find((x) => x.id === prev[0]);
                                    if (first && first.consignorName !== entry.consignorName) {
                                      setConsignmentFeedback(
                                        `Pilih item dari penitip yang sama (${first.consignorName}) untuk 1 bukti pelunasan.`
                                      );
                                      return prev;
                                    }
                                  }
                                  setConsignmentFeedback(null);
                                  return [...prev, entry.id];
                                });
                              }}
                              className="w-4 h-4 accent-emerald-600 cursor-pointer disabled:opacity-30"
                            />
                          </td>
                          <td className="p-3">
                            <p className="font-mono font-bold text-slate-800">{entry.transactionId}</p>
                            <p className="text-[10px] text-slate-500">{entry.transactionDate}</p>
                          </td>
                          <td className="p-3 font-extrabold text-violet-700">{entry.consignorName}</td>
                          <td className="p-3">
                            <p className="font-bold text-slate-800">{entry.medicineName}</p>
                            <p className="text-[10px] text-slate-500">
                              {entry.qty} {entry.unit}
                            </p>
                          </td>
                          <td className="p-3 text-right font-mono font-bold text-slate-800">
                            Rp {entry.setorTotal.toLocaleString('id-ID')}
                          </td>
                          <td className="p-3 text-right font-mono font-bold text-emerald-600">
                            Rp {entry.commissionTotal.toLocaleString('id-ID')}
                          </td>
                          <td className="p-3 text-right font-mono text-slate-600">
                            Rp {entry.paidAmount.toLocaleString('id-ID')}
                          </td>
                          <td className="p-3 text-right font-mono font-black text-rose-600">
                            Rp {entry.remainingAmount.toLocaleString('id-ID')}
                          </td>
                          <td className="p-3 text-center">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                                entry.paymentStatus === 'Lunas'
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : entry.paymentStatus === 'Sebagian'
                                  ? 'bg-amber-100 text-amber-700'
                                  : 'bg-rose-100 text-rose-700'
                              }`}
                            >
                              {entry.paymentStatus}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {consignmentSettlements.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-2">
              <h4 className="font-black text-xs text-slate-800">
                Riwayat Pelunasan Penitip Terbaru ({consignmentSettlements.length})
              </h4>
              <div className="divide-y divide-slate-100 text-xs">
                {consignmentSettlements.slice(0, 8).map((s) => (
                  <div key={s.id} className="py-2 flex items-center justify-between gap-3">
                    <div>
                      <span className="font-mono font-black text-emerald-700">{s.settlementNo}</span>{' '}
                      <span className="font-bold text-slate-800">· {s.consignorName}</span>
                      <span className="text-[11px] text-slate-500 ml-2">
                        ({s.paymentDate} · {s.paymentMethod})
                      </span>
                    </div>
                    <span className="font-mono font-black text-emerald-700">
                      Rp {s.amount.toLocaleString('id-ID')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {consignmentPayModalOpen && selectedConsignmentEntries.length > 0 && onSettleConsignment && (
            <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-50 p-3">
              <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden">
                <div className="px-5 py-4 bg-violet-900 text-white flex items-center justify-between">
                  <h3 className="font-black text-sm">Pelunasan Hutang Konsinyasi</h3>
                  <button
                    type="button"
                    onClick={() => setConsignmentPayModalOpen(false)}
                    className="p-1 text-violet-200 hover:text-white cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const first = selectedConsignmentEntries[0];
                    const payVal = Math.min(
                      selectedConsignmentSum,
                      Math.max(1, Math.round(Number(consignmentPayAmount) || 0))
                    );
                    await Promise.resolve(
                      onSettleConsignment({
                        consignorId: first.consignorId,
                        consignorName: first.consignorName,
                        ledgerEntryIds: selectedConsignmentEntries.map((x) => x.id),
                        amount: payVal,
                        paymentDate: consignmentPayDate,
                        paymentMethod: consignmentPayMethod,
                        referenceNo: consignmentPayRef.trim(),
                        notes: consignmentPayNotes.trim(),
                        petugas: userName
                      })
                    );
                    setConsignmentSelectedIds([]);
                    setConsignmentPayModalOpen(false);
                  }}
                  className="p-5 space-y-3 text-xs"
                >
                  <div className="p-3 rounded-xl bg-violet-50 border border-violet-200">
                    <p className="font-black text-violet-950">
                      {selectedConsignmentEntries[0].consignorName}
                    </p>
                    <p className="text-[11px] text-violet-700">
                      {selectedConsignmentEntries.length} item terjual · Sisa kewajiban: Rp{' '}
                      {selectedConsignmentSum.toLocaleString('id-ID')}
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Tanggal Bayar</label>
                      <input
                        type="date"
                        required
                        value={consignmentPayDate}
                        onChange={(e) => setConsignmentPayDate(e.target.value)}
                        className="w-full p-2 border border-slate-200 rounded-xl font-bold"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Metode</label>
                      <select
                        value={consignmentPayMethod}
                        onChange={(e) => setConsignmentPayMethod(e.target.value)}
                        className="w-full p-2 border border-slate-200 rounded-xl font-bold bg-white"
                      >
                        {receivablePaymentOptions.length === 0 ? (
                          <option value="">-- Belum ada metode di Menu Metode Pembayaran --</option>
                        ) : (
                          receivablePaymentOptions.map((opt) => (
                            <option key={opt.method.id} value={opt.value}>
                              {opt.optionLabel}
                            </option>
                          ))
                        )}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Nominal Bayar (Rp)</label>
                    <input
                      type="number"
                      required
                      min={1}
                      max={selectedConsignmentSum}
                      value={consignmentPayAmount}
                      onChange={(e) => setConsignmentPayAmount(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full p-2.5 border border-slate-200 rounded-xl font-mono font-black text-emerald-700 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">No. Referensi</label>
                      <input
                        type="text"
                        value={consignmentPayRef}
                        onChange={(e) => setConsignmentPayRef(e.target.value)}
                        placeholder="No. bukti transfer"
                        className="w-full p-2 border border-slate-200 rounded-xl font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Catatan</label>
                      <input
                        type="text"
                        value={consignmentPayNotes}
                        onChange={(e) => setConsignmentPayNotes(e.target.value)}
                        placeholder="Opsional"
                        className="w-full p-2 border border-slate-200 rounded-xl"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setConsignmentPayModalOpen(false)}
                      className="px-4 py-2 rounded-xl border border-slate-200 font-bold text-slate-600 cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black cursor-pointer"
                    >
                      Konfirmasi &amp; Catat Buku Kas
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MODAL 1: FORM PEMBAYARAN HUTANG PBF */}
      {selectedInvoiceForPay && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-start sm:items-center justify-center z-50 p-2 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl w-fit min-w-[min(95vw,660px)] max-w-[min(96vw,1000px)] shadow-2xl overflow-hidden border border-slate-200 my-auto animate-scale-up">
            <div className="px-6 py-4 bg-rose-900 text-white flex justify-between items-center">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-rose-800 rounded-xl text-rose-200">
                  <TrendingDown className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-sm">Pembayaran Hutang Faktur PBF</h3>
                  <p className="text-[11px] text-rose-200 font-mono">
                    Faktur #{selectedInvoiceForPay.invoiceNo} - {selectedInvoiceForPay.pbfName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsAddingCustomPaymentMethod(false);
                  setIsPaymentMethodDropdownOpen(false);
                  setCustomPaymentMethodError(null);
                  setSelectedInvoiceForPay(null);
                }}
                className="text-rose-300 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              {/* Ringkasan Hutang */}
              <div className="bg-rose-50/70 p-4 rounded-2xl border border-rose-200 space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-slate-600 font-medium">Distributor / PBF:</span>
                  <span className="font-bold text-slate-900">{selectedInvoiceForPay.pbfName}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-slate-600 font-medium">Tanggal Faktur:</span>
                  <span className="font-bold font-mono text-slate-900">
                    {resolvePurchaseInvoiceDate(selectedInvoiceForPay) || '-'}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-slate-600 font-medium">Tanggal Jatuh Tempo:</span>
                  <span className="font-bold font-mono text-slate-900">
                    {selectedInvoiceForPay.dueDate || '-'}
                  </span>
                </div>
                <div className="flex justify-between items-center border-t border-rose-200 pt-2">
                  <span className="text-slate-600 font-medium">Total Nilai Tagihan:</span>
                  <span className="font-mono font-bold text-slate-800">
                    Rp {selectedInvoiceForPay.totalTagihan.toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-slate-600 font-medium">Sudah Terbayar Sebelumnya:</span>
                  <span className="font-mono font-bold text-emerald-700">
                    Rp {((selectedInvoiceForPay as any).calculatedPaid || 0).toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="flex justify-between items-center border-t-2 border-rose-300 pt-2 text-sm">
                  <span className="font-black text-rose-900">SISA HUTANG HARUS DIBAYAR:</span>
                  <span className="font-black font-mono text-rose-700 text-base">
                    Rp {((selectedInvoiceForPay as any).calculatedRemaining || 0).toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              {/* Opsi Cepat */}
              <div className="flex items-center gap-2">
                <span className="text-slate-500 font-bold text-[11px]">Pilihan Cepat:</span>
                <button
                  type="button"
                  onClick={() =>
                    setPaymentForm({
                      ...paymentForm,
                      amount: (selectedInvoiceForPay as any).calculatedRemaining || 0
                    })
                  }
                  className="px-3 py-1 bg-rose-100 hover:bg-rose-200 text-rose-800 rounded-lg font-bold text-[11px] border border-rose-300 transition cursor-pointer"
                >
                  Bayar Lunas Sekaligus (100%)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPaymentForm({
                      ...paymentForm,
                      amount: Math.round(((selectedInvoiceForPay as any).calculatedRemaining || 0) / 2)
                    })
                  }
                  className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-bold text-[11px] border border-slate-300 transition cursor-pointer"
                >
                  Cicilan 50%
                </button>
              </div>

              {/* Input Nominal Bayar */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Nominal Pembayaran Sekarang (Rp) *
                </label>
                <input
                  type="number"
                  min={1}
                  max={(selectedInvoiceForPay as any).calculatedRemaining || 0}
                  value={paymentForm.amount}
                  onChange={(e) => setPaymentForm({ ...paymentForm, amount: Number(e.target.value) || 0 })}
                  className="w-full p-3 border-2 border-rose-300 rounded-xl font-mono font-black text-base text-rose-900 focus:outline-none focus:ring-2 focus:ring-rose-500 bg-white"
                />
              </div>

              {/* Metode Pembayaran */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Metode Pembayaran *</label>
                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1 min-w-0" ref={paymentMethodDropdownRef}>
                      <button
                        type="button"
                        onClick={() => setIsPaymentMethodDropdownOpen((prev) => !prev)}
                        aria-haspopup="listbox"
                        aria-expanded={isPaymentMethodDropdownOpen}
                        className="w-full p-2.5 border border-slate-300 rounded-xl font-semibold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-rose-500 flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <span className="truncate">
                          {allDebtPaymentMethodOptions.find(
                            (opt) => opt.value === paymentForm.paymentMethod
                          )?.label || paymentForm.paymentMethod}
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                            isPaymentMethodDropdownOpen ? 'rotate-180 text-rose-600' : ''
                          }`}
                        />
                      </button>

                      {isPaymentMethodDropdownOpen && (
                        <div
                          role="listbox"
                          className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-40 max-h-52 overflow-y-auto divide-y divide-slate-100"
                        >
                          {allDebtPaymentMethodOptions.map((opt) => {
                            const isSelected = opt.value === paymentForm.paymentMethod;
                            const canDelete = allDebtPaymentMethodOptions.length > 1;
                            return (
                              <div
                                key={opt.value}
                                className={`flex items-center justify-between gap-1 px-2.5 py-1.5 transition ${
                                  isSelected ? 'bg-rose-50/90' : 'hover:bg-slate-50'
                                }`}
                              >
                                <button
                                  type="button"
                                  role="option"
                                  aria-selected={isSelected}
                                  onClick={() => {
                                    setPaymentForm({ ...paymentForm, paymentMethod: opt.value });
                                    setIsPaymentMethodDropdownOpen(false);
                                  }}
                                  className="flex-1 min-w-0 text-left py-1 flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Check
                                    className={`w-3.5 h-3.5 shrink-0 ${
                                      isSelected ? 'text-rose-700 opacity-100' : 'opacity-0'
                                    }`}
                                  />
                                  <span
                                    className={`truncate text-xs ${
                                      isSelected ? 'font-bold text-rose-900' : 'font-semibold text-slate-700'
                                    }`}
                                  >
                                    {opt.label}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={!canDelete}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteDebtPaymentMethod(opt.value, opt.label);
                                  }}
                                  title={
                                    canDelete
                                      ? `Hapus "${opt.label}" dari daftar`
                                      : 'Minimal 1 metode pembayaran harus tersedia'
                                  }
                                  aria-label={`Hapus metode pembayaran ${opt.label}`}
                                  className={`p-1.5 rounded-lg transition shrink-0 ${
                                    canDelete
                                      ? 'text-slate-400 hover:text-rose-600 hover:bg-rose-100/80 cursor-pointer'
                                      : 'text-slate-300 cursor-not-allowed'
                                  }`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}
                          {hiddenDefaultDebtPaymentMethods.length > 0 && (
                            <div className="px-3 py-1.5 bg-slate-50 flex justify-end">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRestoreDefaultDebtPaymentMethods();
                                }}
                                className="text-[11px] font-bold text-rose-700 hover:text-rose-900 underline cursor-pointer"
                              >
                                Pulihkan metode bawaan
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomPaymentMethodError(null);
                        setNewCustomPaymentMethodName('');
                        setIsPaymentMethodDropdownOpen(false);
                        setIsAddingCustomPaymentMethod((prev) => !prev);
                      }}
                      title="Tambah jenis metode pembayaran baru"
                      aria-label="Tambah jenis metode pembayaran baru"
                      className={`p-2.5 rounded-xl border font-bold transition cursor-pointer shrink-0 ${
                        isAddingCustomPaymentMethod
                          ? 'bg-rose-700 text-white border-rose-700'
                          : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-300'
                      }`}
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal Transaksi Bayar *</label>
                  <input
                    type="date"
                    value={paymentForm.paymentDate}
                    onChange={(e) => setPaymentForm({ ...paymentForm, paymentDate: e.target.value })}
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-mono text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                  />
                </div>
              </div>

              {isAddingCustomPaymentMethod && (
                <div className="bg-rose-50/75 border border-rose-200 rounded-2xl p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-black text-rose-950 text-[11px] uppercase tracking-wide">
                      Tambah Jenis Metode Pembayaran Baru
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddingCustomPaymentMethod(false);
                        setCustomPaymentMethodError(null);
                      }}
                      className="text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                    <div className="sm:col-span-8">
                      <label className="block font-bold text-slate-700 mb-1 text-[11px]">
                        Nama Metode / Akun Pembayaran *
                      </label>
                      <input
                        type="text"
                        placeholder="Cth: Transfer Bank BNI / QRIS Apotek / Petty Cash"
                        value={newCustomPaymentMethodName}
                        onChange={(e) => setNewCustomPaymentMethodName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleSaveCustomDebtPaymentMethod();
                          }
                        }}
                        className="w-full p-2 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                      />
                    </div>
                    <div className="sm:col-span-4 flex gap-1.5">
                      <button
                        type="button"
                        onClick={handleSaveCustomDebtPaymentMethod}
                        className="flex-1 py-2 px-3 bg-rose-700 hover:bg-rose-800 text-white rounded-xl font-bold text-xs transition cursor-pointer"
                      >
                        Simpan
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsAddingCustomPaymentMethod(false);
                          setCustomPaymentMethodError(null);
                        }}
                        className="py-2 px-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl font-bold text-xs transition cursor-pointer"
                      >
                        Batal
                      </button>
                    </div>
                  </div>
                  {customPaymentMethodError && (
                    <p className="text-[11px] font-bold text-rose-700">{customPaymentMethodError}</p>
                  )}
                </div>
              )}

              {/* No Bukti Transfer / Referensi */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  No. Bukti Transfer / Kuitansi (Opsional)
                </label>
                <input
                  type="text"
                  placeholder="Cth: TRF-BCA-88912 atau No. Kuitansi PBF"
                  value={paymentForm.referenceNo}
                  onChange={(e) => setPaymentForm({ ...paymentForm, referenceNo: e.target.value })}
                  className="w-full p-2.5 border border-slate-300 rounded-xl text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-rose-500 font-mono text-xs"
                />
              </div>

              {/* Catatan */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">Catatan Pembayaran</label>
                <input
                  type="text"
                  placeholder="Catatan tambahan (opsional)..."
                  value={paymentForm.notes}
                  onChange={(e) => setPaymentForm({ ...paymentForm, notes: e.target.value })}
                  className="w-full p-2.5 border border-slate-300 rounded-xl text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-rose-500 text-xs"
                />
              </div>

              {paymentError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{paymentError}</span>
                </div>
              )}

              {/* Action Buttons */}
              <div className="pt-4 flex items-center justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setPaymentError(null);
                    setIsAddingCustomPaymentMethod(false);
                    setIsPaymentMethodDropdownOpen(false);
                    setCustomPaymentMethodError(null);
                    setSelectedInvoiceForPay(null);
                  }}
                  className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 rounded-xl font-bold text-slate-700 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleProcessDebtPayment}
                  disabled={isProcessingDebtPayment}
                  className="px-6 py-2.5 bg-rose-700 hover:bg-rose-800 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl font-black shadow-md flex items-center gap-2 transition active:scale-95 cursor-pointer"
                >
                  <DollarSign className="w-4 h-4" />
                  <span>{isProcessingDebtPayment ? 'Menyimpan...' : 'Proses & Simpan Pembayaran'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: FORM PENERIMAAN / PELUNASAN PIUTANG POS */}
      {selectedTrxForPay && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-start sm:items-center justify-center z-50 p-2 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl w-fit min-w-[min(95vw,660px)] max-w-[min(96vw,1000px)] shadow-2xl overflow-hidden border border-slate-200 my-auto animate-scale-up">
            <div className="px-6 py-4 bg-teal-900 text-white flex justify-between items-center">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-teal-800 rounded-xl text-teal-200">
                  <TrendingUp className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-sm">Penerimaan Pelunasan Piutang</h3>
                  <p className="text-[11px] text-teal-200 font-mono">
                    Transaksi #{selectedTrxForPay.id} - {selectedTrxForPay.customerName}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setSelectedTrxForPay(null)}
                className="text-teal-300 hover:text-white p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              {/* Ringkasan Piutang */}
              <div className="bg-teal-50/70 p-4 rounded-2xl border border-teal-200 space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-slate-600 font-medium">Pelanggan / Pasien / Mitra:</span>
                  <span className="font-bold text-slate-900">{selectedTrxForPay.customerName}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-slate-600 font-medium">Tanggal Transaksi:</span>
                  <span className="font-bold font-mono text-slate-900">
                    {selectedTrxForPay.date}
                  </span>
                </div>
                <div className="flex justify-between items-center border-t border-teal-200 pt-2">
                  <span className="text-slate-600 font-medium">Total Nilai Tagihan:</span>
                  <span className="font-mono font-bold text-slate-800">
                    Rp {selectedTrxForPay.total.toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-slate-600 font-medium">Sudah Diterima Sebelumnya:</span>
                  <span className="font-mono font-bold text-emerald-700">
                    Rp {((selectedTrxForPay as any).calculatedPaid || 0).toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="flex justify-between items-center border-t-2 border-teal-300 pt-2 text-sm">
                  <span className="font-black text-teal-900">SISA PIUTANG YANG HARUS DITERIMA:</span>
                  <span className="font-black font-mono text-teal-800 text-base">
                    Rp {((selectedTrxForPay as any).calculatedRemaining || 0).toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              {/* Opsi Cepat */}
              <div className="flex items-center gap-2">
                <span className="text-slate-500 font-bold text-[11px]">Pilihan Cepat:</span>
                <button
                  type="button"
                  onClick={() =>
                    setPaymentForm({
                      ...paymentForm,
                      amount: (selectedTrxForPay as any).calculatedRemaining || 0
                    })
                  }
                  className="px-3 py-1 bg-teal-100 hover:bg-teal-200 text-teal-800 rounded-lg font-bold text-[11px] border border-teal-300 transition cursor-pointer"
                >
                  Pelunasan Penuh (100%)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPaymentForm({
                      ...paymentForm,
                      amount: Math.round(((selectedTrxForPay as any).calculatedRemaining || 0) / 2)
                    })
                  }
                  className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-bold text-[11px] border border-slate-300 transition cursor-pointer"
                >
                  Cicilan 50%
                </button>
              </div>

              {/* Input Nominal Terima */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Nominal Diterima Sekarang (Rp) *
                </label>
                <input
                  type="number"
                  min={1}
                  max={(selectedTrxForPay as any).calculatedRemaining || 0}
                  value={paymentForm.amount}
                  onChange={(e) => setPaymentForm({ ...paymentForm, amount: Number(e.target.value) || 0 })}
                  className="w-full p-3 border-2 border-teal-300 rounded-xl font-mono font-black text-base text-teal-900 focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white"
                />
              </div>

              {/* Metode Pembayaran */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Metode Penerimaan *</label>
                  <select
                    value={paymentForm.paymentMethod}
                    onChange={(e) => setPaymentForm({ ...paymentForm, paymentMethod: e.target.value })}
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-semibold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  >
                    {receivablePaymentOptions.length === 0 ? (
                      <option value="">-- Belum ada metode di Menu Metode Pembayaran --</option>
                    ) : (
                      receivablePaymentOptions.map((opt) => (
                        <option key={opt.method.id} value={opt.value}>
                          {opt.optionLabel}
                        </option>
                      ))
                    )}
                  </select>
                  {receivablePaymentOptions.length === 0 && (
                    <p className="text-[10px] font-semibold text-amber-700 mt-1">
                      Daftarkan metode pembayaran terlebih dahulu di menu Setup &rarr; Metode Pembayaran.
                    </p>
                  )}
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal Penerimaan *</label>
                  <input
                    type="date"
                    value={paymentForm.paymentDate}
                    onChange={(e) => setPaymentForm({ ...paymentForm, paymentDate: e.target.value })}
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-mono text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
              </div>

              {/* No Bukti / Referensi */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  No. Bukti / Kuitansi (Opsional)
                </label>
                <input
                  type="text"
                  placeholder="Cth: KWT-POS-00123"
                  value={paymentForm.referenceNo}
                  onChange={(e) => setPaymentForm({ ...paymentForm, referenceNo: e.target.value })}
                  className="w-full p-2.5 border border-slate-300 rounded-xl text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500 font-mono text-xs"
                />
              </div>

              {/* Catatan */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">Catatan Penerimaan</label>
                <input
                  type="text"
                  placeholder="Catatan tambahan (opsional)..."
                  value={paymentForm.notes}
                  onChange={(e) => setPaymentForm({ ...paymentForm, notes: e.target.value })}
                  className="w-full p-2.5 border border-slate-300 rounded-xl text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500 text-xs"
                />
              </div>

              {paymentError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{paymentError}</span>
                </div>
              )}

              {/* Action Buttons */}
              <div className="pt-4 flex items-center justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setPaymentError(null);
                    setSelectedTrxForPay(null);
                  }}
                  className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 rounded-xl font-bold text-slate-700 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleProcessReceivablePayment}
                  className="px-6 py-2.5 bg-teal-700 hover:bg-teal-800 text-white rounded-xl font-black shadow-md flex items-center gap-2 transition active:scale-95 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Proses & Simpan Pelunasan</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: KUITANSI & BUKTI BAYAR RESMI */}
      {receiptData && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-[60] p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl w-full max-w-2xl shadow-2xl overflow-hidden border border-slate-300 my-6 animate-scale-up">
            <div className="px-6 py-3 bg-slate-900 text-white flex justify-between items-center">
              <div className="flex items-center gap-2">
                <Printer className="w-4 h-4 text-amber-400" />
                <span className="font-bold text-xs uppercase tracking-wide">
                  Pratinjau Kuitansi Pembayaran
                </span>
              </div>
              <button
                onClick={() => setReceiptData(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Bagian Cetak Kuitansi */}
            <div id="receipt-print-area" className="p-8 text-slate-900 space-y-5 text-xs">
              {/* KOP APOTEK */}
              <div className="border-b-2 border-slate-900 pb-3">
                <div className="flex items-center justify-between gap-4">
                  {pharmacyProfile.logoUrl ? (
                    <div className="w-14 h-14 shrink-0 flex items-center justify-center">
                      <img
                        src={pharmacyProfile.logoUrl}
                        alt="Logo Faskes"
                        className="w-14 h-14 object-contain"
                      />
                    </div>
                  ) : (
                    <div className="w-14 shrink-0" />
                  )}
                  <div className="flex-1 text-center">
                    <h2 className="font-black text-lg tracking-wide uppercase text-slate-950">
                      {pharmacyProfile.name}
                    </h2>
                    <p className="text-[11px] text-slate-700 font-medium">
                      {pharmacyFullAddress} · Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
                    </p>
                    <p className="text-[10px] text-slate-600 font-mono">
                      {[
                        pharmacyProfile.sia ? `SIA: ${pharmacyProfile.sia}` : '',
                        pharmacyProfile.nib ? `NIB: ${pharmacyProfile.nib}` : '',
                        pharmacyProfile.npwp ? `NPWP: ${pharmacyProfile.npwp}` : ''
                      ].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <div className="w-14 shrink-0" />
                </div>
                <div className="text-center">
                  <div className="inline-block mt-2 px-4 py-0.5 rounded-md bg-slate-900 text-white font-extrabold text-[11px] uppercase tracking-wider">
                    {receiptData.title}
                  </div>
                </div>
              </div>

              {/* Rincian Kuitansi */}
              <div className="grid grid-cols-2 gap-3 text-xs border-b border-slate-300 pb-3">
                <div>
                  <p className="text-slate-500 font-semibold text-[10px]">NO. KUITANSI BUKTI:</p>
                  <p className="font-mono font-bold text-slate-900">{receiptData.receiptNo}</p>
                  <p className="text-slate-500 font-semibold text-[10px] mt-2">TANGGAL TRANSAKSI:</p>
                  <p className="font-mono font-bold text-slate-900">{receiptData.date}</p>
                </div>
                <div className="text-right">
                  <p className="text-slate-500 font-semibold text-[10px]">
                    {receiptData.type === 'HUTANG' ? 'DIBAYARKAN KEPADA:' : 'DITERIMA DARI:'}
                  </p>
                  <p className="font-black text-sm text-slate-950">{receiptData.partyName}</p>
                  <p className="text-slate-500 font-semibold text-[10px] mt-2">NO. FAKTUR ASAL:</p>
                  <p className="font-mono font-bold text-indigo-700">{receiptData.referenceNo}</p>
                </div>
              </div>

              {/* Rincian Nominal */}
              <div className="bg-slate-50 border border-slate-300 rounded-2xl p-4 space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-slate-600 font-semibold">Saldo Sebelum Pembayaran:</span>
                  <span className="font-mono font-bold text-slate-800">
                    Rp {receiptData.previousBalance.toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="flex justify-between items-center text-sm border-t border-slate-300 pt-2">
                  <span className="font-black text-slate-950">JUMLAH DIBAYARKAN / DITERIMA:</span>
                  <span
                    className={`font-black font-mono text-base ${
                      receiptData.type === 'HUTANG' ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                  >
                    Rp {receiptData.amount.toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="flex justify-between items-center border-t border-slate-300 pt-2">
                  <span className="text-slate-600 font-semibold">Sisa Saldo Setelah Transaksi:</span>
                  <span className="font-mono font-bold text-slate-900">
                    Rp {receiptData.remainingBalance.toLocaleString('id-ID')}{' '}
                    {receiptData.remainingBalance === 0 && '(LUNAS 100%)'}
                  </span>
                </div>
                <div className="flex justify-between items-center text-[11px] text-slate-500 pt-1">
                  <span>Metode Pembayaran:</span>
                  <span className="font-bold text-slate-800">{receiptData.paymentMethod}</span>
                </div>
                {receiptData.notes && (
                  <div className="text-[11px] text-slate-600 pt-1 border-t border-dashed border-slate-200">
                    <span>Keterangan: </span>
                    <span className="italic">{receiptData.notes}</span>
                  </div>
                )}
              </div>

              {/* Tanda Tangan */}
              <div className="grid grid-cols-2 pt-6 text-center text-xs">
                <div className="space-y-12">
                  <p className="font-bold text-slate-700">
                    {receiptData.type === 'HUTANG' ? 'Penerima (Sales / PBF),' : 'Penyetor (Pasien / Mitra),'}
                  </p>
                  <p className="font-bold text-slate-900">
                    ( {receiptData.partyName.slice(0, 25)} )
                  </p>
                </div>
                <div className="space-y-12">
                  <p className="font-bold text-slate-700">Kasir / Petugas Keuangan,</p>
                  <p className="font-bold text-slate-900 underline decoration-slate-400">
                    {receiptData.petugas}
                  </p>
                </div>
              </div>
            </div>

            {/* Modal Bottom Actions */}
            <div className="px-6 py-3 bg-slate-100 border-t border-slate-300 flex justify-between items-center">
              <button
                type="button"
                onClick={() => setReceiptData(null)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl font-bold text-xs"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={handlePrintReceiptWindow}
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold text-xs flex items-center gap-2 shadow-xs cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>Cetak Bukti Kuitansi</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: SKEMA SQL SUPABASE MANAJEMEN HUTANG & PIUTANG */}
      {isOwnerAdmin && showSqlModal && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl w-full max-w-3xl max-h-[90vh] shadow-2xl overflow-hidden border border-slate-200 flex flex-col">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-indigo-500/20 text-indigo-300 rounded-xl border border-indigo-400/30">
                  <Database className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-sm">
                    Skema SQL Supabase — Manajemen Hutang & Piutang
                  </h3>
                  <p className="text-[11px] text-slate-300">
                    Tabel: faktur_pembelian, pembayaran_hutang, pelunasan_piutang, buku_kas_mutasi
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSqlModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
              <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-3.5 text-indigo-950 flex items-center justify-between gap-3">
                <div>
                  <p className="font-bold">Petunjuk Integrasi Database:</p>
                  <p className="text-[11px] text-indigo-800 mt-0.5">
                    Salin skrip SQL di bawah ini, buka <strong>SQL Editor</strong> pada Dashboard Supabase Anda, lalu klik <strong>Run</strong>. Setelah selesai, klik tombol <strong>Sinkronkan Supabase</strong>.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(SUPABASE_DEBT_RECEIVABLE_SQL_SCHEMA);
                    setCopiedSql(true);
                    setTimeout(() => setCopiedSql(false), 2500);
                  }}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold shrink-0 flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedSql ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedSql ? 'Tersalin!' : 'Salin Skrip SQL'}</span>
                </button>
              </div>

              <pre className="bg-slate-950 text-emerald-300 p-4 rounded-2xl font-mono text-[11px] overflow-x-auto leading-relaxed border border-slate-800">
                {SUPABASE_DEBT_RECEIVABLE_SQL_SCHEMA}
              </pre>
            </div>

            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowSqlModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-xs cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowSqlModal(false);
                  handleManualSyncSupabase();
                }}
                className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Cek & Sinkronkan Sekarang</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* MODAL 5: PENCATATAN & EDIT HUTANG AWAL DISTRIBUTOR */}
      {isOpeningDebtModalOpen && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs flex items-start sm:items-center justify-center z-50 p-2 sm:p-3 overflow-y-auto">
          <div className="bg-white rounded-3xl w-fit min-w-[min(96vw,780px)] max-w-[min(97vw,1160px)] shadow-2xl overflow-hidden border border-slate-200 my-auto animate-scale-up">
            <div className="px-6 py-4 bg-indigo-950 text-white flex justify-between items-center">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-indigo-800/80 rounded-xl text-indigo-200 border border-indigo-600/40">
                  <Landmark className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-sm">
                    {editingOpeningDebtId
                      ? 'Edit Pencatatan Hutang Awal Distributor'
                      : 'Catat Hutang Awal Distributor (Saldo Awal PBF)'}
                  </h3>
                  <p className="text-[11px] text-indigo-200">
                    Mencatat saldo hutang lama ke distributor tanpa mengubah stok barang saat ini & tersinkron ke Supabase
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsOpeningDebtModalOpen(false);
                  setOpeningDebtError(null);
                }}
                className="text-indigo-300 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveOpeningDebt} className="p-6 space-y-4 text-xs">
              {/* Pilihan Distributor / PBF */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="font-black text-slate-800">
                    Distributor / PBF *
                  </label>
                  {suppliers.length > 0 && (
                    <div className="inline-flex rounded-lg bg-white border border-slate-300 p-0.5 text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => {
                          setIsOpeningSupplierDropdownOpen(false);
                          setOpeningDebtForm((prev) => ({
                            ...prev,
                            supplierMode: 'master'
                          }));
                        }}
                        className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                          openingDebtForm.supplierMode === 'master'
                            ? 'bg-indigo-700 text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        Pilih Master PBF
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsOpeningSupplierDropdownOpen(false);
                          setOpeningDebtForm((prev) => ({
                            ...prev,
                            supplierMode: 'custom',
                            selectedSupplierId: ''
                          }));
                        }}
                        className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                          openingDebtForm.supplierMode === 'custom'
                            ? 'bg-indigo-700 text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        Ketik Manual
                      </button>
                    </div>
                  )}
                </div>

                {openingDebtForm.supplierMode === 'master' && suppliers.length > 0 ? (
                  <div className="relative" ref={openingSupplierContainerRef}>
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        placeholder="Ketik untuk mencari nama Distributor / PBF, PIC, atau telepon..."
                        value={openingSupplierSearch}
                        onFocus={(e) => {
                          e.currentTarget.select();
                          setIsSupplierSearchFiltering(false);
                          setActiveSupplierIndex(0);
                          setIsOpeningSupplierDropdownOpen(true);
                        }}
                        onChange={(e) => {
                          const val = e.target.value;
                          setOpeningSupplierSearch(val);
                          setIsSupplierSearchFiltering(Boolean(val.trim()));
                          setActiveSupplierIndex(0);
                          setIsOpeningSupplierDropdownOpen(true);
                          setOpeningDebtForm((prev) => ({
                            ...prev,
                            selectedSupplierId: '',
                            pbfName: ''
                          }));
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            setIsOpeningSupplierDropdownOpen(true);
                            setActiveSupplierIndex((prev) =>
                              filteredOpeningSuppliers.length > 0
                                ? Math.min(prev + 1, filteredOpeningSuppliers.length - 1)
                                : 0
                            );
                          } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            setActiveSupplierIndex((prev) => Math.max(prev - 1, 0));
                          } else if (e.key === 'Enter') {
                            if (
                              isOpeningSupplierDropdownOpen &&
                              filteredOpeningSuppliers.length > 0
                            ) {
                              e.preventDefault();
                              const target =
                                filteredOpeningSuppliers[activeSupplierIndex] ||
                                filteredOpeningSuppliers[0];
                              if (target) handleSelectOpeningSupplier(target);
                            }
                          } else if (e.key === 'Escape') {
                            setIsOpeningSupplierDropdownOpen(false);
                          }
                        }}
                        className="w-full pl-9 pr-16 py-2.5 border border-slate-300 rounded-xl font-bold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                        {openingSupplierSearch && (
                          <button
                            type="button"
                            onClick={() => {
                              setOpeningSupplierSearch('');
                              setIsSupplierSearchFiltering(false);
                              setActiveSupplierIndex(0);
                              setIsOpeningSupplierDropdownOpen(true);
                              setOpeningDebtForm((prev) => ({
                                ...prev,
                                selectedSupplierId: '',
                                pbfName: ''
                              }));
                            }}
                            title="Bersihkan pencarian"
                            className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setIsSupplierSearchFiltering(false);
                            setActiveSupplierIndex(0);
                            setIsOpeningSupplierDropdownOpen((prev) => !prev);
                          }}
                          title="Tampilkan daftar PBF"
                          className="p-1 text-slate-400 hover:text-indigo-700 rounded-md cursor-pointer"
                        >
                          <ChevronDown
                            className={`w-4 h-4 transition-transform ${
                              isOpeningSupplierDropdownOpen ? 'rotate-180 text-indigo-600' : ''
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    {isOpeningSupplierDropdownOpen && (
                      <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-40 max-h-56 overflow-y-auto divide-y divide-slate-100">
                        {filteredOpeningSuppliers.length === 0 ? (
                          <div className="p-3 text-center space-y-2">
                            <p className="text-slate-500 text-[11px]">
                              Tidak ditemukan PBF yang cocok dengan &quot;{openingSupplierSearch}&quot;.
                            </p>
                            {openingSupplierSearch.trim() && (
                              <button
                                type="button"
                                onClick={() => {
                                  const manualName = openingSupplierSearch.trim();
                                  setOpeningDebtForm((prev) => ({
                                    ...prev,
                                    supplierMode: 'custom',
                                    selectedSupplierId: '',
                                    pbfName: manualName
                                  }));
                                  setIsOpeningSupplierDropdownOpen(false);
                                }}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold text-[11px] cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                                Gunakan &quot;{openingSupplierSearch.trim()}&quot; secara manual
                              </button>
                            )}
                          </div>
                        ) : (
                          filteredOpeningSuppliers.map((sup, idx) => {
                            const isSelected = openingDebtForm.selectedSupplierId === sup.id;
                            const isHighlighted = idx === activeSupplierIndex;
                            return (
                              <button
                                key={sup.id}
                                type="button"
                                onMouseEnter={() => setActiveSupplierIndex(idx)}
                                onClick={() => handleSelectOpeningSupplier(sup)}
                                className={`w-full px-3 py-2 text-left transition cursor-pointer flex items-start justify-between gap-2 ${
                                  isSelected
                                    ? 'bg-indigo-50/90'
                                    : isHighlighted
                                    ? 'bg-slate-50'
                                    : 'hover:bg-slate-50'
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 font-bold text-slate-800 truncate">
                                    <span className="truncate">{sup.name}</span>
                                    {sup.paymentTerm && (
                                      <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded shrink-0">
                                        {sup.paymentTerm}
                                      </span>
                                    )}
                                    {sup.picName && (
                                      <span className="text-[10px] font-semibold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded shrink-0">
                                        PIC: {sup.picName}
                                      </span>
                                    )}
                                  </div>
                                  {(sup.address || sup.phone) && (
                                    <div className="text-[10px] text-slate-500 truncate mt-0.5">
                                      {[sup.phone, sup.address].filter(Boolean).join(' • ')}
                                    </div>
                                  )}
                                </div>
                                {isSelected && (
                                  <Check className="w-4 h-4 text-indigo-700 shrink-0 mt-0.5" />
                                )}
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}

                    {selectedOpeningSupplier && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-500 px-1">
                        <span className="inline-flex items-center gap-1 font-semibold text-indigo-700">
                          <Building2 className="w-3 h-3" />
                          {selectedOpeningSupplier.name}
                        </span>
                        {selectedOpeningSupplier.paymentTerm && (
                          <span className="px-1.5 py-0.2 bg-amber-50 text-amber-700 border border-amber-200 rounded font-bold">
                            Termin: {selectedOpeningSupplier.paymentTerm}
                          </span>
                        )}
                        {selectedOpeningSupplier.picName && (
                          <span>PIC: {selectedOpeningSupplier.picName}</span>
                        )}
                        {selectedOpeningSupplier.phone && (
                          <span>Telp: {selectedOpeningSupplier.phone}</span>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <input
                    type="text"
                    placeholder="Contoh: PT Bina San Prima / PT Enseval Putera Megatrading"
                    value={openingDebtForm.pbfName}
                    onChange={(e) =>
                      setOpeningDebtForm((prev) => ({ ...prev, pbfName: e.target.value }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-bold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                )}
              </div>

              {/* No Referensi & Cabang */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-slate-700">
                      No. Faktur / Referensi Hutang Awal *
                    </label>
                    {!editingOpeningDebtId && (
                      <button
                        type="button"
                        onClick={() =>
                          setOpeningDebtForm((prev) => ({
                            ...prev,
                            invoiceNo: generateOpeningDebtRefNo(prev.date)
                          }))
                        }
                        className="text-[10px] font-bold text-indigo-700 hover:text-indigo-900 underline cursor-pointer"
                      >
                        Isi Nomor Otomatis
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    placeholder="Cth: FKT-LAMA-0012 / AWAL-PBF-01"
                    value={openingDebtForm.invoiceNo}
                    onChange={(e) =>
                      setOpeningDebtForm((prev) => ({ ...prev, invoiceNo: e.target.value }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-mono font-bold text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Salesman / PIC Distributor
                  </label>
                  <input
                    type="text"
                    placeholder="Nama salesman / kontak tagihan (opsional)"
                    value={openingDebtForm.salesman}
                    onChange={(e) =>
                      setOpeningDebtForm((prev) => ({ ...prev, salesman: e.target.value }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {/* Tanggal Hutang, Termin & Jatuh Tempo */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal Faktur / Hutang *</label>
                  <input
                    type="date"
                    value={openingDebtForm.date}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setOpeningDebtForm((prev) => ({
                        ...prev,
                        date: nextDate,
                        dueDate: calculateDueDateByTerm(nextDate, prev.term)
                      }));
                    }}
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-mono text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Termin Tempo</label>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={openingDebtForm.term}
                      onChange={(e) => {
                        const nextTerm = e.target.value as PurchaseInvoice['term'];
                        setOpeningDebtForm((prev) => ({
                          ...prev,
                          term: nextTerm,
                          dueDate: calculateDueDateByTerm(prev.date, nextTerm)
                        }));
                      }}
                      className="w-full flex-1 p-2.5 border border-slate-300 rounded-xl font-semibold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      {allDebtTermOptions.map((opt) => (
                        <option key={opt.label} value={opt.label}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomTermError(null);
                        setNewCustomTermLabel('');
                        setNewCustomTermDays(45);
                        setIsAddingCustomTerm((prev) => !prev);
                      }}
                      title="Tambah jenis atau waktu termin baru"
                      aria-label="Tambah jenis atau waktu termin baru"
                      className={`p-2.5 rounded-xl border font-bold transition cursor-pointer shrink-0 ${
                        isAddingCustomTerm
                          ? 'bg-indigo-700 text-white border-indigo-700'
                          : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-300'
                      }`}
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal Jatuh Tempo *</label>
                  <input
                    type="date"
                    value={openingDebtForm.dueDate}
                    onChange={(e) =>
                      setOpeningDebtForm((prev) => ({ ...prev, dueDate: e.target.value }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-mono text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {isAddingCustomTerm && (
                <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-black text-indigo-950 text-[11px] uppercase tracking-wide">
                      Tambah Jenis / Waktu Termin Baru
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddingCustomTerm(false);
                        setCustomTermError(null);
                      }}
                      className="text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                    <div className="sm:col-span-6">
                      <label className="block font-bold text-slate-700 mb-1 text-[11px]">
                        Nama / Jenis Termin
                      </label>
                      <input
                        type="text"
                        placeholder="Cth: 45 Hari / 90 Hari / Tempo Khusus"
                        value={newCustomTermLabel}
                        onChange={(e) => setNewCustomTermLabel(e.target.value)}
                        className="w-full p-2 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block font-bold text-slate-700 mb-1 text-[11px]">
                        Waktu (Hari) *
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={newCustomTermDays}
                        onChange={(e) =>
                          setNewCustomTermDays(Math.max(0, Number(e.target.value) || 0))
                        }
                        className="w-full p-2 border border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                    <div className="sm:col-span-3 flex gap-1.5">
                      <button
                        type="button"
                        onClick={handleSaveCustomDebtTerm}
                        className="flex-1 py-2 px-3 bg-indigo-700 hover:bg-indigo-800 text-white rounded-xl font-bold text-xs transition cursor-pointer"
                      >
                        Simpan
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsAddingCustomTerm(false);
                          setCustomTermError(null);
                        }}
                        className="py-2 px-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl font-bold text-xs transition cursor-pointer"
                      >
                        Batal
                      </button>
                    </div>
                  </div>
                  {customTermError && (
                    <p className="text-[11px] font-bold text-rose-700">{customTermError}</p>
                  )}
                </div>
              )}

              {/* Nominal Hutang & Sudah Dibayar */}
              {(() => {
                const appPaidSum = editingOpeningDebtId
                  ? debtPaymentStatsByInvoiceId.get(editingOpeningDebtId)?.totalPaid || 0
                  : 0;
                const totalNum = Math.round(Number(openingDebtForm.totalTagihan) || 0);
                const priorNum = Math.max(0, Math.round(Number(openingDebtForm.priorPaidAmount) || 0));
                const remainingPreview = Math.max(0, totalNum - priorNum - appPaidSum);
                return (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">
                          Total Nilai Hutang Awal (Rp) *
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={openingDebtForm.totalTagihan || ''}
                          placeholder="0"
                          onChange={(e) =>
                            setOpeningDebtForm((prev) => ({
                              ...prev,
                              totalTagihan: Number(e.target.value) || 0
                            }))
                          }
                          className="w-full p-3 border-2 border-indigo-300 rounded-xl font-mono font-black text-base text-indigo-950 focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-slate-700 mb-1">
                          Sudah Terbayar Sebelumnya (Rp)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={openingDebtForm.priorPaidAmount || ''}
                          placeholder="0 (jika belum ada cicilan lama)"
                          onChange={(e) =>
                            setOpeningDebtForm((prev) => ({
                              ...prev,
                              priorPaidAmount: Math.max(0, Number(e.target.value) || 0)
                            }))
                          }
                          className="w-full p-3 border border-slate-300 rounded-xl font-mono font-bold text-base text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
                        />
                      </div>
                    </div>

                    <div className="bg-indigo-50/80 border border-indigo-200 rounded-2xl p-3.5 space-y-1.5">
                      <div className="flex justify-between items-center">
                        <span className="text-slate-600 font-medium">Total Hutang Awal:</span>
                        <span className="font-mono font-bold text-slate-900">
                          Rp {totalNum.toLocaleString('id-ID')}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-600 font-medium">Terbayar Sebelum Aplikasi:</span>
                        <span className="font-mono font-semibold text-emerald-700">
                          Rp {priorNum.toLocaleString('id-ID')}
                        </span>
                      </div>
                      {appPaidSum > 0 && (
                        <div className="flex justify-between items-center">
                          <span className="text-slate-600 font-medium">Pembayaran Tercatat di Buku Kas:</span>
                          <span className="font-mono font-semibold text-emerald-700">
                            Rp {appPaidSum.toLocaleString('id-ID')}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between items-center border-t border-indigo-200 pt-2">
                        <span className="font-black text-indigo-950">SISA HUTANG AKTIF TERCATAT:</span>
                        <span className="font-mono font-black text-base text-rose-700">
                          Rp {remainingPreview.toLocaleString('id-ID')}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Cabang & Catatan */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {branches.length > 0 && (
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Cabang Apotek</label>
                    <select
                      value={openingDebtForm.branchId}
                      onChange={(e) =>
                        setOpeningDebtForm((prev) => ({ ...prev, branchId: e.target.value }))
                      }
                      className="w-full p-2.5 border border-slate-300 rounded-xl font-semibold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      {branches.map((br) => (
                        <option key={br.id} value={br.id}>
                          {br.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className={branches.length > 0 ? '' : 'sm:col-span-2'}>
                  <label className="block font-bold text-slate-700 mb-1">Catatan / Keterangan</label>
                  <input
                    type="text"
                    placeholder="Cth: Saldo awal hutang faktur sebelum cutover sistem"
                    value={openingDebtForm.notes}
                    onChange={(e) =>
                      setOpeningDebtForm((prev) => ({ ...prev, notes: e.target.value }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {openingDebtError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{openingDebtError}</span>
                </div>
              )}

              <div className="pt-4 flex items-center justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setIsOpeningDebtModalOpen(false);
                    setOpeningDebtError(null);
                  }}
                  className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 rounded-xl font-bold text-slate-700 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingOpeningDebt}
                  className="px-6 py-2.5 bg-indigo-700 hover:bg-indigo-800 disabled:opacity-60 text-white rounded-xl font-black shadow-md flex items-center gap-2 transition active:scale-95 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {isSavingOpeningDebt
                      ? 'Menyimpan...'
                      : editingOpeningDebtId
                      ? 'Simpan Perubahan Hutang Awal'
                      : 'Simpan & Sinkronkan Hutang Awal'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 6: KONFIRMASI HAPUS HUTANG AWAL DISTRIBUTOR */}
      {deleteOpeningTarget && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden border border-slate-200 animate-scale-up">
            <div className="px-6 py-4 bg-rose-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-300" />
                <h3 className="font-black text-sm">Hapus Pencatatan Hutang Awal?</h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteOpeningTarget(null)}
                className="text-rose-200 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs text-slate-700">
              <p>
                Anda akan menghapus pencatatan hutang awal distributor{' '}
                <strong className="text-slate-900">{deleteOpeningTarget.pbfName}</strong> dengan No.
                Referensi <strong className="font-mono text-rose-700">#{deleteOpeningTarget.invoiceNo}</strong>{' '}
                sebesar{' '}
                <strong className="font-mono text-slate-900">
                  Rp {deleteOpeningTarget.totalTagihan.toLocaleString('id-ID')}
                </strong>.
              </p>
              <p className="text-[11px] text-slate-500 bg-slate-50 p-3 rounded-xl border border-slate-200">
                Penghapusan ini akan langsung tersinkronisasi ke database Supabase dan tidak mengubah stok obat di gudang.
              </p>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDeleteOpeningTarget(null)}
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl font-bold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeleteOpeningDebt}
                  className="px-5 py-2 bg-rose-700 hover:bg-rose-800 text-white rounded-xl font-black flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Ya, Hapus Permanen</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 7: PEMBAYARAN GABUNGAN MULTI-FAKTUR HUTANG PBF */}
      {isBulkPayDebtModalOpen && selectedDebtItems.length > 0 && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs flex items-start sm:items-center justify-center z-50 p-2 sm:p-3 overflow-y-auto">
          <div className="bg-white rounded-3xl w-fit min-w-[min(97vw,920px)] max-w-[97vw] shadow-2xl overflow-hidden border border-slate-200 my-auto animate-scale-up">
            <div className="px-6 py-4 bg-rose-900 text-white flex justify-between items-center">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-rose-800 rounded-xl text-rose-200">
                  <DollarSign className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-sm">
                    Pembayaran Gabungan Hutang PBF ({selectedDebtItems.length} Faktur)
                  </h3>
                  <p className="text-[11px] text-rose-200">
                    Bayar beberapa faktur sekaligus dalam satu proses & tercatat otomatis di Buku Kas
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsBulkPayDebtModalOpen(false);
                  setBulkDebtError(null);
                }}
                className="text-rose-200 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-black text-slate-800">
                  Rincian Faktur Terpilih ({selectedDebtItems.length} Faktur)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const fullMap: Record<string, number> = {};
                    selectedDebtItems.forEach((inv) => {
                      fullMap[inv.id] = inv.calculatedRemaining;
                    });
                    setBulkDebtAmounts(fullMap);
                  }}
                  className="px-3 py-1 bg-rose-100 hover:bg-rose-200 text-rose-800 rounded-lg font-bold text-[11px] border border-rose-300 transition cursor-pointer"
                >
                  Lunasi Semua (100%)
                </button>
              </div>

              <div className="border border-slate-200 rounded-2xl overflow-hidden">
                <div className="max-h-60 overflow-y-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-100 text-slate-700 font-bold text-[10px] uppercase sticky top-0 z-10 border-b border-slate-200">
                      <tr>
                        <th className="p-2.5">No. Faktur & PBF</th>
                        <th className="p-2.5 text-center">Jatuh Tempo</th>
                        <th className="p-2.5 text-right">Sisa Hutang</th>
                        <th className="p-2.5 text-right w-44">Nominal Bayar (Rp)</th>
                        <th className="p-2.5 text-center w-10"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedDebtItems.map((inv) => {
                        const val = bulkDebtAmounts[inv.id] ?? inv.calculatedRemaining;
                        return (
                          <tr key={inv.id} className="hover:bg-slate-50">
                            <td className="p-2.5">
                              <div className="font-mono font-bold text-slate-900">{inv.invoiceNo}</div>
                              <div className="text-[10px] text-slate-500">
                                {inv.pbfName} · Tgl Faktur: {resolvePurchaseInvoiceDate(inv) || '-'}
                              </div>
                            </td>
                            <td className="p-2.5 text-center font-mono text-[11px] text-slate-600">
                              {inv.dueDate || '-'}
                            </td>
                            <td className="p-2.5 text-right font-mono font-bold text-rose-700">
                              Rp {inv.calculatedRemaining.toLocaleString('id-ID')}
                            </td>
                            <td className="p-2.5 text-right">
                              <input
                                type="number"
                                min={1}
                                max={inv.calculatedRemaining}
                                value={val || ''}
                                onChange={(e) =>
                                  setBulkDebtAmounts((prev) => ({
                                    ...prev,
                                    [inv.id]: Math.max(0, Number(e.target.value) || 0)
                                  }))
                                }
                                className="w-full p-1.5 border border-rose-300 rounded-lg text-right font-mono font-bold text-rose-900 bg-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                              />
                            </td>
                            <td className="p-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => {
                                  const remaining = selectedDebtIds.filter((id) => id !== inv.id);
                                  setSelectedDebtIds(remaining);
                                  if (remaining.length === 0) setIsBulkPayDebtModalOpen(false);
                                }}
                                title="Keluarkan dari daftar bayar"
                                className="p-1 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="px-4 py-3 bg-rose-50 border-t border-rose-200 flex items-center justify-between">
                  <span className="font-black text-rose-950 uppercase text-[11px]">
                    Total Pembayaran Gabungan ({selectedDebtItems.length} Faktur):
                  </span>
                  <span className="font-mono font-black text-base text-rose-800">
                    Rp{' '}
                    {selectedDebtItems
                      .reduce((sum, inv) => sum + Math.round(Number(bulkDebtAmounts[inv.id]) || 0), 0)
                      .toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Metode Pembayaran *</label>
                  <select
                    value={bulkDebtForm.paymentMethod}
                    onChange={(e) =>
                      setBulkDebtForm((prev) => ({ ...prev, paymentMethod: e.target.value }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-semibold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                  >
                    {allDebtPaymentMethodOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal Transaksi Bayar *</label>
                  <input
                    type="date"
                    value={bulkDebtForm.paymentDate}
                    onChange={(e) =>
                      setBulkDebtForm((prev) => ({ ...prev, paymentDate: e.target.value }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-mono text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    No. Bukti Transfer / Referensi
                  </label>
                  <input
                    type="text"
                    value={bulkDebtForm.referenceNo}
                    onChange={(e) =>
                      setBulkDebtForm((prev) => ({ ...prev, referenceNo: e.target.value }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-mono text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Catatan Pembayaran</label>
                  <input
                    type="text"
                    value={bulkDebtForm.notes}
                    onChange={(e) =>
                      setBulkDebtForm((prev) => ({ ...prev, notes: e.target.value }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                  />
                </div>
              </div>

              {bulkDebtError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{bulkDebtError}</span>
                </div>
              )}

              <div className="pt-4 flex items-center justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setIsBulkPayDebtModalOpen(false);
                    setBulkDebtError(null);
                  }}
                  className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 rounded-xl font-bold text-slate-700 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleProcessBulkDebtPayment}
                  disabled={isProcessingDebtPayment}
                  className="px-6 py-2.5 bg-rose-700 hover:bg-rose-800 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl font-black shadow-md flex items-center gap-2 transition active:scale-95 cursor-pointer"
                >
                  <DollarSign className="w-4 h-4" />
                  <span>
                    {isProcessingDebtPayment
                      ? 'Memproses...'
                      : `Proses Bayar ${selectedDebtItems.length} Faktur`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 8: PELUNASAN GABUNGAN MULTI-TAGIHAN PIUTANG */}
      {isBulkPayReceivableModalOpen && selectedReceivableItems.length > 0 && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs flex items-start sm:items-center justify-center z-50 p-2 sm:p-3 overflow-y-auto">
          <div className="bg-white rounded-3xl w-fit min-w-[min(97vw,920px)] max-w-[97vw] shadow-2xl overflow-hidden border border-slate-200 my-auto animate-scale-up">
            <div className="px-6 py-4 bg-teal-900 text-white flex justify-between items-center">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-teal-800 rounded-xl text-teal-200">
                  <TrendingUp className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-sm">
                    Penerimaan Pelunasan Gabungan ({selectedReceivableItems.length} Tagihan Piutang)
                  </h3>
                  <p className="text-[11px] text-teal-200">
                    Lunasi beberapa tagihan piutang sekaligus & tercatat otomatis di Buku Kas Masuk
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsBulkPayReceivableModalOpen(false);
                  setBulkReceivableError(null);
                }}
                className="text-teal-200 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-black text-slate-800">
                  Rincian Tagihan Piutang Terpilih ({selectedReceivableItems.length} Tagihan)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const fullMap: Record<string, number> = {};
                    selectedReceivableItems.forEach((trx) => {
                      fullMap[trx.id] = trx.calculatedRemaining;
                    });
                    setBulkReceivableAmounts(fullMap);
                  }}
                  className="px-3 py-1 bg-teal-100 hover:bg-teal-200 text-teal-800 rounded-lg font-bold text-[11px] border border-teal-300 transition cursor-pointer"
                >
                  Lunasi Semua (100%)
                </button>
              </div>

              <div className="border border-slate-200 rounded-2xl overflow-hidden">
                <div className="max-h-60 overflow-y-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-100 text-slate-700 font-bold text-[10px] uppercase sticky top-0 z-10 border-b border-slate-200">
                      <tr>
                        <th className="p-2.5">No. Trx / Pelanggan</th>
                        <th className="p-2.5 text-center">Jatuh Tempo</th>
                        <th className="p-2.5 text-right">Sisa Piutang</th>
                        <th className="p-2.5 text-right w-44">Nominal Diterima (Rp)</th>
                        <th className="p-2.5 text-center w-10"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedReceivableItems.map((trx) => {
                        const val = bulkReceivableAmounts[trx.id] ?? trx.calculatedRemaining;
                        return (
                          <tr key={trx.id} className="hover:bg-slate-50">
                            <td className="p-2.5">
                              <div className="font-mono font-bold text-slate-900">{trx.id}</div>
                              <div className="text-[10px] text-slate-500">{trx.customerName}</div>
                            </td>
                            <td className="p-2.5 text-center font-mono text-[11px] text-slate-600">
                              {trx.dueDate || '-'}
                            </td>
                            <td className="p-2.5 text-right font-mono font-bold text-teal-800">
                              Rp {trx.calculatedRemaining.toLocaleString('id-ID')}
                            </td>
                            <td className="p-2.5 text-right">
                              <input
                                type="number"
                                min={1}
                                max={trx.calculatedRemaining}
                                value={val || ''}
                                onChange={(e) =>
                                  setBulkReceivableAmounts((prev) => ({
                                    ...prev,
                                    [trx.id]: Math.max(0, Number(e.target.value) || 0)
                                  }))
                                }
                                className="w-full p-1.5 border border-teal-300 rounded-lg text-right font-mono font-bold text-teal-900 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                              />
                            </td>
                            <td className="p-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => {
                                  const remaining = selectedReceivableIds.filter((id) => id !== trx.id);
                                  setSelectedReceivableIds(remaining);
                                  if (remaining.length === 0) setIsBulkPayReceivableModalOpen(false);
                                }}
                                title="Keluarkan dari daftar pelunasan"
                                className="p-1 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="px-4 py-3 bg-teal-50 border-t border-teal-200 flex items-center justify-between">
                  <span className="font-black text-teal-950 uppercase text-[11px]">
                    Total Penerimaan Gabungan ({selectedReceivableItems.length} Tagihan):
                  </span>
                  <span className="font-mono font-black text-base text-teal-800">
                    Rp{' '}
                    {selectedReceivableItems
                      .reduce(
                        (sum, trx) => sum + Math.round(Number(bulkReceivableAmounts[trx.id]) || 0),
                        0
                      )
                      .toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Metode Penerimaan *</label>
                  <select
                    value={bulkReceivableForm.paymentMethod}
                    onChange={(e) =>
                      setBulkReceivableForm((prev) => ({ ...prev, paymentMethod: e.target.value }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-semibold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  >
                    {receivablePaymentOptions.length === 0 ? (
                      <option value="">-- Belum ada metode di Menu Metode Pembayaran --</option>
                    ) : (
                      receivablePaymentOptions.map((opt) => (
                        <option key={opt.method.id} value={opt.value}>
                          {opt.optionLabel}
                        </option>
                      ))
                    )}
                  </select>
                  {receivablePaymentOptions.length === 0 && (
                    <p className="text-[10px] font-semibold text-amber-700 mt-1">
                      Daftarkan metode pembayaran terlebih dahulu di menu Setup &rarr; Metode Pembayaran.
                    </p>
                  )}
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal Penerimaan *</label>
                  <input
                    type="date"
                    value={bulkReceivableForm.paymentDate}
                    onChange={(e) =>
                      setBulkReceivableForm((prev) => ({ ...prev, paymentDate: e.target.value }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-mono text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    No. Bukti / Kuitansi
                  </label>
                  <input
                    type="text"
                    value={bulkReceivableForm.referenceNo}
                    onChange={(e) =>
                      setBulkReceivableForm((prev) => ({ ...prev, referenceNo: e.target.value }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-mono text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Catatan Penerimaan</label>
                  <input
                    type="text"
                    value={bulkReceivableForm.notes}
                    onChange={(e) =>
                      setBulkReceivableForm((prev) => ({ ...prev, notes: e.target.value }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
              </div>

              {bulkReceivableError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{bulkReceivableError}</span>
                </div>
              )}

              <div className="pt-4 flex items-center justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setIsBulkPayReceivableModalOpen(false);
                    setBulkReceivableError(null);
                  }}
                  className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 rounded-xl font-bold text-slate-700 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleProcessBulkReceivablePayment}
                  className="px-6 py-2.5 bg-teal-700 hover:bg-teal-800 text-white rounded-xl font-black shadow-md flex items-center gap-2 transition active:scale-95 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Proses Pelunasan {selectedReceivableItems.length} Tagihan</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 9: PENCATATAN & EDIT PIUTANG AWAL (SALDO AWAL PELANGGAN / MITRA) */}
      {isOpeningReceivableModalOpen && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs flex items-start sm:items-center justify-center z-50 p-2 sm:p-3 overflow-y-auto">
          <div className="bg-white rounded-3xl w-fit min-w-[min(96vw,780px)] max-w-[min(97vw,1160px)] shadow-2xl overflow-hidden border border-slate-200 my-auto animate-scale-up">
            <div className="px-6 py-4 bg-teal-950 text-white flex justify-between items-center">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-teal-800/80 rounded-xl text-teal-200 border border-teal-600/40">
                  <TrendingUp className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-sm">
                    {editingOpeningReceivableId
                      ? 'Edit Pencatatan Piutang Awal'
                      : 'Catat Piutang Awal (Saldo Awal Pelanggan / Mitra)'}
                  </h3>
                  <p className="text-[11px] text-teal-200">
                    Mencatat saldo piutang lama pelanggan/mitra tanpa menambah omzet penjualan berjalan & tersinkron ke Supabase
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsOpeningReceivableModalOpen(false);
                  setOpeningReceivableError(null);
                }}
                className="text-teal-300 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveOpeningReceivable} className="p-6 space-y-4 text-xs">
              {/* Pilihan Pelanggan / Mitra */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="font-black text-slate-800">
                    Pelanggan / Pasien / Mitra Faskes *
                  </label>
                  {mitraList.length > 0 && (
                    <div className="inline-flex rounded-lg bg-white border border-slate-300 p-0.5 text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => {
                          setIsOpeningMitraDropdownOpen(false);
                          setOpeningReceivableForm((prev) => ({
                            ...prev,
                            customerMode: 'mitra'
                          }));
                        }}
                        className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                          openingReceivableForm.customerMode === 'mitra'
                            ? 'bg-teal-700 text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        Pilih Master Mitra
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsOpeningMitraDropdownOpen(false);
                          setOpeningReceivableForm((prev) => ({
                            ...prev,
                            customerMode: 'custom',
                            selectedMitraId: ''
                          }));
                        }}
                        className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                          openingReceivableForm.customerMode === 'custom'
                            ? 'bg-teal-700 text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        Ketik Manual
                      </button>
                    </div>
                  )}
                </div>

                {openingReceivableForm.customerMode === 'mitra' && mitraList.length > 0 ? (
                  <div className="relative" ref={openingMitraContainerRef}>
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        placeholder="Ketik untuk mencari nama Mitra Faskes, PIC, atau telepon..."
                        value={openingMitraSearch}
                        onFocus={(e) => {
                          e.currentTarget.select();
                          setIsMitraSearchFiltering(false);
                          setActiveMitraIndex(0);
                          setIsOpeningMitraDropdownOpen(true);
                        }}
                        onChange={(e) => {
                          const val = e.target.value;
                          setOpeningMitraSearch(val);
                          setIsMitraSearchFiltering(Boolean(val.trim()));
                          setActiveMitraIndex(0);
                          setIsOpeningMitraDropdownOpen(true);
                          setOpeningReceivableForm((prev) => ({
                            ...prev,
                            selectedMitraId: '',
                            customerName: ''
                          }));
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            setIsOpeningMitraDropdownOpen(true);
                            setActiveMitraIndex((prev) =>
                              filteredOpeningMitra.length > 0
                                ? Math.min(prev + 1, filteredOpeningMitra.length - 1)
                                : 0
                            );
                          } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            setActiveMitraIndex((prev) => Math.max(prev - 1, 0));
                          } else if (e.key === 'Enter') {
                            if (isOpeningMitraDropdownOpen && filteredOpeningMitra.length > 0) {
                              e.preventDefault();
                              const target =
                                filteredOpeningMitra[activeMitraIndex] || filteredOpeningMitra[0];
                              if (target) handleSelectOpeningMitra(target);
                            }
                          } else if (e.key === 'Escape') {
                            setIsOpeningMitraDropdownOpen(false);
                          }
                        }}
                        className="w-full pl-9 pr-16 py-2.5 border border-slate-300 rounded-xl font-bold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                      />
                      <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                        {openingMitraSearch && (
                          <button
                            type="button"
                            onClick={() => {
                              setOpeningMitraSearch('');
                              setIsMitraSearchFiltering(false);
                              setActiveMitraIndex(0);
                              setIsOpeningMitraDropdownOpen(true);
                              setOpeningReceivableForm((prev) => ({
                                ...prev,
                                selectedMitraId: '',
                                customerName: ''
                              }));
                            }}
                            title="Bersihkan pencarian"
                            className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setIsMitraSearchFiltering(false);
                            setActiveMitraIndex(0);
                            setIsOpeningMitraDropdownOpen((prev) => !prev);
                          }}
                          title="Tampilkan daftar Mitra"
                          className="p-1 text-slate-400 hover:text-teal-700 rounded-md cursor-pointer"
                        >
                          <ChevronDown
                            className={`w-4 h-4 transition-transform ${
                              isOpeningMitraDropdownOpen ? 'rotate-180 text-teal-600' : ''
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    {isOpeningMitraDropdownOpen && (
                      <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-40 max-h-56 overflow-y-auto divide-y divide-slate-100">
                        {filteredOpeningMitra.length === 0 ? (
                          <div className="p-3 text-center space-y-2">
                            <p className="text-slate-500 text-[11px]">
                              Tidak ditemukan Mitra yang cocok dengan &quot;{openingMitraSearch}&quot;.
                            </p>
                            {openingMitraSearch.trim() && (
                              <button
                                type="button"
                                onClick={() => {
                                  const manualName = openingMitraSearch.trim();
                                  setOpeningReceivableForm((prev) => ({
                                    ...prev,
                                    customerMode: 'custom',
                                    selectedMitraId: '',
                                    customerName: manualName
                                  }));
                                  setIsOpeningMitraDropdownOpen(false);
                                }}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-700 border border-teal-200 font-bold text-[11px] cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                                Gunakan &quot;{openingMitraSearch.trim()}&quot; secara manual
                              </button>
                            )}
                          </div>
                        ) : (
                          filteredOpeningMitra.map((m, idx) => {
                            const isSelected = openingReceivableForm.selectedMitraId === m.id;
                            const isHighlighted = idx === activeMitraIndex;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onMouseEnter={() => setActiveMitraIndex(idx)}
                                onClick={() => handleSelectOpeningMitra(m)}
                                className={`w-full px-3 py-2 text-left transition cursor-pointer flex items-start justify-between gap-2 ${
                                  isSelected
                                    ? 'bg-teal-50/90'
                                    : isHighlighted
                                    ? 'bg-slate-50'
                                    : 'hover:bg-slate-50'
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 font-bold text-slate-800 truncate">
                                    <span className="truncate">{m.name}</span>
                                    {m.category && (
                                      <span className="text-[10px] font-semibold text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded shrink-0">
                                        {m.category}
                                      </span>
                                    )}
                                  </div>
                                  {(m.phone || m.address) && (
                                    <div className="text-[10px] text-slate-500 truncate mt-0.5">
                                      {[m.phone, m.address].filter(Boolean).join(' • ')}
                                    </div>
                                  )}
                                </div>
                                {isSelected && (
                                  <Check className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                                )}
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}

                    {selectedOpeningMitra && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-500 px-1">
                        <span className="inline-flex items-center gap-1 font-semibold text-teal-700">
                          <Building2 className="w-3 h-3" />
                          {selectedOpeningMitra.name}
                        </span>
                        {selectedOpeningMitra.phone && (
                          <span>Telp: {selectedOpeningMitra.phone}</span>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <input
                    type="text"
                    placeholder="Contoh: Klinik Pratama Sehat / Tn. Budi Santoso"
                    value={openingReceivableForm.customerName}
                    onChange={(e) =>
                      setOpeningReceivableForm((prev) => ({
                        ...prev,
                        customerName: e.target.value
                      }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-bold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                )}
              </div>

              {/* No Referensi & Kontak */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-slate-700">
                      No. Faktur / Referensi Piutang Awal *
                    </label>
                    {!editingOpeningReceivableId && (
                      <button
                        type="button"
                        onClick={() =>
                          setOpeningReceivableForm((prev) => ({
                            ...prev,
                            referenceNo: generateOpeningReceivableRefNo(prev.date)
                          }))
                        }
                        className="text-[10px] font-bold text-teal-700 hover:text-teal-900 underline cursor-pointer"
                      >
                        Isi Nomor Otomatis
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    readOnly={Boolean(editingOpeningReceivableId)}
                    placeholder="Cth: PTG-AWAL-20261128-101"
                    value={openingReceivableForm.referenceNo}
                    onChange={(e) =>
                      setOpeningReceivableForm((prev) => ({
                        ...prev,
                        referenceNo: e.target.value
                      }))
                    }
                    className={`w-full p-2.5 border border-slate-300 rounded-xl font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500 ${
                      editingOpeningReceivableId ? 'bg-slate-100 text-slate-500 cursor-not-allowed' : 'bg-white'
                    }`}
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    No. Telepon / Kontak (Opsional)
                  </label>
                  <input
                    type="text"
                    placeholder="Cth: 0812-xxxx-xxxx"
                    value={openingReceivableForm.customerPhone}
                    onChange={(e) =>
                      setOpeningReceivableForm((prev) => ({
                        ...prev,
                        customerPhone: e.target.value
                      }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-mono text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
              </div>

              {/* Tanggal, Termin & Jatuh Tempo */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal Piutang *</label>
                  <input
                    type="date"
                    value={openingReceivableForm.date}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setOpeningReceivableForm((prev) => ({
                        ...prev,
                        date: nextDate,
                        dueDate: calculateDueDateByTerm(nextDate, prev.term)
                      }));
                    }}
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-mono text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Termin Tempo</label>
                  <select
                    value={openingReceivableForm.term}
                    onChange={(e) => {
                      const nextTerm = e.target.value;
                      setOpeningReceivableForm((prev) => ({
                        ...prev,
                        term: nextTerm,
                        dueDate: calculateDueDateByTerm(prev.date, nextTerm)
                      }));
                    }}
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-semibold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  >
                    {allDebtTermOptions.map((opt) => (
                      <option key={opt.label} value={opt.label}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal Jatuh Tempo *</label>
                  <input
                    type="date"
                    value={openingReceivableForm.dueDate}
                    onChange={(e) =>
                      setOpeningReceivableForm((prev) => ({ ...prev, dueDate: e.target.value }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-mono text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
              </div>

              {/* Nominal Piutang & Sudah Diterima */}
              {(() => {
                const appPaidSum = editingOpeningReceivableId
                  ? receivablePaymentStatsByTrxId.get(editingOpeningReceivableId)?.totalPaid || 0
                  : 0;
                const totalNum = Math.round(Number(openingReceivableForm.totalTagihan) || 0);
                const priorNum = Math.max(0, Math.round(Number(openingReceivableForm.priorPaidAmount) || 0));
                const remainingPreview = Math.max(0, totalNum - priorNum - appPaidSum);
                return (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">
                          Total Nilai Piutang Awal (Rp) *
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={openingReceivableForm.totalTagihan || ''}
                          placeholder="0"
                          onChange={(e) =>
                            setOpeningReceivableForm((prev) => ({
                              ...prev,
                              totalTagihan: Number(e.target.value) || 0
                            }))
                          }
                          className="w-full p-3 border-2 border-teal-300 rounded-xl font-mono font-black text-base text-teal-950 focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-slate-700 mb-1">
                          Sudah Diterima Sebelumnya (Rp)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={openingReceivableForm.priorPaidAmount || ''}
                          placeholder="0 (jika belum ada cicilan lama)"
                          onChange={(e) =>
                            setOpeningReceivableForm((prev) => ({
                              ...prev,
                              priorPaidAmount: Math.max(0, Number(e.target.value) || 0)
                            }))
                          }
                          className="w-full p-3 border border-slate-300 rounded-xl font-mono font-bold text-base text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white"
                        />
                      </div>
                    </div>

                    <div className="bg-teal-50/80 border border-teal-200 rounded-2xl p-3.5 space-y-1.5">
                      <div className="flex justify-between items-center">
                        <span className="text-slate-600 font-medium">Total Piutang Awal:</span>
                        <span className="font-mono font-bold text-slate-900">
                          Rp {totalNum.toLocaleString('id-ID')}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-600 font-medium">Diterima Sebelum Aplikasi:</span>
                        <span className="font-mono font-semibold text-emerald-700">
                          Rp {priorNum.toLocaleString('id-ID')}
                        </span>
                      </div>
                      {appPaidSum > 0 && (
                        <div className="flex justify-between items-center">
                          <span className="text-slate-600 font-medium">Pelunasan Tercatat di Buku Kas:</span>
                          <span className="font-mono font-semibold text-emerald-700">
                            Rp {appPaidSum.toLocaleString('id-ID')}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between items-center border-t border-teal-200 pt-2">
                        <span className="font-black text-teal-950">SISA PIUTANG AKTIF TERCATAT:</span>
                        <span className="font-mono font-black text-base text-teal-800">
                          Rp {remainingPreview.toLocaleString('id-ID')}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Cabang & Catatan */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {branches.length > 0 && (
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Cabang Apotek</label>
                    <select
                      value={openingReceivableForm.branchId}
                      onChange={(e) =>
                        setOpeningReceivableForm((prev) => ({ ...prev, branchId: e.target.value }))
                      }
                      className="w-full p-2.5 border border-slate-300 rounded-xl font-semibold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                    >
                      {branches.map((br) => (
                        <option key={br.id} value={br.id}>
                          {br.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className={branches.length > 0 ? '' : 'sm:col-span-2'}>
                  <label className="block font-bold text-slate-700 mb-1">Catatan / Keterangan</label>
                  <input
                    type="text"
                    placeholder="Cth: Saldo awal piutang mitra sebelum cutover sistem"
                    value={openingReceivableForm.notes}
                    onChange={(e) =>
                      setOpeningReceivableForm((prev) => ({ ...prev, notes: e.target.value }))
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-xl text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
              </div>

              {openingReceivableError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{openingReceivableError}</span>
                </div>
              )}

              <div className="pt-4 flex items-center justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setIsOpeningReceivableModalOpen(false);
                    setOpeningReceivableError(null);
                  }}
                  className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 rounded-xl font-bold text-slate-700 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingOpeningReceivable}
                  className="px-6 py-2.5 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white rounded-xl font-black shadow-md flex items-center gap-2 transition active:scale-95 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {isSavingOpeningReceivable
                      ? 'Menyimpan...'
                      : editingOpeningReceivableId
                      ? 'Simpan Perubahan Piutang Awal'
                      : 'Simpan & Sinkronkan Piutang Awal'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 10: KONFIRMASI HAPUS PIUTANG AWAL */}
      {deleteOpeningReceivableTarget && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden border border-slate-200 animate-scale-up">
            <div className="px-6 py-4 bg-rose-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-300" />
                <h3 className="font-black text-sm">Hapus Pencatatan Piutang Awal?</h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteOpeningReceivableTarget(null)}
                className="text-rose-200 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs text-slate-700">
              <p>
                Anda akan menghapus pencatatan piutang awal{' '}
                <strong className="text-slate-900">{deleteOpeningReceivableTarget.customerName}</strong>{' '}
                dengan No. Referensi{' '}
                <strong className="font-mono text-rose-700">#{deleteOpeningReceivableTarget.id}</strong>{' '}
                sebesar{' '}
                <strong className="font-mono text-slate-900">
                  Rp {deleteOpeningReceivableTarget.total.toLocaleString('id-ID')}
                </strong>.
              </p>
              <p className="text-[11px] text-slate-500 bg-slate-50 p-3 rounded-xl border border-slate-200">
                Penghapusan ini akan langsung tersinkronisasi ke database Supabase dan tidak mempengaruhi stok barang.
              </p>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDeleteOpeningReceivableTarget(null)}
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl font-bold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeleteOpeningReceivable}
                  className="px-5 py-2 bg-rose-700 hover:bg-rose-800 text-white rounded-xl font-black flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Ya, Hapus Permanen</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 11: DETAIL TRANSAKSI PIUTANG & RIWAYAT PENERIMAAN PELUNASAN */}
      {selectedReceivableForDetail && (() => {
        const trx = selectedReceivableForDetail;
        const isOpeningRec = isOpeningReceivableTransaction(trx);
        const isFullyPaid = trx.calculatedStatus === 'Lunas' || trx.calculatedRemaining <= 0;
        const paymentHistory = receivableDetailHistoryByTrxId.get(trx.id) || [];
        const recordedPaymentsSum = paymentHistory.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
        const initialPaidGap = Math.max(0, trx.calculatedPaid - recordedPaymentsSum);
        const collectorSummaryMap = new Map<string, { name: string; count: number; total: number; lastDate: string }>();
        paymentHistory.forEach((p) => {
          const collectorName = (p.petugas || '-').trim() || '-';
          const prev = collectorSummaryMap.get(collectorName);
          if (prev) {
            prev.count += 1;
            prev.total += Number(p.amount) || 0;
            if ((p.paymentDate || '') > prev.lastDate) prev.lastDate = p.paymentDate || '';
          } else {
            collectorSummaryMap.set(collectorName, {
              name: collectorName,
              count: 1,
              total: Number(p.amount) || 0,
              lastDate: p.paymentDate || ''
            });
          }
        });
        const collectorSummaryList = Array.from(collectorSummaryMap.values());
        const branchLabel = branchNameById.get(trx.branchId) || trx.branchId || currentBranch?.name || '-';
        const itemCount = trx.items?.length || 0;

        return (
          <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-3xl w-full max-w-4xl max-h-[90vh] shadow-2xl overflow-hidden border border-slate-200 flex flex-col animate-scale-up">
              {/* Header */}
              <div className="px-6 py-4 bg-gradient-to-r from-slate-900 via-slate-800 to-teal-900 text-white flex items-start sm:items-center justify-between gap-3 shrink-0">
                <div className="flex items-start sm:items-center gap-3">
                  <div className="p-2.5 rounded-2xl bg-teal-500/20 border border-teal-400/30 text-teal-200 shrink-0">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-black text-sm sm:text-base tracking-tight">
                        Detail Transaksi Piutang &amp; Pelunasan
                      </h3>
                      <span className="px-2 py-0.5 rounded-md bg-white/15 font-mono text-[11px] font-bold text-teal-100">
                        #{trx.id}
                      </span>
                      {isOpeningRec ? (
                        <span className="px-2 py-0.5 rounded-full bg-indigo-500/30 border border-indigo-300/40 text-indigo-100 text-[10px] font-black uppercase">
                          Saldo Awal Piutang
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-teal-500/25 border border-teal-300/40 text-teal-100 text-[10px] font-black uppercase">
                          {trx.type || 'Penjualan POS'}
                        </span>
                      )}
                      {isFullyPaid ? (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-black uppercase">
                          Lunas
                        </span>
                      ) : trx.calculatedPaid > 0 ? (
                        <span className="px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black uppercase">
                          Sebagian
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-black uppercase">
                          Belum Lunas
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-300 mt-0.5">
                      {trx.customerName} · Tgl Transaksi: {trx.date || '-'} · Cabang: {branchLabel}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailReceivableTrxId(null)}
                  className="text-slate-300 hover:text-white p-1.5 rounded-xl hover:bg-white/10 transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="p-6 overflow-y-auto space-y-5 text-xs text-slate-700">
                {/* 1. Ringkasan Keuangan */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Total Tagihan Piutang
                    </div>
                    <div className="font-mono font-black text-base text-slate-900 mt-1">
                      Rp {trx.total.toLocaleString('id-ID')}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      {trx.paymentMethod || '-'} {trx.term ? `· ${trx.term}` : ''}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                      Total Sudah Diterima
                    </div>
                    <div className="font-mono font-black text-base text-emerald-800 mt-1">
                      Rp {trx.calculatedPaid.toLocaleString('id-ID')}
                    </div>
                    <div className="text-[10px] text-emerald-700 mt-0.5">
                      {paymentHistory.length}x pelunasan di Buku Kas
                      {initialPaidGap > 0 ? ` + DP/Awal` : ''}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-teal-200 bg-teal-50/70 p-3.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-teal-800">
                      Sisa Piutang Aktif
                    </div>
                    <div className="font-mono font-black text-base text-teal-900 mt-1">
                      Rp {trx.calculatedRemaining.toLocaleString('id-ID')}
                    </div>
                    <div className="text-[10px] text-teal-700 mt-0.5">
                      {isFullyPaid ? 'Tagihan sudah lunas 100%' : 'Menunggu pelunasan'}
                    </div>
                  </div>

                  <div
                    className={`rounded-2xl border p-3.5 ${
                      !isFullyPaid && trx.isOverdue
                        ? 'border-rose-200 bg-rose-50/80'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Jatuh Tempo
                    </div>
                    <div
                      className={`font-mono font-black text-base mt-1 ${
                        !isFullyPaid && trx.isOverdue ? 'text-rose-700' : 'text-slate-900'
                      }`}
                    >
                      {trx.dueDate || '-'}
                    </div>
                    <div className="text-[10px] mt-0.5">
                      {isFullyPaid ? (
                        <span className="text-emerald-700 font-semibold">Selesai / Lunas</span>
                      ) : trx.daysRemaining === null ? (
                        <span className="text-slate-400">Tanpa batas jatuh tempo</span>
                      ) : trx.daysRemaining < 0 ? (
                        <span className="text-rose-700 font-bold">
                          Terlambat {Math.abs(trx.daysRemaining)} hari
                        </span>
                      ) : (
                        <span className="text-slate-600 font-semibold">
                          Sisa {trx.daysRemaining} hari lagi
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* 2. Informasi Pelanggan & Jejak Petugas (Penjualan vs Penerima Piutang) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Info Pelanggan / Pasien / Mitra */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
                    <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                      <Building2 className="w-4 h-4 text-teal-700" />
                      <h4 className="font-black text-slate-900 text-xs uppercase tracking-wide">
                        Informasi Pelanggan / Pasien / Mitra
                      </h4>
                    </div>
                    <div className="grid grid-cols-3 gap-y-1.5 text-[11px]">
                      <span className="text-slate-500">Nama Pihak</span>
                      <span className="col-span-2 font-bold text-slate-900">{trx.customerName}</span>

                      <span className="text-slate-500">No. Telepon</span>
                      <span className="col-span-2 font-mono text-slate-700">{trx.customerPhone || '-'}</span>

                      {trx.rmId && (
                        <>
                          <span className="text-slate-500">No. RM</span>
                          <span className="col-span-2 font-mono text-slate-700">{trx.rmId}</span>
                        </>
                      )}

                      {trx.doctorName && (
                        <>
                          <span className="text-slate-500">Dokter</span>
                          <span className="col-span-2 font-semibold text-slate-800">{trx.doctorName}</span>
                        </>
                      )}

                      <span className="text-slate-500">Alamat</span>
                      <span className="col-span-2 text-slate-700">{trx.customerAddress || '-'}</span>

                      <span className="text-slate-500">Metode &amp; Termin</span>
                      <span className="col-span-2 font-semibold text-slate-800">
                        {trx.paymentMethod || '-'} {trx.term ? `(${trx.term})` : ''}
                      </span>

                      <span className="text-slate-500">Keterangan</span>
                      <span className="col-span-2 text-slate-600 italic">
                        {trx.description || '-'}
                      </span>
                    </div>
                  </div>

                  {/* Jejak Petugas (Proses Penjualan vs Penerima Piutang) */}
                  <div className="rounded-2xl border border-indigo-200 bg-indigo-50/35 p-4 space-y-3">
                    <div className="flex items-center gap-2 border-b border-indigo-100 pb-2">
                      <User className="w-4 h-4 text-indigo-700" />
                      <h4 className="font-black text-slate-900 text-xs uppercase tracking-wide">
                        Penanggung Jawab &amp; Jejak Petugas
                      </h4>
                    </div>

                    <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-1">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {isOpeningRec
                          ? 'Petugas Pencatat Saldo Awal Piutang'
                          : 'Petugas Proses Transaksi Penjualan Piutang'}
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-black text-slate-900 text-xs">
                          {trx.kasir || '-'}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {trx.date || '-'}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-xl bg-white border border-teal-200 p-3 space-y-2">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-teal-700">
                        Petugas Penerima Pembayaran / Pelunasan Piutang
                      </div>
                      {collectorSummaryList.length > 0 ? (
                        <div className="space-y-1.5">
                          {collectorSummaryList.map((col) => (
                            <div
                              key={col.name}
                              className="flex items-center justify-between gap-2 text-[11px] bg-teal-50/70 border border-teal-100 rounded-lg px-2.5 py-1.5"
                            >
                              <div>
                                <div className="font-bold text-teal-950">{col.name}</div>
                                <div className="text-[10px] text-teal-700">
                                  {col.count}x penerimaan · Terakhir: {col.lastDate || '-'}
                                </div>
                              </div>
                              <div className="font-mono font-bold text-emerald-700">
                                Rp {col.total.toLocaleString('id-ID')}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : initialPaidGap > 0 ? (
                        <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">
                          Pembayaran awal / DP tercatat sebesar{' '}
                          <strong className="font-mono">Rp {initialPaidGap.toLocaleString('id-ID')}</strong>{' '}
                          {isOpeningRec
                            ? '(cicilan sebelum pencatatan aplikasi).'
                            : `saat proses transaksi oleh ${trx.kasir || 'kasir'}.`}
                        </div>
                      ) : (
                        <div className="text-[11px] text-slate-400 italic">
                          Belum ada penerimaan pelunasan piutang yang tercatat.
                        </div>
                      )}
                    </div>

                    {trx.assignedStaff && trx.assignedStaff.length > 0 && (
                      <div className="rounded-xl bg-white border border-slate-200 p-2.5">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                          Petugas Tindakan / Jasa Terkait
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {trx.assignedStaff.map((st, sIdx) => (
                            <span
                              key={`${st.staffId}-${sIdx}`}
                              className="px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-700"
                            >
                              {st.staffName} ({st.role})
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* 3. Rincian Item Obat / Jasa & Komponen Nominal */}
                <div className="rounded-2xl border border-slate-200 overflow-hidden">
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-black text-slate-900 text-xs uppercase tracking-wide flex items-center gap-2">
                      <Package className="w-4 h-4 text-teal-700" />
                      <span>
                        {itemCount > 0
                          ? `Rincian Item Penjualan (${itemCount} Item)`
                          : 'Rincian Komponen Tagihan'}
                      </span>
                    </h4>
                    <span className="text-[11px] text-slate-500">
                      Subtotal: <strong className="font-mono text-slate-800">Rp {(trx.subtotal || trx.total).toLocaleString('id-ID')}</strong>
                    </span>
                  </div>

                  {itemCount > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-[11px] border-collapse">
                        <thead className="bg-slate-100/75 text-slate-600 uppercase font-bold text-[10px] border-b border-slate-200">
                          <tr>
                            <th className="p-2.5 text-center w-9">No</th>
                            <th className="p-2.5">Nama Item / Obat / Layanan</th>
                            <th className="p-2.5 text-center">Qty</th>
                            <th className="p-2.5 text-right">Harga Satuan</th>
                            <th className="p-2.5 text-right">Diskon</th>
                            <th className="p-2.5 text-right">Tuslah / Embalase</th>
                            <th className="p-2.5 text-right">Subtotal</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {trx.items.map((item, itemIdx) => (
                            <tr key={`${item.id}-${itemIdx}`} className="hover:bg-slate-50/70">
                              <td className="p-2.5 text-center font-mono text-slate-400">{itemIdx + 1}</td>
                              <td className="p-2.5">
                                <div className="font-bold text-slate-800">{item.name}</div>
                                {(item.batchNo || item.nama_petugas) && (
                                  <div className="text-[10px] text-slate-400">
                                    {[
                                      item.batchNo ? `Batch: ${item.batchNo}` : '',
                                      item.nama_petugas ? `Petugas: ${item.nama_petugas}` : ''
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </div>
                                )}
                              </td>
                              <td className="p-2.5 text-center font-mono font-semibold text-slate-700">
                                {item.qty} {item.unit}
                              </td>
                              <td className="p-2.5 text-right font-mono text-slate-700">
                                Rp {(Number(item.price) || 0).toLocaleString('id-ID')}
                              </td>
                              <td className="p-2.5 text-right font-mono text-rose-600">
                                {(Number(item.discount) || 0) > 0
                                  ? `-Rp ${Number(item.discount).toLocaleString('id-ID')}`
                                  : '-'}
                              </td>
                              <td className="p-2.5 text-right font-mono text-slate-600">
                                {(Number(item.tuslah) || 0) > 0 || (Number(item.embalase) || 0) > 0 ? (
                                  <div className="space-y-0.5">
                                    {(Number(item.tuslah) || 0) > 0 && (
                                      <div>T: Rp {Number(item.tuslah).toLocaleString('id-ID')}</div>
                                    )}
                                    {(Number(item.embalase) || 0) > 0 && (
                                      <div className="text-violet-700">E: Rp {Number(item.embalase).toLocaleString('id-ID')}</div>
                                    )}
                                  </div>
                                ) : (
                                  '-'
                                )}
                              </td>
                              <td className="p-2.5 text-right font-mono font-bold text-slate-900">
                                Rp {(Number(item.subtotal) || 0).toLocaleString('id-ID')}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="p-4 text-[11px] text-slate-500 bg-white">
                      {isOpeningRec
                        ? 'Transaksi ini merupakan pencatatan Saldo Awal Piutang (tidak memuat daftar item POS).'
                        : 'Tidak ada rincian daftar item barang pada data transaksi ini.'}
                    </div>
                  )}

                  {/* Ringkasan Komponen Biaya */}
                  <div className="px-4 py-3 bg-slate-50/80 border-t border-slate-200 flex flex-wrap items-center justify-end gap-x-5 gap-y-1 text-[11px]">
                    <span>
                      Subtotal: <strong className="font-mono">Rp {(trx.subtotal || 0).toLocaleString('id-ID')}</strong>
                    </span>
                    {(trx.discount || 0) > 0 && (
                      <span className="text-rose-700">
                        Diskon: <strong className="font-mono">-Rp {trx.discount.toLocaleString('id-ID')}</strong>
                      </span>
                    )}
                    {(trx.serviceCharge || 0) > 0 && (
                      <span>
                        Biaya Layanan:{' '}
                        <strong className="font-mono">Rp {(trx.serviceCharge || 0).toLocaleString('id-ID')}</strong>
                      </span>
                    )}
                    {(trx.shippingFee || 0) > 0 && (
                      <span>
                        Ongkir: <strong className="font-mono">Rp {(trx.shippingFee || 0).toLocaleString('id-ID')}</strong>
                      </span>
                    )}
                    {trx.usePpn && (trx.ppn || 0) > 0 && (
                      <span>
                        PPN: <strong className="font-mono">Rp {(trx.ppn || 0).toLocaleString('id-ID')}</strong>
                      </span>
                    )}
                    {(trx.chargeCC || 0) > 0 && (
                      <span>
                        Biaya Admin/Card:{' '}
                        <strong className="font-mono">Rp {(trx.chargeCC || 0).toLocaleString('id-ID')}</strong>
                      </span>
                    )}
                    {(trx.pembulatan || 0) !== 0 && (
                      <span>
                        Pembulatan:{' '}
                        <strong className="font-mono">Rp {(trx.pembulatan || 0).toLocaleString('id-ID')}</strong>
                      </span>
                    )}
                    <span className="text-slate-900 font-black">
                      Grand Total:{' '}
                      <span className="font-mono text-sm text-teal-800">
                        Rp {trx.total.toLocaleString('id-ID')}
                      </span>
                    </span>
                  </div>
                </div>

                {/* 4. Riwayat Pembayaran / Pelunasan Piutang */}
                <div className="rounded-2xl border border-slate-200 overflow-hidden">
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-black text-slate-900 text-xs uppercase tracking-wide flex items-center gap-2">
                      <Receipt className="w-4 h-4 text-indigo-700" />
                      <span>Riwayat Detail Pembayaran &amp; Penerimaan Piutang ({paymentHistory.length})</span>
                    </h4>
                    <span className="text-[11px] text-slate-600">
                      Total Tercatat di Kas:{' '}
                      <strong className="font-mono text-emerald-700">
                        Rp {recordedPaymentsSum.toLocaleString('id-ID')}
                      </strong>
                    </span>
                  </div>

                  {paymentHistory.length > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-[11px] border-collapse">
                        <thead className="bg-slate-100/75 text-slate-600 uppercase font-bold text-[10px] border-b border-slate-200">
                          <tr>
                            <th className="p-2.5 text-center w-9">No</th>
                            <th className="p-2.5">Tgl Bayar &amp; No. Kuitansi</th>
                            <th className="p-2.5">Petugas Penerima Piutang</th>
                            <th className="p-2.5">Metode &amp; Referensi</th>
                            <th className="p-2.5 text-right">Saldo Sebelum</th>
                            <th className="p-2.5 text-right">Nominal Diterima</th>
                            <th className="p-2.5 text-right">Sisa Saldo</th>
                            <th className="p-2.5">Catatan</th>
                            <th className="p-2.5 text-center">Bukti</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {paymentHistory.map((pay, pIdx) => (
                            <tr key={pay.id} className="hover:bg-slate-50/75">
                              <td className="p-2.5 text-center font-mono text-slate-400">{pIdx + 1}</td>
                              <td className="p-2.5 font-mono">
                                <div className="font-bold text-slate-800">{pay.paymentDate || '-'}</div>
                                <div className="text-[10px] text-slate-400">{pay.id}</div>
                              </td>
                              <td className="p-2.5 font-bold text-teal-800">{pay.petugas || '-'}</td>
                              <td className="p-2.5">
                                <div className="font-semibold text-slate-800">{pay.paymentMethod || '-'}</div>
                                {pay.referenceNo && (
                                  <div className="text-[10px] font-mono text-slate-500">
                                    Ref: {pay.referenceNo}
                                  </div>
                                )}
                              </td>
                              <td className="p-2.5 text-right font-mono text-slate-500">
                                Rp {(Number(pay.previousBalance) || 0).toLocaleString('id-ID')}
                              </td>
                              <td className="p-2.5 text-right font-mono font-black text-emerald-700">
                                +Rp {(Number(pay.amount) || 0).toLocaleString('id-ID')}
                              </td>
                              <td className="p-2.5 text-right font-mono font-bold text-slate-800">
                                Rp {(Number(pay.remainingBalance) || 0).toLocaleString('id-ID')}
                              </td>
                              <td className="p-2.5 text-slate-600 max-w-[180px]">
                                <span className="line-clamp-2" title={pay.notes || '-'}>
                                  {pay.notes || '-'}
                                </span>
                              </td>
                              <td className="p-2.5 text-center">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReceiptData({
                                      type: 'PIUTANG',
                                      title: 'KUITANSI PENERIMAAN KAS / PELUNASAN PIUTANG',
                                      receiptNo: pay.referenceNo || pay.id,
                                      date: pay.paymentDate,
                                      partyName: trx.customerName,
                                      referenceNo: trx.id,
                                      amount: Number(pay.amount) || 0,
                                      paymentMethod: pay.paymentMethod,
                                      petugas: pay.petugas,
                                      notes: pay.notes || '',
                                      previousBalance: Number(pay.previousBalance) || 0,
                                      remainingBalance: Number(pay.remainingBalance) || 0
                                    });
                                  }}
                                  className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-lg text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Printer className="w-3 h-3" />
                                  <span>Kuitansi</span>
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="p-5 text-center text-slate-400">
                      <Receipt className="w-7 h-7 mx-auto mb-1.5 opacity-40" />
                      <p className="font-bold text-slate-500">
                        Belum ada riwayat pelunasan piutang yang tercatat di Buku Kas.
                      </p>
                      {initialPaidGap > 0 && (
                        <p className="text-[11px] text-amber-700 mt-1">
                          Terdapat pembayaran awal / DP sebesar{' '}
                          <strong className="font-mono">Rp {initialPaidGap.toLocaleString('id-ID')}</strong> saat
                          pencatatan transaksi awal.
                        </p>
                      )}
                    </div>
                  )}

                  {paymentHistory.length > 0 && initialPaidGap > 0 && (
                    <div className="px-4 py-2.5 bg-amber-50/80 border-t border-amber-200 text-[11px] text-amber-900 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Catatan: Terdapat pembayaran awal / DP sebelum pelunasan kas (saat POS / sebelum cutover)
                      </span>
                      <strong className="font-mono">Rp {initialPaidGap.toLocaleString('id-ID')}</strong>
                    </div>
                  )}
                </div>
              </div>

              {/* Footer */}
              <div className="px-6 py-3.5 bg-slate-100 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <span className="text-[11px] text-slate-500">
                  Menampilkan data tersinkron lokal &amp; riwayat kas tanpa permintaan jaringan tambahan.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setDetailReceivableTrxId(null)}
                    className="px-4 py-2 bg-white hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-xl font-bold text-xs cursor-pointer transition"
                  >
                    Tutup
                  </button>
                  {!isFullyPaid && (
                    <button
                      type="button"
                      onClick={() => {
                        setDetailReceivableTrxId(null);
                        handleOpenPayReceivable(trx);
                      }}
                      className="px-5 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl font-black text-xs shadow-xs flex items-center gap-1.5 cursor-pointer transition active:scale-95"
                    >
                      <DollarSign className="w-4 h-4" />
                      <span>Terima Pelunasan Piutang</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL KOREKSI BUKU KAS & LOG MUTASI (KHUSUS APJ / OWNER) */}
      {isOwnerAdmin && editingCashFlow && (() => {
        const ctx = resolveCashFlowLinkedContext(editingCashFlow);
        return (
          <CashFlowCorrectionModal
            record={editingCashFlow}
            linkedDebtPayment={ctx.linkedDebtPayment}
            linkedInvoice={ctx.linkedInvoice}
            linkedInvoiceCurrentPaid={ctx.linkedInvoiceCurrentPaid}
            linkedReceivablePayment={ctx.linkedReceivablePayment}
            linkedTransaction={ctx.linkedTransaction}
            linkedTrxCurrentPaid={ctx.linkedTrxCurrentPaid}
            paymentMethodOptions={receivablePaymentOptions}
            isSaving={isSavingCashFlowCorrection}
            onClose={() => {
              if (!isSavingCashFlowCorrection) setEditingCashFlow(null);
            }}
            onSaveCorrection={handleSaveCashFlowCorrection}
            onDeleteRecord={handleDeleteCashFlowCorrection}
          />
        );
      })()}
    </div>
  );
};

