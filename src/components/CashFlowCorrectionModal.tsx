import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Edit2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X
} from 'lucide-react';
import {
  CashFlowRecord,
  DebtPaymentRecord,
  PurchaseInvoice,
  ReceivablePaymentRecord,
  Transaction
} from '../types';
import { RegisteredPaymentMethodOption } from '../utils/paymentMethodHelper';

export interface CashFlowCorrectionPayload {
  date: string;
  time: string;
  type: 'IN' | 'OUT';
  category: CashFlowRecord['category'];
  amount: number;
  partyName: string;
  referenceNo: string;
  paymentMethod: string;
  petugas: string;
  description: string;
  correctionReason: string;
}

interface CashFlowCorrectionModalProps {
  record: CashFlowRecord;
  linkedDebtPayment?: DebtPaymentRecord | null;
  linkedInvoice?: PurchaseInvoice | null;
  linkedInvoiceCurrentPaid?: number;
  linkedReceivablePayment?: ReceivablePaymentRecord | null;
  linkedTransaction?: Transaction | null;
  linkedTrxCurrentPaid?: number;
  paymentMethodOptions: RegisteredPaymentMethodOption[];
  isSaving: boolean;
  onClose: () => void;
  onSaveCorrection: (payload: CashFlowCorrectionPayload) => Promise<void>;
  onDeleteRecord: (reason: string) => Promise<void>;
}

const CASH_FLOW_CATEGORIES: CashFlowRecord['category'][] = [
  'Pembayaran Hutang PBF',
  'Pelunasan Piutang POS',
  'Pelunasan Konsinyasi',
  'Operasional',
  'Lainnya'
];

