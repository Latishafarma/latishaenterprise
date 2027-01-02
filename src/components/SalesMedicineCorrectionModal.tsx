import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Package,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X
} from 'lucide-react';
import { CartItem, Medicine, SalesDiscount, Transaction } from '../types';
import {
  isStockProductCartItem,
  resolveMedicineUnitSellPriceForTrxType
} from '../utils/apjCorrectionHelper';
import { getMedicineUnitOptions, resolveMedicineUnitFactor } from '../utils/unitConversionHelper';
import { validateCartItemsBelowHpp, SalesHppChannel } from '../utils/salesHppGuard';

interface EditableSalesRow {
  rowKey: string;
  originalMedicineId?: string;
  originalMedicineName?: string;
  item: CartItem;
}

interface SalesMedicineCorrectionModalProps {
  transaction: Transaction;
  medicines: Medicine[];
  salesDiscounts?: SalesDiscount[];
  onClose: () => void;
  onConfirm: (payload: {
    transactionId: string;
    nextItems: CartItem[];
    reason: string;
    explicitSwaps: { oldMedicineId: string; oldName: string; newItem: CartItem }[];
  }) => void;
}

export const SalesMedicineCorrectionModal: React.FC<SalesMedicineCorrectionModalProps> = ({
  transaction,
  medicines,
  salesDiscounts = [],
  onClose,
  onConfirm
}) => {
  const medById = useMemo(() => new Map(medicines.map((m) => [m.id, m])), [medicines]);

  const preservedNonProductItems = useMemo(
    () =>
      (transaction.items || []).filter(
        (it) => !isStockProductCartItem(it) || Boolean(it.isRacikan) || Boolean(it.isEresepSummary)
      ),
    [transaction.items]
  );

  const [rows, setRows] = useState<EditableSalesRow[]>(() =>
    (transaction.items || [])
      .filter((it) => isStockProductCartItem(it) && !it.isRacikan && !it.isEresepSummary)
      .map((it, idx) => ({
        rowKey: `row-${idx}-${it.id}`,
        originalMedicineId: it.id,
        originalMedicineName: it.name,
        item: { ...it }
      }))
  );

  const [reason, setReason] = useState('Koreksi salah pilih obat oleh petugas');
  const [swappingRowKey, setSwappingRowKey] = useState<string | null>(null);
  const [isAddingNewRow, setIsAddingNewRow] = useState(false);
  const [medSearch, setMedSearch] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filteredMedicines = useMemo(() => {
    const q = medSearch.trim().toLowerCase();
    const list = q
      ? medicines.filter(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            (m.barcode || '').toLowerCase().includes(q) ||
            (m.kekuatan || '').toLowerCase().includes(q) ||
            (m.category || '').toLowerCase().includes(q)
        )
      : medicines;
    return list.slice(0, 35);
  }, [medicines, medSearch]);

  const handleSelectReplacementMedicine = (rowKey: string, med: Medicine) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.rowKey !== rowKey) return row;
        const unit = med.satuanKecil || med.unit || 'Unit';
        const { unitPrice, unitHpp } = resolveMedicineUnitSellPriceForTrxType(
          med,
          transaction.type,
          unit
        );
        const qty = Math.max(1, Number(row.item.qty) || 1);
        const tuslah = Math.max(0, Number(row.item.tuslah) || 0);
        const embalase = Math.max(0, Number(row.item.embalase) || 0);
        const discount = Math.min(unitPrice * qty, Math.max(0, Number(row.item.discount) || 0));
        return {
          ...row,
          item: {
            ...row.item,
            id: med.id,
            name: med.name,
            kekuatan: med.kekuatan,
            batchNo: med.batchNo || '-',
            expDate: med.expDate || '',
            unit,
            qty,
            price: unitPrice,
            hpp: unitHpp,
            discount,
            subtotal: Math.max(0, unitPrice * qty + tuslah + embalase - discount)
          }
        };
      })
    );
    setSwappingRowKey(null);
    setMedSearch('');
    setErrorMsg(null);
  };

  const handleAddMedicineRow = (med: Medicine) => {
    const unit = med.satuanKecil || med.unit || 'Unit';
    const { unitPrice, unitHpp } = resolveMedicineUnitSellPriceForTrxType(
      med,
      transaction.type,
      unit
    );
    const newItem: CartItem = {
      id: med.id,
      name: med.name,
      kekuatan: med.kekuatan,
      batchNo: med.batchNo || '-',
      expDate: med.expDate || '',
      qty: 1,
      unit,
      tuslah: 0,
      price: unitPrice,
      discount: 0,
      subtotal: unitPrice,
      hpp: unitHpp
    };
    setRows((prev) => [
      ...prev,
      {
        rowKey: `new-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        item: newItem
      }
    ]);
    setIsAddingNewRow(false);
    setMedSearch('');
    setErrorMsg(null);
  };

  const handleUpdateRowField = (
    rowKey: string,
    field: 'qty' | 'unit' | 'price' | 'discount',
    rawVal: string | number
  ) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.rowKey !== rowKey) return row;
        const med = medById.get(row.item.id);
        let nextQty = row.item.qty;
        let nextUnit = row.item.unit;
        let nextPrice = row.item.price;
        let nextHpp = row.item.hpp;
        let nextDiscount = row.item.discount || 0;
        const tuslah = Number(row.item.tuslah) || 0;
        const embalase = Number(row.item.embalase) || 0;

        if (field === 'qty') {
          nextQty = Math.max(1, Math.round(Number(rawVal) || 1));
        } else if (field === 'unit') {
          nextUnit = String(rawVal || '').trim() || row.item.unit;
          if (med) {
            const priced = resolveMedicineUnitSellPriceForTrxType(med, transaction.type, nextUnit);
            nextPrice = priced.unitPrice;
            nextHpp = priced.unitHpp;
          }
        } else if (field === 'price') {
          nextPrice = Math.max(0, Math.round(Number(rawVal) || 0));
        } else if (field === 'discount') {
          nextDiscount = Math.max(0, Math.round(Number(rawVal) || 0));
        }

        const gross = nextPrice * nextQty + tuslah + embalase;
        const safeDiscount = Math.min(gross, nextDiscount);
        return {
          ...row,
          item: {
            ...row.item,
            qty: nextQty,
            unit: nextUnit,
            price: nextPrice,
            hpp: nextHpp,
            discount: safeDiscount,
            subtotal: Math.max(0, gross - safeDiscount)
          }
        };
      })
    );
  };

  const handleRemoveRow = (rowKey: string) => {
    setRows((prev) => prev.filter((r) => r.rowKey !== rowKey));
  };

  // Real-time preview of stock deltas and financial impact
  const previewImpact = useMemo(() => {
    const oldMap = new Map<string, { name: string; baseQty: number; unitLabel: string }>();
    const newMap = new Map<string, { name: string; baseQty: number; unitLabel: string }>();

    (transaction.items || [])
      .filter((it) => isStockProductCartItem(it) && !it.isRacikan && !it.isEresepSummary)
      .forEach((it) => {
        const med = medById.get(it.id);
        const factor = med ? Math.max(1, resolveMedicineUnitFactor(med, it.unit)) : 1;
        const qtyBase = Math.round((Number(it.qty) || 0) * factor);
        const prev = oldMap.get(it.id);
        oldMap.set(it.id, {
          name: med?.name || it.name,
          baseQty: (prev?.baseQty || 0) + qtyBase,
          unitLabel: med?.satuanKecil || med?.unit || it.unit || 'Unit'
        });
      });

    rows.forEach(({ item }) => {
      const med = medById.get(item.id);
      const factor = med ? Math.max(1, resolveMedicineUnitFactor(med, item.unit)) : 1;
      const qtyBase = Math.round((Number(item.qty) || 0) * factor);
      const prev = newMap.get(item.id);
      newMap.set(item.id, {
        name: med?.name || item.name,
        baseQty: (prev?.baseQty || 0) + qtyBase,
        unitLabel: med?.satuanKecil || med?.unit || item.unit || 'Unit'
      });
    });

    const deltas: { medId: string; name: string; delta: number; unitLabel: string }[] = [];
    const allIds = new Set([...oldMap.keys(), ...newMap.keys()]);
    allIds.forEach((id) => {
      const oldQty = oldMap.get(id)?.baseQty || 0;
      const newQty = newMap.get(id)?.baseQty || 0;
      const stockDelta = oldQty - newQty; // + = stok bertambah kembali, - = stok dipotong
      if (stockDelta !== 0) {
        const meta = newMap.get(id) || oldMap.get(id)!;
        deltas.push({
          medId: id,
          name: meta.name,
          delta: stockDelta,
          unitLabel: meta.unitLabel
        });
      }
    });

    const nextCombinedItems = [...rows.map((r) => r.item), ...preservedNonProductItems];
    const nextSubtotal = nextCombinedItems.reduce(
      (s, it) => s + Math.max(0, Math.round(Number(it.subtotal) || 0)),
      0
    );
    const trxDisc = Math.min(nextSubtotal, Math.max(0, Math.round(Number(transaction.discount) || 0)));
    const netBeforeTax = Math.max(0, nextSubtotal - trxDisc);
    const nextPpn = transaction.usePpn ? Math.round(netBeforeTax * 0.11) : 0;
    const nextTotal = Math.max(
      0,
      netBeforeTax +
        nextPpn +
        Math.max(0, Math.round(Number(transaction.serviceCharge) || 0)) +
        Math.max(0, Math.round(Number(transaction.shippingFee) || 0)) +
        Math.max(0, Math.round(Number(transaction.chargeCC) || 0)) +
        Math.round(Number(transaction.pembulatan) || 0)
    );

    const hasAnyChange =
      deltas.length > 0 ||
      nextTotal !== transaction.total ||
      JSON.stringify(
        (transaction.items || []).filter(
          (it) => isStockProductCartItem(it) && !it.isRacikan && !it.isEresepSummary
        )
      ) !== JSON.stringify(rows.map((r) => r.item));

    return {
      deltas,
      nextTotal,
      diffTotal: nextTotal - (Number(transaction.total) || 0),
      hasAnyChange
    };
  }, [transaction, rows, preservedNonProductItems, medById]);

  const correctionHppValidation = useMemo(() => {
    const channel: SalesHppChannel =
      transaction.type === 'KLINIK'
        ? 'KLINIK'
        : transaction.type === 'REGULER'
        ? 'REGULER'
        : 'MITRA';
    const nextCombined = [...rows.map((r) => r.item), ...preservedNonProductItems];
    const perItemDiscSum = nextCombined.reduce((s, it) => s + Math.max(0, Number(it.discount) || 0), 0);
    const headerOnlyDisc = Math.max(0, (Number(transaction.discount) || 0) - perItemDiscSum);
    return validateCartItemsBelowHpp({
      cart: nextCombined,
      medicines,
      salesDiscounts,
      activeChannel: channel,
      overallDiscount: headerOnlyDisc,
      contextLabel: 'Koreksi Transaksi Penjualan'
    });
  }, [rows, preservedNonProductItems, medicines, salesDiscounts, transaction.type, transaction.discount]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setErrorMsg('Alasan koreksi wajib diisi untuk catatan Audit Trail & Kartu Stok.');
      return;
    }
    if (rows.length === 0 && preservedNonProductItems.length === 0) {
      setErrorMsg('Transaksi minimal harus memiliki 1 item. Gunakan fitur Batalkan jika ingin membatalkan seluruh transaksi.');
      return;
    }
    if (!previewImpact.hasAnyChange) {
      setErrorMsg('Belum ada perubahan obat, jumlah, satuan, atau harga pada transaksi ini.');
      return;
    }
    if (!correctionHppValidation.isValid) {
      setErrorMsg(
        correctionHppValidation.errorMessage ||
          'Koreksi ditolak! Produk tidak boleh dijual di bawah HPP kecuali terdaftar pada Manajemen Diskon & Promo.'
      );
      return;
    }

    const explicitSwaps = rows
      .filter((r) => r.originalMedicineId && r.originalMedicineId !== r.item.id)
      .map((r) => ({
        oldMedicineId: r.originalMedicineId!,
        oldName: r.originalMedicineName || r.originalMedicineId!,
        newItem: r.item
      }));

    const nextItems: CartItem[] = [...rows.map((r) => r.item), ...preservedNonProductItems];
    onConfirm({
      transactionId: transaction.id,
      nextItems,
      reason: reason.trim(),
      explicitSwaps
    });
  };

  return (
    <div className="fixed inset-0 z-[70] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-amber-600 to-orange-600 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-white/15 shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-extrabold tracking-tight truncate">
                Koreksi Obat Transaksi Penjualan (Khusus APJ / Owner)
              </h3>
              <p className="text-xs text-amber-100 truncate">
                #{transaction.id} • {transaction.date} • {transaction.customerName || 'Reguler'} ({transaction.type})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/20 transition cursor-pointer"
            aria-label="Tutup modal koreksi"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Info banner */}
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">Rekonsiliasi Otomatis Menyeluruh:</span> Saat disimpan, stok obat salah dikembalikan ke Master Obat &amp; Batch, stok obat pengganti dipotong FEFO, dan seluruh data terkait (<strong>Kartu Stok/Mutasi, Riwayat Penjualan, Penjualan per Item, Arsip RME/E-Resep terkait, Konsinyasi &amp; Keuangan</strong>) diperbarui otomatis.
            </div>
          </div>

          {(errorMsg || !correctionHppValidation.isValid) && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
              {errorMsg || correctionHppValidation.errorMessage}
            </div>
          )}

          {/* Daftar Item Obat */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <Package className="w-4 h-4 text-amber-600" />
                Daftar Item Obat pada Transaksi ({rows.length})
              </h4>
              <button
                type="button"
                onClick={() => {
                  setIsAddingNewRow((v) => !v);
                  setSwappingRowKey(null);
                  setMedSearch('');
                }}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah Obat
              </button>
            </div>

            {isAddingNewRow && (
              <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-emerald-800">
                    Pilih Obat Tambahan dari Master Data
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsAddingNewRow(false)}
                    className="text-xs text-slate-500 hover:text-slate-700 font-semibold cursor-pointer"
                  >
                    Tutup
                  </button>
                </div>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={medSearch}
                    onChange={(e) => setMedSearch(e.target.value)}
                    placeholder="Ketik nama obat / barcode / zat aktif..."
                    className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-emerald-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                    autoFocus
                  />
                </div>
                <div className="max-h-44 overflow-y-auto divide-y divide-emerald-100 bg-white rounded-lg border border-emerald-200">
                  {filteredMedicines.length === 0 ? (
                    <div className="p-3 text-center text-xs text-slate-400">Obat tidak ditemukan</div>
                  ) : (
                    filteredMedicines.map((med) => {
                      const priced = resolveMedicineUnitSellPriceForTrxType(
                        med,
                        transaction.type,
                        med.satuanKecil || med.unit
                      );
                      return (
                        <button
                          key={med.id}
                          type="button"
                          onClick={() => handleAddMedicineRow(med)}
                          className="w-full text-left px-3 py-2 hover:bg-emerald-50 flex items-center justify-between gap-2 text-xs cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-slate-800 truncate">{med.name}</div>
                            <div className="text-[10px] text-slate-500">
                              Stok: <span className="font-bold text-slate-700">{med.stock} {med.satuanKecil || med.unit}</span> • Batch: {med.batchNo || '-'}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-mono font-bold text-emerald-700">
                              Rp {priced.unitPrice.toLocaleString('id-ID')}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              /{med.satuanKecil || med.unit}
                            </div>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            <div className="space-y-2">
              {rows.length === 0 ? (
                <div className="p-4 rounded-xl border border-dashed border-slate-300 text-center text-xs text-slate-500">
                  Tidak ada item obat stok langsung pada transaksi ini.
                </div>
              ) : (
                rows.map((row) => {
                  const med = medById.get(row.item.id);
                  const unitOptions = getMedicineUnitOptions(med, {
                    order: 'smallest-first',
                    fallbackUnit: row.item.unit || 'Unit'
                  });
                  const isSwapped = Boolean(
                    row.originalMedicineId && row.originalMedicineId !== row.item.id
                  );
                  const isPickingSwap = swappingRowKey === row.rowKey;

                  return (
                    <div
                      key={row.rowKey}
                      className={`p-3 rounded-xl border transition ${
                        isSwapped
                          ? 'bg-amber-50/70 border-amber-300'
                          : 'bg-slate-50/70 border-slate-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-xs text-slate-900">{row.item.name}</span>
                            {isSwapped && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-200 text-amber-900 text-[10px] font-extrabold">
                                Diganti dari: {row.originalMedicineName}
                              </span>
                            )}
                            {!row.originalMedicineId && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                                Obat Baru Ditambahkan
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            Stok Master saat ini:{' '}
                            <span className="font-bold text-slate-700">
                              {med ? `${med.stock} ${med.satuanKecil || med.unit}` : 'Tidak ditemukan di master'}
                            </span>
                            {row.item.batchNo ? ` • Batch: ${row.item.batchNo}` : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setSwappingRowKey(isPickingSwap ? null : row.rowKey);
                              setIsAddingNewRow(false);
                              setMedSearch('');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition"
                          >
                            <RefreshCw className="w-3 h-3" />
                            {isPickingSwap ? 'Batal Ganti' : 'Ganti Obat'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveRow(row.rowKey)}
                            title="Hapus item obat ini dari transaksi"
                            className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 cursor-pointer transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Inline Search Picker to swap medicine */}
                      {isPickingSwap && (
                        <div className="mt-2.5 p-2.5 rounded-lg bg-white border border-indigo-200 space-y-2">
                          <div className="relative">
                            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                            <input
                              type="text"
                              value={medSearch}
                              onChange={(e) => setMedSearch(e.target.value)}
                              placeholder="Cari obat pengganti yang benar (nama / barcode / zat aktif)..."
                              className="w-full pl-8 pr-3 py-1.5 text-xs border border-indigo-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-400"
                              autoFocus
                            />
                          </div>
                          <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-lg">
                            {filteredMedicines.length === 0 ? (
                              <div className="p-2.5 text-center text-xs text-slate-400">
                                Obat tidak ditemukan
                              </div>
                            ) : (
                              filteredMedicines.map((cand) => {
                                const priced = resolveMedicineUnitSellPriceForTrxType(
                                  cand,
                                  transaction.type,
                                  cand.satuanKecil || cand.unit
                                );
                                return (
                                  <button
                                    key={cand.id}
                                    type="button"
                                    onClick={() => handleSelectReplacementMedicine(row.rowKey, cand)}
                                    className="w-full text-left px-2.5 py-1.5 hover:bg-indigo-50 flex items-center justify-between gap-2 text-xs cursor-pointer"
                                  >
                                    <div className="min-w-0">
                                      <div className="font-bold text-slate-800 truncate">{cand.name}</div>
                                      <div className="text-[10px] text-slate-500">
                                        Stok: <span className="font-bold text-slate-700">{cand.stock} {cand.satuanKecil || cand.unit}</span> • HPP Rp {(cand.hpp || 0).toLocaleString('id-ID')}
                                      </div>
                                    </div>
                                    <div className="font-mono font-bold text-indigo-700 shrink-0">
                                      Rp {priced.unitPrice.toLocaleString('id-ID')}
                                    </div>
                                  </button>
                                );
                              })
                            )}
                          </div>
                        </div>
                      )}

                      {/* Editable Qty, Unit, Price, Discount, Subtotal */}
                      <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-5 gap-2 items-end">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Qty</label>
                          <input
                            type="number"
                            min={1}
                            value={row.item.qty}
                            onChange={(e) => handleUpdateRowField(row.rowKey, 'qty', e.target.value)}
                            className="w-full px-2 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Satuan</label>
                          <select
                            value={row.item.unit}
                            onChange={(e) => handleUpdateRowField(row.rowKey, 'unit', e.target.value)}
                            className="w-full px-2 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-500"
                          >
                            {!unitOptions.some((u) => u.unit === row.item.unit) && (
                              <option value={row.item.unit}>{row.item.unit}</option>
                            )}
                            {unitOptions.map((u) => (
                              <option key={u.unit} value={u.unit}>
                                {u.unit} {u.factor > 1 ? `(isi ${u.factor})` : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Harga Satuan (Rp)</label>
                          <input
                            type="number"
                            min={0}
                            value={row.item.price}
                            onChange={(e) => handleUpdateRowField(row.rowKey, 'price', e.target.value)}
                            className="w-full px-2 py-1.5 text-xs font-mono font-bold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Diskon Item (Rp)</label>
                          <input
                            type="number"
                            min={0}
                            value={row.item.discount || 0}
                            onChange={(e) => handleUpdateRowField(row.rowKey, 'discount', e.target.value)}
                            className="w-full px-2 py-1.5 text-xs font-mono font-bold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-500"
                          />
                        </div>
                        <div className="col-span-2 sm:col-span-1 text-right bg-white px-2.5 py-1.5 rounded-lg border border-slate-200">
                          <div className="text-[10px] text-slate-400 font-semibold">Subtotal</div>
                          <div className="text-xs font-mono font-extrabold text-slate-900">
                            Rp {(row.item.subtotal || 0).toLocaleString('id-ID')}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {preservedNonProductItems.length > 0 && (
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                <span className="font-bold text-slate-700">Item Non-Obat / Jasa / Racikan yang tetap dipertahankan:</span>{' '}
                {preservedNonProductItems
                  .map((it) => `${it.name} (Rp ${(it.subtotal || 0).toLocaleString('id-ID')})`)
                  .join(', ')}
              </div>
            )}
          </div>

          {/* Alasan Koreksi */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Alasan Koreksi APJ / Owner <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setErrorMsg(null);
              }}
              placeholder="Contoh: Petugas salah pilih Paracetamol Syrup 60ml seharusnya Drop"
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500"
              required
            />
          </div>

          {/* Live Impact Preview */}
          <div className="p-3.5 rounded-xl bg-slate-900 text-white space-y-2.5">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="text-xs font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                Pratinjau Penyesuaian Stok, Mutasi &amp; Nominal
              </div>
              <div className="flex items-center gap-2 text-xs font-mono">
                <span className="text-slate-400">
                  Total Lama: Rp {(transaction.total || 0).toLocaleString('id-ID')}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-amber-400" />
                <span className="font-extrabold text-emerald-300">
                  Total Baru: Rp {previewImpact.nextTotal.toLocaleString('id-ID')}
                </span>
                {previewImpact.diffTotal !== 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                      previewImpact.diffTotal > 0
                        ? 'bg-emerald-500/20 text-emerald-200'
                        : 'bg-rose-500/20 text-rose-200'
                    }`}
                  >
                    {previewImpact.diffTotal > 0 ? '+' : '-'}Rp{' '}
                    {Math.abs(previewImpact.diffTotal).toLocaleString('id-ID')}
                  </span>
                )}
              </div>
            </div>

            {previewImpact.deltas.length === 0 ? (
              <div className="text-[11px] text-slate-400">
                Belum ada perubahan stok obat. Pilih &ldquo;Ganti Obat&rdquo; atau ubah Qty/Satuan untuk melihat penyesuaian stok otomatis.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {previewImpact.deltas.map((d) => (
                  <div
                    key={d.medId}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] flex items-center justify-between gap-2 ${
                      d.delta > 0
                        ? 'bg-emerald-500/15 border border-emerald-400/30 text-emerald-100'
                        : 'bg-amber-500/15 border border-amber-400/30 text-amber-100'
                    }`}
                  >
                    <span className="truncate font-semibold">{d.name}</span>
                    <span className="font-mono font-extrabold shrink-0">
                      {d.delta > 0 ? `+${d.delta}` : d.delta} {d.unitLabel}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Footer Buttons */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-bold cursor-pointer transition"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={!previewImpact.hasAnyChange}
              className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-extrabold shadow-sm inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <ShieldCheck className="w-4 h-4" />
              Simpan Koreksi &amp; Sesuaikan Semua Data
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
