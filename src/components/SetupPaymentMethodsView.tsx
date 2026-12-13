import React, { useMemo, useState } from 'react';
import {
  Wallet,
  Plus,
  Search,
  Edit2,
  Trash2,
  X,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  RotateCcw,
  ArrowUp,
  ArrowDown,
  Receipt,
  FileText,
  Landmark,
  QrCode,
  CreditCard,
  Smartphone,
  Clock,
  Banknote
} from 'lucide-react';
import { PaymentMethodCategory, PaymentMethodConfig } from '../types';
import {
  applyRemoteFacilityProfiles,
  useFacilityProfiles
} from '../utils/facilityProfileHelper';
import { fetchFacilityProfilesFromSupabase } from '../utils/supabaseClient';
import {
  PAYMENT_METHOD_CATEGORY_META,
  PAYMENT_TERM_PRESETS,
  formatPaymentTermLabel,
  getSavedPaymentMethods,
  isLegacyBuiltinPaymentMethod,
  persistPaymentMethodsToSystem,
  resolvePaymentMethodTerm
} from '../utils/paymentMethodHelper';

interface SetupPaymentMethodsViewProps {
  isDemoSandbox?: boolean;
  onAuditLog?: (module: string, description: string) => void;
}

const CATEGORY_ORDER: PaymentMethodCategory[] = [
  'TUNAI',
  'TRANSFER',
  'QRIS',
  'KARTU',
  'EWALLET',
  'TEMPO',
  'LAINNYA'
];

const getCategoryIcon = (category: PaymentMethodCategory) => {
  switch (category) {
    case 'TUNAI':
      return <Banknote className="w-3.5 h-3.5" />;
    case 'TRANSFER':
      return <Landmark className="w-3.5 h-3.5" />;
    case 'QRIS':
      return <QrCode className="w-3.5 h-3.5" />;
    case 'KARTU':
      return <CreditCard className="w-3.5 h-3.5" />;
    case 'EWALLET':
      return <Smartphone className="w-3.5 h-3.5" />;
    case 'TEMPO':
      return <Clock className="w-3.5 h-3.5" />;
    default:
      return <Wallet className="w-3.5 h-3.5" />;
  }
};