export const CashFlowCorrectionModal: React.FC<CashFlowCorrectionModalProps> = ({
  record,
  linkedDebtPayment,
  linkedInvoice,
  linkedInvoiceCurrentPaid = 0,
  linkedReceivablePayment,
  linkedTransaction,
  linkedTrxCurrentPaid = 0,
  paymentMethodOptions,
  isSaving,
  onClose,
  onSaveCorrection,
  onDeleteRecord
}) => {
  const [date, setDate] = useState(record.date || new Date().toISOString().split('T')[0]);
  const [time, setTime] = useState(record.time || '');
  const [type, setType] = useState<'IN' | 'OUT'>(record.type === 'IN' ? 'IN' : 'OUT');
  const [category, setCategory] = useState<CashFlowRecord['category']>(record.category || 'Lainnya');
  const [amountInput, setAmountInput] = useState<string>(String(Math.max(0, Number(record.amount) || 0)));
  const [partyName, setPartyName] = useState(record.partyName || '');
  const [referenceNo, setReferenceNo] = useState(record.referenceNo || '');
  const [paymentMethod, setPaymentMethod] = useState(record.paymentMethod || '');
  const [petugas, setPetugas] = useState(record.petugas || '');
  const [description, setDescription] = useState(record.description || '');
  const [correctionReason, setCorrectionReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const oldAmount = Math.max(0, Number(record.amount) || 0);
  const parsedAmount = useMemo(() => {
    const num = Number(String(amountInput).replace(/[^\d.]/g, ''));
    return Number.isFinite(num) ? Math.round(num) : 0;
  }, [amountInput]);

  const isLinkedDebt = Boolean(linkedInvoice);
  const isLinkedReceivable = Boolean(linkedTransaction);
  const isLinkedToLedger = isLinkedDebt || isLinkedReceivable;

  // Proyeksi dampak perubahan nominal pada faktur hutang PBF atau transaksi piutang terkait
  const balanceImpact = useMemo(() => {
    const delta = parsedAmount - oldAmount;
    if (linkedInvoice) {
      const total = Math.max(0, Number(linkedInvoice.totalTagihan) || 0);
      const currentPaid = Math.max(0, Number(linkedInvoiceCurrentPaid) || 0);
      const otherPaid = Math.max(0, currentPaid - oldAmount);
      const maxAllowed = Math.max(0, total - otherPaid);
      const nextPaid = otherPaid + parsedAmount;
      const nextRemaining = Math.max(0, total - nextPaid);
      const nextStatus: 'Lunas' | 'Sebagian' | 'Belum Lunas' =
        total > 0 && nextRemaining <= 0 ? 'Lunas' : nextPaid > 0 ? 'Sebagian' : 'Belum Lunas';

      const deletePaid = otherPaid;
      const deleteRemaining = Math.max(0, total - deletePaid);
      const deleteStatus: 'Lunas' | 'Sebagian' | 'Belum Lunas' =
        total > 0 && deleteRemaining <= 0 ? 'Lunas' : deletePaid > 0 ? 'Sebagian' : 'Belum Lunas';

      return {
        kind: 'DEBT' as const,
        label: `Faktur Hutang PBF #${linkedInvoice.invoiceNo} (${linkedInvoice.pbfName})`,
        total,
        currentPaid,
        nextPaid,
        nextRemaining,
        nextStatus,
        maxAllowed,
        exceedsMax: total > 0 && nextPaid > total,
        delta,
        deletePaid,
        deleteRemaining,
        deleteStatus
      };
    }

    if (linkedTransaction) {
      const total = Math.max(0, Number(linkedTransaction.total) || 0);
      const currentPaid = Math.max(0, Number(linkedTrxCurrentPaid) || 0);
      const otherPaid = Math.max(0, currentPaid - oldAmount);
      const maxAllowed = Math.max(0, total - otherPaid);
      const nextPaid = otherPaid + parsedAmount;
      const nextRemaining = Math.max(0, total - nextPaid);
      const nextStatus: 'Lunas' | 'Sebagian' | 'Belum Lunas' =
        total > 0 && nextRemaining <= 0 ? 'Lunas' : nextPaid > 0 ? 'Sebagian' : 'Belum Lunas';

      const deletePaid = otherPaid;
      const deleteRemaining = Math.max(0, total - deletePaid);
      const deleteStatus: 'Lunas' | 'Sebagian' | 'Belum Lunas' =
        total > 0 && deleteRemaining <= 0 ? 'Lunas' : deletePaid > 0 ? 'Sebagian' : 'Belum Lunas';

      return {
        kind: 'RECEIVABLE' as const,
        label: `Piutang Transaksi #${linkedTransaction.id} (${linkedTransaction.customerName})`,
        total,
        currentPaid,
        nextPaid,
        nextRemaining,
        nextStatus,
        maxAllowed,
        exceedsMax: total > 0 && nextPaid > total,
        delta,
        deletePaid,
        deleteRemaining,
        deleteStatus
      };
    }

    return null;
  }, [
    parsedAmount,
    oldAmount,
    linkedInvoice,
    linkedInvoiceCurrentPaid,
    linkedTransaction,
    linkedTrxCurrentPaid
  ]);

  const methodOptionValues = useMemo(() => {
    const base = paymentMethodOptions.map((o) => ({
      value: o.value,
      label: o.optionLabel
    }));
    const currentVal = (record.paymentMethod || '').trim();
    if (
      currentVal &&
      !base.some((o) => o.value.toLowerCase() === currentVal.toLowerCase())
    ) {
      base.unshift({ value: currentVal, label: `${currentVal} (Tersimpan)` });
    }
    return base;
  }, [paymentMethodOptions, record.paymentMethod]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setFormError(null);

    if (!date.trim()) {
      setFormError('Tanggal mutasi wajib diisi.');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFormError('Nominal mutasi harus lebih besar dari Rp 0.');
      return;
    }
    if (balanceImpact?.exceedsMax) {
      setFormError(
        `Nominal koreksi (Rp ${parsedAmount.toLocaleString('id-ID')}) melebihi batas maksimal sisa tagihan (Rp ${balanceImpact.maxAllowed.toLocaleString('id-ID')}).`
      );
      return;
    }
    if (!partyName.trim()) {
      setFormError('Nama pihak terkait wajib diisi.');
      return;
    }
    if (!paymentMethod.trim()) {
      setFormError('Metode pembayaran wajib dipilih atau diisi.');
      return;
    }
    if (correctionReason.trim().length < 3) {
      setFormError('Mohon isi alasan koreksi minimal 3 karakter untuk pencatatan audit.');
      return;
    }

    await onSaveCorrection({
      date: date.trim(),
      time: time.trim() || record.time || '00:00',
      type: isLinkedToLedger ? record.type : type,
      category: isLinkedToLedger ? record.category : category,
      amount: parsedAmount,
      partyName: partyName.trim(),
      referenceNo: referenceNo.trim(),
      paymentMethod: paymentMethod.trim(),
      petugas: petugas.trim() || record.petugas || '-',
      description: description.trim(),
      correctionReason: correctionReason.trim()
    });
  };

  const handleConfirmDelete = async () => {
    if (isSaving) return;
    setFormError(null);
    if (correctionReason.trim().length < 3) {
      setFormError('Mohon isi alasan pembatalan/penghapusan minimal 3 karakter sebelum menghapus mutasi.');
      return;
    }
    await onDeleteRecord(correctionReason.trim());
  };

  return (
    <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-start sm:items-center justify-center z-50 p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-3xl w-full max-w-2xl shadow-2xl overflow-hidden border border-slate-200 my-auto">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-amber-500/20 border border-amber-400/40 rounded-xl text-amber-300">
              <Edit2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-black text-sm">Koreksi Buku Kas & Mutasi Pelunasan</h3>
                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/20 text-amber-200 border border-amber-400/30 flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3" />
                  APJ / Owner
                </span>
              </div>
              <p className="text-[11px] text-slate-300 font-mono mt-0.5">
                ID Mutasi: {record.id}
                {linkedDebtPayment ? ` · Bayar Hutang: ${linkedDebtPayment.id}` : ''}
                {linkedReceivablePayment ? ` · Pelunasan Piutang: ${linkedReceivablePayment.id}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="p-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 transition cursor-pointer disabled:opacity-50"
            aria-label="Tutup modal koreksi"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 text-xs">
          {/* Linked Ledger Impact Banner */}
          {balanceImpact ? (
            <div className="p-3.5 rounded-2xl bg-indigo-50/80 border border-indigo-200 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="font-bold text-indigo-950 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span>Terhubung Otomatis: {balanceImpact.label}</span>
                </div>
                <span className="text-[10px] font-mono font-bold text-indigo-700 bg-white px-2 py-0.5 rounded-lg border border-indigo-200">
                  Total Tagihan: Rp {balanceImpact.total.toLocaleString('id-ID')}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                <div className="bg-white/90 rounded-xl p-2 border border-indigo-100">
                  <div className="text-slate-500">Terbayar Saat Ini → Baru</div>
                  <div className="font-mono font-black text-slate-900 mt-0.5">
                    Rp {balanceImpact.currentPaid.toLocaleString('id-ID')} →{' '}
                    <span className={balanceImpact.exceedsMax ? 'text-rose-600' : 'text-indigo-700'}>
                      Rp {balanceImpact.nextPaid.toLocaleString('id-ID')}
                    </span>
                  </div>
                </div>
                <div className="bg-white/90 rounded-xl p-2 border border-indigo-100">
                  <div className="text-slate-500">Sisa Saldo Setelah Koreksi</div>
                  <div className="font-mono font-black text-slate-900 mt-0.5">
                    Rp {balanceImpact.nextRemaining.toLocaleString('id-ID')}
                  </div>
                </div>
                <div className="bg-white/90 rounded-xl p-2 border border-indigo-100">
                  <div className="text-slate-500">Status Tagihan Baru</div>
                  <div className="font-bold mt-0.5">
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                        balanceImpact.nextStatus === 'Lunas'
                          ? 'bg-emerald-100 text-emerald-800'
                          : balanceImpact.nextStatus === 'Sebagian'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {balanceImpact.nextStatus}
                    </span>
                  </div>
                </div>
              </div>
              <p className="text-[10px] text-indigo-800">
                Perubahan nominal, tanggal, atau metode pembayaran akan otomatis menyelaraskan riwayat pelunasan, status tagihan, dan disinkronkan langsung ke Supabase (hanya baris terkait).
              </p>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
              Mutasi kas ini bersifat mandiri (tidak terikat faktur hutang/piutang aktif). Koreksi akan langsung memperbarui baris Buku Kas di aplikasi & Supabase secara real-time.
            </div>
          )}

          {formError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{formError}</span>
            </div>
          )}

          {/* Row 1: Date, Time, Type */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Tanggal Mutasi</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Waktu (HH:mm)</label>
              <input
                type="text"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                placeholder="Contoh: 14.30"
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Jenis Arus Kas</label>
              {isLinkedToLedger ? (
                <div className="w-full px-3 py-2 border border-slate-200 bg-slate-100 rounded-xl font-bold text-slate-700 flex items-center gap-1.5">
                  {record.type === 'IN' ? (
                    <>
                      <ArrowUpRight className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Kas Masuk (Terkunci Tagihan)</span>
                    </>
                  ) : (
                    <>
                      <ArrowDownLeft className="w-3.5 h-3.5 text-rose-700" />
                      <span>Kas Keluar (Terkunci Tagihan)</span>
                    </>
                  )}
                </div>
              ) : (
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value === 'IN' ? 'IN' : 'OUT')}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl font-bold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                >
                  <option value="IN">Kas Masuk (+)</option>
                  <option value="OUT">Kas Keluar (-)</option>
                </select>
              )}
            </div>
          </div>

          {/* Row 2: Category & Nominal */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Kategori Mutasi</label>
              <select
                value={isLinkedToLedger ? record.category : category}
                disabled={isLinkedToLedger}
                onChange={(e) => setCategory(e.target.value as CashFlowRecord['category'])}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-semibold text-slate-800 bg-white disabled:bg-slate-100 disabled:text-slate-600 focus:outline-none focus:ring-2 focus:ring-amber-400"
              >
                {CASH_FLOW_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-bold text-slate-700">Nominal Mutasi (Rp)</label>
                {balanceImpact && (
                  <span className="text-[10px] font-mono text-slate-500">
                    Maks: Rp {balanceImpact.maxAllowed.toLocaleString('id-ID')}
                  </span>
                )}
              </div>
              <input
                type="number"
                min={1}
                step={1}
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
                required
                className={`w-full px-3 py-2 border rounded-xl font-mono font-black text-sm focus:outline-none focus:ring-2 ${
                  balanceImpact?.exceedsMax
                    ? 'border-rose-400 bg-rose-50 text-rose-700 focus:ring-rose-400'
                    : type === 'IN'
                    ? 'border-emerald-300 text-emerald-800 focus:ring-emerald-400'
                    : 'border-rose-300 text-rose-800 focus:ring-amber-400'
                }`}
              />
              {parsedAmount !== oldAmount && (
                <div className="text-[10px] font-mono text-amber-700 mt-1">
                  Semula: Rp {oldAmount.toLocaleString('id-ID')} (Selisih:{' '}
                  {parsedAmount - oldAmount >= 0 ? '+' : ''}
                  Rp {(parsedAmount - oldAmount).toLocaleString('id-ID')})
                </div>
              )}
            </div>
          </div>

          {/* Row 3: Party Name & Reference No */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Pihak Terkait (PBF / Pasien / Mitra)</label>
              <input
                type="text"
                value={partyName}
                onChange={(e) => setPartyName(e.target.value)}
                required
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">No. Referensi / Faktur</label>
              <input
                type="text"
                value={referenceNo}
                onChange={(e) => setReferenceNo(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>
          </div>

          {/* Row 4: Payment Method & Petugas */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Metode Pembayaran</label>
              {methodOptionValues.length > 0 ? (
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl font-semibold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                >
                  {methodOptionValues.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  placeholder="Contoh: Kas Apotek (Tunai) / Transfer Bank"
                  required
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              )}
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Petugas</label>
              <input
                type="text"
                value={petugas}
                onChange={(e) => setPetugas(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>
          </div>

          {/* Row 5: Description */}
          <div>
            <label className="block font-bold text-slate-700 mb-1">Keterangan / Catatan Mutasi</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Catatan transaksi atau bukti transfer..."
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400 resize-none"
            />
          </div>

          {/* Row 6: Mandatory Correction Reason */}
          <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200">
            <label className="block font-black text-amber-950 mb-1">
              Alasan Koreksi / Pembatalan <span className="text-rose-600">*</span>
            </label>
            <input
              type="text"
              value={correctionReason}
              onChange={(e) => setCorrectionReason(e.target.value)}
              placeholder="Contoh: Salah ketik nominal / salah pilih rekening / input ganda..."
              required
              className="w-full px-3 py-2 bg-white border border-amber-300 rounded-xl text-slate-800 font-medium focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
            <p className="text-[10px] text-amber-800 mt-1">
              Tercatat otomatis pada Log Audit untuk menjaga akuntabilitas pembukuan kas apotek.
            </p>
          </div>

          {/* Danger Zone: Cancel / Delete Cash Flow Entry */}
          <div className="border-t border-slate-200 pt-3">
            {!confirmDeleteOpen ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => {
                    setFormError(null);
                    setConfirmDeleteOpen(true);
                  }}
                  className="px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Batalkan & Hapus Mutasi Ini</span>
                </button>
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={isSaving}
                    className="px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold transition cursor-pointer disabled:opacity-50"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSaving || Boolean(balanceImpact?.exceedsMax)}
                    className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black shadow-xs flex items-center gap-2 transition cursor-pointer disabled:opacity-50"
                  >
                    {isSaving ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Menyimpan & Sinkron...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Simpan Koreksi</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-300 space-y-2.5">
                <div className="flex items-start gap-2 text-rose-900">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <div className="space-y-1">
                    <p className="font-black">Konfirmasi Hapus Mutasi Kas #{record.id}</p>
                    <p className="text-[11px] text-rose-800">
                      Mutasi sebesar <strong>Rp {oldAmount.toLocaleString('id-ID')}</strong> akan dihapus permanen dari Buku Kas & Supabase.
                      {balanceImpact && (
                        <>
                          {' '}
                          Saldo terbayar pada <strong>{balanceImpact.label}</strong> akan dikembalikan menjadi{' '}
                          <strong>Rp {balanceImpact.deletePaid.toLocaleString('id-ID')}</strong> (Sisa:{' '}
                          <strong>Rp {balanceImpact.deleteRemaining.toLocaleString('id-ID')}</strong> · Status:{' '}
                          <strong>{balanceImpact.deleteStatus}</strong>).
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => setConfirmDeleteOpen(false)}
                    className="px-3.5 py-1.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold cursor-pointer"
                  >
                    Batal Hapus
                  </button>
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleConfirmDelete}
                    className="px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isSaving ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Menghapus...</span>
                      </>
                    ) : (
                      <>
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Ya, Hapus & Sinkron Supabase</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
