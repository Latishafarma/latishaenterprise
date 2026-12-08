import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  XCircle,
  ShieldCheck,
  RefreshCw,
  RotateCcw,
  Package,
  X,
  Info,
  TrendingUp,
  TrendingDown,
  Sparkles,
  FileWarning
} from 'lucide-react';
import {
  Medicine,
  StockOpnameBatchRecord,
  StockOpnameItemRecord,
  StockOpnameKind,
  StockOpnameRecord
} from '../types';
import {
  reconcilePendingItemAgainstLiveMedicine,
  ReconciledPendingItemResult
} from '../utils/opnameVerificationHelper';

interface OpnameVerificationModalProps {
  record: StockOpnameRecord;
  medicines: Medicine[];
  isOwnerAdmin: boolean;
  canVerify?: boolean;
  onClose: () => void;
  onApprove: (
    recordId: string,
    editedItems: StockOpnameItemRecord[],
    options?: {
      opnameKind?: StockOpnameKind;
      verificationNotes?: string;
    }
  ) => Promise<{
    success: boolean;
    refNo?: string;
    appliedCount?: number;
    error?: string;
  }>;
  onReject: (
    recordId: string,
    rejectionReason: string
  ) => Promise<{ success: boolean; error?: string }>;
}

interface EditableItemState {
  medicineId: string;
  physicalStock: number;
  hppBesar: number;
  hppKecil: number;
  batches?: StockOpnameBatchRecord[];
  reason: string;
}

