import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Edit2,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
  AlertCircle,
  Info
} from 'lucide-react';
import { AccountingEntry, AccountingEntryType, StaffFeeLedgerEntry, Transaction } from '../types';
import {
  ACCOUNTING_ENTRIES_STORAGE_KEY,
  ACCOUNTING_ENTRIES_UPDATED_EVENT,
  ACCOUNTING_PAYMENT_METHODS,
  CustomAccountingCategoriesMap,
  EXPENSE_CATEGORIES,
  SUPABASE_ACCOUNTING_ENTRIES_SQL_SCHEMA,
  computeAutoNonModalRevenues,
  deleteAccountingEntryFromSupabase,
  getMergedAccountingCategories,
  loadCustomAccountingCategories,
  loadLocalAccountingEntries,
  saveCustomAccountingCategories,
  saveLocalAccountingEntries,
  syncAllAccountingEntriesWithSupabase,
  upsertAccountingEntryToSupabase
} from '../utils/accountingEntryService';
import { getScopedStorageKey, isDemoMode } from '../utils/demoSandbox';
import { loadLocalFeeLedger, reconcileFeeLedgerWithTransactions } from '../utils/serviceFeeHelper';

interface AccountingRecordingViewProps {
  transactions: Transaction[];
  feeLedger?: StaffFeeLedgerEntry[];
  activeStaffName: string;
  branchId: string;
  canAccessBiayaLain?: boolean;
  canAccessPendapatanNonModal?: boolean;
  onNavigateToLabaRugi?: () => void;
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
  activeStaffName,
  branchId,
  canAccessBiayaLain = true,
  canAccessPendapatanNonModal = true,
  onNavigateToLabaRugi
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'biaya-lain' | 'pendapatan-non-modal'>(() =>
    canAccessBiayaLain ? 'biaya-lain' : 'pendapatan-non-modal'
  );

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

