import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Database,
  Edit2,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
  XCircle,
  AlertCircle,
  AlertTriangle,
  Info,
  ArrowRight
} from 'lucide-react';
import {
  AccountingEntry,
  AccountingEntryType,
  ProcurementCorrectionData,
  ProcurementRequestStatus,
  ProcurementUrgency,
  StaffFeeLedgerEntry,
  Transaction
} from '../types';
import {
  ACCOUNTING_ENTRIES_STORAGE_KEY,
  ACCOUNTING_ENTRIES_UPDATED_EVENT,
  ACCOUNTING_PAYMENT_METHODS,
  CUSTOM_ACCOUNTING_CATEGORIES_STORAGE_KEY,
  CustomAccountingCategoriesMap,
  EXPENSE_CATEGORIES,
  PROCUREMENT_ACK_UPDATED_EVENT,
  PROCUREMENT_APPROVED_ACK_STORAGE_KEY,
  SUPABASE_ACCOUNTING_ENTRIES_SQL_SCHEMA,
  acknowledgeApprovedProcurementsForStaff,
  computeAutoNonModalRevenues,
  deleteAccountingEntryFromSupabase,
  doesProcurementRequesterMatch,
  getMergedAccountingCategories,
  getMergedAccountingPaymentMethods,
  getUnacknowledgedApprovedProcurements,
  isAccountingTableMissingInSession,
  loadCustomAccountingCategories,
  loadLocalAccountingEntries,
  refreshAccountingEntriesFromStorageEvent,
  saveCustomAccountingCategories,
  saveLocalAccountingEntries,
  syncAllAccountingEntriesWithSupabase,
  upsertAccountingEntryToSupabase
} from '../utils/accountingEntryService';
import { getScopedStorageKey, isDemoMode } from '../utils/demoSandbox';
import { isSalesCashDrawerPaymentMethod } from '../utils/cashierProcurementSyncHelper';
import { markIdsPendingSync } from '../utils/deletionRegistry';
import { loadLocalFeeLedger, reconcileFeeLedgerWithTransactions } from '../utils/serviceFeeHelper';

interface AccountingRecordingViewProps {
  transactions: Transaction[];
  feeLedger?: StaffFeeLedgerEntry[];
  externalEntries?: AccountingEntry[];
  activeStaffName: string;
  branchId: string;
  isOwnerAdmin?: boolean;
  onAddAuditLog?: (action: string, details: string) => void;
  canAccessBiayaLain?: boolean;
  canAccessPendapatanNonModal?: boolean;
  onNavigateToLabaRugi?: () => void;
  initialBiayaSubView?: 'catatan' | 'pengajuan';
  initialBiayaSubViewTrigger?: number;
  initialProcurementFilter?: 'ALL' | ProcurementRequestStatus | 'CORRECTION_PENDING';
}

const toLocalYMD = (d: Date) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const formatRp = (val: number) => `Rp ${Math.round(Number(val) || 0).toLocaleString('id-ID')}`;