export const OpnameVerificationModal: React.FC<OpnameVerificationModalProps> = ({
  record,
  medicines,
  isOwnerAdmin,
  canVerify,
  onClose,
  onApprove,
  onReject
}) => {
  const effectiveCanVerify = canVerify ?? isOwnerAdmin;
  const medById = useMemo(() => {
    const map = new Map<string, Medicine>();
    medicines.forEach((m) => map.set(m.id, m));
    return map;
  }, [medicines]);

  const [selectedKind, setSelectedKind] = useState<StockOpnameKind>(
    record.opnameKind === 'STOK_AWAL' ? 'STOK_AWAL' : 'PENYESUAIAN_STOK'
  );
  const [verificationNotes, setVerificationNotes] = useState('');
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [editableItems, setEditableItems] = useState<Record<string, EditableItemState>>(() => {
    const init: Record<string, EditableItemState> = {};
    (record.items || []).forEach((it) => {
      const med = medicines.find((m) => m.id === it.medicineId);
      const ratio = Math.max(1, Number(med?.rasioKonversi) || 1);
      const hppBesar =
        it.hppBesar !== undefined
          ? Math.max(0, Math.round(it.hppBesar))
          : Math.max(0, Math.round((Number(it.hpp) || 0) * ratio));
      const hppKecil = Math.max(0, Math.round(Number(it.hpp) || Math.round(hppBesar / ratio)));
      init[it.medicineId] = {
        medicineId: it.medicineId,
        physicalStock: Math.max(0, Math.round(Number(it.physicalStock) || 0)),
        hppBesar,
        hppKecil,
        batches: Array.isArray(it.batches)
          ? it.batches.map((b) => ({ ...b }))
          : undefined,
        reason: it.reason || ''
      };
    });
    return init;
  });

  // Compute live reconciliation for every item against real-time Master Obat
  const reconciledRows = useMemo(() => {
    return (record.items || []).map((origItem) => {
      const med = medById.get(origItem.medicineId);
      const edit = editableItems[origItem.medicineId];
      const rec: ReconciledPendingItemResult = reconcilePendingItemAgainstLiveMedicine(
        origItem,
        med,
        edit
          ? {
              physicalStock: edit.physicalStock,
              hppBesar: edit.hppBesar,
              hppKecil: edit.hppKecil,
              batches: edit.batches
            }
          : undefined
      );
      return {
        origItem,
        med,
        edit,
        rec
      };
    });
  }, [record.items, medById, editableItems]);

  const summary = useMemo(() => {
    let totalAnomalies = 0;
    let totalErrorAnomalies = 0;
    let hppChangeCount = 0;
    let liveHppDriftCount = 0;
    let postSubmitSyncCount = 0;
    let newPurchaseBatchCount = 0;
    let totalSurplusNominal = 0;
    let totalDeficitNominal = 0;

    reconciledRows.forEach(({ rec }) => {
      totalAnomalies += rec.anomalies.length;
      totalErrorAnomalies += rec.anomalies.filter((a) => a.severity === 'error').length;
      if (rec.hppWillChangeMaster) hppChangeCount += 1;
      if (rec.liveHppChangedSinceSubmit) liveHppDriftCount += 1;
      if (rec.postSubmitDelta !== 0) postSubmitSyncCount += 1;
      newPurchaseBatchCount += rec.newPostSubmitBatchesCount;
      const nom = rec.pureDifference * rec.proposedHppKecil;
      if (nom > 0) totalSurplusNominal += nom;
      else if (nom < 0) totalDeficitNominal += Math.abs(nom);
    });

    return {
      totalAnomalies,
      totalErrorAnomalies,
      hppChangeCount,
      liveHppDriftCount,
      postSubmitSyncCount,
      newPurchaseBatchCount,
      totalSurplusNominal,
      totalDeficitNominal,
      netNominalDiff: totalSurplusNominal - totalDeficitNominal
    };
  }, [reconciledRows]);

  const updateItemHppBesar = (medicineId: string, rawVal: string) => {
    const med = medById.get(medicineId);
    const ratio = Math.max(1, Number(med?.rasioKonversi) || 1);
    const numBesar = Math.max(0, Math.round(Number(rawVal) || 0));
    const numKecil = Math.round(numBesar / ratio);
    setEditableItems((prev) => ({
      ...prev,
      [medicineId]: {
        ...prev[medicineId],
        hppBesar: numBesar,
        hppKecil: numKecil
      }
    }));
  };

  const updateItemHppKecil = (medicineId: string, rawVal: string) => {
    const med = medById.get(medicineId);
    const ratio = Math.max(1, Number(med?.rasioKonversi) || 1);
    const numKecil = Math.max(0, Math.round(Number(rawVal) || 0));
    const numBesar = Math.round(numKecil * ratio);
    setEditableItems((prev) => ({
      ...prev,
      [medicineId]: {
        ...prev[medicineId],
        hppKecil: numKecil,
        hppBesar: numBesar
      }
    }));
  };

  const resetItemHppToLiveMaster = (medicineId: string, liveHppBesar: number, liveHppKecil: number) => {
    setEditableItems((prev) => ({
      ...prev,
      [medicineId]: {
        ...prev[medicineId],
        hppBesar: liveHppBesar,
        hppKecil: liveHppKecil
      }
    }));
  };

  const handleResetAllHppToMaster = () => {
    setEditableItems((prev) => {
      const next = { ...prev };
      reconciledRows.forEach(({ origItem, rec }) => {
        if (next[origItem.medicineId]) {
          next[origItem.medicineId] = {
            ...next[origItem.medicineId],
            hppBesar: rec.liveHppBesarNow,
            hppKecil: rec.liveHppKecilNow
          };
        }
      });
      return next;
    });
  };

  const updateItemPhysicalStock = (medicineId: string, rawVal: string) => {
    const num = Math.max(0, Math.round(Number(rawVal) || 0));
    setEditableItems((prev) => ({
      ...prev,
      [medicineId]: {
        ...prev[medicineId],
        physicalStock: num
      }
    }));
  };

  const updateBatchPhysicalStock = (medicineId: string, batchIdx: number, rawVal: string) => {
    const num = Math.max(0, Math.round(Number(rawVal) || 0));
    setEditableItems((prev) => {
      const curr = prev[medicineId];
      if (!curr || !Array.isArray(curr.batches)) return prev;
      const nextBatches = curr.batches.map((b, i) => {
        if (i !== batchIdx) return b;
        const sys = Math.round(Number(b.submittedSystemStock ?? b.systemStock ?? 0));
        return {
          ...b,
          physicalStock: num,
          difference: num - sys
        };
      });
      const totalPhys = nextBatches.reduce((sum, b) => sum + Math.max(0, Math.round(b.physicalStock || 0)), 0);
      return {
        ...prev,
        [medicineId]: {
          ...curr,
          batches: nextBatches,
          physicalStock: totalPhys
        }
      };
    });
  };

  const handleApproveClick = async () => {
    if (!effectiveCanVerify) return;
    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      const finalItemsPayload: StockOpnameItemRecord[] = reconciledRows.map(({ origItem, edit, rec }) => ({
        ...origItem,
        physicalStock: rec.verifiedPhysicalStock,
        hpp: rec.proposedHppKecil,
        hppBesar: rec.proposedHppBesar,
        hppUpdated: rec.hppWillChangeMaster,
        batches: edit?.batches ?? origItem.batches,
        reason: edit?.reason || origItem.reason
      }));

      const res = await onApprove(record.id, finalItemsPayload, {
        opnameKind: selectedKind,
        verificationNotes
      });
      if (!res.success) {
        setErrorMsg(res.error || 'Gagal menyetujui ajuan stok opname.');
        setIsSubmitting(false);
        return;
      }
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Terjadi kesalahan saat menyetujui stok opname.');
      setIsSubmitting(false);
    }
  };

  const handleRejectClick = async () => {
    if (!effectiveCanVerify) return;
    if (!rejectionReason.trim()) {
      setErrorMsg('Harap isi alasan penolakan / catatan perbaikan agar petugas mengetahui apa yang harus dicek.');
      return;
    }
    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      const res = await onReject(record.id, rejectionReason.trim());
      if (!res.success) {
        setErrorMsg(res.error || 'Gagal menolak ajuan stok opname.');
        setIsSubmitting(false);
        return;
      }
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Terjadi kesalahan saat menolak ajuan stok opname.');
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-6xl max-h-[94vh] flex flex-col overflow-hidden border border-slate-200 animate-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 px-5 sm:px-6 py-4 text-white flex items-start justify-between gap-3 shrink-0">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-400/20 border border-amber-400/40 text-amber-200 text-[11px] font-extrabold uppercase tracking-wider">
                <ShieldCheck className="w-3.5 h-3.5" />
                {isOwnerAdmin ? 'Verifikasi APJ / Owner' : 'Verifikasi Stok Opname'}
              </span>
              <span className="font-mono text-xs text-slate-300 bg-white/10 px-2.5 py-1 rounded-lg">
                #{record.refNo}
              </span>
            </div>
            <h2 className="text-lg sm:text-xl font-black tracking-tight">
              Pemeriksaan & Persetujuan Stok Opname Petugas
            </h2>
            <p className="text-xs text-slate-300">
              Diajukan oleh <strong className="text-white">{record.petugas}</strong> pada{' '}
              <strong className="text-white">
                {record.date} · {record.time}
              </strong>{' '}
              ({record.items.length} item obat)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition cursor-pointer shrink-0"
            title="Tutup modal verifikasi"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Summary & Alerts Strip */}
        <div className="px-5 sm:px-6 py-3 bg-slate-50 border-b border-slate-200 space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Kind selector (editable by APJ/Owner before approval) */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-600">Jenis Opname Final:</span>
              <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5">
                <button
                  type="button"
                  disabled={!effectiveCanVerify}
                  onClick={() => setSelectedKind('PENYESUAIAN_STOK')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    selectedKind === 'PENYESUAIAN_STOK'
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Penyesuaian Stok
                </button>
                <button
                  type="button"
                  disabled={!effectiveCanVerify}
                  onClick={() => setSelectedKind('STOK_AWAL')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    selectedKind === 'STOK_AWAL'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Stok Awal
                </button>
              </div>
            </div>

            {/* Quick HPP reset & net diff summary */}
            <div className="flex flex-wrap items-center gap-2">
              {effectiveCanVerify && summary.hppChangeCount > 0 && (
                <button
                  type="button"
                  onClick={handleResetAllHppToMaster}
                  className="px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                  title="Kembalikan seluruh HPP usulan petugas ke HPP Master Live saat ini"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Tolak Semua Perubahan HPP ({summary.hppChangeCount})
                </button>
              )}
              <div className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs flex items-center gap-2">
                <span className="text-slate-500 font-semibold">Selisih Bersih (HPP):</span>
                <span
                  className={`font-mono font-black ${
                    summary.netNominalDiff > 0
                      ? 'text-emerald-700'
                      : summary.netNominalDiff < 0
                      ? 'text-rose-700'
                      : 'text-slate-700'
                  }`}
                >
                  {summary.netNominalDiff >= 0 ? '+' : '-'}Rp{' '}
                  {Math.abs(summary.netNominalDiff).toLocaleString('id-ID')}
                </span>
              </div>
            </div>
          </div>

          {/* Info banners: Post-Submit Auto-Sync, Live HPP Drift, Anomalies */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {summary.postSubmitSyncCount > 0 && (
              <div className="px-3 py-2 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-xs flex items-start gap-2">
                <RefreshCw className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">
                    Auto-Sinkron Transaksi Pasca Pengajuan ({summary.postSubmitSyncCount} obat):
                  </span>{' '}
                  Terjadi transaksi penjualan/pembelian setelah petugas mengirim ajuan. Sistem otomatis
                  menghitung <strong>Stok Akhir Efektif</strong> tanpa menimpa penjualan maupun pembelian
                  {summary.newPurchaseBatchCount > 0
                    ? ` (+${summary.newPurchaseBatchCount} batch pembelian baru dipertahankan utuh).`
                    : '.'}
                </div>
              </div>
            )}

            {summary.totalAnomalies > 0 && (
              <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-start gap-2">
                <FileWarning className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">
                    Deteksi Anomali HPP ({summary.totalAnomalies} peringatan
                    {summary.totalErrorAnomalies > 0 ? `, ${summary.totalErrorAnomalies} kritis` : ''}):
                  </span>{' '}
                  Mohon cek kolom HPP bertanda merah/kuning sebelum menekan <strong>Setujui & Terapkan</strong>.
                </div>
              </div>
            )}

            {summary.liveHppDriftCount > 0 && (
              <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">
                    HPP Master Berubah Sejak Pengajuan ({summary.liveHppDriftCount} obat):
                  </span>{' '}
                  Ada transaksi pembelian baru yang memperbarui HPP Master setelah petugas mengajukan opname.
                  Klik <em>"Pakai HPP Live"</em> jika ingin mempertahankan HPP dari faktur terbaru.
                </div>
              </div>
            )}

            {summary.postSubmitSyncCount === 0 && summary.totalAnomalies === 0 && (
              <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-start gap-2 md:col-span-2">
                <Info className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  Anda dapat mengoreksi <strong>Jumlah Fisik</strong> per batch maupun <strong>HPP Satuan Besar/Kecil</strong> secara langsung di tabel bawah sebelum menyetujui.
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Item Review Table */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-3">
          {reconciledRows.map(({ origItem, med, edit, rec }, idx) => {
            const ratio = Math.max(1, Number(med?.rasioKonversi) || 1);
            const unitBesar = med?.satuanBesar || med?.unit || 'Box';
            const unitKecil = med?.satuanKecil || origItem.unit || 'Unit';
            const hasErrors = rec.anomalies.some((a) => a.severity === 'error');
            const hasWarnings = rec.anomalies.length > 0;
            const nominalDiff = rec.pureDifference * rec.proposedHppKecil;

            return (
              <div
                key={origItem.medicineId}
                className={`rounded-2xl border p-4 transition ${
                  hasErrors
                    ? 'border-rose-300 bg-rose-50/40'
                    : hasWarnings || rec.hppWillChangeMaster
                    ? 'border-amber-300 bg-amber-50/30'
                    : 'border-slate-200 bg-white'
                }`}
              >
                {/* Row Top Header */}
                <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-100">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-mono font-bold text-slate-400">#{idx + 1}</span>
                      <h4 className="font-extrabold text-slate-900 text-sm sm:text-base truncate">
                        {origItem.medicineName}
                      </h4>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                        1 {unitBesar} = {ratio} {unitKecil}
                      </span>
                      {rec.hppWillChangeMaster && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-extrabold uppercase">
                          <Sparkles className="w-3 h-3" />
                          Perubahan HPP — Perlu Cek APJ
                        </span>
                      )}
                      {rec.postSubmitDelta !== 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-100 text-sky-800 border border-sky-300 text-[10px] font-extrabold">
                          <RefreshCw className="w-3 h-3" />
                          Pasca Ajuan: {rec.postSubmitDelta > 0 ? '+' : ''}
                          {rec.postSubmitDelta} {unitKecil}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Pure Diff & Nominal */}
                  <div className="flex items-center gap-2 shrink-0">
                    <div
                      className={`px-2.5 py-1 rounded-xl text-xs font-extrabold flex items-center gap-1 ${
                        rec.pureDifference > 0
                          ? 'bg-emerald-100 text-emerald-800'
                          : rec.pureDifference < 0
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {rec.pureDifference > 0 ? (
                        <TrendingUp className="w-3.5 h-3.5" />
                      ) : rec.pureDifference < 0 ? (
                        <TrendingDown className="w-3.5 h-3.5" />
                      ) : null}
                      <span>
                        Selisih: {rec.pureDifference > 0 ? '+' : ''}
                        {rec.pureDifference} {unitKecil}
                      </span>
                    </div>
                    <div className="px-2.5 py-1 rounded-xl bg-slate-900 text-white text-xs font-mono font-bold">
                      {nominalDiff >= 0 ? '+' : '-'}Rp {Math.abs(nominalDiff).toLocaleString('id-ID')}
                    </div>
                  </div>
                </div>

                {/* Grid: Stock Reconciliation (Left) & HPP Review (Right) */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-3">
                  {/* Left: Stock & Batch Reconciliation */}
                  <div className="lg:col-span-6 space-y-2.5">
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
                        <span className="block text-[10px] font-bold text-slate-500 uppercase">
                          Sistem Saat Ajuan (T1)
                        </span>
                        <span className="font-mono font-black text-slate-800 text-sm">
                          {rec.submittedSystemStock} {unitKecil}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl bg-sky-50 border border-sky-200">
                        <span className="block text-[10px] font-bold text-sky-700 uppercase">
                          Sistem Live (T2)
                        </span>
                        <span className="font-mono font-black text-sky-900 text-sm">
                          {rec.liveSystemStockNow} {unitKecil}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl bg-indigo-50 border border-indigo-200">
                        <span className="block text-[10px] font-bold text-indigo-700 uppercase">
                          Stok Akhir Efektif
                        </span>
                        <span className="font-mono font-black text-indigo-900 text-sm">
                          {rec.effectiveFinalStock} {unitKecil}
                        </span>
                      </div>
                    </div>

                    {/* Batch or Single Physical Input */}
                    {edit?.batches && edit.batches.length > 0 ? (
                      <div className="space-y-1.5">
                        <span className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                          <Package className="w-3.5 h-3.5 text-indigo-600" />
                          Rincian Fisik per Batch (Bisa Dikoreksi APJ/Owner):
                        </span>
                        <div className="space-y-1.5">
                          {edit.batches.map((b, bIdx) => {
                            const matchedRecBatch = rec.effectiveBatches[bIdx];
                            return (
                              <div
                                key={`${origItem.medicineId}-b-${bIdx}`}
                                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                              >
                                <div className="min-w-0">
                                  <span className="font-mono font-bold text-slate-800">
                                    Batch: {b.batchNo || '-'}
                                  </span>
                                  <span className="text-slate-500 ml-2">
                                    ED: {b.expDate || '-'}
                                  </span>
                                  <span className="block text-[10px] text-slate-500">
                                    Sis. T1: {b.submittedSystemStock ?? b.systemStock}
                                    {matchedRecBatch && matchedRecBatch.postSubmitDelta !== 0
                                      ? ` · Mutasi T1→T2: ${
                                          matchedRecBatch.postSubmitDelta > 0 ? '+' : ''
                                        }${matchedRecBatch.postSubmitDelta} → Akhir: ${
                                          matchedRecBatch.effectiveFinalStock
                                        }`
                                      : ''}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[10px] font-bold text-slate-500">Fisik:</span>
                                  <input
                                    type="number"
                                    min={0}
                                    disabled={!effectiveCanVerify}
                                    value={b.physicalStock}
                                    onChange={(e) =>
                                      updateBatchPhysicalStock(origItem.medicineId, bIdx, e.target.value)
                                    }
                                    className="w-20 px-2 py-1 rounded-lg border border-slate-300 bg-white font-mono font-bold text-right text-slate-900 focus:ring-2 focus:ring-indigo-500 outline-none"
                                  />
                                  <span className="text-[11px] text-slate-500">{unitKecil}</span>
                                </div>
                              </div>
                            );
                          })}

                          {/* Highlight new post-submit purchase batches preserved automatically */}
                          {rec.effectiveBatches
                            .filter((b) => b.isNewPostSubmitBatch)
                            .map((nb, nbIdx) => (
                              <div
                                key={`new-batch-${nbIdx}`}
                                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900"
                              >
                                <div>
                                  <span className="font-mono font-bold">Batch Pembelian Baru: {nb.batchNo}</span>
                                  <span className="ml-2 text-emerald-700">ED: {nb.expDate || '-'}</span>
                                  <span className="block text-[10px] text-emerald-700">
                                    Masuk dari pembelian setelah ajuan opname — dipertahankan otomatis
                                  </span>
                                </div>
                                <span className="font-mono font-black text-emerald-800">
                                  +{nb.effectiveFinalStock} {unitKecil}
                                </span>
                              </div>
                            ))}
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200">
                        <span className="text-xs font-bold text-slate-700">
                          Hitung Fisik Terverifikasi ({unitKecil}):
                        </span>
                        <input
                          type="number"
                          min={0}
                          disabled={!effectiveCanVerify}
                          value={edit?.physicalStock ?? rec.verifiedPhysicalStock}
                          onChange={(e) => updateItemPhysicalStock(origItem.medicineId, e.target.value)}
                          className="w-28 px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono font-bold text-right text-slate-900 focus:ring-2 focus:ring-indigo-500 outline-none"
                        />
                      </div>
                    )}
                  </div>

                  {/* Right: HPP Review, Drift Alert & Anomaly Detection */}
                  <div className="lg:col-span-6 space-y-2.5">
                    <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wide">
                          Verifikasi HPP (Master vs Usulan Petugas)
                        </span>
                        {effectiveCanVerify && rec.hppWillChangeMaster && (
                          <button
                            type="button"
                            onClick={() =>
                              resetItemHppToLiveMaster(
                                origItem.medicineId,
                                rec.liveHppBesarNow,
                                rec.liveHppKecilNow
                              )
                            }
                            className="text-[11px] font-bold text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100 px-2 py-0.5 rounded-lg flex items-center gap-1 cursor-pointer transition"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Pakai HPP Master Live
                          </button>
                        )}
                      </div>

                      {/* Reference strip: T1 Master vs T2 Live Master */}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 bg-slate-50 px-2.5 py-1.5 rounded-lg">
                        <span>
                          Master Saat Ajuan:{' '}
                          <strong className="font-mono text-slate-800">
                            Rp {rec.submittedHppBesar.toLocaleString('id-ID')}/{unitBesar}
                          </strong>{' '}
                          (Rp {rec.submittedHppKecil.toLocaleString('id-ID')}/{unitKecil})
                        </span>
                        {rec.liveHppChangedSinceSubmit && (
                          <span className="text-amber-700 font-bold">
                            Master Live Sekarang:{' '}
                            <strong className="font-mono">
                              Rp {rec.liveHppBesarNow.toLocaleString('id-ID')}/{unitBesar}
                            </strong>{' '}
                            (Berubah dari pembelian baru!)
                          </span>
                        )}
                      </div>

                      {/* Editable 2-way HPP inputs */}
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                            HPP Final / {unitBesar}
                          </label>
                          <div className="relative">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-mono">
                              Rp
                            </span>
                            <input
                              type="number"
                              min={0}
                              disabled={!effectiveCanVerify}
                              value={edit?.hppBesar ?? rec.proposedHppBesar}
                              onChange={(e) => updateItemHppBesar(origItem.medicineId, e.target.value)}
                              className={`w-full pl-8 pr-2.5 py-1.5 rounded-xl border font-mono text-xs font-bold outline-none focus:ring-2 ${
                                hasErrors
                                  ? 'border-rose-400 bg-rose-50 text-rose-900 focus:ring-rose-500'
                                  : rec.hppWillChangeMaster
                                  ? 'border-amber-400 bg-amber-50 text-amber-900 focus:ring-amber-500'
                                  : 'border-slate-300 bg-white text-slate-900 focus:ring-indigo-500'
                              }`}
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                            HPP Final / {unitKecil}
                          </label>
                          <div className="relative">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-mono">
                              Rp
                            </span>
                            <input
                              type="number"
                              min={0}
                              disabled={!effectiveCanVerify}
                              value={edit?.hppKecil ?? rec.proposedHppKecil}
                              onChange={(e) => updateItemHppKecil(origItem.medicineId, e.target.value)}
                              className={`w-full pl-8 pr-2.5 py-1.5 rounded-xl border font-mono text-xs font-bold outline-none focus:ring-2 ${
                                hasErrors
                                  ? 'border-rose-400 bg-rose-50 text-rose-900 focus:ring-rose-500'
                                  : rec.hppWillChangeMaster
                                  ? 'border-amber-400 bg-amber-50 text-amber-900 focus:ring-amber-500'
                                  : 'border-slate-300 bg-white text-slate-900 focus:ring-indigo-500'
                              }`}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Price Impact Preview */}
                      {rec.hppWillChangeMaster && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-indigo-50/70 border border-indigo-200 px-2.5 py-1.5 rounded-lg text-indigo-900">
                          <span>Dampak Harga Jual Reguler ({unitKecil}):</span>
                          <span className="font-mono font-bold">
                            Rp {Math.round(Number(med?.sellPrice || origItem.sellPrice || 0)).toLocaleString('id-ID')}{' '}
                            → Rp {rec.estimatedSellPrice.toLocaleString('id-ID')}
                          </span>
                        </div>
                      )}

                      {/* Anomaly Warning List */}
                      {rec.anomalies.length > 0 && (
                        <div className="space-y-1">
                          {rec.anomalies.map((an, aIdx) => (
                            <div
                              key={aIdx}
                              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-start gap-1.5 ${
                                an.severity === 'error'
                                  ? 'bg-rose-100 text-rose-800 border border-rose-300'
                                  : 'bg-amber-100 text-amber-900 border border-amber-300'
                              }`}
                            >
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                              <span>{an.message}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer Actions */}
        <div className="px-5 sm:px-6 py-4 bg-slate-50 border-t border-slate-200 space-y-3 shrink-0">
          {errorMsg && (
            <div className="px-3.5 py-2.5 rounded-xl bg-rose-100 border border-rose-300 text-rose-800 text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {effectiveCanVerify && showRejectBox ? (
            <div className="space-y-2.5 bg-rose-50 border border-rose-200 rounded-2xl p-3.5">
              <label className="block text-xs font-extrabold text-rose-900">
                Alasan Penolakan / Catatan Perbaikan untuk Petugas ({record.petugas}):
              </label>
              <textarea
                rows={2}
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="Contoh: HPP Box Paracetamol tertukar dengan HPP Strip, mohon hitung ulang & cek faktur..."
                className="w-full px-3 py-2 rounded-xl border border-rose-300 bg-white text-xs text-slate-800 outline-none focus:ring-2 focus:ring-rose-500"
              />
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => {
                    setShowRejectBox(false);
                    setErrorMsg(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold hover:bg-slate-100 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleRejectClick}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  <XCircle className="w-4 h-4" />
                  <span>{isSubmitting ? 'Memproses...' : 'Konfirmasi Tolak Ajuan'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              {effectiveCanVerify ? (
                <input
                  type="text"
                  value={verificationNotes}
                  onChange={(e) => setVerificationNotes(e.target.value)}
                  placeholder="Catatan verifikasi (opsional)..."
                  className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                />
              ) : (
                <p className="text-xs text-slate-600 font-medium">
                  Menunggu pemeriksaan & persetujuan oleh <strong>APJ / Owner atau Verifikator berwenang</strong>.
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isSubmitting}
                  className="px-4 py-2.5 rounded-xl bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs font-bold cursor-pointer"
                >
                  Tutup
                </button>

                {effectiveCanVerify && (
                  <>
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => {
                        setShowRejectBox(true);
                        setErrorMsg(null);
                      }}
                      className="px-4 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-300 text-rose-700 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Tolak / Kembalikan</span>
                    </button>

                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={handleApproveClick}
                      className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-lg shadow-emerald-600/25 cursor-pointer transition"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {isSubmitting ? 'Menerapkan...' : 'Setujui & Terapkan ke Sistem'}
                      </span>
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