  // Default range: current month
  const [startDate, setStartDate] = useState<string>(() => {
    const now = new Date();
    return toLocalYMD(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [endDate, setEndDate] = useState<string>(() => toLocalYMD(new Date()));

  const [entries, setEntries] = useState<AccountingEntry[]>(() => loadLocalAccountingEntries());
  const [isSyncing, setIsSyncing] = useState(false);
  const [needsTableSetup, setNeedsTableSetup] = useState(false);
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

  // Input / Edit Modal
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [formEntryType, setFormEntryType] = useState<AccountingEntryType>('BIAYA_LAIN');
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [formDate, setFormDate] = useState(() => toLocalYMD(new Date()));
  const [formCategory, setFormCategory] = useState<string>(EXPENSE_CATEGORIES[0]);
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

  // Delete confirmation modal
  const [confirmDeleteEntry, setConfirmDeleteEntry] = useState<AccountingEntry | null>(null);

  // Background non-blocking sync on mount (skipped in Demo Mode)
  useEffect(() => {
    const handleExternalUpdate = () => setEntries(loadLocalAccountingEntries());
    const handleStorageSync = (e: StorageEvent) => {
      if (e.key === getScopedStorageKey(ACCOUNTING_ENTRIES_STORAGE_KEY)) {
        setEntries(loadLocalAccountingEntries());
      }
    };
    window.addEventListener(ACCOUNTING_ENTRIES_UPDATED_EVENT, handleExternalUpdate);
    window.addEventListener('storage', handleStorageSync);

    if (!isDemoMode()) {
      let cancelled = false;
      syncAllAccountingEntriesWithSupabase(false)
        .then((res) => {
          if (cancelled) return;
          setEntries(res.entries);
          if (res.needsTableSetup) setNeedsTableSetup(true);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
        window.removeEventListener(ACCOUNTING_ENTRIES_UPDATED_EVENT, handleExternalUpdate);
        window.removeEventListener('storage', handleStorageSync);
      };
    }

    return () => {
      window.removeEventListener(ACCOUNTING_ENTRIES_UPDATED_EVENT, handleExternalUpdate);
      window.removeEventListener('storage', handleStorageSync);
    };
  }, []);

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
      return (
        e.description.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q) ||
        (e.referenceNo || '').toLowerCase().includes(q) ||
        (e.notes || '').toLowerCase().includes(q) ||
        e.petugas.toLowerCase().includes(q)
      );
    });
  }, [periodExpenses, expenseCategoryFilter, expenseSearch]);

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
            : 'Otomatis · Service Charge';
        const tone =
          r.sourceType === 'BAGI_HASIL_FASILITAS'
            ? 'bg-emerald-100 text-emerald-800'
            : r.sourceType === 'BIAYA_FASILITAS'
            ? 'bg-sky-100 text-sky-800'
            : 'bg-indigo-100 text-indigo-800';
        const detailNote =
          r.grossServiceAmount !== undefined && r.staffFeeAmount !== undefined && r.staffFeeAmount > 0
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

  const handleConfirmAddNewCategory = () => {
    const clean = newCategoryDraft.trim();
    if (!clean) {
      setNewCategoryError('Nama kategori baru tidak boleh kosong.');
      return;
    }
    const existingList =
      formEntryType === 'BIAYA_LAIN' ? expenseCategoryOptions : nonModalCategoryOptions;
    const duplicate = existingList.find((c) => c.toLowerCase() === clean.toLowerCase());
    if (duplicate) {
      setFormCategory(duplicate);
      setNewCategoryDraft('');
      setNewCategoryError(null);
      setIsAddingCategory(false);
      return;
    }

    const updatedMap: CustomAccountingCategoriesMap = {
      ...customCategories,
      [formEntryType]: [...(customCategories[formEntryType] || []), clean]
    };
    setCustomCategories(updatedMap);
    saveCustomAccountingCategories(updatedMap);
    setFormCategory(clean);
    setFormCustomCategory('');
    setNewCategoryDraft('');
    setNewCategoryError(null);
    setIsAddingCategory(false);
  };

  const openInputModal = (type: AccountingEntryType, existing?: AccountingEntry) => {
    setFormError(null);
    setIsAddingCategory(false);
    setNewCategoryDraft('');
    setNewCategoryError(null);
    setFormEntryType(type);
    const mergedList =
      type === 'BIAYA_LAIN' ? expenseCategoryOptions : nonModalCategoryOptions;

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
      setFormPaymentMethod(existing.paymentMethod || ACCOUNTING_PAYMENT_METHODS[0]);
      setFormReferenceNo(existing.referenceNo || '');
      setFormNotes(existing.notes || '');
    } else {
      setEditingEntryId(null);
      setFormDate(toLocalYMD(new Date()));
      setFormCategory(mergedList[0]);
      setFormCustomCategory('');
      setFormDescription('');
      setFormAmount('');
      setFormPaymentMethod(ACCOUNTING_PAYMENT_METHODS[0]);
      setFormReferenceNo('');
      setFormNotes('');
    }
    setIsFormModalOpen(true);
  };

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

    const isOtherCat =
      formCategory === 'Lain-Lain' || formCategory === 'Pendapatan Non Modal Lainnya';
    const finalCategory =
      isOtherCat && formCustomCategory.trim() ? formCustomCategory.trim() : formCategory;

    const nowIso = new Date().toISOString();
    const existingObj = editingEntryId ? entries.find((x) => x.id === editingEntryId) : undefined;
    const prefix = formEntryType === 'BIAYA_LAIN' ? 'BYL' : 'PNM';
    const record: AccountingEntry = {
      id: existingObj?.id || `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      entryType: formEntryType,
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
              `${formEntryType === 'BIAYA_LAIN' ? 'Biaya Lain-Lain' : 'Pendapatan Non Modal'} "${record.description}" (${formatRp(record.amount)}) berhasil disimpan${isDemoMode() ? ' (Mode Demo).' : ' & disinkronkan ke Supabase.'}`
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
    setConfirmDeleteEntry(null);

    const nextEntries = entries.filter((x) => x.id !== target.id);
    setEntries(nextEntries);
    saveLocalAccountingEntries(nextEntries);

    const res = await deleteAccountingEntryFromSupabase(target.id);
    if (res.needsTableSetup) setNeedsTableSetup(true);
    showBanner('success', `Catatan "${target.description}" berhasil dihapus.`);
  };

  const handleCopySql = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(SUPABASE_ACCOUNTING_ENTRIES_SQL_SCHEMA).catch(() => {});
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 2500);
    }
  };

  const activeCategoriesList =
    formEntryType === 'BIAYA_LAIN' ? expenseCategoryOptions : nonModalCategoryOptions;
  const showCustomCategoryInput =
    formCategory === 'Lain-Lain' || formCategory === 'Pendapatan Non Modal Lainnya';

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
      {/* TAB 1: BIAYA LAIN-LAIN                                                */}
      {/* ===================================================================== */}
      {activeSubTab === 'biaya-lain' && canAccessBiayaLain && (
        <div className="space-y-4">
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
                onClick={() => openInputModal('BIAYA_LAIN')}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 active:scale-95 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-xs cursor-pointer transition"
              >
                <Plus className="w-4 h-4" />
                <span>Input Biaya Lain-Lain</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase font-black text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 w-28">Tanggal</th>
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
                      <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                        Belum ada pencatatan biaya lain-lain pada periode ini. Klik tombol{' '}
                        <strong className="text-rose-600">+ Input Biaya Lain-Lain</strong> untuk mencatat pengeluaran apotek (listrik, makanan, ATK, dll.).
                      </td>
                    </tr>
                  ) : (
                    filteredExpenses.map((entry) => (
                      <tr key={entry.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono font-bold text-slate-700 whitespace-nowrap">
                          {entry.date}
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
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openInputModal('BIAYA_LAIN', entry)}
                              title="Edit catatan"
                              className="p-1.5 text-slate-500 hover:text-sky-600 hover:bg-sky-50 rounded-lg cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteEntry(entry)}
                              title="Hapus catatan"
                              className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {filteredExpenses.length > 0 && (
                  <tfoot>
                    <tr className="bg-rose-50/70 border-t-2 border-rose-200 font-black">
                      <td colSpan={5} className="px-4 py-3 text-right uppercase text-[11px] text-rose-900">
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
                <strong>Bagi Hasil Fasilitas Jasa</strong>, <strong>Biaya Fasilitas Jasa</strong>, dan <strong>Service Charge</strong> direkap otomatis dari transaksi POS aktif (sudah termasuk dalam Pendapatan Operasional sehingga tidak dihitung ganda). Pendapatan lain di luar POS dapat diinput manual dan otomatis terintegrasi ke Laporan Laba Rugi.
              </p>
            </div>
          </div>

          {/* 5 KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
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
                onClick={() => openInputModal('PENDAPATAN_NON_MODAL')}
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
                                onClick={() => openInputModal('PENDAPATAN_NON_MODAL', row.entry)}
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
      {/* INPUT / EDIT MODAL                                                    */}
      {/* ===================================================================== */}
      {isFormModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden">
            <div
              className={`px-5 py-4 border-b flex items-center justify-between ${
                formEntryType === 'BIAYA_LAIN'
                  ? 'bg-rose-50 border-rose-200'
                  : 'bg-emerald-50 border-emerald-200'
              }`}
            >
              <div className="flex items-center gap-2">
                {formEntryType === 'BIAYA_LAIN' ? (
                  <Receipt className="w-4 h-4 text-rose-600" />
                ) : (
                  <Wallet className="w-4 h-4 text-emerald-600" />
                )}
                <h4 className="font-black text-sm text-slate-900">
                  {editingEntryId ? 'Edit' : 'Input'}{' '}
                  {formEntryType === 'BIAYA_LAIN' ? 'Biaya Lain-Lain Apotek' : 'Pendapatan Non Modal Manual'}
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
                      {activeCategoriesList.map((cat) => (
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
                      title={`Tambah kategori ${formEntryType === 'BIAYA_LAIN' ? 'Biaya Lain-Lain' : 'Pendapatan Non Modal'} baru`}
                      aria-label="Tambah kategori baru"
                      className={`shrink-0 h-[38px] w-[38px] rounded-xl border font-black flex items-center justify-center transition cursor-pointer ${
                        isAddingCategory
                          ? 'bg-slate-200 border-slate-300 text-slate-700'
                          : formEntryType === 'BIAYA_LAIN'
                          ? 'bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-700'
                          : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-700'
                      }`}
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {isAddingCategory && (
                <div
                  className={`p-3 rounded-2xl border space-y-2 ${
                    formEntryType === 'BIAYA_LAIN'
                      ? 'bg-rose-50/70 border-rose-200'
                      : 'bg-emerald-50/70 border-emerald-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold text-slate-800">
                      Tambah Kategori Baru ({formEntryType === 'BIAYA_LAIN' ? 'Biaya Lain-Lain' : 'Pendapatan Non Modal'})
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
                      placeholder={
                        formEntryType === 'BIAYA_LAIN'
                          ? 'Contoh: Parkir, Gas & Galon, BPJS, Promosi...'
                          : 'Contoh: Jasa Fotokopi, Parkir, Sewa Rak...'
                      }
                      autoFocus
                      className="flex-1 p-2 border border-slate-300 rounded-xl font-bold text-xs bg-white outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={handleConfirmAddNewCategory}
                      className={`px-3 py-2 rounded-xl text-xs font-extrabold text-white transition cursor-pointer shrink-0 ${
                        formEntryType === 'BIAYA_LAIN'
                          ? 'bg-rose-600 hover:bg-rose-700'
                          : 'bg-emerald-600 hover:bg-emerald-700'
                      }`}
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
                    placeholder="Contoh: Parkir, Konsumsi Rapat, Sewa Etalase..."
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
                  placeholder={
                    formEntryType === 'BIAYA_LAIN'
                      ? 'Contoh: Token listrik PLN bulan ini / Beli kertas struk & pulpen'
                      : 'Contoh: Cashback target pembelian PBF / Sewa display produk'
                  }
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
                  <label className="block font-bold text-slate-700 mb-1">
                    Metode {formEntryType === 'BIAYA_LAIN' ? 'Pembayaran' : 'Penerimaan'}
                  </label>
                  <select
                    value={formPaymentMethod}
                    onChange={(e) => setFormPaymentMethod(e.target.value)}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                  >
                    {ACCOUNTING_PAYMENT_METHODS.map((m) => (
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
                  className={`px-5 py-2 rounded-xl text-white font-extrabold cursor-pointer disabled:opacity-50 ${
                    formEntryType === 'BIAYA_LAIN'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                  }`}
                >
                  {isSavingForm ? 'Menyimpan...' : editingEntryId ? 'Simpan Perubahan' : 'Simpan Catatan'}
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
            <h4 className="font-black text-sm text-slate-900">Hapus Catatan Keuangan?</h4>
            <p className="text-xs text-slate-600">
              Catatan <strong>{confirmDeleteEntry.description}</strong> ({formatRp(confirmDeleteEntry.amount)}) akan dihapus dari daftar lokal dan Supabase serta tidak lagi dihitung pada Laporan Laba Rugi.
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