export const SetupPaymentMethodsView: React.FC<SetupPaymentMethodsViewProps> = ({
  isDemoSandbox = false,
  onAuditLog
}) => {
  const { pharmacyProfile } = useFacilityProfiles();
  const paymentMethods = useMemo(
    () => getSavedPaymentMethods(pharmacyProfile),
    [pharmacyProfile]
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | PaymentMethodCategory>('ALL');
  const [channelFilter, setChannelFilter] = useState<'ALL' | 'POS' | 'INVOICE' | 'ACTIVE' | 'INACTIVE'>('ALL');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingMethod, setEditingMethod] = useState<PaymentMethodConfig | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PaymentMethodConfig | null>(null);
  const [showCleanBuiltinConfirm, setShowCleanBuiltinConfirm] = useState(false);

  const legacyBuiltinMethods = useMemo(
    () => paymentMethods.filter((m) => isLegacyBuiltinPaymentMethod(m)),
    [paymentMethods]
  );

  const [isSaving, setIsSaving] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const [form, setForm] = useState<{
    name: string;
    code: string;
    category: PaymentMethodCategory;
    subLabel: string;
    paymentTerm: string;
    paymentTermDays: number;
    bankName: string;
    accountNumber: string;
    accountHolder: string;
    adminFeePercent: number;
    availableInPos: boolean;
    availableInInvoice: boolean;
    isActive: boolean;
    notes: string;
  }>({
    name: '',
    code: '',
    category: 'TRANSFER',
    subLabel: '',
    paymentTerm: 'Cash / COD',
    paymentTermDays: 0,
    bankName: '',
    accountNumber: '',
    accountHolder: '',
    adminFeePercent: 0,
    availableInPos: true,
    availableInInvoice: true,
    isActive: true,
    notes: ''
  });

  const showToast = (type: 'success' | 'error' | 'info', text: string) => {
    setFeedbackBanner({ type, text });
    setTimeout(() => {
      setFeedbackBanner((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  };

  const summary = useMemo(() => {
    const active = paymentMethods.filter((m) => m.isActive);
    return {
      total: paymentMethods.length,
      posCount: active.filter((m) => m.availableInPos).length,
      invoiceCount: active.filter((m) => m.availableInInvoice).length,
      inactiveCount: paymentMethods.length - active.length
    };
  }, [paymentMethods]);

  const filteredMethods = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return paymentMethods.filter((m) => {
      if (categoryFilter !== 'ALL' && m.category !== categoryFilter) return false;
      if (channelFilter === 'POS' && (!m.isActive || !m.availableInPos)) return false;
      if (channelFilter === 'INVOICE' && (!m.isActive || !m.availableInInvoice)) return false;
      if (channelFilter === 'ACTIVE' && !m.isActive) return false;
      if (channelFilter === 'INACTIVE' && m.isActive) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        (m.code || '').toLowerCase().includes(q) ||
        (m.subLabel || '').toLowerCase().includes(q) ||
        (m.paymentTerm || '').toLowerCase().includes(q) ||
        (m.bankName || '').toLowerCase().includes(q) ||
        (m.accountNumber || '').toLowerCase().includes(q) ||
        (m.notes || '').toLowerCase().includes(q) ||
        PAYMENT_METHOD_CATEGORY_META[m.category].label.toLowerCase().includes(q)
      );
    });
  }, [paymentMethods, searchQuery, categoryFilter, channelFilter]);

  const handleOpenAdd = () => {
    setEditingMethod(null);
    setFormError(null);
    setForm({
      name: '',
      code: '',
      category: 'TRANSFER',
      subLabel: '',
      paymentTerm: 'Cash / COD',
      paymentTermDays: 0,
      bankName: '',
      accountNumber: '',
      accountHolder: '',
      adminFeePercent: 0,
      availableInPos: true,
      availableInInvoice: true,
      isActive: true,
      notes: ''
    });
    setIsModalOpen(true);
  };

  const handleOpenEdit = (method: PaymentMethodConfig) => {
    setEditingMethod(method);
    setFormError(null);
    const resolvedTerm = resolvePaymentMethodTerm(method);
    setForm({
      name: method.name || '',
      code: method.code || '',
      category: method.category || 'LAINNYA',
      subLabel: method.subLabel || '',
      paymentTerm: resolvedTerm.termLabel,
      paymentTermDays: resolvedTerm.days,
      bankName: method.bankName || '',
      accountNumber: method.accountNumber || '',
      accountHolder: method.accountHolder || '',
      adminFeePercent: Number(method.adminFeePercent) || 0,
      availableInPos: method.availableInPos !== false,
      availableInInvoice: method.availableInInvoice !== false,
      isActive: method.isActive !== false,
      notes: method.notes || ''
    });
    setIsModalOpen(true);
  };

  const handleSaveMethod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    const cleanName = form.name.trim();
    if (!cleanName) {
      setFormError('Nama metode pembayaran wajib diisi.');
      return;
    }

    const duplicate = paymentMethods.find(
      (m) =>
        m.name.trim().toLowerCase() === cleanName.toLowerCase() &&
        m.id !== editingMethod?.id
    );
    if (duplicate) {
      setFormError(`Metode pembayaran "${cleanName}" sudah terdaftar.`);
      return;
    }

    if (!form.availableInPos && !form.availableInInvoice) {
      setFormError('Pilih minimal satu tujuan integrasi: POS Kasir atau Faktur Penjualan.');
      return;
    }

    setFormError(null);
    setIsSaving(true);
    try {
      const normalizedDays = Math.max(0, Math.min(3650, Math.round(Number(form.paymentTermDays) || 0)));
      const normalizedTerm = formatPaymentTermLabel(normalizedDays);
      const nextItem: PaymentMethodConfig = {
        id: editingMethod?.id || `PM-${Date.now()}`,
        name: cleanName,
        code: form.code.trim().toUpperCase(),
        category: form.category,
        subLabel: form.subLabel.trim(),
        paymentTerm: normalizedTerm,
        paymentTermDays: normalizedDays,
        bankName: form.bankName.trim(),
        accountNumber: form.accountNumber.trim(),
        accountHolder: form.accountHolder.trim(),
        adminFeePercent: Math.max(0, Math.min(100, Number(form.adminFeePercent) || 0)),
        availableInPos: form.availableInPos,
        availableInInvoice: form.availableInInvoice,
        isActive: form.isActive,
        sortOrder: editingMethod?.sortOrder ?? paymentMethods.length + 1,
        notes: form.notes.trim()
      };

      const nextList = editingMethod
        ? paymentMethods.map((m) => (m.id === editingMethod.id ? nextItem : m))
        : [...paymentMethods, nextItem];

      const res = await persistPaymentMethodsToSystem(nextList, { isDemoSandbox });
      setIsModalOpen(false);
      setEditingMethod(null);
      onAuditLog?.(
        'Setup Metode Pembayaran',
        editingMethod
          ? `Ubah metode pembayaran ${nextItem.name} (${nextItem.category} · ${normalizedTerm})`
          : `Tambah metode pembayaran baru ${nextItem.name} (${nextItem.category} · ${normalizedTerm})`
      );
      showToast(
        'success',
        `Metode pembayaran "${nextItem.name}" berhasil ${
          editingMethod ? 'diperbarui' : 'ditambahkan'
        } dan langsung aktif di POS Kasir, Faktur Penjualan, Pesanan Penjualan & Penerimaan Piutang.${
          res.syncedCloud ? ' Tersinkronisasi ke Cloud.' : ''
        }`
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || isSaving) return;
    const remaining = paymentMethods.filter((m) => m.id !== deleteTarget.id);

    setIsSaving(true);
    try {
      const res = await persistPaymentMethodsToSystem(remaining, { isDemoSandbox });
      onAuditLog?.(
        'Setup Metode Pembayaran',
        `Hapus metode pembayaran ${deleteTarget.name} (${deleteTarget.id})`
      );
      showToast(
        'success',
        `Metode pembayaran "${deleteTarget.name}" telah dihapus.${
          res.syncedCloud ? ' Tersinkronisasi ke Cloud.' : ''
        }`
      );
      setDeleteTarget(null);
    } finally {
      setIsSaving(false);
    }
  };

  const handleQuickToggle = async (
    method: PaymentMethodConfig,
    field: 'isActive' | 'availableInPos' | 'availableInInvoice'
  ) => {
    const updated: PaymentMethodConfig = {
      ...method,
      [field]: !method[field]
    };

    const nextList = paymentMethods.map((m) => (m.id === method.id ? updated : m));

    await persistPaymentMethodsToSystem(nextList, { isDemoSandbox });
    onAuditLog?.(
      'Setup Metode Pembayaran',
      `Toggle ${field} pada metode ${method.name} menjadi ${updated[field] ? 'ON' : 'OFF'}`
    );
  };

  const handleMoveOrder = async (indexInFullList: number, direction: -1 | 1) => {
    const targetIdx = indexInFullList + direction;
    if (targetIdx < 0 || targetIdx >= paymentMethods.length) return;
    const copy = [...paymentMethods];
    const [moved] = copy.splice(indexInFullList, 1);
    copy.splice(targetIdx, 0, moved);
    await persistPaymentMethodsToSystem(copy, { isDemoSandbox });
  };

  const handleCleanLegacyBuiltins = async () => {
    setIsSaving(true);
    try {
      const cleaned = paymentMethods.filter((m) => !isLegacyBuiltinPaymentMethod(m));
      const removedCount = paymentMethods.length - cleaned.length;
      const res = await persistPaymentMethodsToSystem(cleaned, { isDemoSandbox });
      setShowCleanBuiltinConfirm(false);
      onAuditLog?.(
        'Setup Metode Pembayaran',
        `Membersihkan ${removedCount} metode pembayaran bawaan sistem`
      );
      showToast(
        'success',
        `${removedCount} metode pembayaran bawaan berhasil dibersihkan.${
          res.syncedCloud ? ' Tersinkronisasi ke Cloud.' : ''
        }`
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleSyncCloud = async () => {
    if (isDemoSandbox) {
      showToast('info', 'Mode Demo aktif — perubahan tersimpan lokal di sesi demo.');
      return;
    }
    setIsSyncing(true);
    try {
      const res = await fetchFacilityProfilesFromSupabase(10000, { forceFull: true });
      if (res.data) {
        applyRemoteFacilityProfiles(res.data);
        showToast('success', 'Data metode pembayaran berhasil disinkronkan dari Cloud Supabase.');
      } else if (res.unchanged) {
        showToast('info', 'Data metode pembayaran sudah sesuai dengan Cloud Supabase.');
      } else {
        showToast('error', res.error || 'Gagal menyinkronkan data dari Cloud.');
      }
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Header Card */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0 border border-sky-200">
            <Wallet className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">
              Setup Metode Pembayaran
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Hanya metode pembayaran terdaftar di sini yang akan muncul pada <strong>POS Kasir</strong>,{' '}
              <strong>Faktur Penjualan</strong>, <strong>Pesanan Penjualan</strong>, dan{' '}
              <strong>Penerimaan Piutang</strong>.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSyncCloud}
            disabled={isSyncing}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Menyinkronkan...' : 'Sinkronkan'}</span>
          </button>
          {legacyBuiltinMethods.length > 0 && (
            <button
              type="button"
              onClick={() => setShowCleanBuiltinConfirm(true)}
              className="px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Bersihkan Bawaan ({legacyBuiltinMethods.length})</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleOpenAdd}
            className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-black inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Metode</span>
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedbackBanner && (
        <div
          className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 ${
            feedbackBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : feedbackBanner.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-sky-50 border-sky-200 text-sky-800'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {feedbackBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedbackBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="p-1 rounded-lg hover:bg-black/5 cursor-pointer"
            aria-label="Tutup notifikasi"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
            Total Metode Terdaftar
          </span>
          <div className="text-xl font-black text-slate-900 font-mono mt-1">{summary.total}</div>
          <span className="text-[10px] text-slate-500">Semua kategori pembayaran</span>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
            Aktif di POS Kasir
          </span>
          <div className="text-xl font-black text-emerald-700 font-mono mt-1">{summary.posCount}</div>
          <span className="text-[10px] text-emerald-600 font-semibold">Tampil di modal bayar POS</span>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
            Aktif di Faktur Penjualan
          </span>
          <div className="text-xl font-black text-indigo-700 font-mono mt-1">{summary.invoiceCount}</div>
          <span className="text-[10px] text-indigo-600 font-semibold">Tampil di form faktur B2B/Mitra</span>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
            Status Nonaktif
          </span>
          <div className="text-xl font-black text-slate-600 font-mono mt-1">{summary.inactiveCount}</div>
          <span className="text-[10px] text-slate-500">Disembunyikan dari transaksi baru</span>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
        <div className="md:col-span-5 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama metode, kode, bank, no. rekening..."
            className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl bg-white focus:ring-2 focus:ring-sky-500 outline-none font-medium"
          />
        </div>
        <div className="md:col-span-4">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | PaymentMethodCategory)}
            className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 font-semibold text-slate-800 cursor-pointer outline-none focus:ring-2 focus:ring-sky-500"
          >
            <option value="ALL">Semua Kategori</option>
            {CATEGORY_ORDER.map((cat) => (
              <option key={cat} value={cat}>
                {PAYMENT_METHOD_CATEGORY_META[cat].label}
              </option>
            ))}
          </select>
        </div>
        <div className="md:col-span-3">
          <select
            value={channelFilter}
            onChange={(e) => setChannelFilter(e.target.value as any)}
            className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 font-semibold text-slate-800 cursor-pointer outline-none focus:ring-2 focus:ring-sky-500"
          >
            <option value="ALL">Semua Integrasi &amp; Status</option>
            <option value="POS">Aktif di POS Kasir</option>
            <option value="INVOICE">Aktif di Faktur Penjualan</option>
            <option value="ACTIVE">Hanya Status Aktif</option>
            <option value="INACTIVE">Hanya Nonaktif</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 text-slate-600 font-black uppercase text-[10px] tracking-wider border-b border-slate-200">
              <tr>
                <th className="p-3 text-center w-20">Urutan</th>
                <th className="p-3 min-w-[200px]">Nama &amp; Keterangan Metode</th>
                <th className="p-3">Kategori</th>
                <th className="p-3">Term Pembayaran</th>
                <th className="p-3 min-w-[200px]">Rekening / Info Pembayaran</th>
                <th className="p-3 text-center">POS Kasir</th>
                <th className="p-3 text-center">Faktur Penjualan</th>
                <th className="p-3 text-center">Status</th>
                <th className="p-3 text-center w-28">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredMethods.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-10 text-center text-slate-400">
                    <Wallet className="w-8 h-8 mx-auto mb-2 opacity-40" />
                    <p className="font-bold text-slate-600">
                      {paymentMethods.length === 0
                        ? 'Belum ada metode pembayaran yang terdaftar.'
                        : 'Tidak ada metode pembayaran yang sesuai filter.'}
                    </p>
                    <p className="text-[11px] mt-0.5">
                      Klik &ldquo;Tambah Metode&rdquo; untuk mendaftarkan metode pembayaran yang digunakan pada POS Kasir, Faktur Penjualan, Pesanan Penjualan &amp; Penerimaan Piutang.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredMethods.map((method) => {
                  const fullIdx = paymentMethods.findIndex((x) => x.id === method.id);
                  const catMeta = PAYMENT_METHOD_CATEGORY_META[method.category];
                  return (
                    <tr key={method.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="p-3 text-center">
                        <div className="inline-flex items-center gap-1">
                          <span className="font-mono font-bold text-slate-500 w-5">{fullIdx + 1}</span>
                          <div className="flex flex-col">
                            <button
                              type="button"
                              disabled={fullIdx <= 0}
                              onClick={() => handleMoveOrder(fullIdx, -1)}
                              className="p-0.5 text-slate-400 hover:text-slate-700 disabled:opacity-25 cursor-pointer"
                              title="Geser ke atas"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={fullIdx >= paymentMethods.length - 1}
                              onClick={() => handleMoveOrder(fullIdx, 1)}
                              className="p-0.5 text-slate-400 hover:text-slate-700 disabled:opacity-25 cursor-pointer"
                              title="Geser ke bawah"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </td>

                      <td className="p-3">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-900">{method.name}</span>
                          {method.code && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono font-bold text-[10px]">
                              {method.code}
                            </span>
                          )}
                          {(method.adminFeePercent || 0) > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-mono font-bold text-[10px]">
                              Fee {method.adminFeePercent}%
                            </span>
                          )}
                        </div>
                        {method.subLabel && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Label Struk: <span className="font-semibold text-slate-700">{method.subLabel}</span>
                          </div>
                        )}
                      </td>

                      <td className="p-3">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-bold text-[11px] ${catMeta.badgeClass}`}
                        >
                          {getCategoryIcon(method.category)}
                          <span>{catMeta.shortLabel}</span>
                        </span>
                      </td>

                      <td className="p-3">
                        {(() => {
                          const resolved = resolvePaymentMethodTerm(method);
                          return (
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-bold text-[11px] whitespace-nowrap ${
                                resolved.days > 0
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              }`}
                            >
                              <Clock className="w-3 h-3" />
                              <span>{resolved.termLabel}</span>
                            </span>
                          );
                        })()}
                      </td>

                      <td className="p-3">
                        {method.bankName || method.accountNumber || method.accountHolder ? (
                          <div className="space-y-0.5">
                            <div className="font-mono font-bold text-slate-800">
                              {[method.bankName, method.accountNumber].filter(Boolean).join(' · ')}
                            </div>
                            {method.accountHolder && (
                              <div className="text-[11px] text-slate-500">a/n {method.accountHolder}</div>
                            )}
                          </div>
                        ) : method.notes ? (
                          <span className="text-[11px] text-slate-600">{method.notes}</span>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>

                      <td className="p-3 text-center">
                        <button
                          type="button"
                          onClick={() => handleQuickToggle(method, 'availableInPos')}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold text-[11px] border transition cursor-pointer ${
                            method.availableInPos
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                              : 'bg-slate-100 text-slate-400 border-slate-200 hover:bg-slate-200'
                          }`}
                          title="Klik untuk mengaktifkan / menonaktifkan di POS Kasir"
                        >
                          <Receipt className="w-3 h-3" />
                          <span>{method.availableInPos ? 'Tampil' : 'Tidak'}</span>
                        </button>
                      </td>

                      <td className="p-3 text-center">
                        <button
                          type="button"
                          onClick={() => handleQuickToggle(method, 'availableInInvoice')}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold text-[11px] border transition cursor-pointer ${
                            method.availableInInvoice
                              ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                              : 'bg-slate-100 text-slate-400 border-slate-200 hover:bg-slate-200'
                          }`}
                          title="Klik untuk mengaktifkan / menonaktifkan di Faktur Penjualan"
                        >
                          <FileText className="w-3 h-3" />
                          <span>{method.availableInInvoice ? 'Tampil' : 'Tidak'}</span>
                        </button>
                      </td>

                      <td className="p-3 text-center">
                        <button
                          type="button"
                          onClick={() => handleQuickToggle(method, 'isActive')}
                          className={`px-2.5 py-1 rounded-lg font-black text-[10px] uppercase tracking-wide border transition cursor-pointer ${
                            method.isActive
                              ? 'bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100'
                              : 'bg-rose-50 text-rose-600 border-rose-200 hover:bg-rose-100'
                          }`}
                          title="Klik untuk ubah status aktif/nonaktif"
                        >
                          {method.isActive ? 'Aktif' : 'Nonaktif'}
                        </button>
                      </td>

                      <td className="p-3 text-center">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(method)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-sky-100 text-slate-700 hover:text-sky-700 transition cursor-pointer"
                            title="Edit metode pembayaran"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(method)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-rose-100 text-slate-600 hover:text-rose-700 transition cursor-pointer"
                            title="Hapus metode pembayaran"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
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

      {/* Add / Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center z-50 p-3 overflow-y-auto">
          <div className="bg-white rounded-2xl w-full max-w-xl shadow-2xl border border-slate-200 overflow-hidden my-auto">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Wallet className="w-4 h-4 text-sky-400" />
                <h3 className="font-extrabold text-sm uppercase tracking-wide">
                  {editingMethod ? 'Ubah Metode Pembayaran' : 'Tambah Metode Pembayaran Baru'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveMethod} className="p-5 space-y-4 text-xs">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">
                    Nama Metode Pembayaran *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Contoh: Transfer SeaBank, QRIS BCA, Debit Mandiri"
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white focus:ring-2 focus:ring-sky-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Kode Singkat</label>
                  <input
                    type="text"
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                    placeholder="Contoh: TRF-SB"
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-mono font-bold uppercase bg-white focus:ring-2 focus:ring-sky-500 outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Kategori / Perilaku *</label>
                  <select
                    value={form.category}
                    onChange={(e) => {
                      const nextCat = e.target.value as PaymentMethodCategory;
                      setForm((prev) => {
                        if (nextCat === 'TEMPO' && prev.paymentTermDays === 0) {
                          return {
                            ...prev,
                            category: nextCat,
                            paymentTermDays: 30,
                            paymentTerm: 'Tempo 30 Hari'
                          };
                        }
                        return { ...prev, category: nextCat };
                      });
                    }}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white focus:ring-2 focus:ring-sky-500 outline-none cursor-pointer"
                  >
                    {CATEGORY_ORDER.map((cat) => (
                      <option key={cat} value={cat}>
                        {PAYMENT_METHOD_CATEGORY_META[cat].label}
                      </option>
                    ))}
                  </select>
                  <p className="text-[10px] text-slate-500 mt-1">
                    {PAYMENT_METHOD_CATEGORY_META[form.category].description}
                  </p>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Sub-Label / Keterangan Struk
                  </label>
                  <input
                    type="text"
                    value={form.subLabel}
                    onChange={(e) => setForm({ ...form, subLabel: e.target.value })}
                    placeholder="Contoh: Cash / Tunai atau EDC BCA"
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-medium bg-white focus:ring-2 focus:ring-sky-500 outline-none"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">
                    Ditampilkan di struk &amp; riwayat transaksi (opsional).
                  </p>
                </div>
              </div>

              {/* Term & Tempo Pembayaran Default */}
              <div className="p-3.5 bg-amber-50/70 rounded-xl border border-amber-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-black text-amber-950 text-[10px] uppercase tracking-wider flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-amber-600" />
                    Term Pembayaran (Pengaturan Tempo Default)
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                      form.paymentTermDays > 0
                        ? 'bg-amber-200/80 text-amber-950'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {form.paymentTermDays > 0
                      ? `Jatuh Tempo +${form.paymentTermDays} Hari`
                      : 'Lunas Langsung (0 Hari)'}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="sm:col-span-2">
                    <label className="block font-bold text-slate-700 mb-1">
                      Pilih Term Pembayaran *
                    </label>
                    <select
                      value={
                        PAYMENT_TERM_PRESETS.some((p) => p.days === form.paymentTermDays)
                          ? String(form.paymentTermDays)
                          : 'CUSTOM'
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === 'CUSTOM') {
                          const nextDays = form.paymentTermDays > 0 ? form.paymentTermDays : 21;
                          setForm((prev) => ({
                            ...prev,
                            paymentTermDays: nextDays,
                            paymentTerm: formatPaymentTermLabel(nextDays)
                          }));
                        } else {
                          const days = Math.max(0, parseInt(val, 10) || 0);
                          setForm((prev) => ({
                            ...prev,
                            paymentTermDays: days,
                            paymentTerm: formatPaymentTermLabel(days)
                          }));
                        }
                      }}
                      className="w-full p-2.5 border border-amber-200 rounded-xl font-bold bg-white focus:ring-2 focus:ring-amber-500 outline-none cursor-pointer"
                    >
                      {PAYMENT_TERM_PRESETS.map((preset) => (
                        <option key={preset.days} value={String(preset.days)}>
                          {preset.description}
                        </option>
                      ))}
                      <option value="CUSTOM">Kustom (Atur Jumlah Hari Sendiri)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Durasi Tempo (Hari)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={3650}
                      value={form.paymentTermDays}
                      onChange={(e) => {
                        const nextDays = Math.max(
                          0,
                          Math.min(3650, parseInt(e.target.value || '0', 10) || 0)
                        );
                        setForm((prev) => ({
                          ...prev,
                          paymentTermDays: nextDays,
                          paymentTerm: formatPaymentTermLabel(nextDays)
                        }));
                      }}
                      className="w-full p-2.5 border border-amber-200 rounded-xl font-mono font-bold bg-white focus:ring-2 focus:ring-amber-500 outline-none"
                    />
                  </div>
                </div>
                <p className="text-[10px] text-amber-900/80">
                  Saat metode ini dipilih di <strong>POS Kasir</strong> maupun <strong>Faktur Penjualan</strong>, term pembayaran &amp; tanggal jatuh tempo akan terisi otomatis mengikuti pengaturan ini.
                </p>
              </div>

              {/* Detail Bank / Akun & Biaya Admin */}
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
                <span className="font-black text-slate-700 text-[10px] uppercase tracking-wider block">
                  Detail Bank / Akun / Biaya Tambahan (Opsional)
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block font-bold text-slate-600 mb-1">Nama Bank / Provider</label>
                    <input
                      type="text"
                      value={form.bankName}
                      onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                      placeholder="SEABANK / BRI / QRIS"
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-600 mb-1">Nomor Rekening / ID</label>
                    <input
                      type="text"
                      value={form.accountNumber}
                      onChange={(e) => setForm({ ...form, accountNumber: e.target.value })}
                      placeholder="9015-5031-5849"
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-600 mb-1">Atas Nama</label>
                    <input
                      type="text"
                      value={form.accountHolder}
                      onChange={(e) => setForm({ ...form, accountHolder: e.target.value })}
                      placeholder="a/n Apotek / Pemilik"
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white font-medium"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-center">
                  <div>
                    <label className="block font-bold text-slate-600 mb-1">Biaya Admin / MDR (%)</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.1"
                      value={form.adminFeePercent}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          adminFeePercent: Math.max(0, Math.min(100, parseFloat(e.target.value) || 0))
                        })
                      }
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white font-mono font-bold"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-bold text-slate-600 mb-1">Catatan</label>
                    <input
                      type="text"
                      value={form.notes}
                      onChange={(e) => setForm({ ...form, notes: e.target.value })}
                      placeholder="Catatan internal atau instruksi pembayaran"
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                    />
                  </div>
                </div>
              </div>

              {/* Channel Integration & Active Status */}
              <div className="p-3.5 bg-sky-50/70 rounded-xl border border-sky-200 space-y-2">
                <span className="font-black text-sky-900 text-[10px] uppercase tracking-wider block">
                  Integrasi Fitur &amp; Status Aktif
                </span>
                <div className="flex flex-wrap gap-4 pt-1">
                  <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800 select-none">
                    <input
                      type="checkbox"
                      checked={form.availableInPos}
                      onChange={(e) => setForm({ ...form, availableInPos: e.target.checked })}
                      className="w-4 h-4 rounded text-sky-600 focus:ring-sky-500"
                    />
                    <span>Tampilkan di POS Kasir</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800 select-none">
                    <input
                      type="checkbox"
                      checked={form.availableInInvoice}
                      onChange={(e) => setForm({ ...form, availableInInvoice: e.target.checked })}
                      className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>Tampilkan di Faktur Penjualan</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800 select-none">
                    <input
                      type="checkbox"
                      checked={form.isActive}
                      onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                      className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>Status Aktif</span>
                  </label>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white font-black uppercase tracking-wider shadow-sm cursor-pointer"
                >
                  {isSaving ? 'Menyimpan...' : editingMethod ? 'Simpan Perubahan' : 'Simpan Metode'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-slate-200 p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-black text-slate-900">Hapus Metode Pembayaran?</h4>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Anda yakin ingin menghapus metode <strong>{deleteTarget.name}</strong>? Riwayat transaksi
                  lama tetap aman, namun metode ini tidak lagi muncul pada transaksi POS Kasir &amp; Faktur
                  Penjualan baru.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white font-black cursor-pointer"
              >
                {isSaving ? 'Menghapus...' : 'Ya, Hapus Metode'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clean Legacy Built-in Methods Confirmation Modal */}
      {showCleanBuiltinConfirm && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-slate-200 p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-black text-slate-900">Bersihkan Metode Bawaan?</h4>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Sebanyak <strong>{legacyBuiltinMethods.length} metode bawaan sistem</strong> akan dihapus dari daftar (metode kustom yang Anda buat tetap aman). Riwayat transaksi lama tidak akan terpengaruh.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowCleanBuiltinConfirm(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={handleCleanLegacyBuiltins}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white font-black cursor-pointer"
              >
                {isSaving ? 'Membersihkan...' : 'Ya, Bersihkan Bawaan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