export const AccountingRecordingView: React.FC<AccountingRecordingViewProps> = ({
  transactions,
  feeLedger = [],
  externalEntries,
  activeStaffName,
  branchId,
  isOwnerAdmin = false,
  onAddAuditLog,
  canAccessBiayaLain = true,
  canAccessPendapatanNonModal = true,
  onNavigateToLabaRugi,
  initialBiayaSubView,
  initialBiayaSubViewTrigger,
  initialProcurementFilter
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'biaya-lain' | 'pendapatan-non-modal'>(() =>
    canAccessBiayaLain ? 'biaya-lain' : 'pendapatan-non-modal'
  );
  const [biayaSubView, setBiayaSubView] = useState<'catatan' | 'pengajuan'>(
    initialBiayaSubView || 'catatan'
  );
  const [ackRevision, setAckRevision] = useState(0);
  const [dismissedProcurementIds, setDismissedProcurementIds] = useState<string[]>([]);

  useEffect(() => {
    if (activeSubTab === 'biaya-lain' && !canAccessBiayaLain && canAccessPendapatanNonModal) {
      setActiveSubTab('pendapatan-non-modal');
    } else if (
      activeSubTab === 'pendapatan-non-modal' &&
      !canAccessPendapatanNonModal &&
      canAccessBiayaLain
    ) {
      setActiveSubTab('biaya-lain');
    }
  }, [activeSubTab, canAccessBiayaLain, canAccessPendapatanNonModal]);

  useEffect(() => {
    if (initialBiayaSubViewTrigger && initialBiayaSubView) {
      if (canAccessBiayaLain) {
        setActiveSubTab('biaya-lain');
        setBiayaSubView(initialBiayaSubView);
        if (initialBiayaSubView === 'pengajuan') {
          setProcurementStatusFilter(initialProcurementFilter || 'APPROVED');
        }
      }
    }
  }, [initialBiayaSubViewTrigger, initialBiayaSubView, initialProcurementFilter, canAccessBiayaLain]);

  // Default range: current month
  const [startDate, setStartDate] = useState<string>(() => {
    const now = new Date();
    return toLocalYMD(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [endDate, setEndDate] = useState<string>(() => toLocalYMD(new Date()));

  const [entries, setEntries] = useState<AccountingEntry[]>(() => {
    const local = loadLocalAccountingEntries();
    if (local.length > 0) return local;
    return externalEntries ? [...externalEntries] : [];
  });
  const [isSyncing, setIsSyncing] = useState(false);
  const [needsTableSetup, setNeedsTableSetup] = useState(() => isAccountingTableMissingInSession());
  const [showSqlModal, setShowSqlModal] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  const [banner, setBanner] = useState<{ type: 'success' | 'warning' | 'error'; message: string } | null>(null);
  const showBanner = (type: 'success' | 'warning' | 'error', message: string) => {
    setBanner({ type, message });
    setTimeout(() => {
      setBanner((prev) => (prev?.message === message ? null : prev));
    }, 5500);
  };

  // Filters
  const [expenseSearch, setExpenseSearch] = useState('');
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState('SEMUA');
  const [nonModalSearch, setNonModalSearch] = useState('');
  const [nonModalSourceFilter, setNonModalSourceFilter] = useState<'ALL' | 'AUTO' | 'MANUAL'>('ALL');
  const [procurementSearch, setProcurementSearch] = useState('');
  const [procurementStatusFilter, setProcurementStatusFilter] = useState<
    'ALL' | ProcurementRequestStatus | 'CORRECTION_PENDING'
  >('ALL');

  // Input / Edit Modal (Khusus Pendapatan Non Modal Manual)
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [formDate, setFormDate] = useState(() => toLocalYMD(new Date()));
  const [formCategory, setFormCategory] = useState<string>('');
  const [formCustomCategory, setFormCustomCategory] = useState('');
  const [customCategories, setCustomCategories] = useState<CustomAccountingCategoriesMap>(() =>
    loadCustomAccountingCategories()
  );
  const [isAddingCategory, setIsAddingCategory] = useState(false);
  const [newCategoryDraft, setNewCategoryDraft] = useState('');
  const [newCategoryError, setNewCategoryError] = useState<string | null>(null);
  const [formDescription, setFormDescription] = useState('');
  const [formAmount, setFormAmount] = useState<string>('');
  const [formPaymentMethod, setFormPaymentMethod] = useState<string>(ACCOUNTING_PAYMENT_METHODS[0]);
  const [formReferenceNo, setFormReferenceNo] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSavingForm, setIsSavingForm] = useState(false);

  // Procurement Request Modal (Pengajuan Pengadaan / Pembelian — menggantikan Input Biaya Lain-Lain)
  const [isProcurementModalOpen, setIsProcurementModalOpen] = useState(false);
  const [editingProcurementId, setEditingProcurementId] = useState<string | null>(null);
  const [procDate, setProcDate] = useState(() => toLocalYMD(new Date()));
  const [procCategory, setProcCategory] = useState<string>(EXPENSE_CATEGORIES[2] || EXPENSE_CATEGORIES[0]);
  const [procCustomCategory, setProcCustomCategory] = useState('');
  const [procCategoryAction, setProcCategoryAction] = useState<'add' | 'edit' | 'delete' | null>(null);
  const [procCategoryDraft, setProcCategoryDraft] = useState('');
  const [procCategoryError, setProcCategoryError] = useState<string | null>(null);
  const [procDescription, setProcDescription] = useState('');
  const [procQty, setProcQty] = useState<string>('1');
  const [procUnit, setProcUnit] = useState<string>('Unit');
  const [procUnitPrice, setProcUnitPrice] = useState<string>('');
  const [procTotalAmount, setProcTotalAmount] = useState<string>('');
  const [procVendor, setProcVendor] = useState('');
  const [procUrgency, setProcUrgency] = useState<ProcurementUrgency>('NORMAL');
  const [procPaymentMethod, setProcPaymentMethod] = useState<string>(ACCOUNTING_PAYMENT_METHODS[0]);
  const [procPaymentAction, setProcPaymentAction] = useState<'add' | 'edit' | 'delete' | null>(null);
  const [procPaymentDraft, setProcPaymentDraft] = useState('');
  const [procPaymentError, setProcPaymentError] = useState<string | null>(null);
  const [procNotes, setProcNotes] = useState('');
  const [procError, setProcError] = useState<string | null>(null);
  const [isSavingProc, setIsSavingProc] = useState(false);

  // APJ / Owner Approval / Rejection Review Modal
  const [reviewingProcurement, setReviewingProcurement] = useState<AccountingEntry | null>(null);
  const [reviewActionMode, setReviewActionMode] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [reviewApprovedAmount, setReviewApprovedAmount] = useState<string>('');
  const [reviewNote, setReviewNote] = useState('');
  const [reviewAutoRecordExpense, setReviewAutoRecordExpense] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [isSubmittingReview, setIsSubmittingReview] = useState(false);

  // Petugas Post-Purchase Correction Modal
  const [correctingProcurement, setCorrectingProcurement] = useState<AccountingEntry | null>(null);
  const [corrDescription, setCorrDescription] = useState('');
  const [corrCategory, setCorrCategory] = useState('');
  const [corrQty, setCorrQty] = useState('1');
  const [corrUnit, setCorrUnit] = useState('Unit');
  const [corrUnitPrice, setCorrUnitPrice] = useState('');
  const [corrAmount, setCorrAmount] = useState('');
  const [corrPaymentMethod, setCorrPaymentMethod] = useState<string>(ACCOUNTING_PAYMENT_METHODS[0]);
  const [corrVendor, setCorrVendor] = useState('');
  const [corrReferenceNo, setCorrReferenceNo] = useState('');
  const [corrReason, setCorrReason] = useState('');
  const [corrError, setCorrError] = useState<string | null>(null);
  const [isSavingCorrection, setIsSavingCorrection] = useState(false);

  // APJ / Owner Correction Validation Modal
  const [validatingCorrection, setValidatingCorrection] = useState<AccountingEntry | null>(null);
  const [corrReviewMode, setCorrReviewMode] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [corrReviewFinalAmount, setCorrReviewFinalAmount] = useState('');
  const [corrReviewNote, setCorrReviewNote] = useState('');
  const [corrReviewSyncExpense, setCorrReviewSyncExpense] = useState(true);
  const [corrReviewError, setCorrReviewError] = useState<string | null>(null);
  const [isSubmittingCorrReview, setIsSubmittingCorrReview] = useState(false);

  // Delete confirmation modal
  const [confirmDeleteEntry, setConfirmDeleteEntry] = useState<AccountingEntry | null>(null);

  // Live listeners for in-memory/IndexedDB/localStorage, Supabase Realtime & cross-tab updates
  useEffect(() => {
    const handleExternalUpdate = () => {
      setEntries(loadLocalAccountingEntries());
      if (isAccountingTableMissingInSession()) setNeedsTableSetup(true);
    };
    const handleProfileMetaUpdate = () => setCustomCategories(loadCustomAccountingCategories());
    const handleAckUpdate = () => setAckRevision((r) => r + 1);
    const handleStorageSync = (e: StorageEvent) => {
      if (e.key === getScopedStorageKey(ACCOUNTING_ENTRIES_STORAGE_KEY)) {
        setEntries(refreshAccountingEntriesFromStorageEvent());
      } else if (e.key === getScopedStorageKey(CUSTOM_ACCOUNTING_CATEGORIES_STORAGE_KEY)) {
        setCustomCategories(loadCustomAccountingCategories());
      } else if (e.key === getScopedStorageKey(PROCUREMENT_APPROVED_ACK_STORAGE_KEY)) {
        setAckRevision((r) => r + 1);
      }
    };

    const currentLocal = loadLocalAccountingEntries();
    setEntries(currentLocal.length > 0 || !externalEntries ? currentLocal : [...externalEntries]);
    if (isAccountingTableMissingInSession()) setNeedsTableSetup(true);

    window.addEventListener(ACCOUNTING_ENTRIES_UPDATED_EVENT, handleExternalUpdate);
    window.addEventListener('latisha_profile_updated', handleProfileMetaUpdate);
    window.addEventListener(PROCUREMENT_ACK_UPDATED_EVENT, handleAckUpdate);
    window.addEventListener('storage', handleStorageSync);

    return () => {
      window.removeEventListener(ACCOUNTING_ENTRIES_UPDATED_EVENT, handleExternalUpdate);
      window.removeEventListener('latisha_profile_updated', handleProfileMetaUpdate);
      window.removeEventListener(PROCUREMENT_ACK_UPDATED_EVENT, handleAckUpdate);
      window.removeEventListener('storage', handleStorageSync);
    };
  }, []);

  useEffect(() => {
    if (!externalEntries) return;
    setEntries((prev) => {
      if (
        prev.length === externalEntries.length &&
        prev.every((item, idx) => {
          const ex = externalEntries[idx];
          return (
            ex &&
            item.id === ex.id &&
            item.updatedAt === ex.updatedAt &&
            item.amount === ex.amount &&
            item.date === ex.date &&
            item.category === ex.category &&
            item.description === ex.description &&
            item.procurementStatus === ex.procurementStatus &&
            item.procurementCorrectionStatus === ex.procurementCorrectionStatus
          );
        })
      ) {
        return prev;
      }
      return [...externalEntries];
    });
  }, [externalEntries]);

  const handleSetDatePreset = (preset: 'today' | '7days' | 'month' | 'all') => {
    const now = new Date();
    const todayStr = toLocalYMD(now);
    if (preset === 'today') {
      setStartDate(todayStr);
      setEndDate(todayStr);
    } else if (preset === '7days') {
      const d = new Date(now);
      d.setDate(d.getDate() - 6);
      setStartDate(toLocalYMD(d));
      setEndDate(todayStr);
    } else if (preset === 'month') {
      setStartDate(toLocalYMD(new Date(now.getFullYear(), now.getMonth(), 1)));
      setEndDate(todayStr);
    } else {
      setStartDate('2026-01-01');
      setEndDate(todayStr);
    }
  };

  const handleManualSyncSupabase = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      const res = await syncAllAccountingEntriesWithSupabase(true);
      setEntries(res.entries);
      setNeedsTableSetup(Boolean(res.needsTableSetup));
      showBanner(res.success ? 'success' : 'warning', res.message);
      if (res.needsTableSetup) setShowSqlModal(true);
    } finally {
      setIsSyncing(false);
    }
  };

  // Reconciled fee ledger for accurate automatic non-modal revenue recap (computed lazily when needed)
  const effectiveFeeLedger = useMemo(() => {
    if (activeSubTab !== 'pendapatan-non-modal') return [];
    const base = feeLedger && feeLedger.length > 0 ? feeLedger : loadLocalFeeLedger();
    return reconcileFeeLedgerWithTransactions(base, transactions);
  }, [activeSubTab, feeLedger, transactions]);

  const autoNonModalSummary = useMemo(() => {
    if (activeSubTab !== 'pendapatan-non-modal') {
      return {
        rows: [],
        totalBagiHasilFasilitas: 0,
        countBagiHasilFasilitas: 0,
        totalBiayaFasilitas: 0,
        countBiayaFasilitas: 0,
        totalServiceCharge: 0,
        countServiceCharge: 0,
        totalTuslah: 0,
        totalEmbalase: 0,
        totalTuslahEmbalase: 0,
        countTuslahEmbalase: 0,
        totalAutoNonModal: 0
      };
    }
    return computeAutoNonModalRevenues({
      transactions,
      feeLedger: effectiveFeeLedger,
      startDate,
      endDate
    });
  }, [activeSubTab, transactions, effectiveFeeLedger, startDate, endDate]);

  // Period-filtered entries
  const periodExpenses = useMemo(() => {
    return entries.filter(
      (e) =>
        e.entryType === 'BIAYA_LAIN' &&
        (!startDate || e.date >= startDate) &&
        (!endDate || e.date <= endDate)
    );
  }, [entries, startDate, endDate]);

  const periodManualNonModal = useMemo(() => {
    return entries.filter(
      (e) =>
        e.entryType === 'PENDAPATAN_NON_MODAL' &&
        (!startDate || e.date >= startDate) &&
        (!endDate || e.date <= endDate)
    );
  }, [entries, startDate, endDate]);

  // Procurement requests (Pengajuan Pengadaan / Pembelian)
  // Pending requests are always shown regardless of date range so APJ/Owner never misses older pending approvals
  const allProcurementRequests = useMemo(() => {
    return entries.filter((e) => e.entryType === 'PENGAJUAN_PENGADAAN');
  }, [entries]);

  const unackedApprovedForMe = useMemo(() => {
    const base = getUnacknowledgedApprovedProcurements(entries, activeStaffName);
    if (dismissedProcurementIds.length === 0) return base;
    const dismissedSet = new Set(dismissedProcurementIds);
    return base.filter((item) => !dismissedSet.has(item.id));
  }, [entries, activeStaffName, ackRevision, dismissedProcurementIds]);

  const procurementRequestDateLookup = useMemo(() => {
    const byExpenseId = new Map<string, string>();
    const byRef = new Map<string, string>();
    allProcurementRequests.forEach((req) => {
      if (!req.date) return;
      if (req.procurementRealizedExpenseId) {
        byExpenseId.set(req.procurementRealizedExpenseId, req.date);
      }
      if (req.referenceNo) {
        byRef.set(req.referenceNo, req.date);
      }
      byRef.set(req.id, req.date);
    });
    return { byExpenseId, byRef };
  }, [allProcurementRequests]);

  const getExpenseRequestDate = (entry: AccountingEntry): string => {
    if (entry.procurementRequestDate) return entry.procurementRequestDate;
    const byExp = procurementRequestDateLookup.byExpenseId.get(entry.id);
    if (byExp) return byExp;
    if (entry.referenceNo) {
      const byRef = procurementRequestDateLookup.byRef.get(entry.referenceNo);
      if (byRef) return byRef;
    }
    return '';
  };

  const pendingProcurementRequests = useMemo(
    () => allProcurementRequests.filter((e) => (e.procurementStatus || 'PENDING') === 'PENDING'),
    [allProcurementRequests]
  );

  const pendingCorrectionRequests = useMemo(
    () =>
      allProcurementRequests.filter(
        (e) =>
          e.procurementStatus === 'APPROVED' &&
          e.procurementCorrectionStatus === 'PENDING_VALIDATION'
      ),
    [allProcurementRequests]
  );

  const visibleProcurementRequests = useMemo(() => {
    return allProcurementRequests.filter((e) => {
      const status = e.procurementStatus || 'PENDING';
      if (status === 'PENDING' || e.procurementCorrectionStatus === 'PENDING_VALIDATION') return true;
      return (!startDate || e.date >= startDate) && (!endDate || e.date <= endDate);
    });
  }, [allProcurementRequests, startDate, endDate]);

  const procurementStats = useMemo(() => {
    const pending = visibleProcurementRequests.filter((e) => (e.procurementStatus || 'PENDING') === 'PENDING');
    const approved = visibleProcurementRequests.filter((e) => e.procurementStatus === 'APPROVED');
    const rejected = visibleProcurementRequests.filter((e) => e.procurementStatus === 'REJECTED');
    const realized = approved.filter((e) => Boolean(e.procurementRealizedExpenseId));
    const pendingCorrection = approved.filter(
      (e) => e.procurementCorrectionStatus === 'PENDING_VALIDATION'
    );
    return {
      pendingCount: pending.length,
      pendingTotal: pending.reduce((sum, e) => sum + e.amount, 0),
      approvedCount: approved.length,
      approvedTotal: approved.reduce(
        (sum, e) => sum + (e.procurementApprovedAmount ?? e.amount),
        0
      ),
      realizedCount: realized.length,
      realizedTotal: realized.reduce(
        (sum, e) => sum + (e.procurementApprovedAmount ?? e.amount),
        0
      ),
      rejectedCount: rejected.length,
      pendingCorrectionCount: pendingCorrection.length
    };
  }, [visibleProcurementRequests]);

  const filteredProcurementRequests = useMemo(() => {
    const q = procurementSearch.trim().toLowerCase();
    return visibleProcurementRequests
      .filter((e) => {
        const status = e.procurementStatus || 'PENDING';
        if (procurementStatusFilter === 'CORRECTION_PENDING') {
          if (status !== 'APPROVED' || e.procurementCorrectionStatus !== 'PENDING_VALIDATION') {
            return false;
          }
        } else if (procurementStatusFilter !== 'ALL' && status !== procurementStatusFilter) {
          return false;
        }
        if (!q) return true;
        return (
          e.description.toLowerCase().includes(q) ||
          e.category.toLowerCase().includes(q) ||
          (e.procurementVendor || '').toLowerCase().includes(q) ||
          (e.referenceNo || '').toLowerCase().includes(q) ||
          (e.notes || '').toLowerCase().includes(q) ||
          (e.procurementReviewNote || '').toLowerCase().includes(q) ||
          (e.procurementCorrectionData?.description || '').toLowerCase().includes(q) ||
          (e.procurementCorrectionData?.vendor || '').toLowerCase().includes(q) ||
          (e.procurementCorrectionData?.reason || '').toLowerCase().includes(q) ||
          (e.procurementCorrectionData?.requestedBy || '').toLowerCase().includes(q) ||
          (e.procurementCorrectionData?.referenceNo || '').toLowerCase().includes(q) ||
          (e.procurementCorrectionReviewNote || '').toLowerCase().includes(q) ||
          e.petugas.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const rank = (e: AccountingEntry) => {
          const s = e.procurementStatus || 'PENDING';
          if (s === 'PENDING') return 0;
          if (s === 'APPROVED' && e.procurementCorrectionStatus === 'PENDING_VALIDATION') return 1;
          if (s === 'APPROVED') return 2;
          return 3;
        };
        const rDiff = rank(a) - rank(b);
        if (rDiff !== 0) return rDiff;
        return b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);
      });
  }, [visibleProcurementRequests, procurementStatusFilter, procurementSearch]);

  const totalPeriodExpenses = useMemo(
    () => periodExpenses.reduce((acc, e) => acc + e.amount, 0),
    [periodExpenses]
  );

  const expenseCategoryBreakdown = useMemo(() => {
    const map = new Map<string, { category: string; total: number; count: number }>();
    periodExpenses.forEach((e) => {
      const cat = e.category || 'Lain-Lain';
      const prev = map.get(cat) || { category: cat, total: 0, count: 0 };
      prev.total += e.amount;
      prev.count += 1;
      map.set(cat, prev);
    });
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [periodExpenses]);

  const filteredExpenses = useMemo(() => {
    const q = expenseSearch.trim().toLowerCase();
    return periodExpenses.filter((e) => {
      if (expenseCategoryFilter !== 'SEMUA' && e.category !== expenseCategoryFilter) return false;
      if (!q) return true;
      const reqDate =
        e.procurementRequestDate ||
        procurementRequestDateLookup.byExpenseId.get(e.id) ||
        (e.referenceNo ? procurementRequestDateLookup.byRef.get(e.referenceNo) : '') ||
        '';
      return (
        e.description.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q) ||
        (e.referenceNo || '').toLowerCase().includes(q) ||
        (e.notes || '').toLowerCase().includes(q) ||
        e.petugas.toLowerCase().includes(q) ||
        e.date.toLowerCase().includes(q) ||
        reqDate.toLowerCase().includes(q)
      );
    });
  }, [periodExpenses, expenseCategoryFilter, expenseSearch, procurementRequestDateLookup]);

  const totalManualNonModal = useMemo(
    () => periodManualNonModal.reduce((acc, e) => acc + e.amount, 0),
    [periodManualNonModal]
  );

  const combinedNonModalRows = useMemo(() => {
    const q = nonModalSearch.trim().toLowerCase();
    type CombinedRow =
      | {
          kind: 'AUTO';
          id: string;
          date: string;
          category: string;
          sourceBadge: string;
          sourceTone: string;
          description: string;
          ref: string;
          amount: number;
          detailNote?: string;
        }
      | {
          kind: 'MANUAL';
          id: string;
          date: string;
          category: string;
          sourceBadge: string;
          sourceTone: string;
          description: string;
          ref: string;
          amount: number;
          detailNote?: string;
          entry: AccountingEntry;
        };

    const list: CombinedRow[] = [];

    if (nonModalSourceFilter === 'ALL' || nonModalSourceFilter === 'AUTO') {
      autoNonModalSummary.rows.forEach((r) => {
        const badge =
          r.sourceType === 'BAGI_HASIL_FASILITAS'
            ? 'Otomatis · Bagi Hasil Jasa'
            : r.sourceType === 'BIAYA_FASILITAS'
            ? 'Otomatis · Biaya Fasilitas'
            : r.sourceType === 'TUSLAH_EMBALASE'
            ? 'Otomatis · Tuslah & Embalase'
            : 'Otomatis · Service Charge';
        const tone =
          r.sourceType === 'BAGI_HASIL_FASILITAS'
            ? 'bg-emerald-100 text-emerald-800'
            : r.sourceType === 'BIAYA_FASILITAS'
            ? 'bg-sky-100 text-sky-800'
            : r.sourceType === 'TUSLAH_EMBALASE'
            ? 'bg-teal-100 text-teal-800'
            : 'bg-indigo-100 text-indigo-800';
        const detailNote =
          r.sourceType === 'TUSLAH_EMBALASE'
            ? `Tuslah ${formatRp(r.tuslahAmount || 0)} · Embalase ${formatRp(r.embalaseAmount || 0)} · Jalur ${r.channel}`
            : r.grossServiceAmount !== undefined &&
              r.staffFeeAmount !== undefined &&
              r.staffFeeAmount > 0
            ? `Tarif ${formatRp(r.grossServiceAmount)} − Fee Petugas ${formatRp(r.staffFeeAmount)} · ${r.channel}`
            : `Jalur ${r.channel}`;
        list.push({
          kind: 'AUTO',
          id: r.id,
          date: r.date,
          category: r.categoryLabel,
          sourceBadge: badge,
          sourceTone: tone,
          description: r.description,
          ref: r.trxId,
          amount: r.amount,
          detailNote
        });
      });
    }

    if (nonModalSourceFilter === 'ALL' || nonModalSourceFilter === 'MANUAL') {
      periodManualNonModal.forEach((e) => {
        list.push({
          kind: 'MANUAL',
          id: e.id,
          date: e.date,
          category: e.category,
          sourceBadge: 'Input Manual',
          sourceTone: 'bg-amber-100 text-amber-800',
          description: e.description,
          ref: e.referenceNo || '-',
          amount: e.amount,
          detailNote: [e.paymentMethod, e.petugas, e.notes].filter(Boolean).join(' · '),
          entry: e
        });
      });
    }

    const filtered = !q
      ? list
      : list.filter(
          (item) =>
            item.description.toLowerCase().includes(q) ||
            item.category.toLowerCase().includes(q) ||
            item.ref.toLowerCase().includes(q) ||
            (item.detailNote || '').toLowerCase().includes(q)
        );

    return filtered.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  }, [autoNonModalSummary.rows, periodManualNonModal, nonModalSourceFilter, nonModalSearch]);

  const expenseCategoryOptions = useMemo(
    () => getMergedAccountingCategories('BIAYA_LAIN', customCategories, entries),
    [customCategories, entries]
  );

  const nonModalCategoryOptions = useMemo(
    () => getMergedAccountingCategories('PENDAPATAN_NON_MODAL', customCategories, entries),
    [customCategories, entries]
  );

  const paymentMethodOptions = useMemo(
    () => getMergedAccountingPaymentMethods(customCategories, entries),
    [customCategories, entries]
  );

  const handleConfirmAddNewCategory = () => {
    const clean = newCategoryDraft.trim();
    if (!clean) {
      setNewCategoryError('Nama kategori baru tidak boleh kosong.');
      return;
    }
    const duplicate = nonModalCategoryOptions.find((c) => c.toLowerCase() === clean.toLowerCase());
    if (duplicate) {
      setFormCategory(duplicate);
      setNewCategoryDraft('');
      setNewCategoryError(null);
      setIsAddingCategory(false);
      return;
    }

    const updatedMap: CustomAccountingCategoriesMap = {
      ...customCategories,
      PENDAPATAN_NON_MODAL: [...(customCategories.PENDAPATAN_NON_MODAL || []), clean],
      PENDAPATAN_NON_MODAL_HIDDEN: (customCategories.PENDAPATAN_NON_MODAL_HIDDEN || []).filter(
        (h) => h.trim().toLowerCase() !== clean.toLowerCase()
      )
    };
    setCustomCategories(updatedMap);
    saveCustomAccountingCategories(updatedMap);
    setFormCategory(clean);
    setFormCustomCategory('');
    setNewCategoryDraft('');
    setNewCategoryError(null);
    setIsAddingCategory(false);
  };

  const closeProcCategoryAction = () => {
    setProcCategoryAction(null);
    setProcCategoryDraft('');
    setProcCategoryError(null);
  };

  const closeProcPaymentAction = () => {
    setProcPaymentAction(null);
    setProcPaymentDraft('');
    setProcPaymentError(null);
  };

  const handleConfirmAddNewProcCategory = () => {
    const clean = procCategoryDraft.trim();
    if (!clean) {
      setProcCategoryError('Nama kategori baru tidak boleh kosong.');
      return;
    }
    const duplicate = expenseCategoryOptions.find((c) => c.toLowerCase() === clean.toLowerCase());
    if (duplicate) {
      setProcCategory(duplicate);
      closeProcCategoryAction();
      return;
    }

    const updatedHidden = (customCategories.BIAYA_LAIN_HIDDEN || []).filter(
      (h) => h.trim().toLowerCase() !== clean.toLowerCase()
    );
    const updatedCustom = [
      ...(customCategories.BIAYA_LAIN || []).filter(
        (c) => c.trim().toLowerCase() !== clean.toLowerCase()
      ),
      clean
    ];
    const updatedMap: CustomAccountingCategoriesMap = {
      ...customCategories,
      BIAYA_LAIN: updatedCustom,
      BIAYA_LAIN_HIDDEN: updatedHidden
    };
    setCustomCategories(updatedMap);
    saveCustomAccountingCategories(updatedMap);
    setProcCategory(clean);
    setProcCustomCategory('');
    closeProcCategoryAction();
  };

  const handleConfirmEditProcCategory = () => {
    const oldName = procCategory.trim();
    const newName = procCategoryDraft.trim();
    if (!newName) {
      setProcCategoryError('Nama kategori tidak boleh kosong.');
      return;
    }
    if (oldName.toLowerCase() === 'lain-lain') {
      setProcCategoryError('Kategori bawaan "Lain-Lain" tidak dapat diubah.');
      return;
    }
    if (newName.toLowerCase() === 'lain-lain') {
      setProcCategoryError('Gunakan nama lain selain "Lain-Lain".');
      return;
    }
    if (newName === oldName) {
      closeProcCategoryAction();
      return;
    }

    const nowIso = new Date().toISOString();
    const basePresetsLower = EXPENSE_CATEGORIES.slice(0, -1).map((c) => c.toLowerCase());
    const oldLow = oldName.toLowerCase();
    const newLow = newName.toLowerCase();

    // Update daftar custom & hidden agar kategori lama hilang & kategori baru aktif
    const prevCustom = customCategories.BIAYA_LAIN || [];
    const replacedCustom: string[] = [];
    const seenCustom = new Set<string>();
    let insertedNew = false;

    for (const item of prevCustom) {
      const itemClean = item.trim();
      if (!itemClean) continue;
      const low = itemClean.toLowerCase();
      if (low === oldLow) {
        if (!seenCustom.has(newLow)) {
          replacedCustom.push(newName);
          seenCustom.add(newLow);
        }
        insertedNew = true;
      } else if (!seenCustom.has(low)) {
        replacedCustom.push(itemClean);
        seenCustom.add(low);
      }
    }
    if (!insertedNew && !seenCustom.has(newLow) && !basePresetsLower.includes(newLow)) {
      replacedCustom.push(newName);
    }

    const prevHidden = customCategories.BIAYA_LAIN_HIDDEN || [];
    const nextHiddenSet = new Set<string>();
    const nextHidden: string[] = [];
    prevHidden.forEach((h) => {
      const cleanH = h.trim();
      if (!cleanH) return;
      const lowH = cleanH.toLowerCase();
      if (lowH === newLow || nextHiddenSet.has(lowH)) return;
      nextHiddenSet.add(lowH);
      nextHidden.push(cleanH);
    });
    if (oldLow !== newLow && !nextHiddenSet.has(oldLow)) {
      nextHiddenSet.add(oldLow);
      nextHidden.push(oldName);
    }

    const updatedMap: CustomAccountingCategoriesMap = {
      ...customCategories,
      BIAYA_LAIN: replacedCustom,
      BIAYA_LAIN_HIDDEN: nextHidden
    };
    setCustomCategories(updatedMap);
    saveCustomAccountingCategories(updatedMap);

    // Otomatis ubah nama kategori pada seluruh data Biaya Lain-Lain & Pengajuan Pengadaan sebelumnya
    const changedEntries: AccountingEntry[] = [];
    const nextEntries = entries.map((entry) => {
      const matchMain =
        (entry.entryType === 'BIAYA_LAIN' || entry.entryType === 'PENGAJUAN_PENGADAAN') &&
        entry.category.trim().toLowerCase() === oldLow;
      const matchCorr =
        entry.entryType === 'PENGAJUAN_PENGADAAN' &&
        (entry.procurementCorrectionData?.category || '').trim().toLowerCase() === oldLow;
      if (matchMain || matchCorr) {
        const updatedEntry: AccountingEntry = {
          ...entry,
          category: matchMain ? newName : entry.category,
          ...(matchCorr && entry.procurementCorrectionData
            ? {
                procurementCorrectionData: {
                  ...entry.procurementCorrectionData,
                  category: newName
                }
              }
            : {}),
          updatedAt: nowIso
        };
        changedEntries.push(updatedEntry);
        return updatedEntry;
      }
      return entry;
    });

    if (changedEntries.length > 0) {
      markIdsPendingSync('accounting_entries', changedEntries.map((c) => c.id));
      setEntries(nextEntries);
      saveLocalAccountingEntries(nextEntries);
      if (!isDemoMode()) {
        Promise.allSettled(changedEntries.map((rec) => upsertAccountingEntryToSupabase(rec))).catch(
          () => {}
        );
      }
    }

    setProcCategory(newName);
    if (expenseCategoryFilter.trim().toLowerCase() === oldLow) {
      setExpenseCategoryFilter(newName);
    }
    closeProcCategoryAction();

    onAddAuditLog?.(
      'Edit Kategori Biaya (Pengadaan)',
      `${activeStaffName || 'Petugas'} mengubah nama kategori "${oldName}" menjadi "${newName}" (${changedEntries.length} data sebelumnya diperbarui otomatis).`
    );
    showBanner(
      'success',
      changedEntries.length > 0
        ? `Kategori "${oldName}" diubah menjadi "${newName}". ${changedEntries.length} data sebelumnya ikut diperbarui otomatis.`
        : `Kategori "${oldName}" berhasil diubah menjadi "${newName}".`
    );
  };

  const handleConfirmDeleteProcCategory = () => {
    const target = procCategory.trim();
    const targetLow = target.toLowerCase();
    if (!target || targetLow === 'lain-lain') {
      closeProcCategoryAction();
      return;
    }

    const nextCustom = (customCategories.BIAYA_LAIN || []).filter(
      (c) => c.trim().toLowerCase() !== targetLow
    );
    const prevHidden = customCategories.BIAYA_LAIN_HIDDEN || [];
    const hasHidden = prevHidden.some((h) => h.trim().toLowerCase() === targetLow);
    const nextHidden = hasHidden ? prevHidden : [...prevHidden, target];

    const updatedMap: CustomAccountingCategoriesMap = {
      ...customCategories,
      BIAYA_LAIN: nextCustom,
      BIAYA_LAIN_HIDDEN: nextHidden
    };
    setCustomCategories(updatedMap);
    saveCustomAccountingCategories(updatedMap);

    const remainingOptions = expenseCategoryOptions.filter(
      (c) => c.trim().toLowerCase() !== targetLow
    );
    setProcCategory(remainingOptions[0] || 'Lain-Lain');
    if (expenseCategoryFilter.trim().toLowerCase() === targetLow) {
      setExpenseCategoryFilter('SEMUA');
    }
    closeProcCategoryAction();

    onAddAuditLog?.(
      'Hapus Kategori Biaya (Pengadaan)',
      `${activeStaffName || 'Petugas'} menghapus kategori "${target}" dari pilihan dropdown.`
    );
    showBanner('success', `Kategori "${target}" berhasil dihapus dari pilihan dropdown.`);
  };

  const handleConfirmAddNewProcPayment = () => {
    const clean = procPaymentDraft.trim();
    if (!clean) {
      setProcPaymentError('Nama metode pembayaran baru tidak boleh kosong.');
      return;
    }
    const duplicate = paymentMethodOptions.find((m) => m.toLowerCase() === clean.toLowerCase());
    if (duplicate) {
      setProcPaymentMethod(duplicate);
      closeProcPaymentAction();
      return;
    }

    const updatedHidden = (customCategories.PAYMENT_METHODS_HIDDEN || []).filter(
      (h) => h.trim().toLowerCase() !== clean.toLowerCase()
    );
    const updatedCustom = [
      ...(customCategories.PAYMENT_METHODS || []).filter(
        (m) => m.trim().toLowerCase() !== clean.toLowerCase()
      ),
      clean
    ];
    const updatedMap: CustomAccountingCategoriesMap = {
      ...customCategories,
      PAYMENT_METHODS: updatedCustom,
      PAYMENT_METHODS_HIDDEN: updatedHidden
    };
    setCustomCategories(updatedMap);
    saveCustomAccountingCategories(updatedMap);
    setProcPaymentMethod(clean);
    closeProcPaymentAction();
    showBanner('success', `Metode pembayaran "${clean}" berhasil ditambahkan.`);
  };

  const handleConfirmEditProcPayment = () => {
    const oldName = procPaymentMethod.trim();
    const newName = procPaymentDraft.trim();
    if (!newName) {
      setProcPaymentError('Nama metode pembayaran tidak boleh kosong.');
      return;
    }
    if (oldName.toLowerCase() === 'lainnya') {
      setProcPaymentError('Metode bawaan "Lainnya" tidak dapat diubah.');
      return;
    }
    if (newName.toLowerCase() === 'lainnya') {
      setProcPaymentError('Gunakan nama lain selain "Lainnya".');
      return;
    }
    if (newName === oldName) {
      closeProcPaymentAction();
      return;
    }

    const nowIso = new Date().toISOString();
    const basePresetsLower = ACCOUNTING_PAYMENT_METHODS.slice(0, -1).map((m) => m.toLowerCase());
    const oldLow = oldName.toLowerCase();
    const newLow = newName.toLowerCase();

    const prevCustom = customCategories.PAYMENT_METHODS || [];
    const replacedCustom: string[] = [];
    const seenCustom = new Set<string>();
    let insertedNew = false;

    for (const item of prevCustom) {
      const itemClean = item.trim();
      if (!itemClean) continue;
      const low = itemClean.toLowerCase();
      if (low === oldLow) {
        if (!seenCustom.has(newLow)) {
          replacedCustom.push(newName);
          seenCustom.add(newLow);
        }
        insertedNew = true;
      } else if (!seenCustom.has(low)) {
        replacedCustom.push(itemClean);
        seenCustom.add(low);
      }
    }
    if (!insertedNew && !seenCustom.has(newLow) && !basePresetsLower.includes(newLow)) {
      replacedCustom.push(newName);
    }

    const prevHidden = customCategories.PAYMENT_METHODS_HIDDEN || [];
    const nextHiddenSet = new Set<string>();
    const nextHidden: string[] = [];
    prevHidden.forEach((h) => {
      const cleanH = h.trim();
      if (!cleanH) return;
      const lowH = cleanH.toLowerCase();
      if (lowH === newLow || nextHiddenSet.has(lowH)) return;
      nextHiddenSet.add(lowH);
      nextHidden.push(cleanH);
    });
    if (oldLow !== newLow && !nextHiddenSet.has(oldLow)) {
      nextHiddenSet.add(oldLow);
      nextHidden.push(oldName);
    }

    const updatedMap: CustomAccountingCategoriesMap = {
      ...customCategories,
      PAYMENT_METHODS: replacedCustom,
      PAYMENT_METHODS_HIDDEN: nextHidden
    };
    setCustomCategories(updatedMap);
    saveCustomAccountingCategories(updatedMap);

    // Perbarui otomatis data pencatatan sebelumnya yang memakai metode pembayaran lama
    const changedEntries: AccountingEntry[] = [];
    const nextEntries = entries.map((entry) => {
      const matchMain = (entry.paymentMethod || '').trim().toLowerCase() === oldLow;
      const matchCorr =
        entry.entryType === 'PENGAJUAN_PENGADAAN' &&
        (entry.procurementCorrectionData?.paymentMethod || '').trim().toLowerCase() === oldLow;
      if (matchMain || matchCorr) {
        const updatedEntry: AccountingEntry = {
          ...entry,
          paymentMethod: matchMain ? newName : entry.paymentMethod,
          ...(matchCorr && entry.procurementCorrectionData
            ? {
                procurementCorrectionData: {
                  ...entry.procurementCorrectionData,
                  paymentMethod: newName
                }
              }
            : {}),
          updatedAt: nowIso
        };
        changedEntries.push(updatedEntry);
        return updatedEntry;
      }
      return entry;
    });

    if (changedEntries.length > 0) {
      markIdsPendingSync('accounting_entries', changedEntries.map((c) => c.id));
      setEntries(nextEntries);
      saveLocalAccountingEntries(nextEntries);
      if (!isDemoMode()) {
        Promise.allSettled(changedEntries.map((rec) => upsertAccountingEntryToSupabase(rec))).catch(
          () => {}
        );
      }
    }

    setProcPaymentMethod(newName);
    if (formPaymentMethod.trim().toLowerCase() === oldLow) {
      setFormPaymentMethod(newName);
    }
    closeProcPaymentAction();

    onAddAuditLog?.(
      'Edit Metode Pembayaran (Pengadaan)',
      `${activeStaffName || 'Petugas'} mengubah metode pembayaran "${oldName}" menjadi "${newName}" (${changedEntries.length} data sebelumnya ikut diperbarui).`
    );
    showBanner(
      'success',
      changedEntries.length > 0
        ? `Metode pembayaran "${oldName}" diubah menjadi "${newName}". ${changedEntries.length} data sebelumnya ikut diperbarui otomatis.`
        : `Metode pembayaran "${oldName}" berhasil diubah menjadi "${newName}".`
    );
  };

  const handleConfirmDeleteProcPayment = () => {
    const target = procPaymentMethod.trim();
    const targetLow = target.toLowerCase();
    if (!target || targetLow === 'lainnya') {
      closeProcPaymentAction();
      return;
    }

    const nextCustom = (customCategories.PAYMENT_METHODS || []).filter(
      (m) => m.trim().toLowerCase() !== targetLow
    );
    const prevHidden = customCategories.PAYMENT_METHODS_HIDDEN || [];
    const hasHidden = prevHidden.some((h) => h.trim().toLowerCase() === targetLow);
    const nextHidden = hasHidden ? prevHidden : [...prevHidden, target];

    const updatedMap: CustomAccountingCategoriesMap = {
      ...customCategories,
      PAYMENT_METHODS: nextCustom,
      PAYMENT_METHODS_HIDDEN: nextHidden
    };
    setCustomCategories(updatedMap);
    saveCustomAccountingCategories(updatedMap);

    const remainingOptions = paymentMethodOptions.filter(
      (m) => m.trim().toLowerCase() !== targetLow
    );
    const fallbackNext = remainingOptions[0] || 'Lainnya';
    setProcPaymentMethod(fallbackNext);
    if (formPaymentMethod.trim().toLowerCase() === targetLow) {
      setFormPaymentMethod(fallbackNext);
    }
    closeProcPaymentAction();

    onAddAuditLog?.(
      'Hapus Metode Pembayaran (Pengadaan)',
      `${activeStaffName || 'Petugas'} menghapus metode pembayaran "${target}" dari dropdown.`
    );
    showBanner('success', `Metode pembayaran "${target}" berhasil dihapus dari dropdown.`);
  };

  // Modal input manual HANYA untuk Pendapatan Non Modal (Input Biaya Lain-Lain dihapus & diganti Pengajuan Pengadaan)
  const openNonModalInputModal = (existing?: AccountingEntry) => {
    setFormError(null);
    setIsAddingCategory(false);
    setNewCategoryDraft('');
    setNewCategoryError(null);
    const mergedList = nonModalCategoryOptions;
    const defaultPay = paymentMethodOptions[0] || ACCOUNTING_PAYMENT_METHODS[0];

    if (existing) {
      setEditingEntryId(existing.id);
      setFormDate(existing.date);
      const matched = mergedList.find(
        (c) => c.toLowerCase() === String(existing.category || '').trim().toLowerCase()
      );
      if (matched) {
        setFormCategory(matched);
        setFormCustomCategory('');
      } else {
        setFormCategory(mergedList[mergedList.length - 1]);
        setFormCustomCategory(existing.category);
      }
      setFormDescription(existing.description);
      setFormAmount(String(existing.amount));
      const matchedPay = paymentMethodOptions.find(
        (m) => m.toLowerCase() === String(existing.paymentMethod || '').trim().toLowerCase()
      );
      setFormPaymentMethod(matchedPay || existing.paymentMethod || defaultPay);
      setFormReferenceNo(existing.referenceNo || '');
      setFormNotes(existing.notes || '');
    } else {
      setEditingEntryId(null);
      setFormDate(toLocalYMD(new Date()));
      setFormCategory(mergedList[0]);
      setFormCustomCategory('');
      setFormDescription('');
      setFormAmount('');
      setFormPaymentMethod(defaultPay);
      setFormReferenceNo('');
      setFormNotes('');
    }
    setIsFormModalOpen(true);
  };

  const openProcurementModal = (existing?: AccountingEntry, cloneAsNew = false) => {
    setProcError(null);
    closeProcCategoryAction();
    closeProcPaymentAction();
    const mergedList = expenseCategoryOptions;
    const defaultPay = paymentMethodOptions[0] || ACCOUNTING_PAYMENT_METHODS[0];
    if (existing) {
      setEditingProcurementId(cloneAsNew ? null : existing.id);
      setProcDate(cloneAsNew ? toLocalYMD(new Date()) : existing.date);
      const matched = mergedList.find(
        (c) => c.toLowerCase() === String(existing.category || '').trim().toLowerCase()
      );
      if (matched) {
        setProcCategory(matched);
        setProcCustomCategory('');
      } else {
        setProcCategory(mergedList[mergedList.length - 1]);
        setProcCustomCategory(existing.category);
      }
      setProcDescription(existing.description);
      const q = Math.max(1, Number(existing.procurementQty) || 1);
      setProcQty(String(q));
      setProcUnit(existing.procurementUnit || 'Unit');
      setProcUnitPrice(
        existing.procurementUnitPrice !== undefined
          ? String(existing.procurementUnitPrice)
          : String(Math.round(existing.amount / q))
      );
      setProcTotalAmount(String(existing.amount));
      setProcVendor(existing.procurementVendor || '');
      setProcUrgency(existing.procurementUrgency || 'NORMAL');
      const matchedPay = paymentMethodOptions.find(
        (m) => m.toLowerCase() === String(existing.paymentMethod || '').trim().toLowerCase()
      );
      setProcPaymentMethod(matchedPay || existing.paymentMethod || defaultPay);
      setProcNotes(existing.notes || '');
    } else {
      setEditingProcurementId(null);
      setProcDate(toLocalYMD(new Date()));
      setProcCategory(mergedList.includes('ATK & Perlengkapan') ? 'ATK & Perlengkapan' : mergedList[0]);
      setProcCustomCategory('');
      setProcDescription('');
      setProcQty('1');
      setProcUnit('Unit');
      setProcUnitPrice('');
      setProcTotalAmount('');
      setProcVendor('');
      setProcUrgency('NORMAL');
      setProcPaymentMethod(defaultPay);
      setProcNotes('');
    }
    setIsProcurementModalOpen(true);
  };

  const handleProcQtyOrPriceChange = (nextQtyStr: string, nextUnitPriceStr: string) => {
    setProcQty(nextQtyStr);
    setProcUnitPrice(nextUnitPriceStr);
    const q = Math.max(0, Number(nextQtyStr) || 0);
    const up = Math.max(0, Math.round(Number(String(nextUnitPriceStr).replace(/[^0-9.-]/g, '')) || 0));
    if (q > 0 && up > 0) {
      setProcTotalAmount(String(Math.round(q * up)));
    }
  };

  const handleSaveProcurementRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingProc) return;
    setProcError(null);

    const parsedQty = Math.max(1, Math.round(Number(procQty) || 1));
    const parsedUnitPrice = Math.max(0, Math.round(Number(String(procUnitPrice).replace(/[^0-9.-]/g, '')) || 0));
    const parsedTotal = Math.max(
      0,
      Math.round(Number(String(procTotalAmount).replace(/[^0-9.-]/g, '')) || 0) || parsedQty * parsedUnitPrice
    );

    if (!procDate) {
      setProcError('Tanggal pengajuan wajib diisi.');
      return;
    }
    if (!procDescription.trim()) {
      setProcError('Nama barang / kebutuhan pengadaan wajib diisi.');
      return;
    }
    if (parsedTotal <= 0) {
      setProcError('Estimasi biaya pengadaan harus lebih dari Rp 0.');
      return;
    }

    const finalCategory =
      procCategory === 'Lain-Lain' && procCustomCategory.trim()
        ? procCustomCategory.trim()
        : procCategory;
    const nowIso = new Date().toISOString();
    const existingObj = editingProcurementId
      ? entries.find((x) => x.id === editingProcurementId)
      : undefined;
    const newId =
      existingObj?.id ||
      `PGD-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const refNo =
      existingObj?.referenceNo ||
      `REQ-${procDate.replace(/-/g, '')}-${String(allProcurementRequests.length + 1).padStart(2, '0')}`;

    const record: AccountingEntry = {
      id: newId,
      entryType: 'PENGAJUAN_PENGADAAN',
      date: procDate,
      category: finalCategory,
      description: procDescription.trim(),
      amount: parsedTotal,
      paymentMethod: procPaymentMethod,
      referenceNo: refNo,
      notes: procNotes.trim() || undefined,
      petugas: existingObj?.petugas || activeStaffName || 'Petugas',
      branchId: existingObj?.branchId || branchId || 'BR-01',
      createdAt: existingObj?.createdAt || nowIso,
      updatedAt: nowIso,
      procurementStatus: existingObj?.procurementStatus || 'PENDING',
      procurementUrgency: procUrgency,
      procurementQty: parsedQty,
      procurementUnit: procUnit.trim() || 'Unit',
      procurementUnitPrice: parsedUnitPrice > 0 ? parsedUnitPrice : Math.round(parsedTotal / parsedQty),
      procurementVendor: procVendor.trim() || undefined,
      procurementApprovedAmount: existingObj?.procurementApprovedAmount,
      procurementReviewedBy: existingObj?.procurementReviewedBy,
      procurementReviewedAt: existingObj?.procurementReviewedAt,
      procurementReviewNote: existingObj?.procurementReviewNote,
      procurementRealizedExpenseId: existingObj?.procurementRealizedExpenseId
    };

    setIsSavingProc(true);
    try {
      const nextEntries = editingProcurementId
        ? entries.map((x) => (x.id === editingProcurementId ? record : x))
        : [record, ...entries];
      markIdsPendingSync('accounting_entries', [record.id]);
      setEntries(nextEntries);
      saveLocalAccountingEntries(nextEntries);
      setIsProcurementModalOpen(false);
      setBiayaSubView('pengajuan');

      onAddAuditLog?.(
        'Pengajuan Pengadaan (Biaya Lain)',
        `${activeStaffName || 'Petugas'} ${editingProcurementId ? 'memperbarui' : 'mengajukan'} pengadaan "${record.description}" (${parsedQty} ${record.procurementUnit}, estimasi ${formatRp(record.amount)}, prioritas ${procUrgency}) menunggu persetujuan APJ/Owner.`
      );

      upsertAccountingEntryToSupabase(record)
        .then((res) => {
          if (res.needsTableSetup) {
            setNeedsTableSetup(true);
            showBanner(
              'warning',
              'Pengajuan tersimpan lokal. Tabel pencatatan_keuangan belum tersedia di Supabase.'
            );
          } else {
            showBanner(
              'success',
              `Pengajuan pengadaan "${record.description}" (${formatRp(record.amount)}) berhasil dikirim ke antrean persetujuan APJ / Owner.`
            );
          }
        })
        .catch(() => {});
    } finally {
      setIsSavingProc(false);
    }
  };

  const openReviewModal = (req: AccountingEntry, mode: 'APPROVE' | 'REJECT') => {
    if (!isOwnerAdmin) return;
    setReviewingProcurement(req);
    setReviewActionMode(mode);
    setReviewApprovedAmount(String(req.procurementApprovedAmount ?? req.amount));
    setReviewNote('');
    setReviewAutoRecordExpense(true);
    setReviewError(null);
  };

  const handleSubmitProcurementReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwnerAdmin || !reviewingProcurement || isSubmittingReview) return;
    setReviewError(null);

    const now = new Date();
    const nowIso = now.toISOString();
    const reviewedAtLabel = `${toLocalYMD(now)} ${now.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit'
    })} WIB`;

    if (reviewActionMode === 'REJECT') {
      if (!reviewNote.trim()) {
        setReviewError('Harap isi alasan penolakan agar petugas pengaju mengetahui pertimbangannya.');
        return;
      }
      setIsSubmittingReview(true);
      try {
        const updatedReq: AccountingEntry = {
          ...reviewingProcurement,
          updatedAt: nowIso,
          procurementStatus: 'REJECTED',
          procurementReviewedBy: activeStaffName || 'APJ / Owner',
          procurementReviewedAt: reviewedAtLabel,
          procurementReviewNote: reviewNote.trim()
        };
        const nextEntries = entries.map((x) => (x.id === updatedReq.id ? updatedReq : x));
        markIdsPendingSync('accounting_entries', [updatedReq.id]);
        setEntries(nextEntries);
        saveLocalAccountingEntries(nextEntries);
        setReviewingProcurement(null);

        onAddAuditLog?.(
          'Persetujuan Pengadaan (Biaya Lain)',
          `APJ/Owner (${activeStaffName}) MENOLAK pengajuan pengadaan "${updatedReq.description}" (${formatRp(updatedReq.amount)}) dari ${updatedReq.petugas}. Alasan: ${reviewNote.trim()}`
        );

        upsertAccountingEntryToSupabase(updatedReq).catch(() => {});
        showBanner('warning', `Pengajuan "${updatedReq.description}" telah ditolak.`);
      } finally {
        setIsSubmittingReview(false);
      }
      return;
    }

    // APPROVE mode
    const parsedApproved = Math.round(
      Number(String(reviewApprovedAmount).replace(/[^0-9.-]/g, '')) || 0
    );
    if (parsedApproved <= 0) {
      setReviewError('Nominal yang disetujui harus lebih dari Rp 0.');
      return;
    }

    setIsSubmittingReview(true);
    try {
      let realizedExpenseRecord: AccountingEntry | null = null;
      if (reviewAutoRecordExpense && !reviewingProcurement.procurementRealizedExpenseId) {
        const qtyLabel =
          reviewingProcurement.procurementQty && reviewingProcurement.procurementQty > 1
            ? ` (${reviewingProcurement.procurementQty} ${reviewingProcurement.procurementUnit || 'Unit'})`
            : '';
        const noteParts = [
          reviewingProcurement.procurementVendor
            ? `Vendor: ${reviewingProcurement.procurementVendor}`
            : '',
          `Disetujui APJ/Owner: ${activeStaffName || 'APJ / Owner'}`,
          reviewNote.trim() ? `Catatan: ${reviewNote.trim()}` : '',
          reviewingProcurement.notes || ''
        ].filter(Boolean);

        realizedExpenseRecord = {
          id: `BYL-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
          entryType: 'BIAYA_LAIN',
          date: toLocalYMD(now),
          procurementRequestDate: reviewingProcurement.date,
          category: reviewingProcurement.category,
          description: `[Pengadaan] ${reviewingProcurement.description}${qtyLabel}`,
          amount: parsedApproved,
          paymentMethod: reviewingProcurement.paymentMethod || ACCOUNTING_PAYMENT_METHODS[0],
          referenceNo: reviewingProcurement.referenceNo || reviewingProcurement.id,
          notes: noteParts.join(' · ') || undefined,
          petugas: reviewingProcurement.petugas || activeStaffName || 'Apoteker',
          branchId: reviewingProcurement.branchId || branchId || 'BR-01',
          createdAt: nowIso,
          updatedAt: nowIso
        };
      }

      const reviewerName = activeStaffName || 'APJ / Owner';
      const isSelfApproved = doesProcurementRequesterMatch(reviewingProcurement.petugas, reviewerName);
      const updatedAcked = isSelfApproved
        ? Array.from(
            new Set([
              ...(reviewingProcurement.procurementAckedBy || []),
              reviewingProcurement.petugas
            ].filter(Boolean))
          )
        : reviewingProcurement.procurementAckedBy;

      const updatedReq: AccountingEntry = {
        ...reviewingProcurement,
        updatedAt: nowIso,
        procurementStatus: 'APPROVED',
        procurementApprovedAmount: parsedApproved,
        procurementReviewedBy: reviewerName,
        procurementReviewedAt: reviewedAtLabel,
        procurementReviewNote: reviewNote.trim() || undefined,
        procurementRealizedExpenseId:
          realizedExpenseRecord?.id || reviewingProcurement.procurementRealizedExpenseId,
        ...(updatedAcked && updatedAcked.length > 0 ? { procurementAckedBy: updatedAcked } : {})
      };

      const mappedEntries = entries.map((x) => (x.id === updatedReq.id ? updatedReq : x));
      const nextEntries = realizedExpenseRecord
        ? [realizedExpenseRecord, ...mappedEntries]
        : mappedEntries;
      markIdsPendingSync(
        'accounting_entries',
        realizedExpenseRecord ? [updatedReq.id, realizedExpenseRecord.id] : [updatedReq.id]
      );
      setEntries(nextEntries);
      saveLocalAccountingEntries(nextEntries);
      setReviewingProcurement(null);

      onAddAuditLog?.(
        'Persetujuan Pengadaan (Biaya Lain)',
        `APJ/Owner (${activeStaffName}) MENYETUJUI pengajuan pengadaan "${updatedReq.description}" dari ${updatedReq.petugas} sebesar ${formatRp(parsedApproved)}${
          realizedExpenseRecord ? ' dan langsung mencatat ke Biaya Lain-Lain.' : '.'
        }`
      );

      upsertAccountingEntryToSupabase(updatedReq).catch(() => {});
      if (realizedExpenseRecord) {
        upsertAccountingEntryToSupabase(realizedExpenseRecord).catch(() => {});
      }

      showBanner(
        'success',
        realizedExpenseRecord
          ? `Pengajuan "${updatedReq.description}" (${formatRp(parsedApproved)}) disetujui & langsung tercatat di Biaya Lain-Lain.`
          : `Pengajuan "${updatedReq.description}" (${formatRp(parsedApproved)}) berhasil disetujui APJ / Owner.`
      );
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const handleRealizeApprovedProcurement = (req: AccountingEntry) => {
    if (!isOwnerAdmin) return;
    if (req.procurementStatus !== 'APPROVED' || req.procurementRealizedExpenseId) return;

    const now = new Date();
    const nowIso = now.toISOString();
    const approvedAmount = Math.max(
      1,
      Math.round(Number(req.procurementApprovedAmount ?? req.amount) || 0)
    );
    const qtyLabel =
      req.procurementQty && req.procurementQty > 1
        ? ` (${req.procurementQty} ${req.procurementUnit || 'Unit'})`
        : '';
    const noteParts = [
      req.procurementVendor ? `Vendor: ${req.procurementVendor}` : '',
      req.procurementReviewedBy ? `Disetujui APJ/Owner: ${req.procurementReviewedBy}` : '',
      req.procurementReviewNote ? `Catatan: ${req.procurementReviewNote}` : '',
      req.notes || ''
    ].filter(Boolean);

    const realizedExpenseRecord: AccountingEntry = {
      id: `BYL-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      entryType: 'BIAYA_LAIN',
      date: toLocalYMD(now),
      procurementRequestDate: req.date,
      category: req.category,
      description: `[Pengadaan] ${req.description}${qtyLabel}`,
      amount: approvedAmount,
      paymentMethod: req.paymentMethod || ACCOUNTING_PAYMENT_METHODS[0],
      referenceNo: req.referenceNo || req.id,
      notes: noteParts.join(' · ') || undefined,
      petugas: req.petugas || activeStaffName || 'Apoteker',
      branchId: req.branchId || branchId || 'BR-01',
      createdAt: nowIso,
      updatedAt: nowIso
    };

    const updatedReq: AccountingEntry = {
      ...req,
      updatedAt: nowIso,
      procurementRealizedExpenseId: realizedExpenseRecord.id
    };

    const nextEntries = [
      realizedExpenseRecord,
      ...entries.map((x) => (x.id === req.id ? updatedReq : x))
    ];
    markIdsPendingSync('accounting_entries', [updatedReq.id, realizedExpenseRecord.id]);
    setEntries(nextEntries);
    saveLocalAccountingEntries(nextEntries);

    onAddAuditLog?.(
      'Realisasi Pengadaan (Biaya Lain)',
      `APJ/Owner (${activeStaffName}) mencatat realisasi pengajuan "${req.description}" ke Biaya Lain-Lain sebesar ${formatRp(approvedAmount)}.`
    );

    upsertAccountingEntryToSupabase(updatedReq).catch(() => {});
    upsertAccountingEntryToSupabase(realizedExpenseRecord).catch(() => {});
    showBanner(
      'success',
      `Pengajuan "${req.description}" (${formatRp(approvedAmount)}) berhasil dicatat ke Biaya Lain-Lain.`
    );
  };

  // =========================================================================
  // FITUR KOREKSI PASCA-PEMBELIAN (PETUGAS) & VALIDASI KOREKSI (APJ / OWNER)
  // =========================================================================
  const openCorrectionModal = (req: AccountingEntry) => {
    if (req.procurementStatus !== 'APPROVED') return;
    setCorrError(null);
    const pendingDraft =
      req.procurementCorrectionStatus === 'PENDING_VALIDATION' ? req.procurementCorrectionData : undefined;
    const baseCategory = pendingDraft?.category || req.category || expenseCategoryOptions[0];
    const matchedCat = expenseCategoryOptions.find(
      (c) => c.toLowerCase() === String(baseCategory).trim().toLowerCase()
    );
    const basePay =
      pendingDraft?.paymentMethod || req.paymentMethod || paymentMethodOptions[0] || ACCOUNTING_PAYMENT_METHODS[0];
    const matchedPay = paymentMethodOptions.find(
      (m) => m.toLowerCase() === String(basePay).trim().toLowerCase()
    );
    const baseQty = Math.max(1, Number(pendingDraft?.qty ?? req.procurementQty) || 1);
    const baseAmt = Math.max(
      0,
      Math.round(Number(pendingDraft?.amount ?? req.procurementApprovedAmount ?? req.amount) || 0)
    );
    const baseUnitPrice = Math.max(
      0,
      Math.round(
        Number(pendingDraft?.unitPrice ?? req.procurementUnitPrice) ||
          (baseQty > 0 ? baseAmt / baseQty : baseAmt)
      )
    );

    setCorrectingProcurement(req);
    setCorrDescription(pendingDraft?.description || req.description || '');
    setCorrCategory(matchedCat || baseCategory);
    setCorrQty(String(baseQty));
    setCorrUnit(pendingDraft?.unit || req.procurementUnit || 'Unit');
    setCorrUnitPrice(baseUnitPrice > 0 ? String(baseUnitPrice) : '');
    setCorrAmount(baseAmt > 0 ? String(baseAmt) : '');
    setCorrPaymentMethod(matchedPay || basePay);
    setCorrVendor(pendingDraft?.vendor ?? req.procurementVendor ?? '');
    setCorrReferenceNo(pendingDraft?.referenceNo ?? req.referenceNo ?? '');
    setCorrReason(pendingDraft?.reason || '');
  };

  const handleCorrQtyOrPriceChange = (nextQtyStr: string, nextUnitPriceStr: string) => {
    setCorrQty(nextQtyStr);
    setCorrUnitPrice(nextUnitPriceStr);
    const q = Math.max(0, Number(nextQtyStr) || 0);
    const up = Math.max(
      0,
      Math.round(Number(String(nextUnitPriceStr).replace(/[^0-9.-]/g, '')) || 0)
    );
    if (q > 0 && up > 0) {
      setCorrAmount(String(Math.round(q * up)));
    }
  };

  const handleSaveProcurementCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctingProcurement || isSavingCorrection) return;
    setCorrError(null);

    const parsedQty = Math.max(1, Math.round(Number(corrQty) || 1));
    const parsedUnitPrice = Math.max(
      0,
      Math.round(Number(String(corrUnitPrice).replace(/[^0-9.-]/g, '')) || 0)
    );
    const parsedAmount = Math.max(
      0,
      Math.round(Number(String(corrAmount).replace(/[^0-9.-]/g, '')) || 0) ||
        parsedQty * parsedUnitPrice
    );

    if (!corrDescription.trim()) {
      setCorrError('Nama barang / kebutuhan aktual wajib diisi.');
      return;
    }
    if (parsedAmount <= 0) {
      setCorrError('Total nominal aktual pembelian harus lebih dari Rp 0.');
      return;
    }
    if (!corrReason.trim()) {
      setCorrError('Alasan / keterangan penyesuaian koreksi wajib diisi agar APJ dapat memvalidasi.');
      return;
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const requestedAtLabel = `${toLocalYMD(now)} ${now.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit'
    })} WIB`;

    const correctionData: ProcurementCorrectionData = {
      description: corrDescription.trim(),
      category: corrCategory || correctingProcurement.category,
      qty: parsedQty,
      unit: corrUnit.trim() || 'Unit',
      unitPrice: parsedUnitPrice > 0 ? parsedUnitPrice : Math.round(parsedAmount / parsedQty),
      amount: parsedAmount,
      paymentMethod:
        corrPaymentMethod || correctingProcurement.paymentMethod || ACCOUNTING_PAYMENT_METHODS[0],
      ...(corrVendor.trim() ? { vendor: corrVendor.trim() } : {}),
      ...(corrReferenceNo.trim() ? { referenceNo: corrReferenceNo.trim() } : {}),
      reason: corrReason.trim(),
      requestedBy: activeStaffName || 'Petugas',
      requestedAt: requestedAtLabel
    };

    const updatedReq: AccountingEntry = {
      ...correctingProcurement,
      updatedAt: nowIso,
      procurementCorrectionStatus: 'PENDING_VALIDATION',
      procurementCorrectionData: correctionData,
      procurementCorrectionReviewedBy: undefined,
      procurementCorrectionReviewedAt: undefined,
      procurementCorrectionReviewNote: undefined
    };

    setIsSavingCorrection(true);
    try {
      const nextEntries = entries.map((x) => (x.id === updatedReq.id ? updatedReq : x));
      markIdsPendingSync('accounting_entries', [updatedReq.id]);
      setEntries(nextEntries);
      saveLocalAccountingEntries(nextEntries);
      setCorrectingProcurement(null);

      onAddAuditLog?.(
        'Koreksi Pengajuan Pengadaan (Pasca-Pembelian)',
        `${activeStaffName || 'Petugas'} mengajukan koreksi untuk "${updatedReq.description}" menjadi ${parsedQty} ${correctionData.unit} · ${formatRp(parsedAmount)} (Alasan: ${correctionData.reason}) — menunggu validasi APJ/Owner.`
      );

      upsertAccountingEntryToSupabase(updatedReq)
        .then((res) => {
          if (res.needsTableSetup) setNeedsTableSetup(true);
        })
        .catch(() => {});

      showBanner(
        'success',
        `Koreksi pasca-pembelian "${updatedReq.description}" (${formatRp(parsedAmount)}) dikirim ke antrean validasi APJ / Owner.`
      );
    } finally {
      setIsSavingCorrection(false);
    }
  };

  const openCorrectionValidationModal = (req: AccountingEntry, mode: 'APPROVE' | 'REJECT') => {
    if (!isOwnerAdmin || !req.procurementCorrectionData) return;
    setValidatingCorrection(req);
    setCorrReviewMode(mode);
    setCorrReviewFinalAmount(String(req.procurementCorrectionData.amount));
    setCorrReviewNote('');
    setCorrReviewSyncExpense(true);
    setCorrReviewError(null);
  };

  const handleSubmitCorrectionValidation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !isOwnerAdmin ||
      !validatingCorrection ||
      !validatingCorrection.procurementCorrectionData ||
      isSubmittingCorrReview
    ) {
      return;
    }
    setCorrReviewError(null);

    const corr = validatingCorrection.procurementCorrectionData;
    const now = new Date();
    const nowIso = now.toISOString();
    const reviewedAtLabel = `${toLocalYMD(now)} ${now.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit'
    })} WIB`;
    const reviewerName = activeStaffName || 'APJ / Owner';

    if (corrReviewMode === 'REJECT') {
      if (!corrReviewNote.trim()) {
        setCorrReviewError(
          'Harap isi alasan penolakan koreksi agar petugas pengaju mengetahui pertimbangannya.'
        );
        return;
      }
      setIsSubmittingCorrReview(true);
      try {
        const updatedReq: AccountingEntry = {
          ...validatingCorrection,
          updatedAt: nowIso,
          procurementCorrectionStatus: 'REJECTED',
          procurementCorrectionReviewedBy: reviewerName,
          procurementCorrectionReviewedAt: reviewedAtLabel,
          procurementCorrectionReviewNote: corrReviewNote.trim()
        };
        const nextEntries = entries.map((x) => (x.id === updatedReq.id ? updatedReq : x));
        markIdsPendingSync('accounting_entries', [updatedReq.id]);
        setEntries(nextEntries);
        saveLocalAccountingEntries(nextEntries);
        setValidatingCorrection(null);

        onAddAuditLog?.(
          'Validasi Koreksi Pengadaan (Ditolak)',
          `APJ/Owner (${reviewerName}) MENOLAK koreksi pengadaan "${validatingCorrection.description}" (${formatRp(corr.amount)}). Alasan: ${corrReviewNote.trim()}`
        );

        upsertAccountingEntryToSupabase(updatedReq).catch(() => {});
        showBanner(
          'warning',
          `Usulan koreksi untuk "${validatingCorrection.description}" ditolak. Nilai awal tetap dipertahankan.`
        );
      } finally {
        setIsSubmittingCorrReview(false);
      }
      return;
    }

    // APPROVE correction validation
    const finalAmount = Math.round(
      Number(String(corrReviewFinalAmount).replace(/[^0-9.-]/g, '')) || 0
    );
    if (finalAmount <= 0) {
      setCorrReviewError('Nominal final hasil validasi harus lebih dari Rp 0.');
      return;
    }

    setIsSubmittingCorrReview(true);
    try {
      const finalDescription = (corr.description || validatingCorrection.description).trim();
      const finalCategory = (corr.category || validatingCorrection.category).trim();
      const finalQty = Math.max(1, Number(corr.qty) || 1);
      const finalUnit = corr.unit || validatingCorrection.procurementUnit || 'Unit';
      const finalUnitPrice =
        finalAmount === corr.amount && corr.unitPrice > 0
          ? corr.unitPrice
          : Math.round(finalAmount / finalQty);
      const finalVendor = corr.vendor !== undefined ? corr.vendor : validatingCorrection.procurementVendor;
      const finalPaymentMethod =
        corr.paymentMethod || validatingCorrection.paymentMethod || ACCOUNTING_PAYMENT_METHODS[0];
      const finalReferenceNo = corr.referenceNo || validatingCorrection.referenceNo;

      const existingLinkedExpense = validatingCorrection.procurementRealizedExpenseId
        ? entries.find(
            (x) =>
              x.id === validatingCorrection.procurementRealizedExpenseId &&
              x.entryType === 'BIAYA_LAIN'
          )
        : undefined;

      let syncedExpenseRecord: AccountingEntry | null = null;
      let nextRealizedId = validatingCorrection.procurementRealizedExpenseId;

      if (corrReviewSyncExpense) {
        const qtyLabel = finalQty > 1 ? ` (${finalQty} ${finalUnit})` : '';
        const noteParts = [
          finalVendor ? `Vendor: ${finalVendor}` : '',
          validatingCorrection.procurementReviewedBy
            ? `Disetujui APJ/Owner: ${validatingCorrection.procurementReviewedBy}`
            : '',
          `Koreksi divalidasi APJ: ${reviewerName} (${corr.reason})`,
          corrReviewNote.trim() ? `Catatan Validasi: ${corrReviewNote.trim()}` : '',
          validatingCorrection.notes || ''
        ].filter(Boolean);

        if (existingLinkedExpense) {
          syncedExpenseRecord = {
            ...existingLinkedExpense,
            category: finalCategory,
            description: `[Pengadaan] ${finalDescription}${qtyLabel}`,
            amount: finalAmount,
            paymentMethod: finalPaymentMethod,
            referenceNo: finalReferenceNo || existingLinkedExpense.referenceNo || validatingCorrection.id,
            procurementRequestDate:
              existingLinkedExpense.procurementRequestDate || validatingCorrection.date,
            notes: noteParts.join(' · ') || undefined,
            updatedAt: nowIso
          };
          nextRealizedId = existingLinkedExpense.id;
        } else {
          syncedExpenseRecord = {
            id: `BYL-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
            entryType: 'BIAYA_LAIN',
            date: toLocalYMD(now),
            procurementRequestDate: validatingCorrection.date,
            category: finalCategory,
            description: `[Pengadaan] ${finalDescription}${qtyLabel}`,
            amount: finalAmount,
            paymentMethod: finalPaymentMethod,
            referenceNo: finalReferenceNo || validatingCorrection.id,
            notes: noteParts.join(' · ') || undefined,
            petugas: validatingCorrection.petugas || activeStaffName || 'Apoteker',
            branchId: validatingCorrection.branchId || branchId || 'BR-01',
            createdAt: nowIso,
            updatedAt: nowIso
          };
          nextRealizedId = syncedExpenseRecord.id;
        }
      }

      const validatedCorrectionData: ProcurementCorrectionData = {
        ...corr,
        description: finalDescription,
        category: finalCategory,
        qty: finalQty,
        unit: finalUnit,
        unitPrice: finalUnitPrice,
        amount: finalAmount,
        paymentMethod: finalPaymentMethod,
        ...(finalVendor ? { vendor: finalVendor } : {}),
        ...(finalReferenceNo ? { referenceNo: finalReferenceNo } : {})
      };

      const updatedReq: AccountingEntry = {
        ...validatingCorrection,
        updatedAt: nowIso,
        category: finalCategory,
        description: finalDescription,
        paymentMethod: finalPaymentMethod,
        ...(finalReferenceNo ? { referenceNo: finalReferenceNo } : {}),
        procurementQty: finalQty,
        procurementUnit: finalUnit,
        procurementUnitPrice: finalUnitPrice,
        procurementVendor: finalVendor || undefined,
        procurementApprovedAmount: finalAmount,
        procurementRealizedExpenseId: nextRealizedId,
        procurementCorrectionStatus: 'APPROVED',
        procurementCorrectionData: validatedCorrectionData,
        procurementCorrectionReviewedBy: reviewerName,
        procurementCorrectionReviewedAt: reviewedAtLabel,
        procurementCorrectionReviewNote: corrReviewNote.trim() || undefined
      };

      const mappedEntries = entries.map((x) => {
        if (x.id === updatedReq.id) return updatedReq;
        if (existingLinkedExpense && syncedExpenseRecord && x.id === existingLinkedExpense.id) {
          return syncedExpenseRecord;
        }
        return x;
      });
      const nextEntries =
        syncedExpenseRecord && !existingLinkedExpense
          ? [syncedExpenseRecord, ...mappedEntries]
          : mappedEntries;

      markIdsPendingSync(
        'accounting_entries',
        syncedExpenseRecord ? [updatedReq.id, syncedExpenseRecord.id] : [updatedReq.id]
      );
      setEntries(nextEntries);
      saveLocalAccountingEntries(nextEntries);
      setValidatingCorrection(null);

      onAddAuditLog?.(
        'Validasi Koreksi Pengadaan (Disetujui)',
        `APJ/Owner (${reviewerName}) MEMVALIDASI koreksi pengadaan "${finalDescription}" menjadi ${finalQty} ${finalUnit} · ${formatRp(finalAmount)} (Alasan: ${corr.reason})${
          syncedExpenseRecord ? ' & memperbarui catatan Biaya Lain-Lain.' : '.'
        }`
      );

      upsertAccountingEntryToSupabase(updatedReq).catch(() => {});
      if (syncedExpenseRecord) {
        upsertAccountingEntryToSupabase(syncedExpenseRecord).catch(() => {});
      }

      showBanner(
        'success',
        syncedExpenseRecord
          ? `Koreksi "${finalDescription}" (${formatRp(finalAmount)}) divalidasi APJ & Biaya Lain-Lain ikut diperbarui.`
          : `Koreksi "${finalDescription}" (${formatRp(finalAmount)}) berhasil divalidasi APJ / Owner.`
      );
    } finally {
      setIsSubmittingCorrReview(false);
    }
  };

  // Simpan entri manual HANYA untuk Pendapatan Non Modal
  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingForm) return;
    setFormError(null);

    const parsedAmount = Math.round(Number(String(formAmount).replace(/[^0-9.-]/g, '')) || 0);
    if (!formDate) {
      setFormError('Tanggal pencatatan wajib diisi.');
      return;
    }
    if (!formDescription.trim()) {
      setFormError('Uraian / keterangan wajib diisi.');
      return;
    }
    if (parsedAmount <= 0) {
      setFormError('Nominal harus lebih dari Rp 0.');
      return;
    }

    const isOtherCat = formCategory === 'Pendapatan Non Modal Lainnya';
    const finalCategory =
      isOtherCat && formCustomCategory.trim() ? formCustomCategory.trim() : formCategory;

    const nowIso = new Date().toISOString();
    const existingObj = editingEntryId ? entries.find((x) => x.id === editingEntryId) : undefined;
    const record: AccountingEntry = {
      id: existingObj?.id || `PNM-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      entryType: 'PENDAPATAN_NON_MODAL',
      date: formDate,
      category: finalCategory,
      description: formDescription.trim(),
      amount: parsedAmount,
      paymentMethod: formPaymentMethod,
      referenceNo: formReferenceNo.trim() || undefined,
      notes: formNotes.trim() || undefined,
      petugas: existingObj?.petugas || activeStaffName || 'Apoteker',
      branchId: existingObj?.branchId || branchId || 'BR-01',
      createdAt: existingObj?.createdAt || nowIso,
      updatedAt: nowIso
    };

    setIsSavingForm(true);
    try {
      const nextEntries = editingEntryId
        ? entries.map((x) => (x.id === editingEntryId ? record : x))
        : [record, ...entries];
      markIdsPendingSync('accounting_entries', [record.id]);
      setEntries(nextEntries);
      saveLocalAccountingEntries(nextEntries);
      setIsFormModalOpen(false);

      // Background Supabase sync (non-blocking UX)
      upsertAccountingEntryToSupabase(record)
        .then((res) => {
          if (res.needsTableSetup) {
            setNeedsTableSetup(true);
            showBanner(
              'warning',
              'Data tersimpan lokal. Tabel pencatatan_keuangan belum tersedia di Supabase — klik tombol SQL Setup untuk sinkronisasi cloud.'
            );
          } else if (!res.success && !isDemoMode()) {
            showBanner('warning', `Data tersimpan lokal (Sinkronisasi Supabase tertunda: ${res.error || 'offline'}).`);
          } else {
            showBanner(
              'success',
              `Pendapatan Non Modal "${record.description}" (${formatRp(record.amount)}) berhasil disimpan${isDemoMode() ? ' (Mode Demo).' : ' & disinkronkan ke Supabase.'}`
            );
          }
        })
        .catch(() => {});
    } finally {
      setIsSavingForm(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteEntry) return;
    const target = confirmDeleteEntry;
    if (target.entryType === 'BIAYA_LAIN' && !isOwnerAdmin) {
      setConfirmDeleteEntry(null);
      return;
    }
    setConfirmDeleteEntry(null);

    const nextEntries = entries.filter((x) => x.id !== target.id);
    setEntries(nextEntries);
    saveLocalAccountingEntries(nextEntries);

    const res = await deleteAccountingEntryFromSupabase(target.id);
    if (res.needsTableSetup) setNeedsTableSetup(true);
    showBanner(
      'success',
      `${target.entryType === 'PENGAJUAN_PENGADAAN' ? 'Pengajuan pengadaan' : 'Catatan'} "${target.description}" berhasil dihapus.`
    );
  };

  const handleCopySql = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(SUPABASE_ACCOUNTING_ENTRIES_SQL_SCHEMA).catch(() => {});
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 2500);
    }
  };

  const showCustomCategoryInput = formCategory === 'Pendapatan Non Modal Lainnya';

  return (
    <div className="space-y-4">
      {/* Header & Main Tabs */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div>
            <h3 className="font-extrabold text-sm text-slate-900 flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-emerald-600" />
              Pencatatan Keuangan Operasional (Biaya Lain-Lain &amp; Pendapatan Non Modal)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Catat pengeluaran operasional apotek (listrik, makanan, ATK, dll.) serta rekap otomatis &amp; manual pendapatan non-modal — terintegrasi langsung ke Laporan Laba Rugi &amp; Supabase.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onNavigateToLabaRugi && (
              <button
                type="button"
                onClick={onNavigateToLabaRugi}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition flex items-center gap-1.5 cursor-pointer"
              >
                <TrendingUp className="w-3.5 h-3.5" />
                <span>Lihat di Laba Rugi</span>
              </button>
            )}
            {needsTableSetup && (
              <button
                type="button"
                onClick={() => setShowSqlModal(true)}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 transition flex items-center gap-1.5 cursor-pointer"
              >
                <Database className="w-3.5 h-3.5" />
                <span>SQL Setup Supabase</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleManualSyncSupabase}
              disabled={isSyncing}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Menyinkronkan...' : 'Sinkron Supabase'}</span>
            </button>
          </div>
        </div>

        {/* Sub-Tab Selector + Date Filter */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex items-center gap-2">
            {canAccessBiayaLain && (
              <button
                type="button"
                onClick={() => setActiveSubTab('biaya-lain')}
                className={`px-4 py-2 rounded-xl text-xs font-extrabold transition flex items-center gap-2 cursor-pointer ${
                  activeSubTab === 'biaya-lain'
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <TrendingDown className="w-4 h-4" />
                <span>Biaya Lain-Lain</span>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono ${
                    activeSubTab === 'biaya-lain'
                      ? 'bg-rose-700 text-white'
                      : 'bg-white text-slate-600'
                  }`}
                >
                  {periodExpenses.length}
                </span>
                {(pendingProcurementRequests.length > 0 || pendingCorrectionRequests.length > 0) && (
                  <span
                    className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-black bg-amber-400 text-slate-950"
                    title="Pengajuan & koreksi pengadaan menunggu persetujuan/validasi APJ/Owner"
                  >
                    {pendingProcurementRequests.length > 0 && pendingCorrectionRequests.length > 0
                      ? `${pendingProcurementRequests.length} Ajuan · ${pendingCorrectionRequests.length} Koreksi`
                      : pendingProcurementRequests.length > 0
                      ? `${pendingProcurementRequests.length} Ajuan`
                      : `${pendingCorrectionRequests.length} Koreksi`}
                  </span>
                )}
              </button>
            )}
            {canAccessPendapatanNonModal && (
              <button
                type="button"
                onClick={() => setActiveSubTab('pendapatan-non-modal')}
                className={`px-4 py-2 rounded-xl text-xs font-extrabold transition flex items-center gap-2 cursor-pointer ${
                  activeSubTab === 'pendapatan-non-modal'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Sparkles className="w-4 h-4" />
                <span>Pendapatan Non Modal</span>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono ${
                    activeSubTab === 'pendapatan-non-modal'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-white text-slate-600'
                  }`}
                >
                  {periodManualNonModal.length} Manual
                </span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-2 py-1 border border-slate-200 rounded-lg font-mono text-xs font-bold bg-slate-50"
            />
            <span className="text-slate-400 font-bold">s.d.</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-2 py-1 border border-slate-200 rounded-lg font-mono text-xs font-bold bg-slate-50"
            />
            <button
              type="button"
              onClick={() => handleSetDatePreset('today')}
              className="px-2 py-1 rounded-md text-[10px] font-bold bg-slate-100 hover:bg-emerald-100 text-slate-700 cursor-pointer"
            >
              Hari Ini
            </button>
            <button
              type="button"
              onClick={() => handleSetDatePreset('7days')}
              className="px-2 py-1 rounded-md text-[10px] font-bold bg-slate-100 hover:bg-emerald-100 text-slate-700 cursor-pointer"
            >
              7 Hari
            </button>
            <button
              type="button"
              onClick={() => handleSetDatePreset('month')}
              className="px-2 py-1 rounded-md text-[10px] font-bold bg-slate-100 hover:bg-emerald-100 text-slate-700 cursor-pointer"
            >
              Bulan Ini
            </button>
            <button
              type="button"
              onClick={() => handleSetDatePreset('all')}
              className="px-2 py-1 rounded-md text-[10px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 cursor-pointer"
            >
              Semua
            </button>
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : banner.type === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span className="flex items-center gap-2">
            {banner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{banner.message}</span>
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 hover:opacity-70 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: BIAYA LAIN-LAIN & PENGAJUAN PENGADAAN / PEMBELIAN              */}
      {/* ===================================================================== */}
      {activeSubTab === 'biaya-lain' && canAccessBiayaLain && (
        <div className="space-y-4">
          {/* Sub-View Switcher inside Biaya Lain-Lain */}
          <div className="bg-white p-3 rounded-2xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setBiayaSubView('catatan')}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition flex items-center gap-2 cursor-pointer ${
                  biayaSubView === 'catatan'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>Catatan Biaya Lain-Lain</span>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono ${
                    biayaSubView === 'catatan'
                      ? 'bg-white/20 text-white'
                      : 'bg-white text-slate-600'
                  }`}
                >
                  {periodExpenses.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setBiayaSubView('pengajuan')}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition flex items-center gap-2 cursor-pointer ${
                  biayaSubView === 'pengajuan'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : pendingProcurementRequests.length > 0
                    ? 'bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>Pengajuan Pengadaan / Pembelian</span>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-black ${
                    biayaSubView === 'pengajuan'
                      ? 'bg-amber-800 text-amber-100'
                      : pendingProcurementRequests.length > 0 || pendingCorrectionRequests.length > 0
                      ? 'bg-amber-500 text-white'
                      : 'bg-white text-slate-600'
                  }`}
                >
                  {pendingProcurementRequests.length > 0 && pendingCorrectionRequests.length > 0
                    ? `${pendingProcurementRequests.length} Ajuan · ${pendingCorrectionRequests.length} Koreksi`
                    : pendingProcurementRequests.length > 0
                    ? `${pendingProcurementRequests.length} Menunggu`
                    : pendingCorrectionRequests.length > 0
                    ? `${pendingCorrectionRequests.length} Koreksi`
                    : visibleProcurementRequests.length}
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openProcurementModal()}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 active:scale-95 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-xs cursor-pointer transition"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>Pengajuan Pengadaan / Pembelian</span>
              </button>
            </div>
          </div>

          {/* Notification Banner for Staff: Approved Procurement Requests */}
          {unackedApprovedForMe.length > 0 && (
            <div className="p-3.5 rounded-2xl bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 border border-emerald-300 shadow-xs space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <div className="p-2 rounded-xl bg-emerald-600 text-white shrink-0">
                    <CheckCircle2 className="w-4 h-4" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs font-black text-emerald-950">
                      {unackedApprovedForMe.length === 1
                        ? 'Pengajuan Pengadaan / Pembelian Anda Telah Disetujui APJ / Owner'
                        : `${unackedApprovedForMe.length} Pengajuan Pengadaan / Pembelian Anda Telah Disetujui APJ / Owner`}
                    </p>
                    <div className="space-y-1">
                      {unackedApprovedForMe.slice(0, 3).map((item) => (
                        <div
                          key={item.id}
                          className="text-[11px] text-emerald-900 bg-white/75 border border-emerald-200 rounded-lg px-2.5 py-1.5"
                        >
                          <div className="font-bold flex flex-wrap items-center gap-1.5">
                            <span>{item.description}</span>
                            <span className="font-mono text-emerald-700">
                              ({formatRp(item.procurementApprovedAmount ?? item.amount)})
                            </span>
                            <span className="text-[10px] font-mono text-slate-500">
                              • Tgl Ajuan: {item.date}
                            </span>
                          </div>
                          <div className="text-[10px] text-emerald-800 mt-0.5">
                            Disetujui oleh <strong>{item.procurementReviewedBy || 'APJ / Owner'}</strong>
                            {item.procurementReviewedAt ? ` pada ${item.procurementReviewedAt}` : ''}
                            {item.procurementRealizedExpenseId
                              ? ' • Sudah tercatat di Biaya Lain-Lain'
                              : ' • Siap direalisasikan pencatatannya'}
                            {item.procurementReviewNote ? ` — Catatan: "${item.procurementReviewNote}"` : ''}
                          </div>
                        </div>
                      ))}
                      {unackedApprovedForMe.length > 3 && (
                        <p className="text-[10px] font-bold text-emerald-800">
                          +{unackedApprovedForMe.length - 3} pengajuan disetujui lainnya.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {biayaSubView !== 'pengajuan' && (
                    <button
                      type="button"
                      onClick={() => {
                        setBiayaSubView('pengajuan');
                        setProcurementStatusFilter('APPROVED');
                      }}
                      className="px-3 py-1.5 rounded-xl bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 text-xs font-extrabold cursor-pointer transition"
                    >
                      Lihat di Pengajuan
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const idsToDismiss = unackedApprovedForMe.map((item) => item.id);
                      setDismissedProcurementIds((prev) =>
                        Array.from(new Set([...prev, ...idsToDismiss]))
                      );
                      acknowledgeApprovedProcurementsForStaff(unackedApprovedForMe, activeStaffName);
                      setAckRevision((r) => r + 1);
                    }}
                    className="relative z-10 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Tandai Sudah Dibaca</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Pending Procurement Banner when viewing Catatan Biaya Lain-Lain */}
          {biayaSubView === 'catatan' && pendingProcurementRequests.length > 0 && (
            <div className="p-3.5 rounded-2xl bg-gradient-to-r from-amber-50 via-orange-50 to-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start sm:items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-500 text-white shrink-0">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs font-black text-amber-950">
                    {isOwnerAdmin
                      ? `Ada ${pendingProcurementRequests.length} Pengajuan Pengadaan / Pembelian Menunggu Persetujuan Anda`
                      : `Ada ${pendingProcurementRequests.length} Pengajuan Pengadaan / Pembelian Menunggu Persetujuan APJ / Owner`}
                  </p>
                  <p className="text-[11px] text-amber-800">
                    Total estimasi pengajuan menunggu:{' '}
                    <strong className="font-mono">{formatRp(procurementStats.pendingTotal)}</strong>. Pengajuan belum masuk ke Biaya Lain-Lain &amp; Laba Rugi sebelum disetujui dan direalisasikan.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setBiayaSubView('pengajuan');
                  setProcurementStatusFilter('PENDING');
                }}
                className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer transition"
              >
                <span>{isOwnerAdmin ? 'Tinjau & Setujui' : 'Lihat Pengajuan'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Pending Correction Validation Banner when viewing Catatan Biaya Lain-Lain */}
          {biayaSubView === 'catatan' && pendingCorrectionRequests.length > 0 && (
            <div className="p-3.5 rounded-2xl bg-gradient-to-r from-violet-50 via-fuchsia-50 to-violet-50 border border-violet-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start sm:items-center gap-2.5">
                <div className="p-2 rounded-xl bg-violet-600 text-white shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs font-black text-violet-950">
                    {isOwnerAdmin
                      ? `Ada ${pendingCorrectionRequests.length} Koreksi Pasca-Pembelian Menunggu Validasi Anda`
                      : `Ada ${pendingCorrectionRequests.length} Koreksi Pasca-Pembelian Menunggu Validasi APJ / Owner`}
                  </p>
                  <p className="text-[11px] text-violet-800">
                    Petugas telah melakukan penyesuaian harga/jumlah aktual setelah pembelian barang dan menunggu validasi APJ / Owner agar catatan Biaya Lain-Lain diperbarui.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setBiayaSubView('pengajuan');
                  setProcurementStatusFilter('CORRECTION_PENDING');
                }}
                className="px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer transition"
              >
                <span>{isOwnerAdmin ? 'Validasi Koreksi' : 'Lihat Koreksi'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {biayaSubView === 'catatan' ? (
            <>
              {/* KPI Summary Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-white p-4 rounded-2xl border border-rose-200 shadow-xs">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-rose-600 block">
                    Total Biaya Lain-Lain (Beban Apotek)
                  </span>
                  <div className="font-mono font-black text-xl text-rose-700 mt-1">
                    {formatRp(totalPeriodExpenses)}
                  </div>
                  <span className="text-[11px] text-slate-500 mt-1 block">
                    Otomatis masuk sebagai beban pengurang di Laporan Laba Rugi
                  </span>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                    Jumlah Pengeluaran Tercatat
                  </span>
                  <div className="font-mono font-black text-xl text-slate-900 mt-1">
                    {periodExpenses.length} Transaksi
                  </div>
                  <span className="text-[11px] text-slate-500 mt-1 block">
                    Periode {startDate} s.d. {endDate}
                  </span>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                    Kategori Pengeluaran Terbesar
                  </span>
                  <div className="font-extrabold text-sm text-slate-900 mt-1 truncate">
                    {expenseCategoryBreakdown[0]?.category || '-'}
                  </div>
                  <span className="text-[11px] font-mono font-bold text-rose-600 mt-1 block">
                    {expenseCategoryBreakdown[0]
                      ? `${formatRp(expenseCategoryBreakdown[0].total)} (${expenseCategoryBreakdown[0].count}x)`
                      : 'Belum ada pengeluaran'}
                  </span>
                </div>
              </div>

              {/* Action Bar & Table */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                    <div className="relative flex-1 max-w-xs">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={expenseSearch}
                        onChange={(e) => setExpenseSearch(e.target.value)}
                        placeholder="Cari uraian, kategori, no. bukti..."
                        className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-xs font-medium bg-slate-50 focus:bg-white focus:ring-2 focus:ring-rose-500 outline-none"
                      />
                    </div>
                    <select
                      value={expenseCategoryFilter}
                      onChange={(e) => setExpenseCategoryFilter(e.target.value)}
                      className="px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold bg-slate-50 text-slate-700"
                    >
                      <option value="SEMUA">Semua Kategori</option>
                      {Array.from(
                        new Set([
                          ...expenseCategoryOptions,
                          ...periodExpenses.map((e) => e.category)
                        ])
                      ).map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => openProcurementModal()}
                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 active:scale-95 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-xs cursor-pointer transition"
                  >
                    <ShoppingBag className="w-4 h-4" />
                    <span>Pengajuan Pengadaan / Pembelian</span>
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-[10px] uppercase font-black text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-3 w-28">Tanggal</th>
                        <th className="px-4 py-3 w-28">Tgl Pengajuan</th>
                        <th className="px-4 py-3">Kategori</th>
                        <th className="px-4 py-3">Uraian / Keterangan</th>
                        <th className="px-4 py-3">Metode &amp; Bukti</th>
                        <th className="px-4 py-3">Petugas</th>
                        <th className="px-4 py-3 text-right">Nominal</th>
                        <th className="px-4 py-3 text-center w-24">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredExpenses.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                            Belum ada pencatatan biaya lain-lain yang disetujui pada periode ini. Klik tombol{' '}
                            <strong className="text-amber-700">Pengajuan Pengadaan / Pembelian</strong> untuk mengajukan kebutuhan ke APJ / Owner.
                          </td>
                        </tr>
                      ) : (
                        filteredExpenses.map((entry) => {
                          const reqDate = getExpenseRequestDate(entry);
                          return (
                            <tr key={entry.id} className="hover:bg-slate-50/70">
                              <td className="px-4 py-3 font-mono font-bold text-slate-700 whitespace-nowrap">
                                {entry.date}
                              </td>
                              <td className="px-4 py-3 font-mono whitespace-nowrap">
                                {reqDate ? (
                                  <span className="inline-block px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 font-bold text-[11px]">
                                    {reqDate}
                                  </span>
                                ) : (
                                  <span className="text-slate-400 font-semibold">-</span>
                                )}
                              </td>
                              <td className="px-4 py-3">
                                <span className="inline-block px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                                  {entry.category}
                                </span>
                              </td>
                              <td className="px-4 py-3">
                                <div className="font-bold text-slate-900">{entry.description}</div>
                                {entry.notes && (
                                  <div className="text-[11px] text-slate-500 mt-0.5">{entry.notes}</div>
                                )}
                              </td>
                              <td className="px-4 py-3 text-slate-600">
                                <div className="font-semibold">{entry.paymentMethod || 'Kas Apotek (Tunai)'}</div>
                                {entry.referenceNo && (
                                  <div className="text-[10px] font-mono text-slate-400">
                                    Ref: {entry.referenceNo}
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3 text-slate-600 font-medium">{entry.petugas}</td>
                              <td className="px-4 py-3 text-right font-mono font-black text-rose-700 whitespace-nowrap">
                                {formatRp(entry.amount)}
                              </td>
                              <td className="px-4 py-3 text-center">
                                {isOwnerAdmin ? (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteEntry(entry)}
                                    title="Hapus catatan (Khusus APJ / Owner)"
                                    className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                ) : (
                                  <span className="text-[10px] font-semibold text-slate-400">
                                    Terkunci
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                    {filteredExpenses.length > 0 && (
                      <tfoot>
                        <tr className="bg-rose-50/70 border-t-2 border-rose-200 font-black">
                          <td colSpan={6} className="px-4 py-3 text-right uppercase text-[11px] text-rose-900">
                            Total Biaya Lain-Lain Ditampilkan ({filteredExpenses.length} Item):
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-sm text-rose-800 whitespace-nowrap">
                            {formatRp(filteredExpenses.reduce((s, e) => s + e.amount, 0))}
                          </td>
                          <td />
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>
            </>
          ) : (
            /* =============================================================== */
            /* SUB-VIEW: PENGAJUAN PENGADAAN / PEMBELIAN (APPROVAL APJ/OWNER)  */
            /* =============================================================== */
            <div className="space-y-4">
              {/* KPI Strip Pengajuan */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-white p-4 rounded-2xl border border-amber-200 shadow-xs">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 block">
                    Menunggu Persetujuan APJ / Owner
                  </span>
                  <div className="font-mono font-black text-xl text-amber-700 mt-1">
                    {procurementStats.pendingCount} Ajuan
                  </div>
                  <span className="text-[11px] font-mono font-bold text-slate-600 mt-1 block">
                    Estimasi: {formatRp(procurementStats.pendingTotal)}
                  </span>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-emerald-200 shadow-xs">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block">
                    Disetujui APJ / Owner
                  </span>
                  <div className="font-mono font-black text-xl text-emerald-700 mt-1">
                    {procurementStats.approvedCount} Ajuan
                  </div>
                  <span className="text-[11px] font-mono font-bold text-slate-600 mt-1 block">
                    Disetujui: {formatRp(procurementStats.approvedTotal)}
                  </span>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-indigo-200 shadow-xs">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 block">
                    Sudah Tercatat di Biaya Lain
                  </span>
                  <div className="font-mono font-black text-xl text-indigo-700 mt-1">
                    {procurementStats.realizedCount} Terealisasi
                  </div>
                  <span className="text-[11px] font-mono font-bold text-slate-600 mt-1 block">
                    Total: {formatRp(procurementStats.realizedTotal)}
                  </span>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                    Pengajuan Ditolak
                  </span>
                  <div className="font-mono font-black text-xl text-slate-800 mt-1">
                    {procurementStats.rejectedCount} Ajuan
                  </div>
                  <span className="text-[11px] text-slate-500 mt-1 block">
                    Periode {startDate} s.d. {endDate}
                  </span>
                </div>
              </div>

              {/* Info Strip */}
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-700 flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-bold text-slate-900">
                    Alur Pengajuan Pengadaan / Pembelian Operasional (Persetujuan &amp; Validasi Koreksi APJ / Owner)
                  </p>
                  <p className="text-[11px] text-slate-600">
                    Petugas dapat mengajukan kebutuhan pembelian operasional sebelum transaksi, lalu menggunakan tombol <strong>Koreksi</strong> apabila harga, jumlah, atau toko/nota aktual berubah setelah pembelian. Setiap koreksi wajib <strong>divalidasi oleh APJ / Owner</strong> dan otomatis menyelaraskan catatan di <strong>Biaya Lain-Lain</strong> &amp; <strong>Laporan Laba Rugi</strong>.
                  </p>
                </div>
              </div>

              {/* Pending Correction Validation Alert inside Pengajuan View */}
              {pendingCorrectionRequests.length > 0 && (
                <div className="p-3.5 rounded-2xl bg-gradient-to-r from-violet-50 via-fuchsia-50 to-violet-50 border border-violet-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start sm:items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-violet-600 text-white shrink-0">
                      <AlertTriangle className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-black text-violet-950">
                        {isOwnerAdmin
                          ? `${pendingCorrectionRequests.length} Koreksi Pasca-Pembelian Menunggu Validasi Anda`
                          : `${pendingCorrectionRequests.length} Koreksi Pasca-Pembelian Menunggu Validasi APJ / Owner`}
                      </p>
                      <p className="text-[11px] text-violet-800">
                        Klik tombol di sebelah kanan atau tombol <strong>Validasi Koreksi</strong> pada baris tabel untuk meninjau selisih sebelum dan sesudah pembelian.
                      </p>
                    </div>
                  </div>
                  {procurementStatusFilter !== 'CORRECTION_PENDING' && (
                    <button
                      type="button"
                      onClick={() => setProcurementStatusFilter('CORRECTION_PENDING')}
                      className="px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer transition"
                    >
                      <span>Lihat Koreksi Menunggu ({pendingCorrectionRequests.length})</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              {/* Filter & Table Pengajuan */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                    <div className="relative flex-1 max-w-xs">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={procurementSearch}
                        onChange={(e) => setProcurementSearch(e.target.value)}
                        placeholder="Cari kebutuhan, vendor, koreksi, pengaju..."
                        className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-xs font-medium bg-slate-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none"
                      />
                    </div>
                    <div className="inline-flex flex-wrap rounded-xl bg-slate-100 p-0.5 text-[11px] font-bold">
                      {([
                        { id: 'ALL', label: `Semua (${visibleProcurementRequests.length})` },
                        { id: 'PENDING', label: `Menunggu (${procurementStats.pendingCount})` },
                        {
                          id: 'CORRECTION_PENDING',
                          label: `Validasi Koreksi (${procurementStats.pendingCorrectionCount})`
                        },
                        { id: 'APPROVED', label: `Disetujui (${procurementStats.approvedCount})` },
                        { id: 'REJECTED', label: `Ditolak (${procurementStats.rejectedCount})` }
                      ] as const).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setProcurementStatusFilter(opt.id)}
                          className={`px-2.5 py-1.5 rounded-lg transition cursor-pointer ${
                            procurementStatusFilter === opt.id
                              ? opt.id === 'CORRECTION_PENDING'
                                ? 'bg-violet-600 text-white shadow-xs'
                                : 'bg-white text-slate-900 shadow-xs'
                              : opt.id === 'CORRECTION_PENDING' &&
                                  procurementStats.pendingCorrectionCount > 0
                                ? 'text-violet-700 hover:text-violet-900'
                                : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => openProcurementModal()}
                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 active:scale-95 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-xs cursor-pointer transition"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Buat Pengajuan Baru</span>
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-[10px] uppercase font-black text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-3 w-32">Tanggal &amp; Prioritas</th>
                        <th className="px-4 py-3">Barang / Kebutuhan Pengadaan</th>
                        <th className="px-4 py-3">Pengaju &amp; Rencana Bayar</th>
                        <th className="px-4 py-3 text-right">Estimasi / Disetujui</th>
                        <th className="px-4 py-3">Status Persetujuan APJ/Owner</th>
                        <th className="px-4 py-3 text-center w-52">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredProcurementRequests.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                            Belum ada data pengajuan pengadaan / pembelian untuk filter ini. Klik{' '}
                            <strong className="text-amber-700">+ Buat Pengajuan Baru</strong> untuk mengajukan kebutuhan operasional ke APJ / Owner.
                          </td>
                        </tr>
                      ) : (
                        filteredProcurementRequests.map((req) => {
                          const status = req.procurementStatus || 'PENDING';
                          const urgency = req.procurementUrgency || 'NORMAL';
                          const isRealized = Boolean(req.procurementRealizedExpenseId);
                          const canEditPending =
                            status === 'PENDING' &&
                            (isOwnerAdmin ||
                              doesProcurementRequesterMatch(req.petugas, activeStaffName || ''));
                          const corrStatus = req.procurementCorrectionStatus;
                          const corrData = req.procurementCorrectionData;
                          const isPendingCorr =
                            status === 'APPROVED' && corrStatus === 'PENDING_VALIDATION' && Boolean(corrData);
                          const baselineApprovedAmt = req.procurementApprovedAmount ?? req.amount;
                          const corrDiff = corrData ? corrData.amount - baselineApprovedAmt : 0;

                          return (
                            <tr
                              key={req.id}
                              className={
                                isPendingCorr
                                  ? 'bg-violet-50/40 hover:bg-violet-50/70'
                                  : status === 'PENDING'
                                  ? 'bg-amber-50/25 hover:bg-amber-50/50'
                                  : 'hover:bg-slate-50/70'
                              }
                            >
                              <td className="px-4 py-3 align-top whitespace-nowrap">
                                <div className="font-mono font-bold text-slate-800">{req.date}</div>
                                {req.referenceNo && (
                                  <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                                    {req.referenceNo}
                                  </div>
                                )}
                                <span
                                  className={`inline-block mt-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase ${
                                    urgency === 'MENDESAK'
                                      ? 'bg-rose-100 text-rose-800 border border-rose-200'
                                      : urgency === 'PENTING'
                                      ? 'bg-amber-100 text-amber-900 border border-amber-200'
                                      : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {urgency === 'MENDESAK'
                                    ? 'Mendesak'
                                    : urgency === 'PENTING'
                                    ? 'Penting'
                                    : 'Normal'}
                                </span>
                              </td>

                              <td className="px-4 py-3 align-top">
                                <div className="flex flex-wrap items-center gap-1.5 mb-1">
                                  <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-bold">
                                    {req.category}
                                  </span>
                                  {req.procurementVendor && (
                                    <span className="inline-block px-2 py-0.5 rounded-md bg-sky-50 text-sky-800 border border-sky-200 text-[10px] font-bold">
                                      Vendor: {req.procurementVendor}
                                    </span>
                                  )}
                                </div>
                                <div className="font-bold text-slate-900">{req.description}</div>
                                <div className="text-[11px] text-slate-600 font-mono mt-0.5">
                                  Qty: <strong>{req.procurementQty || 1} {req.procurementUnit || 'Unit'}</strong>
                                  {req.procurementUnitPrice !== undefined && req.procurementUnitPrice > 0
                                    ? ` × ${formatRp(req.procurementUnitPrice)}`
                                    : ''}
                                </div>
                                {req.notes && (
                                  <div className="text-[11px] text-slate-500 mt-1">
                                    Keterangan: {req.notes}
                                  </div>
                                )}

                                {/* Post-Purchase Correction Details Card */}
                                {status === 'APPROVED' && corrData && corrStatus === 'PENDING_VALIDATION' && (
                                  <div className="mt-2 p-2.5 rounded-xl bg-violet-50 border border-violet-300 space-y-1">
                                    <div className="flex flex-wrap items-center justify-between gap-1">
                                      <span className="text-[10px] font-black uppercase text-violet-900 flex items-center gap-1">
                                        <AlertTriangle className="w-3 h-3 text-violet-700" />
                                        Usulan Koreksi Pasca-Pembelian
                                      </span>
                                      <span className="text-[10px] text-violet-700 font-mono">
                                        {corrData.requestedBy} · {corrData.requestedAt}
                                      </span>
                                    </div>
                                    {corrData.description &&
                                      corrData.description.toLowerCase() !==
                                        req.description.toLowerCase() && (
                                        <div className="text-[11px] font-bold text-violet-950">
                                          Barang Aktual: {corrData.description}
                                        </div>
                                      )}
                                    <div className="text-[11px] text-violet-900 font-mono">
                                      Aktual: <strong>{corrData.qty} {corrData.unit}</strong> ×{' '}
                                      {formatRp(corrData.unitPrice)} ={' '}
                                      <strong className="text-violet-950">
                                        {formatRp(corrData.amount)}
                                      </strong>
                                      {corrDiff !== 0 && (
                                        <span
                                          className={`ml-1.5 font-extrabold ${
                                            corrDiff > 0 ? 'text-rose-700' : 'text-emerald-700'
                                          }`}
                                        >
                                          ({corrDiff > 0 ? '+' : ''}
                                          {formatRp(corrDiff)})
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[10px] text-violet-800 flex flex-wrap gap-x-3 gap-y-0.5">
                                      {corrData.vendor && <span>Vendor: {corrData.vendor}</span>}
                                      <span>Bayar: {corrData.paymentMethod}</span>
                                      {corrData.referenceNo && <span>Bukti: {corrData.referenceNo}</span>}
                                    </div>
                                    <div className="text-[11px] text-violet-950 bg-white/80 px-2 py-1 rounded-lg border border-violet-200">
                                      Alasan: {corrData.reason}
                                    </div>
                                  </div>
                                )}

                                {status === 'APPROVED' && corrData && corrStatus === 'APPROVED' && (
                                  <div className="mt-2 p-2 rounded-xl bg-emerald-50/70 border border-emerald-200 text-[10px] text-emerald-900 space-y-0.5">
                                    <div className="font-bold">
                                      Koreksi terakhir oleh {corrData.requestedBy} ({corrData.requestedAt}) — Alasan: {corrData.reason}
                                    </div>
                                    {req.procurementCorrectionReviewedBy && (
                                      <div className="text-emerald-700">
                                        Divalidasi APJ: <strong>{req.procurementCorrectionReviewedBy}</strong>
                                        {req.procurementCorrectionReviewedAt
                                          ? ` · ${req.procurementCorrectionReviewedAt}`
                                          : ''}
                                        {req.procurementCorrectionReviewNote
                                          ? ` ("${req.procurementCorrectionReviewNote}")`
                                          : ''}
                                      </div>
                                    )}
                                  </div>
                                )}

                                {status === 'APPROVED' && corrData && corrStatus === 'REJECTED' && (
                                  <div className="mt-2 p-2 rounded-xl bg-rose-50/80 border border-rose-200 text-[10px] text-rose-900 space-y-0.5">
                                    <div className="font-bold">
                                      Usulan koreksi ({corrData.qty} {corrData.unit} · {formatRp(corrData.amount)}) ditolak APJ ({req.procurementCorrectionReviewedBy || 'APJ/Owner'})
                                    </div>
                                    {req.procurementCorrectionReviewNote && (
                                      <div>Alasan APJ: {req.procurementCorrectionReviewNote}</div>
                                    )}
                                  </div>
                                )}
                              </td>

                              <td className="px-4 py-3 align-top text-slate-700">
                                <div className="font-bold">{req.petugas}</div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {req.paymentMethod || 'Kas Apotek (Tunai)'}
                                </div>
                              </td>

                              <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                                <div className="font-mono font-black text-slate-900">
                                  {formatRp(req.amount)}
                                </div>
                                {status === 'APPROVED' &&
                                  req.procurementApprovedAmount !== undefined && (
                                    <div className="text-[11px] font-mono font-extrabold text-emerald-700 mt-0.5">
                                      Disetujui: {formatRp(req.procurementApprovedAmount)}
                                    </div>
                                  )}
                                {isPendingCorr && corrData && (
                                  <div className="mt-1 pt-1 border-t border-violet-200">
                                    <div className="text-[11px] font-mono font-black text-violet-800">
                                      Koreksi: {formatRp(corrData.amount)}
                                    </div>
                                    {corrDiff !== 0 && (
                                      <div
                                        className={`text-[10px] font-mono font-bold ${
                                          corrDiff > 0 ? 'text-rose-600' : 'text-emerald-600'
                                        }`}
                                      >
                                        Selisih {corrDiff > 0 ? '+' : ''}
                                        {formatRp(corrDiff)}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </td>

                              <td className="px-4 py-3 align-top">
                                {status === 'PENDING' ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-extrabold uppercase">
                                    <Clock className="w-3 h-3" />
                                    Menunggu APJ / Owner
                                  </span>
                                ) : status === 'APPROVED' ? (
                                  <div className="space-y-1">
                                    <div className="flex flex-wrap items-center gap-1">
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-extrabold uppercase">
                                        <CheckCircle2 className="w-3 h-3" />
                                        Disetujui
                                      </span>
                                      {isRealized && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-100 text-indigo-800 border border-indigo-200 text-[10px] font-extrabold">
                                          Tercatat di Biaya Lain
                                        </span>
                                      )}
                                      {corrStatus === 'PENDING_VALIDATION' && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-violet-100 text-violet-900 border border-violet-300 text-[10px] font-extrabold uppercase">
                                          <Clock className="w-3 h-3" />
                                          Menunggu Validasi Koreksi
                                        </span>
                                      )}
                                      {corrStatus === 'APPROVED' && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-teal-100 text-teal-800 border border-teal-300 text-[10px] font-extrabold uppercase">
                                          <CheckCircle2 className="w-3 h-3" />
                                          Koreksi Divalidasi
                                        </span>
                                      )}
                                      {corrStatus === 'REJECTED' && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-100 text-rose-800 border border-rose-200 text-[10px] font-extrabold uppercase">
                                          <XCircle className="w-3 h-3" />
                                          Koreksi Ditolak
                                        </span>
                                      )}
                                    </div>
                                    {req.procurementReviewedBy && (
                                      <div className="text-[10px] text-slate-500">
                                        Oleh <strong>{req.procurementReviewedBy}</strong>
                                        {req.procurementReviewedAt ? ` · ${req.procurementReviewedAt}` : ''}
                                      </div>
                                    )}
                                    {req.procurementReviewNote && (
                                      <div className="text-[11px] text-emerald-800 bg-emerald-50 px-2 py-1 rounded-lg border border-emerald-200">
                                        Catatan APJ: {req.procurementReviewNote}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <div className="space-y-1">
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-100 text-rose-800 border border-rose-300 text-[10px] font-extrabold uppercase">
                                      <XCircle className="w-3 h-3" />
                                      Ditolak
                                    </span>
                                    {req.procurementReviewedBy && (
                                      <div className="text-[10px] text-slate-500">
                                        Oleh <strong>{req.procurementReviewedBy}</strong>
                                        {req.procurementReviewedAt ? ` · ${req.procurementReviewedAt}` : ''}
                                      </div>
                                    )}
                                    {req.procurementReviewNote && (
                                      <div className="text-[11px] text-rose-800 bg-rose-50 px-2 py-1 rounded-lg border border-rose-200">
                                        Alasan: {req.procurementReviewNote}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </td>

                              <td className="px-4 py-3 align-top text-center">
                                <div className="flex flex-wrap items-center justify-center gap-1.5">
                                  {status === 'PENDING' && isOwnerAdmin && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => openReviewModal(req, 'APPROVE')}
                                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold flex items-center gap-1 cursor-pointer transition"
                                        title="Tinjau & setujui pengajuan ini"
                                      >
                                        <Check className="w-3.5 h-3.5" />
                                        <span>Setujui</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => openReviewModal(req, 'REJECT')}
                                        className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-extrabold flex items-center gap-1 cursor-pointer transition"
                                        title="Tolak pengajuan ini"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                        <span>Tolak</span>
                                      </button>
                                    </>
                                  )}

                                  {isPendingCorr && isOwnerAdmin && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => openCorrectionValidationModal(req, 'APPROVE')}
                                        className="px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-extrabold flex items-center gap-1 cursor-pointer transition"
                                        title="Tinjau & validasi koreksi pasca-pembelian ini"
                                      >
                                        <ShieldCheck className="w-3.5 h-3.5" />
                                        <span>Validasi Koreksi</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => openCorrectionValidationModal(req, 'REJECT')}
                                        className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-extrabold flex items-center gap-1 cursor-pointer transition"
                                        title="Tolak usulan koreksi ini"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                        <span>Tolak Koreksi</span>
                                      </button>
                                    </>
                                  )}

                                  {status === 'APPROVED' && (
                                    <button
                                      type="button"
                                      onClick={() => openCorrectionModal(req)}
                                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold flex items-center gap-1 cursor-pointer transition border ${
                                        isPendingCorr
                                          ? 'bg-violet-50 hover:bg-violet-100 text-violet-800 border-violet-300'
                                          : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-300'
                                      }`}
                                      title="Ajukan penyesuaian harga, jumlah, atau toko/nota setelah pembelian barang (perlu validasi APJ)"
                                    >
                                      <Edit2 className="w-3.5 h-3.5" />
                                      <span>{isPendingCorr ? 'Edit Koreksi' : 'Koreksi'}</span>
                                    </button>
                                  )}

                                  {status === 'APPROVED' && !isRealized && isOwnerAdmin && (
                                    <button
                                      type="button"
                                      onClick={() => handleRealizeApprovedProcurement(req)}
                                      className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-extrabold flex items-center gap-1 cursor-pointer transition"
                                      title="Catat pengadaan yang sudah disetujui ke Biaya Lain-Lain (Khusus APJ / Owner)"
                                    >
                                      <ClipboardList className="w-3.5 h-3.5" />
                                      <span>Catat ke Biaya Lain</span>
                                    </button>
                                  )}

                                  {status === 'REJECTED' && (
                                    <button
                                      type="button"
                                      onClick={() => openProcurementModal(req, true)}
                                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer transition"
                                      title="Buat pengajuan revisi baru dari data ini"
                                    >
                                      Ajukan Ulang
                                    </button>
                                  )}

                                  {canEditPending && (
                                    <button
                                      type="button"
                                      onClick={() => openProcurementModal(req, false)}
                                      title="Edit pengajuan"
                                      className="p-1.5 text-slate-500 hover:text-sky-600 hover:bg-sky-50 rounded-lg cursor-pointer"
                                    >
                                      <Edit2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}

                                  {(isOwnerAdmin || canEditPending) && (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteEntry(req)}
                                      title="Hapus pengajuan"
                                      className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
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
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: PENDAPATAN NON MODAL                                           */}
      {/* ===================================================================== */}
      {activeSubTab === 'pendapatan-non-modal' && canAccessPendapatanNonModal && (
        <div className="space-y-4">
          {/* Info Note on Auto vs Manual Accounting */}
          <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-950 flex items-start gap-2.5">
            <Info className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-bold">
                Rekap Otomatis POS &amp; Input Manual Pendapatan Non Modal
              </p>
              <p className="text-[11px] text-emerald-900/80">
                <strong>Bagi Hasil Fasilitas Jasa</strong>, <strong>Biaya Fasilitas Jasa</strong>, <strong>Tuslah &amp; Embalase Resep</strong>, dan <strong>Service Charge</strong> direkap otomatis dari transaksi POS aktif (sudah termasuk dalam Pendapatan Operasional sehingga tidak dihitung ganda). Pendapatan lain di luar POS dapat diinput manual dan otomatis terintegrasi ke Laporan Laba Rugi.
              </p>
            </div>
          </div>

          {/* 6 KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
            <div className="bg-white p-3.5 rounded-2xl border border-emerald-200 shadow-xs">
              <span className="text-[10px] font-bold uppercase text-emerald-700 block">
                Bagi Hasil Fasilitas Jasa
              </span>
              <div className="font-mono font-black text-base text-emerald-800 mt-1">
                {formatRp(autoNonModalSummary.totalBagiHasilFasilitas)}
              </div>
              <span className="text-[10px] text-slate-500 mt-0.5 block">
                Otomatis · {autoNonModalSummary.countBagiHasilFasilitas} layanan
              </span>
            </div>
            <div className="bg-white p-3.5 rounded-2xl border border-sky-200 shadow-xs">
              <span className="text-[10px] font-bold uppercase text-sky-700 block">
                Biaya Fasilitas Jasa
              </span>
              <div className="font-mono font-black text-base text-sky-800 mt-1">
                {formatRp(autoNonModalSummary.totalBiayaFasilitas)}
              </div>
              <span className="text-[10px] text-slate-500 mt-0.5 block">
                Otomatis · {autoNonModalSummary.countBiayaFasilitas} layanan
              </span>
            </div>
            <div className="bg-white p-3.5 rounded-2xl border border-teal-200 shadow-xs">
              <span className="text-[10px] font-bold uppercase text-teal-700 block">
                Tuslah &amp; Embalase Resep
              </span>
              <div className="font-mono font-black text-base text-teal-800 mt-1">
                {formatRp(autoNonModalSummary.totalTuslahEmbalase)}
              </div>
              <span className="text-[10px] text-slate-500 mt-0.5 block">
                Tuslah {formatRp(autoNonModalSummary.totalTuslah)} · Embalase {formatRp(autoNonModalSummary.totalEmbalase)}
              </span>
            </div>
            <div className="bg-white p-3.5 rounded-2xl border border-indigo-200 shadow-xs">
              <span className="text-[10px] font-bold uppercase text-indigo-700 block">
                Service Charge POS
              </span>
              <div className="font-mono font-black text-base text-indigo-800 mt-1">
                {formatRp(autoNonModalSummary.totalServiceCharge)}
              </div>
              <span className="text-[10px] text-slate-500 mt-0.5 block">
                Otomatis · {autoNonModalSummary.countServiceCharge} transaksi
              </span>
            </div>
            <div className="bg-white p-3.5 rounded-2xl border border-amber-200 shadow-xs">
              <span className="text-[10px] font-bold uppercase text-amber-800 block">
                Input Manual (Di Luar POS)
              </span>
              <div className="font-mono font-black text-base text-amber-800 mt-1">
                {formatRp(totalManualNonModal)}
              </div>
              <span className="text-[10px] text-slate-500 mt-0.5 block">
                Manual · {periodManualNonModal.length} catatan
              </span>
            </div>
            <div className="bg-emerald-600 p-3.5 rounded-2xl border border-emerald-700 shadow-xs text-white">
              <span className="text-[10px] font-bold uppercase text-emerald-100 block">
                Total Pendapatan Non Modal
              </span>
              <div className="font-mono font-black text-base mt-1">
                {formatRp(autoNonModalSummary.totalAutoNonModal + totalManualNonModal)}
              </div>
              <span className="text-[10px] text-emerald-100 mt-0.5 block">
                Otomatis + Manual ({combinedNonModalRows.length} baris)
              </span>
            </div>
          </div>

          {/* Filter Bar & Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                <div className="relative flex-1 max-w-xs">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={nonModalSearch}
                    onChange={(e) => setNonModalSearch(e.target.value)}
                    placeholder="Cari uraian, kategori, no. transaksi..."
                    className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-xs font-medium bg-slate-50 focus:bg-white focus:ring-2 focus:ring-emerald-500 outline-none"
                  />
                </div>
                <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-[11px] font-bold">
                  {([
                    { id: 'ALL', label: 'Semua' },
                    { id: 'AUTO', label: 'Otomatis Sistem' },
                    { id: 'MANUAL', label: 'Input Manual' }
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setNonModalSourceFilter(opt.id)}
                      className={`px-2.5 py-1.5 rounded-lg transition cursor-pointer ${
                        nonModalSourceFilter === opt.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => openNonModalInputModal()}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-xs cursor-pointer transition"
              >
                <Plus className="w-4 h-4" />
                <span>Input Pendapatan Non Modal</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase font-black text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 w-28">Tanggal</th>
                    <th className="px-4 py-3">Sumber / Kategori</th>
                    <th className="px-4 py-3">Uraian &amp; Rincian</th>
                    <th className="px-4 py-3">Referensi / No. Trx</th>
                    <th className="px-4 py-3 text-right">Nominal</th>
                    <th className="px-4 py-3 text-center w-24">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {combinedNonModalRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                        Belum ada pendapatan non-modal (otomatis maupun manual) pada periode ini.
                      </td>
                    </tr>
                  ) : (
                    combinedNonModalRows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono font-bold text-slate-700 whitespace-nowrap">
                          {row.date}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold ${row.sourceTone}`}
                          >
                            {row.sourceBadge}
                          </span>
                          <div className="text-[11px] text-slate-600 font-semibold mt-0.5">
                            {row.category}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-900">{row.description}</div>
                          {row.detailNote && (
                            <div className="text-[11px] text-slate-500 mt-0.5">{row.detailNote}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                          {row.ref}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-black text-emerald-700 whitespace-nowrap">
                          {formatRp(row.amount)}
                        </td>
                        <td className="px-4 py-3 text-center">
                          {row.kind === 'MANUAL' ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openNonModalInputModal(row.entry)}
                                title="Edit catatan manual"
                                className="p-1.5 text-slate-500 hover:text-sky-600 hover:bg-sky-50 rounded-lg cursor-pointer"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteEntry(row.entry)}
                                title="Hapus catatan manual"
                                className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-[10px] font-semibold text-slate-400">Otomatis</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {combinedNonModalRows.length > 0 && (
                  <tfoot>
                    <tr className="bg-emerald-50/70 border-t-2 border-emerald-200 font-black">
                      <td colSpan={4} className="px-4 py-3 text-right uppercase text-[11px] text-emerald-900">
                        Total Ditampilkan ({combinedNonModalRows.length} Baris):
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-sm text-emerald-800 whitespace-nowrap">
                        {formatRp(combinedNonModalRows.reduce((s, r) => s + r.amount, 0))}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* INPUT / EDIT MODAL (KHUSUS PENDAPATAN NON MODAL MANUAL)               */}
      {/* ===================================================================== */}
      {isFormModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b flex items-center justify-between bg-emerald-50 border-emerald-200">
              <div className="flex items-center gap-2">
                <Wallet className="w-4 h-4 text-emerald-600" />
                <h4 className="font-black text-sm text-slate-900">
                  {editingEntryId ? 'Edit' : 'Input'} Pendapatan Non Modal Manual
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setIsFormModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-white/80 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEntry} className="p-5 space-y-3.5 text-xs">
              {formError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-bold">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal *</label>
                  <input
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-mono font-bold bg-white"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Kategori *</label>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={formCategory}
                      onChange={(e) => setFormCategory(e.target.value)}
                      className="flex-1 min-w-0 p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                    >
                      {nonModalCategoryOptions.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddingCategory((prev) => !prev);
                        setNewCategoryDraft('');
                        setNewCategoryError(null);
                      }}
                      title="Tambah kategori Pendapatan Non Modal baru"
                      aria-label="Tambah kategori baru"
                      className={`shrink-0 h-[38px] w-[38px] rounded-xl border font-black flex items-center justify-center transition cursor-pointer ${
                        isAddingCategory
                          ? 'bg-slate-200 border-slate-300 text-slate-700'
                          : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-700'
                      }`}
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {isAddingCategory && (
                <div className="p-3 rounded-2xl border space-y-2 bg-emerald-50/70 border-emerald-200">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold text-slate-800">
                      Tambah Kategori Baru (Pendapatan Non Modal)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddingCategory(false);
                        setNewCategoryDraft('');
                        setNewCategoryError(null);
                      }}
                      className="text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newCategoryDraft}
                      onChange={(e) => {
                        setNewCategoryDraft(e.target.value);
                        if (newCategoryError) setNewCategoryError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleConfirmAddNewCategory();
                        }
                      }}
                      placeholder="Contoh: Jasa Fotokopi, Parkir, Sewa Rak..."
                      autoFocus
                      className="flex-1 p-2 border border-slate-300 rounded-xl font-bold text-xs bg-white outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={handleConfirmAddNewCategory}
                      className="px-3 py-2 rounded-xl text-xs font-extrabold text-white transition cursor-pointer shrink-0 bg-emerald-600 hover:bg-emerald-700"
                    >
                      Simpan
                    </button>
                  </div>
                  {newCategoryError && (
                    <p className="text-[11px] font-bold text-rose-600">{newCategoryError}</p>
                  )}
                </div>
              )}

              {showCustomCategoryInput && (
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Nama Kategori Khusus (Opsional)
                  </label>
                  <input
                    type="text"
                    value={formCustomCategory}
                    onChange={(e) => setFormCustomCategory(e.target.value)}
                    placeholder="Contoh: Parkir, Sewa Etalase..."
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-medium bg-white"
                  />
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Uraian / Keterangan *
                </label>
                <input
                  type="text"
                  required
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="Contoh: Cashback target pembelian PBF / Sewa display produk"
                  className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Nominal (Rp) *</label>
                  <input
                    type="number"
                    required
                    min={1}
                    step={1}
                    value={formAmount}
                    onChange={(e) => setFormAmount(e.target.value)}
                    placeholder="0"
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-mono font-black text-sm bg-white"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Metode Penerimaan</label>
                  <select
                    value={formPaymentMethod}
                    onChange={(e) => setFormPaymentMethod(e.target.value)}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                  >
                    {paymentMethodOptions.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">No. Nota / Bukti (Opsional)</label>
                  <input
                    type="text"
                    value={formReferenceNo}
                    onChange={(e) => setFormReferenceNo(e.target.value)}
                    placeholder="Cth: NOTA-001"
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Catatan Tambahan</label>
                  <input
                    type="text"
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    placeholder="Opsional..."
                    className="w-full p-2.5 border border-slate-200 rounded-xl bg-white"
                  />
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsFormModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingForm}
                  className="px-5 py-2 rounded-xl text-white font-extrabold cursor-pointer disabled:opacity-50 bg-emerald-600 hover:bg-emerald-700"
                >
                  {isSavingForm ? 'Menyimpan...' : editingEntryId ? 'Simpan Perubahan' : 'Simpan Catatan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL PENGAJUAN PENGADAAN / PEMBELIAN (BIAYA LAIN-LAIN)               */}
      {/* ===================================================================== */}
      {isProcurementModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-xl overflow-hidden my-auto">
            <div className="px-5 py-4 bg-amber-50 border-b border-amber-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-amber-700" />
                <h4 className="font-black text-sm text-slate-900">
                  {editingProcurementId
                    ? 'Edit Pengajuan Pengadaan / Pembelian'
                    : 'Form Pengajuan Pengadaan / Pembelian'}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setIsProcurementModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-white/80 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProcurementRequest} className="p-5 space-y-3.5 text-xs">
              {procError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-bold">
                  {procError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal Pengajuan *</label>
                  <input
                    type="date"
                    required
                    value={procDate}
                    onChange={(e) => setProcDate(e.target.value)}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-mono font-bold bg-white"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tingkat Prioritas *</label>
                  <select
                    value={procUrgency}
                    onChange={(e) => setProcUrgency(e.target.value as ProcurementUrgency)}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                  >
                    <option value="NORMAL">Normal</option>
                    <option value="PENTING">Penting</option>
                    <option value="MENDESAK">Mendesak (Urgent)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Kategori Biaya *</label>
                  <div className="flex items-center gap-1">
                    <select
                      value={procCategory}
                      onChange={(e) => {
                        setProcCategory(e.target.value);
                        if (procCategoryAction === 'edit' || procCategoryAction === 'delete') {
                          closeProcCategoryAction();
                        }
                      }}
                      className="flex-1 min-w-0 p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                    >
                      {expenseCategoryOptions.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        closeProcPaymentAction();
                        if (procCategoryAction === 'add') {
                          closeProcCategoryAction();
                        } else {
                          setProcCategoryAction('add');
                          setProcCategoryDraft('');
                          setProcCategoryError(null);
                        }
                      }}
                      title="Tambah kategori Biaya Lain-Lain baru"
                      aria-label="Tambah kategori baru"
                      className={`shrink-0 h-[38px] w-[32px] rounded-xl border font-black flex items-center justify-center transition cursor-pointer ${
                        procCategoryAction === 'add'
                          ? 'bg-slate-200 border-slate-300 text-slate-700'
                          : 'bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-700'
                      }`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={procCategory.trim().toLowerCase() === 'lain-lain'}
                      onClick={() => {
                        closeProcPaymentAction();
                        if (procCategoryAction === 'edit') {
                          closeProcCategoryAction();
                        } else {
                          setProcCategoryAction('edit');
                          setProcCategoryDraft(procCategory);
                          setProcCategoryError(null);
                        }
                      }}
                      title={
                        procCategory.trim().toLowerCase() === 'lain-lain'
                          ? 'Kategori bawaan Lain-Lain tidak dapat diedit'
                          : `Edit nama kategori "${procCategory}" (otomatis ubah data sebelumnya)`
                      }
                      aria-label="Edit kategori terpilih"
                      className={`shrink-0 h-[38px] w-[32px] rounded-xl border font-black flex items-center justify-center transition ${
                        procCategory.trim().toLowerCase() === 'lain-lain'
                          ? 'bg-slate-100 border-slate-200 text-slate-300 cursor-not-allowed'
                          : procCategoryAction === 'edit'
                          ? 'bg-sky-600 border-sky-700 text-white cursor-pointer'
                          : 'bg-sky-50 hover:bg-sky-100 border-sky-200 text-sky-700 cursor-pointer'
                      }`}
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={procCategory.trim().toLowerCase() === 'lain-lain'}
                      onClick={() => {
                        closeProcPaymentAction();
                        if (procCategoryAction === 'delete') {
                          closeProcCategoryAction();
                        } else {
                          setProcCategoryAction('delete');
                          setProcCategoryDraft('');
                          setProcCategoryError(null);
                        }
                      }}
                      title={
                        procCategory.trim().toLowerCase() === 'lain-lain'
                          ? 'Kategori bawaan Lain-Lain tidak dapat dihapus'
                          : `Hapus kategori "${procCategory}" dari daftar`
                      }
                      aria-label="Hapus kategori terpilih"
                      className={`shrink-0 h-[38px] w-[32px] rounded-xl border font-black flex items-center justify-center transition ${
                        procCategory.trim().toLowerCase() === 'lain-lain'
                          ? 'bg-slate-100 border-slate-200 text-slate-300 cursor-not-allowed'
                          : procCategoryAction === 'delete'
                          ? 'bg-rose-600 border-rose-700 text-white cursor-pointer'
                          : 'bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-700 cursor-pointer'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Rencana Metode Pembayaran
                  </label>
                  <div className="flex items-center gap-1">
                    <select
                      value={procPaymentMethod}
                      onChange={(e) => {
                        setProcPaymentMethod(e.target.value);
                        if (procPaymentAction === 'edit' || procPaymentAction === 'delete') {
                          closeProcPaymentAction();
                        }
                      }}
                      className="flex-1 min-w-0 p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                    >
                      {paymentMethodOptions.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        closeProcCategoryAction();
                        if (procPaymentAction === 'add') {
                          closeProcPaymentAction();
                        } else {
                          setProcPaymentAction('add');
                          setProcPaymentDraft('');
                          setProcPaymentError(null);
                        }
                      }}
                      title="Tambah metode pembayaran baru"
                      aria-label="Tambah metode pembayaran baru"
                      className={`shrink-0 h-[38px] w-[32px] rounded-xl border font-black flex items-center justify-center transition cursor-pointer ${
                        procPaymentAction === 'add'
                          ? 'bg-slate-200 border-slate-300 text-slate-700'
                          : 'bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-700'
                      }`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={procPaymentMethod.trim().toLowerCase() === 'lainnya'}
                      onClick={() => {
                        closeProcCategoryAction();
                        if (procPaymentAction === 'edit') {
                          closeProcPaymentAction();
                        } else {
                          setProcPaymentAction('edit');
                          setProcPaymentDraft(procPaymentMethod);
                          setProcPaymentError(null);
                        }
                      }}
                      title={
                        procPaymentMethod.trim().toLowerCase() === 'lainnya'
                          ? 'Metode bawaan Lainnya tidak dapat diedit'
                          : `Edit metode pembayaran "${procPaymentMethod}"`
                      }
                      aria-label="Edit metode pembayaran terpilih"
                      className={`shrink-0 h-[38px] w-[32px] rounded-xl border font-black flex items-center justify-center transition ${
                        procPaymentMethod.trim().toLowerCase() === 'lainnya'
                          ? 'bg-slate-100 border-slate-200 text-slate-300 cursor-not-allowed'
                          : procPaymentAction === 'edit'
                          ? 'bg-sky-600 border-sky-700 text-white cursor-pointer'
                          : 'bg-sky-50 hover:bg-sky-100 border-sky-200 text-sky-700 cursor-pointer'
                      }`}
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={procPaymentMethod.trim().toLowerCase() === 'lainnya'}
                      onClick={() => {
                        closeProcCategoryAction();
                        if (procPaymentAction === 'delete') {
                          closeProcPaymentAction();
                        } else {
                          setProcPaymentAction('delete');
                          setProcPaymentDraft('');
                          setProcPaymentError(null);
                        }
                      }}
                      title={
                        procPaymentMethod.trim().toLowerCase() === 'lainnya'
                          ? 'Metode bawaan Lainnya tidak dapat dihapus'
                          : `Hapus metode pembayaran "${procPaymentMethod}"`
                      }
                      aria-label="Hapus metode pembayaran terpilih"
                      className={`shrink-0 h-[38px] w-[32px] rounded-xl border font-black flex items-center justify-center transition ${
                        procPaymentMethod.trim().toLowerCase() === 'lainnya'
                          ? 'bg-slate-100 border-slate-200 text-slate-300 cursor-not-allowed'
                          : procPaymentAction === 'delete'
                          ? 'bg-rose-600 border-rose-700 text-white cursor-pointer'
                          : 'bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-700 cursor-pointer'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {isSalesCashDrawerPaymentMethod(procPaymentMethod) && (
                    <div className="mt-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-800 leading-snug">
                      Terintegrasi Tutup Kasir: Setelah disetujui APJ / Owner, nominal pengadaan ini otomatis mengurangi <strong>Kas Seharusnya di Laci</strong> pada Tutup Kasir.
                    </div>
                  )}
                </div>
              </div>

              {procCategoryAction === 'add' && (
                <div className="p-3 rounded-2xl border space-y-2 bg-amber-50/70 border-amber-200">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold text-slate-800">
                      Tambah Kategori Biaya Baru
                    </span>
                    <button
                      type="button"
                      onClick={closeProcCategoryAction}
                      className="text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={procCategoryDraft}
                      onChange={(e) => {
                        setProcCategoryDraft(e.target.value);
                        if (procCategoryError) setProcCategoryError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleConfirmAddNewProcCategory();
                        }
                      }}
                      placeholder="Contoh: Parkir, Gas & Galon, BPJS, Promosi..."
                      autoFocus
                      className="flex-1 p-2 border border-slate-300 rounded-xl font-bold text-xs bg-white outline-none focus:ring-2 focus:ring-amber-500"
                    />
                    <button
                      type="button"
                      onClick={handleConfirmAddNewProcCategory}
                      className="px-3 py-2 rounded-xl text-xs font-extrabold text-white transition cursor-pointer shrink-0 bg-amber-600 hover:bg-amber-700"
                    >
                      Simpan
                    </button>
                  </div>
                  {procCategoryError && (
                    <p className="text-[11px] font-bold text-rose-600">{procCategoryError}</p>
                  )}
                </div>
              )}

              {procCategoryAction === 'edit' && (
                <div className="p-3 rounded-2xl border space-y-2 bg-sky-50/70 border-sky-200">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold text-slate-800">
                      Edit Kategori: <span className="text-sky-700">{procCategory}</span>
                    </span>
                    <button
                      type="button"
                      onClick={closeProcCategoryAction}
                      className="text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-[11px] text-sky-900 leading-snug">
                    Mengubah nama kategori akan otomatis memperbarui kategori pada seluruh data Biaya Lain-Lain &amp; Pengajuan sebelumnya.
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={procCategoryDraft}
                      onChange={(e) => {
                        setProcCategoryDraft(e.target.value);
                        if (procCategoryError) setProcCategoryError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleConfirmEditProcCategory();
                        }
                      }}
                      placeholder="Masukkan nama kategori baru..."
                      autoFocus
                      className="flex-1 p-2 border border-sky-300 rounded-xl font-bold text-xs bg-white outline-none focus:ring-2 focus:ring-sky-500"
                    />
                    <button
                      type="button"
                      onClick={handleConfirmEditProcCategory}
                      className="px-3 py-2 rounded-xl text-xs font-extrabold text-white transition cursor-pointer shrink-0 bg-sky-600 hover:bg-sky-700"
                    >
                      Simpan Perubahan
                    </button>
                  </div>
                  {procCategoryError && (
                    <p className="text-[11px] font-bold text-rose-600">{procCategoryError}</p>
                  )}
                </div>
              )}

              {procCategoryAction === 'delete' && (
                <div className="p-3 rounded-2xl border space-y-2 bg-rose-50/80 border-rose-200">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold text-rose-900">
                      Hapus Kategori &ldquo;{procCategory}&rdquo;?
                    </span>
                    <button
                      type="button"
                      onClick={closeProcCategoryAction}
                      className="text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-[11px] text-rose-800 leading-snug">
                    Kategori akan dihapus dari dropdown pilihan. Catatan riwayat keuangan yang sudah ada sebelumnya tetap tersimpan aman.
                  </p>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={closeProcCategoryAction}
                      className="px-3 py-1.5 rounded-xl text-xs font-bold bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmDeleteProcCategory}
                      className="px-3 py-1.5 rounded-xl text-xs font-extrabold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
                    >
                      Ya, Hapus Kategori
                    </button>
                  </div>
                </div>
              )}

              {procPaymentAction === 'add' && (
                <div className="p-3 rounded-2xl border space-y-2 bg-amber-50/70 border-amber-200">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold text-slate-800">
                      Tambah Metode Pembayaran Baru
                    </span>
                    <button
                      type="button"
                      onClick={closeProcPaymentAction}
                      className="text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={procPaymentDraft}
                      onChange={(e) => {
                        setProcPaymentDraft(e.target.value);
                        if (procPaymentError) setProcPaymentError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleConfirmAddNewProcPayment();
                        }
                      }}
                      placeholder="Contoh: Transfer BCA, Kas Kecil, Tempo 14 Hari..."
                      autoFocus
                      className="flex-1 p-2 border border-slate-300 rounded-xl font-bold text-xs bg-white outline-none focus:ring-2 focus:ring-amber-500"
                    />
                    <button
                      type="button"
                      onClick={handleConfirmAddNewProcPayment}
                      className="px-3 py-2 rounded-xl text-xs font-extrabold text-white transition cursor-pointer shrink-0 bg-amber-600 hover:bg-amber-700"
                    >
                      Simpan
                    </button>
                  </div>
                  {procPaymentError && (
                    <p className="text-[11px] font-bold text-rose-600">{procPaymentError}</p>
                  )}
                </div>
              )}

              {procPaymentAction === 'edit' && (
                <div className="p-3 rounded-2xl border space-y-2 bg-sky-50/70 border-sky-200">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold text-slate-800">
                      Edit Metode Pembayaran: <span className="text-sky-700">{procPaymentMethod}</span>
                    </span>
                    <button
                      type="button"
                      onClick={closeProcPaymentAction}
                      className="text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-[11px] text-sky-900 leading-snug">
                    Mengubah nama metode pembayaran juga otomatis memperbarui data pengajuan &amp; pencatatan sebelumnya yang memakai metode ini.
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={procPaymentDraft}
                      onChange={(e) => {
                        setProcPaymentDraft(e.target.value);
                        if (procPaymentError) setProcPaymentError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleConfirmEditProcPayment();
                        }
                      }}
                      placeholder="Masukkan nama metode pembayaran baru..."
                      autoFocus
                      className="flex-1 p-2 border border-sky-300 rounded-xl font-bold text-xs bg-white outline-none focus:ring-2 focus:ring-sky-500"
                    />
                    <button
                      type="button"
                      onClick={handleConfirmEditProcPayment}
                      className="px-3 py-2 rounded-xl text-xs font-extrabold text-white transition cursor-pointer shrink-0 bg-sky-600 hover:bg-sky-700"
                    >
                      Simpan Perubahan
                    </button>
                  </div>
                  {procPaymentError && (
                    <p className="text-[11px] font-bold text-rose-600">{procPaymentError}</p>
                  )}
                </div>
              )}

              {procPaymentAction === 'delete' && (
                <div className="p-3 rounded-2xl border space-y-2 bg-rose-50/80 border-rose-200">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold text-rose-900">
                      Hapus Metode Pembayaran &ldquo;{procPaymentMethod}&rdquo;?
                    </span>
                    <button
                      type="button"
                      onClick={closeProcPaymentAction}
                      className="text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-[11px] text-rose-800 leading-snug">
                    Metode pembayaran akan dihapus dari daftar dropdown. Data pengajuan sebelumnya tetap tersimpan aman.
                  </p>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={closeProcPaymentAction}
                      className="px-3 py-1.5 rounded-xl text-xs font-bold bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmDeleteProcPayment}
                      className="px-3 py-1.5 rounded-xl text-xs font-extrabold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
                    >
                      Ya, Hapus Metode
                    </button>
                  </div>
                </div>
              )}

              {procCategory === 'Lain-Lain' && (
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Nama Kategori Khusus (Opsional)
                  </label>
                  <input
                    type="text"
                    value={procCustomCategory}
                    onChange={(e) => setProcCustomCategory(e.target.value)}
                    placeholder="Contoh: Pengadaan Aset / Peralatan Apotek..."
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-medium bg-white"
                  />
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Nama Barang / Kebutuhan Pengadaan *
                </label>
                <input
                  type="text"
                  required
                  value={procDescription}
                  onChange={(e) => setProcDescription(e.target.value)}
                  placeholder="Contoh: Kertas Thermal Struk 80mm / Printer Barcode / Rak Obat Baru"
                  className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Jumlah *</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={procQty}
                    onChange={(e) => handleProcQtyOrPriceChange(e.target.value, procUnitPrice)}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-mono font-bold bg-white"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Satuan</label>
                  <input
                    type="text"
                    value={procUnit}
                    onChange={(e) => setProcUnit(e.target.value)}
                    placeholder="Unit / Box / Rim"
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">
                    Estimasi Harga Satuan (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={procUnitPrice}
                    onChange={(e) => handleProcQtyOrPriceChange(procQty, e.target.value)}
                    placeholder="Opsional (otomatis hitung total)"
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-mono font-bold bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Total Estimasi Biaya (Rp) *
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={procTotalAmount}
                    onChange={(e) => setProcTotalAmount(e.target.value)}
                    placeholder="0"
                    className="w-full p-2.5 border border-amber-300 rounded-xl font-mono font-black text-sm bg-amber-50/40 focus:bg-white outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Toko / Vendor / Supplier (Opsional)
                  </label>
                  <input
                    type="text"
                    value={procVendor}
                    onChange={(e) => setProcVendor(e.target.value)}
                    placeholder="Contoh: Toko ATK Makmur / Tokopedia"
                    className="w-full p-2.5 border border-slate-200 rounded-xl bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Alasan / Keterangan Kebutuhan
                </label>
                <textarea
                  rows={2}
                  value={procNotes}
                  onChange={(e) => setProcNotes(e.target.value)}
                  placeholder="Jelaskan urgensi atau detail spesifikasi barang yang dibutuhkan..."
                  className="w-full p-2.5 border border-slate-200 rounded-xl bg-white"
                />
              </div>

              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                Pengajuan akan masuk ke antrean persetujuan <strong>APJ / Owner</strong> dan belum tercatat sebagai beban pada Laporan Laba Rugi sebelum disetujui &amp; direalisasikan.
              </div>

              <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsProcurementModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingProc}
                  className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-extrabold cursor-pointer disabled:opacity-50"
                >
                  {isSavingProc
                    ? 'Mengirim...'
                    : editingProcurementId
                    ? 'Simpan Perubahan Pengajuan'
                    : 'Kirim Pengajuan ke APJ / Owner'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL PERSETUJUAN / PENOLAKAN PENGAJUAN (KHUSUS APJ / OWNER)          */}
      {/* ===================================================================== */}
      {isOwnerAdmin && reviewingProcurement && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden my-auto">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <h4 className="font-black text-sm">
                  Persetujuan Pengadaan / Pembelian (APJ / Owner)
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setReviewingProcurement(null)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitProcurementReview} className="p-5 space-y-4 text-xs">
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-bold text-slate-500">
                    {reviewingProcurement.referenceNo || reviewingProcurement.id} · {reviewingProcurement.date}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-200 text-slate-700 text-[10px] font-bold">
                    {reviewingProcurement.category}
                  </span>
                </div>
                <div className="font-black text-sm text-slate-900">
                  {reviewingProcurement.description}
                </div>
                <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                  <span>
                    Pengaju: <strong>{reviewingProcurement.petugas}</strong>
                  </span>
                  <span>
                    Jumlah:{' '}
                    <strong className="font-mono">
                      {reviewingProcurement.procurementQty || 1} {reviewingProcurement.procurementUnit || 'Unit'}
                    </strong>
                  </span>
                  <span>
                    Estimasi:{' '}
                    <strong className="font-mono text-slate-900">
                      {formatRp(reviewingProcurement.amount)}
                    </strong>
                  </span>
                </div>
                {reviewingProcurement.procurementVendor && (
                  <div className="text-[11px] text-sky-800 font-semibold">
                    Vendor/Toko: {reviewingProcurement.procurementVendor}
                  </div>
                )}
                {reviewingProcurement.notes && (
                  <div className="text-[11px] text-slate-600 pt-1 border-t border-slate-200">
                    Keterangan: {reviewingProcurement.notes}
                  </div>
                )}
              </div>

              {/* Decision Toggle */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setReviewActionMode('APPROVE');
                    setReviewError(null);
                  }}
                  className={`py-2.5 rounded-xl font-extrabold flex items-center justify-center gap-1.5 border cursor-pointer transition ${
                    reviewActionMode === 'APPROVE'
                      ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-emerald-50'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Setujui Pengajuan</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReviewActionMode('REJECT');
                    setReviewError(null);
                  }}
                  className={`py-2.5 rounded-xl font-extrabold flex items-center justify-center gap-1.5 border cursor-pointer transition ${
                    reviewActionMode === 'REJECT'
                      ? 'bg-rose-600 text-white border-rose-700 shadow-xs'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-rose-50'
                  }`}
                >
                  <XCircle className="w-4 h-4" />
                  <span>Tolak Pengajuan</span>
                </button>
              </div>

              {reviewError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-bold">
                  {reviewError}
                </div>
              )}

              {reviewActionMode === 'APPROVE' ? (
                <div className="space-y-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Nominal Disetujui (Rp) *
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={reviewApprovedAmount}
                      onChange={(e) => setReviewApprovedAmount(e.target.value)}
                      className="w-full p-2.5 border border-emerald-300 rounded-xl font-mono font-black text-sm bg-emerald-50/40 focus:bg-white outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Catatan Persetujuan APJ / Owner (Opsional)
                    </label>
                    <input
                      type="text"
                      value={reviewNote}
                      onChange={(e) => setReviewNote(e.target.value)}
                      placeholder="Contoh: Silakan beli maksimal sesuai nominal disetujui & lampirkan nota"
                      className="w-full p-2.5 border border-slate-200 rounded-xl bg-white"
                    />
                  </div>
                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-indigo-50/70 border border-indigo-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={reviewAutoRecordExpense}
                      onChange={(e) => setReviewAutoRecordExpense(e.target.checked)}
                      className="mt-0.5 rounded border-indigo-400 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span className="text-[11px] text-indigo-950 leading-relaxed">
                      <strong>Langsung catat ke Biaya Lain-Lain sekarang</strong> (otomatis masuk beban Laporan Laba Rugi hari ini). Kosongkan jika barang baru akan dibeli nanti dan dicatat saat nota tersedia.
                    </span>
                  </label>
                </div>
              ) : (
                <div>
                  <label className="block font-bold text-rose-800 mb-1">
                    Alasan Penolakan APJ / Owner *
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder="Contoh: Stok perlengkapan masih mencukupi bulan ini / mohon cari pembanding harga..."
                    className="w-full p-2.5 border border-rose-300 rounded-xl bg-white outline-none focus:ring-2 focus:ring-rose-500"
                  />
                </div>
              )}

              <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setReviewingProcurement(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingReview}
                  className={`px-5 py-2 rounded-xl text-white font-extrabold cursor-pointer disabled:opacity-50 ${
                    reviewActionMode === 'APPROVE'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {isSubmittingReview
                    ? 'Memproses...'
                    : reviewActionMode === 'APPROVE'
                    ? 'Konfirmasi Setujui'
                    : 'Konfirmasi Tolak'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL KOREKSI PASCA-PEMBELIAN (PETUGAS)                               */}
      {/* ===================================================================== */}
      {correctingProcurement && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-xl overflow-hidden my-auto">
            <div className="px-5 py-4 bg-violet-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Edit2 className="w-4 h-4 text-violet-300" />
                <h4 className="font-black text-sm">
                  Koreksi Pasca-Pembelian Pengadaan Operasional
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setCorrectingProcurement(null)}
                className="p-1.5 rounded-lg text-violet-200 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProcurementCorrection} className="p-5 space-y-3.5 text-xs">
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-bold text-slate-500 uppercase">
                  <span>Data Disetujui Sebelumnya ({correctingProcurement.referenceNo || correctingProcurement.id})</span>
                  <span>Tgl Ajuan: {correctingProcurement.date}</span>
                </div>
                <div className="font-extrabold text-slate-900">{correctingProcurement.description}</div>
                <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
                  <span>
                    Qty:{' '}
                    <strong className="font-mono">
                      {correctingProcurement.procurementQty || 1}{' '}
                      {correctingProcurement.procurementUnit || 'Unit'}
                    </strong>
                  </span>
                  <span>
                    Nominal Disetujui:{' '}
                    <strong className="font-mono text-emerald-700">
                      {formatRp(
                        correctingProcurement.procurementApprovedAmount ??
                          correctingProcurement.amount
                      )}
                    </strong>
                  </span>
                  {correctingProcurement.procurementVendor && (
                    <span>Vendor: {correctingProcurement.procurementVendor}</span>
                  )}
                </div>
              </div>

              {corrError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-bold">
                  {corrError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Nama Barang / Kebutuhan Aktual *
                  </label>
                  <input
                    type="text"
                    required
                    value={corrDescription}
                    onChange={(e) => setCorrDescription(e.target.value)}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Kategori Biaya *</label>
                  <select
                    value={corrCategory}
                    onChange={(e) => setCorrCategory(e.target.value)}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                  >
                    {expenseCategoryOptions.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Jumlah Aktual *</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={corrQty}
                    onChange={(e) => handleCorrQtyOrPriceChange(e.target.value, corrUnitPrice)}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-mono font-bold bg-white"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Satuan</label>
                  <input
                    type="text"
                    value={corrUnit}
                    onChange={(e) => setCorrUnit(e.target.value)}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">
                    Harga Satuan Aktual (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={corrUnitPrice}
                    onChange={(e) => handleCorrQtyOrPriceChange(corrQty, e.target.value)}
                    placeholder="Otomatis hitung total"
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-mono font-bold bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Total Nominal Aktual (Rp) *
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={corrAmount}
                    onChange={(e) => setCorrAmount(e.target.value)}
                    className="w-full p-2.5 border border-violet-300 rounded-xl font-mono font-black text-sm bg-violet-50/40 focus:bg-white outline-none focus:ring-2 focus:ring-violet-500"
                  />
                  {(() => {
                    const nextNum = Math.round(Number(corrAmount) || 0);
                    const baseNum =
                      correctingProcurement.procurementApprovedAmount ??
                      correctingProcurement.amount;
                    const diff = nextNum - baseNum;
                    if (!nextNum || diff === 0) return null;
                    return (
                      <p
                        className={`text-[10px] font-mono font-extrabold mt-1 ${
                          diff > 0 ? 'text-rose-600' : 'text-emerald-600'
                        }`}
                      >
                        Selisih dari disetujui awal: {diff > 0 ? '+' : ''}
                        {formatRp(diff)}
                      </p>
                    );
                  })()}
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Metode Pembayaran Aktual
                  </label>
                  <select
                    value={corrPaymentMethod}
                    onChange={(e) => setCorrPaymentMethod(e.target.value)}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                  >
                    {paymentMethodOptions.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Toko / Vendor Aktual
                  </label>
                  <input
                    type="text"
                    value={corrVendor}
                    onChange={(e) => setCorrVendor(e.target.value)}
                    placeholder="Contoh: Toko ATK Jaya / Marketplace"
                    className="w-full p-2.5 border border-slate-200 rounded-xl bg-white"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    No. Nota / Bukti Pembelian
                  </label>
                  <input
                    type="text"
                    value={corrReferenceNo}
                    onChange={(e) => setCorrReferenceNo(e.target.value)}
                    placeholder="Contoh: INV-2026-089"
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-mono bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Alasan / Penjelasan Koreksi *
                </label>
                <textarea
                  rows={2}
                  required
                  value={corrReason}
                  onChange={(e) => setCorrReason(e.target.value)}
                  placeholder="Contoh: Harga di toko berbeda dengan estimasi awal / jumlah unit disesuaikan / tambahan ongkir"
                  className="w-full p-2.5 border border-slate-200 rounded-xl bg-white outline-none focus:ring-2 focus:ring-violet-500"
                />
              </div>

              <div className="p-2.5 rounded-xl bg-violet-50 border border-violet-200 text-[11px] text-violet-900">
                Perubahan koreksi tidak langsung mengubah pencatatan keuangan sebelum <strong>divalidasi oleh APJ / Owner</strong>.
              </div>

              <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCorrectingProcurement(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingCorrection}
                  className="px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-extrabold cursor-pointer disabled:opacity-50"
                >
                  {isSavingCorrection ? 'Mengirim...' : 'Kirim Koreksi ke APJ / Owner'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL VALIDASI / PENOLAKAN KOREKSI (KHUSUS APJ / OWNER)               */}
      {/* ===================================================================== */}
      {isOwnerAdmin && validatingCorrection && validatingCorrection.procurementCorrectionData && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-xl overflow-hidden my-auto">
            <div className="px-5 py-4 bg-violet-950 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <h4 className="font-black text-sm">
                  Validasi Koreksi Pasca-Pembelian (APJ / Owner)
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setValidatingCorrection(null)}
                className="p-1.5 rounded-lg text-violet-200 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitCorrectionValidation} className="p-5 space-y-4 text-xs">
              {(() => {
                const corr = validatingCorrection.procurementCorrectionData!;
                const beforeAmt =
                  validatingCorrection.procurementApprovedAmount ?? validatingCorrection.amount;
                const diffAmt = corr.amount - beforeAmt;
                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-1">
                      <span className="text-[10px] font-black uppercase text-slate-500 block">
                        Sebelum (Disetujui Awal)
                      </span>
                      <div className="font-bold text-slate-900">
                        {validatingCorrection.description}
                      </div>
                      <div className="text-[11px] text-slate-600 font-mono">
                        {validatingCorrection.procurementQty || 1}{' '}
                        {validatingCorrection.procurementUnit || 'Unit'} ·{' '}
                        <strong className="text-slate-900">{formatRp(beforeAmt)}</strong>
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {validatingCorrection.category} ·{' '}
                        {validatingCorrection.paymentMethod || 'Kas Apotek (Tunai)'}
                      </div>
                      {validatingCorrection.procurementVendor && (
                        <div className="text-[10px] text-slate-500">
                          Vendor: {validatingCorrection.procurementVendor}
                        </div>
                      )}
                    </div>

                    <div className="p-3 rounded-2xl bg-violet-50 border border-violet-300 space-y-1">
                      <span className="text-[10px] font-black uppercase text-violet-800 block">
                        Sesudah (Usulan Koreksi Petugas)
                      </span>
                      <div className="font-bold text-violet-950">
                        {corr.description || validatingCorrection.description}
                      </div>
                      <div className="text-[11px] text-violet-900 font-mono">
                        {corr.qty} {corr.unit} ·{' '}
                        <strong className="text-violet-950">{formatRp(corr.amount)}</strong>
                        {diffAmt !== 0 && (
                          <span
                            className={`ml-1.5 font-extrabold ${
                              diffAmt > 0 ? 'text-rose-700' : 'text-emerald-700'
                            }`}
                          >
                            ({diffAmt > 0 ? '+' : ''}
                            {formatRp(diffAmt)})
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-violet-800">
                        {corr.category || validatingCorrection.category} · {corr.paymentMethod}
                      </div>
                      <div className="text-[10px] text-violet-700">
                        {corr.vendor ? `Vendor: ${corr.vendor} · ` : ''}
                        {corr.referenceNo ? `Bukti: ${corr.referenceNo}` : ''}
                      </div>
                    </div>

                    <div className="sm:col-span-2 p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-[11px] text-amber-950">
                      <strong>Alasan Koreksi ({corr.requestedBy} · {corr.requestedAt}):</strong>{' '}
                      {corr.reason}
                    </div>
                  </div>
                );
              })()}

              {/* Decision Toggle */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCorrReviewMode('APPROVE');
                    setCorrReviewError(null);
                  }}
                  className={`py-2.5 rounded-xl font-extrabold flex items-center justify-center gap-1.5 border cursor-pointer transition ${
                    corrReviewMode === 'APPROVE'
                      ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-emerald-50'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Validasi &amp; Setujui Koreksi</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCorrReviewMode('REJECT');
                    setCorrReviewError(null);
                  }}
                  className={`py-2.5 rounded-xl font-extrabold flex items-center justify-center gap-1.5 border cursor-pointer transition ${
                    corrReviewMode === 'REJECT'
                      ? 'bg-rose-600 text-white border-rose-700 shadow-xs'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-rose-50'
                  }`}
                >
                  <XCircle className="w-4 h-4" />
                  <span>Tolak Koreksi</span>
                </button>
              </div>

              {corrReviewError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-bold">
                  {corrReviewError}
                </div>
              )}

              {corrReviewMode === 'APPROVE' ? (
                <div className="space-y-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Nominal Final Divalidasi APJ (Rp) *
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={corrReviewFinalAmount}
                      onChange={(e) => setCorrReviewFinalAmount(e.target.value)}
                      className="w-full p-2.5 border border-emerald-300 rounded-xl font-mono font-black text-sm bg-emerald-50/40 focus:bg-white outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Catatan Validasi APJ / Owner (Opsional)
                    </label>
                    <input
                      type="text"
                      value={corrReviewNote}
                      onChange={(e) => setCorrReviewNote(e.target.value)}
                      placeholder="Contoh: Sesuai nota fisik pembelian"
                      className="w-full p-2.5 border border-slate-200 rounded-xl bg-white"
                    />
                  </div>
                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-indigo-50/70 border border-indigo-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={corrReviewSyncExpense}
                      onChange={(e) => setCorrReviewSyncExpense(e.target.checked)}
                      className="mt-0.5 rounded border-indigo-400 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span className="text-[11px] text-indigo-950 leading-relaxed">
                      {validatingCorrection.procurementRealizedExpenseId &&
                      entries.some(
                        (x) =>
                          x.id === validatingCorrection.procurementRealizedExpenseId &&
                          x.entryType === 'BIAYA_LAIN'
                      ) ? (
                        <>
                          <strong>Otomatis perbarui catatan terkait di Biaya Lain-Lain</strong> agar nominal pengeluaran dan Laporan Laba Rugi langsung mengikuti hasil koreksi tervalidasi.
                        </>
                      ) : (
                        <>
                          <strong>Catat ke Biaya Lain-Lain sekarang</strong> menggunakan detail hasil koreksi yang sudah divalidasi ini.
                        </>
                      )}
                    </span>
                  </label>
                </div>
              ) : (
                <div>
                  <label className="block font-bold text-rose-800 mb-1">
                    Alasan Penolakan Koreksi APJ / Owner *
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={corrReviewNote}
                    onChange={(e) => setCorrReviewNote(e.target.value)}
                    placeholder="Contoh: Nota bukti belum dilampirkan / selisih harga belum disetujui..."
                    className="w-full p-2.5 border border-rose-300 rounded-xl bg-white outline-none focus:ring-2 focus:ring-rose-500"
                  />
                </div>
              )}

              <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setValidatingCorrection(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingCorrReview}
                  className={`px-5 py-2 rounded-xl text-white font-extrabold cursor-pointer disabled:opacity-50 ${
                    corrReviewMode === 'APPROVE'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {isSubmittingCorrReview
                    ? 'Memproses...'
                    : corrReviewMode === 'APPROVE'
                    ? 'Konfirmasi Validasi Koreksi'
                    : 'Konfirmasi Tolak Koreksi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteEntry && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-sm p-5 space-y-4">
            <h4 className="font-black text-sm text-slate-900">
              {confirmDeleteEntry.entryType === 'PENGAJUAN_PENGADAAN'
                ? 'Hapus Pengajuan Pengadaan?'
                : 'Hapus Catatan Keuangan?'}
            </h4>
            <p className="text-xs text-slate-600">
              {confirmDeleteEntry.entryType === 'PENGAJUAN_PENGADAAN' ? (
                <>
                  Pengajuan <strong>{confirmDeleteEntry.description}</strong> ({formatRp(confirmDeleteEntry.amount)}) akan dihapus dari daftar pengadaan lokal dan Supabase.
                </>
              ) : (
                <>
                  Catatan <strong>{confirmDeleteEntry.description}</strong> ({formatRp(confirmDeleteEntry.amount)}) akan dihapus dari daftar lokal dan Supabase serta tidak lagi dihitung pada Laporan Laba Rugi.
                </>
              )}
            </p>
            <div className="flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setConfirmDeleteEntry(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold cursor-pointer"
              >
                Ya, Hapus
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SQL Setup Modal for Supabase */}
      {showSqlModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-2xl overflow-hidden">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-emerald-400" />
                <h4 className="font-black text-sm">SQL Setup Tabel Supabase: pencatatan_keuangan</h4>
              </div>
              <button
                type="button"
                onClick={() => setShowSqlModal(false)}
                className="p-1 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-600">
                Jalankan skrip SQL berikut sekali saja pada <strong>SQL Editor</strong> di Dashboard Supabase Anda agar pencatatan Biaya Lain-Lain &amp; Pendapatan Non Modal tersinkronisasi penuh antar perangkat:
              </p>
              <pre className="p-3 bg-slate-950 text-emerald-300 rounded-xl text-[11px] font-mono overflow-x-auto max-h-72">
                {SUPABASE_ACCOUNTING_ENTRIES_SQL_SCHEMA}
              </pre>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={handleCopySql}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedSql ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedSql ? 'SQL Tersalin!' : 'Salin Skrip SQL'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSqlModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
