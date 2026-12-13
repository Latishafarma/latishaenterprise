import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Package,
  Plus,
  Search,
  Stethoscope,
  Trash2,
  X
} from 'lucide-react';
import { Medicine, PrescriptionItem } from '../types';
import { MedicineCategorySymbol } from './MedicineCategorySymbol';
import { getMedicineUnitOptions, resolveMedicineUnitFactor } from '../utils/unitConversionHelper';
import { useFacilityProfiles } from '../utils/facilityProfileHelper';

export const isAlkesOrBmhpMedicine = (
  med?: Pick<Medicine, 'category' | 'kelas' | 'form' | 'name'> | null
): boolean => {
  if (!med) return false;
  const catLower = (med.category || '').trim().toLowerCase();
  const kelasLower = (med.kelas || '').trim().toLowerCase();
  const formLower = (med.form || '').trim().toLowerCase();
  const combined = `${catLower} ${kelasLower} ${formLower}`;

  return (
    combined.includes('alat kesehatan') ||
    /\balkes\b/.test(combined) ||
    /\bbhp\b/.test(combined) ||
    /\bbmhp\b/.test(combined) ||
    combined.includes('bahan habis pakai') ||
    combined.includes('bahan medis habis pakai') ||
    combined.includes('alat medis') ||
    combined.includes('perbekalan kesehatan') ||
    catLower === 'alk'
  );
};

const resolveAlkesPriceByTier = (
  med: Medicine,
  priceTier: 'Harga Jual 1' | 'Harga Jual 2' | 'Harga Jual 3',
  targetUnit?: string
): number => {
  const factor = resolveMedicineUnitFactor(med, targetUnit);
  let baseKecil = Number(med.sellPrice) || 0;
  if (priceTier === 'Harga Jual 3') {
    baseKecil = Number(med.sellPriceMitra) || Math.round(baseKecil * 0.9);
  } else if (priceTier === 'Harga Jual 2') {
    baseKecil = Number(med.sellPriceKlinik) || Math.round(baseKecil * 0.95);
  }
  return factor > 1 ? Math.round(baseKecil * factor) : baseKecil;
};

const COMMON_ALKES_USAGE_OPTIONS = [
  'Tindakan Medis',
  'Perawatan Luka',
  'Injeksi / Infus',
  'Nebulizer / Oksigen',
  'BHP Habis Pakai'
];

const createEmptyAlkesRow = (): PrescriptionItem => ({
  medicineId: '',
  name: '',
  qty: 1,
  unit: 'Pcs',
  price: 0,
  dosage: '',
  waktuMinum: '',
  notes: '',
  tuslah: 0,
  embalase: 0,
  isAlkesBmhp: true
});

interface DropdownRect {
  top: number;
  bottom: number;
  left: number;
  width: number;
  openUpward: boolean;
}

interface AlkesBmhpInputModalProps {
  isOpen: boolean;
  onClose: () => void;
  medicines: Medicine[];
  priceTier?: 'Harga Jual 1' | 'Harga Jual 2' | 'Harga Jual 3';
  initialItem?: PrescriptionItem | null;
  onSaveAlkesItems: (items: PrescriptionItem[]) => void;
}

export const AlkesBmhpInputModal: React.FC<AlkesBmhpInputModalProps> = ({
  isOpen,
  onClose,
  medicines,
  priceTier = 'Harga Jual 2',
  initialItem = null,
  onSaveAlkesItems
}) => {
  const { pharmacyProfile } = useFacilityProfiles();
  const allowZeroOrNegativeStock = Boolean(pharmacyProfile.allowPosZeroOrNegativeStock);
  const [rows, setRows] = useState<PrescriptionItem[]>([]);
  const [onlyAlkesCategory, setOnlyAlkesCategory] = useState(true);
  const [activeSearchRowIdx, setActiveSearchRowIdx] = useState<number | null>(null);
  const [highlightedIdx, setHighlightedIdx] = useState<number>(0);
  const [dropdownRect, setDropdownRect] = useState<DropdownRect | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const modalBodyRef = useRef<HTMLDivElement>(null);
  const nameInputRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const qtyInputRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const searchWrapperRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const floatingDropdownRef = useRef<HTMLDivElement | null>(null);
  const activeSearchRowIdxRef = useRef<number | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);
  const pointerEnteredZoneRef = useRef<boolean>(false);

  const clearHoverCloseTimer = useCallback(() => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  const scheduleHoverClose = useCallback(() => {
    if (!pointerEnteredZoneRef.current) return;
    clearHoverCloseTimer();
    hoverCloseTimerRef.current = window.setTimeout(() => {
      hoverCloseTimerRef.current = null;
      pointerEnteredZoneRef.current = false;
      setActiveSearchRowIdx(null);
    }, 180);
  }, [clearHoverCloseTimer]);

  useEffect(() => {
    activeSearchRowIdxRef.current = activeSearchRowIdx;
  }, [activeSearchRowIdx]);

  useEffect(() => {
    if (!isOpen) {
      clearHoverCloseTimer();
      pointerEnteredZoneRef.current = false;
    }
    return () => clearHoverCloseTimer();
  }, [isOpen, clearHoverCloseTimer]);

  // Master catalog in memory — 0 Supabase requests
  const alkesCatalog = useMemo(
    () => (medicines || []).filter((m) => isAlkesOrBmhpMedicine(m)),
    [medicines]
  );

  const sourcePool = useMemo(() => {
    if (onlyAlkesCategory && alkesCatalog.length > 0) {
      return alkesCatalog;
    }
    return medicines || [];
  }, [onlyAlkesCategory, alkesCatalog, medicines]);

  useEffect(() => {
    if (!isOpen) return;
    setOnlyAlkesCategory(alkesCatalog.length > 0);
    if (initialItem) {
      setRows([
        {
          ...initialItem,
          isAlkesBmhp: true,
          tuslah: initialItem.tuslah ?? 0,
          embalase: initialItem.embalase ?? 0
        }
      ]);
      setActiveSearchRowIdx(null);
    } else {
      setRows([createEmptyAlkesRow()]);
      setActiveSearchRowIdx(0);
    }
    setHighlightedIdx(0);
    setValidationError(null);
    setDropdownRect(null);

    setTimeout(() => {
      if (!initialItem) {
        nameInputRefs.current[0]?.focus();
      }
    }, 60);
  }, [isOpen, initialItem, alkesCatalog.length]);

  const updateDropdownPosition = useCallback((rowIdx: number | null) => {
    if (rowIdx === null) {
      setDropdownRect(null);
      return;
    }
    const el = nameInputRefs.current[rowIdx];
    if (!el) {
      setDropdownRect(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
    const desiredWidth = Math.min(Math.max(rect.width, 620), viewportW - 24);
    const clampedLeft = Math.max(12, Math.min(rect.left, viewportW - desiredWidth - 12));
    const spaceBelow = viewportH - rect.bottom;
    const openUpward = spaceBelow < 240 && rect.top > spaceBelow;

    setDropdownRect({
      top: rect.top,
      bottom: rect.bottom,
      left: clampedLeft,
      width: desiredWidth,
      openUpward
    });
  }, []);

  useEffect(() => {
    if (!isOpen || activeSearchRowIdx === null) {
      setDropdownRect(null);
      return;
    }
    updateDropdownPosition(activeSearchRowIdx);
    const handleReposition = () => updateDropdownPosition(activeSearchRowIdx);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isOpen, activeSearchRowIdx, updateDropdownPosition]);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const currIdx = activeSearchRowIdxRef.current;
      if (currIdx === null) return;
      const target = e.target as HTMLElement | null;
      const activeWrapper = searchWrapperRefs.current[currIdx];
      if (activeWrapper && target && activeWrapper.contains(target)) {
        return;
      }
      if (
        target &&
        ((floatingDropdownRef.current && floatingDropdownRef.current.contains(target)) ||
          target.closest('[data-alkes-dropdown="true"]'))
      ) {
        return;
      }
      clearHoverCloseTimer();
      pointerEnteredZoneRef.current = false;
      setActiveSearchRowIdx(null);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, clearHoverCloseTimer]);

  const getFilteredProductsForRow = useCallback(
    (query: string): Medicine[] => {
      const q = (query || '').trim().toLowerCase();
      if (!q) {
        return sourcePool.slice(0, 25);
      }
      return sourcePool
        .filter(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            (m.kekuatan && m.kekuatan.toLowerCase().includes(q)) ||
            (m.category && m.category.toLowerCase().includes(q)) ||
            (m.kelas && m.kelas.toLowerCase().includes(q)) ||
            (m.rack && m.rack.toLowerCase().includes(q)) ||
            (m.barcode && m.barcode.toLowerCase().includes(q)) ||
            m.id.toLowerCase().includes(q)
        )
        .slice(0, 35);
    },
    [sourcePool]
  );

  const handleAddRow = () => {
    setValidationError(null);
    const nextIdx = rows.length;
    setRows((prev) => [...prev, createEmptyAlkesRow()]);
    setActiveSearchRowIdx(nextIdx);
    setHighlightedIdx(0);
    setTimeout(() => {
      nameInputRefs.current[nextIdx]?.focus();
      updateDropdownPosition(nextIdx);
    }, 40);
  };

  const handleRemoveRow = (idx: number) => {
    setValidationError(null);
    setRows((prev) => prev.filter((_, i) => i !== idx));
    if (activeSearchRowIdx === idx) {
      setActiveSearchRowIdx(null);
    }
  };

  const handleUpdateRow = (idx: number, patch: Partial<PrescriptionItem>) => {
    setValidationError(null);
    setRows((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  };

  const handleSelectProductForRow = (rowIdx: number, med: Medicine) => {
    if (!allowZeroOrNegativeStock) {
      const liveMed = medicines.find((m) => m.id === med.id) || med;
      const avail = Number(liveMed.stock) || 0;
      const unitLabel = liveMed.satuanKecil || liveMed.unit || 'Pcs';
      if (avail <= 0) {
        setValidationError(
          `ALK / BMHP "${liveMed.name}" diblokir: stok saat ini ${avail} ${unitLabel}. Pengaturan Transaksi Stok 0 / Minus sedang OFF.`
        );
        return;
      }
    }
    setValidationError(null);
    const resolvedUnit = med.satuanKecil || med.unit || 'Pcs';
    const resolvedPrice = resolveAlkesPriceByTier(med, priceTier, resolvedUnit);

    setRows((prev) =>
      prev.map((row, i) =>
        i === rowIdx
          ? {
              ...row,
              medicineId: med.id,
              name: med.name,
              unit: resolvedUnit,
              price: resolvedPrice,
              qty: row.qty > 0 ? row.qty : 1,
              tuslah: 0,
              embalase: 0,
              isAlkesBmhp: true
            }
          : row
      )
    );
    setActiveSearchRowIdx(null);
    setHighlightedIdx(0);

    setTimeout(() => {
      const qtyEl = qtyInputRefs.current[rowIdx];
      if (qtyEl) {
        qtyEl.focus();
        qtyEl.select();
      }
    }, 30);
  };

  const validRows = useMemo(
    () => rows.filter((r) => (r.name || '').trim().length > 0),
    [rows]
  );

  const totalCost = useMemo(
    () =>
      validRows.reduce(
        (sum, r) => sum + Math.max(0, Math.round((Number(r.price) || 0) * (Number(r.qty) || 0))),
        0
      ),
    [validRows]
  );

  const handleSave = () => {
    const nonEmptyRows = rows.filter(
      (r) => (r.name || '').trim().length > 0 || Number(r.qty) > 0
    );

    if (nonEmptyRows.length === 0) {
      setValidationError('Minimal pilih atau isi 1 produk ALK / BMHP sebelum menyimpan.');
      return;
    }

    for (let i = 0; i < nonEmptyRows.length; i++) {
      const r = nonEmptyRows[i];
      if (!(r.name || '').trim()) {
        setValidationError(`Baris #${i + 1}: Nama produk ALK / BMHP belum diisi.`);
        return;
      }
      if (!Number(r.qty) || Number(r.qty) <= 0) {
        setValidationError(`Baris #${i + 1} (${r.name}): QTY harus lebih dari 0.`);
        return;
      }
    }

    const cleaned: PrescriptionItem[] = nonEmptyRows.map((r, idx) => {
      const trimmedName = (r.name || '').trim();
      const matchedMed = (medicines || []).find(
        (m) =>
          (r.medicineId && m.id === r.medicineId) ||
          m.name.toLowerCase().trim() === trimmedName.toLowerCase()
      );
      const finalUnit = (r.unit || matchedMed?.satuanKecil || matchedMed?.unit || 'Pcs').trim();
      return {
        ...r,
        medicineId: r.medicineId || matchedMed?.id || `ALK-CUSTOM-${Date.now()}-${idx + 1}`,
        name: matchedMed ? matchedMed.name : trimmedName,
        qty: Math.max(1, Number(r.qty) || 1),
        unit: finalUnit,
        price: matchedMed
          ? resolveAlkesPriceByTier(matchedMed, priceTier, finalUnit)
          : Math.max(0, Number(r.price) || 0),
        dosage: (r.dosage || '').trim(),
        waktuMinum: '',
        tuslah: Number(r.tuslah) > 0 ? Math.round(Number(r.tuslah)) : 0,
        embalase: Number(r.embalase) > 0 ? Math.round(Number(r.embalase)) : 0,
        isAlkesBmhp: true
      };
    });

    if (!allowZeroOrNegativeStock) {
      const requestedByMed = new Map<string, { med: Medicine; requested: number }>();
      cleaned.forEach((item) => {
        const matchedMed = (medicines || []).find(
          (m) =>
            (item.medicineId && m.id === item.medicineId) ||
            m.name.toLowerCase().trim() === (item.name || '').toLowerCase().trim()
        );
        if (!matchedMed) return;
        const factor = Math.max(1, resolveMedicineUnitFactor(matchedMed, item.unit));
        const addSmall = Math.max(0, Number(item.qty) || 0) * factor;
        const prev = requestedByMed.get(matchedMed.id);
        requestedByMed.set(matchedMed.id, {
          med: matchedMed,
          requested: (prev?.requested || 0) + addSmall
        });
      });

      const insufficient: string[] = [];
      requestedByMed.forEach(({ med, requested }) => {
        const avail = Number(med.stock) || 0;
        const unitLabel = med.satuanKecil || med.unit || 'Pcs';
        if (avail <= 0 || requested > avail) {
          insufficient.push(`${med.name} (stok: ${avail}, diminta: ${requested} ${unitLabel})`);
        }
      });
      if (insufficient.length > 0) {
        setValidationError(
          `Input ALK / BMHP diblokir (Stok 0/Minus OFF): ${insufficient.join('; ')}.`
        );
        return;
      }
    }

    onSaveAlkesItems(cleaned);
    onClose();
  };

  if (!isOpen) return null;

  const activeRow =
    activeSearchRowIdx !== null && activeSearchRowIdx >= 0 && activeSearchRowIdx < rows.length
      ? rows[activeSearchRowIdx]
      : null;
  const activeFilteredProducts =
    activeSearchRowIdx !== null && activeRow
      ? getFilteredProductsForRow(activeRow.name)
      : [];

  return (
    <div className="fixed inset-0 z-[95] bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white w-full max-w-[96vw] xl:max-w-[1400px] rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header Modal */}
        <div className="px-6 py-4 bg-gradient-to-r from-teal-900 via-teal-800 to-slate-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-teal-500/25 border border-teal-400/35 flex items-center justify-center text-teal-200 shadow-inner shrink-0">
              <Stethoscope className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base sm:text-lg font-black tracking-tight text-white">
                  {initialItem
                    ? 'Edit Pemakaian ALK / BMHP'
                    : 'Form Input ALK / BMHP (Alat Kesehatan & Bahan Medis Habis Pakai)'}
                </h3>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-emerald-500/20 text-emerald-200 border border-emerald-400/30">
                  Data Master Obat Lokal · Hemat Kuota
                </span>
              </div>
              <p className="text-xs text-teal-100/90 mt-0.5">
                Cari dan pilih ALK / BMHP langsung dari Master Obat. Otomatis terhubung ke antrean
                kasir &amp; pemotongan stok saat pembayaran.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!initialItem && (
              <button
                type="button"
                onClick={handleAddRow}
                className="px-3.5 py-2 bg-teal-500 hover:bg-teal-400 text-white rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> + Tambah Baris ALK / BMHP
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 transition cursor-pointer"
              title="Tutup"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="px-6 py-2.5 bg-teal-50/70 border-b border-teal-200/80 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <label className="inline-flex items-center gap-2 font-bold text-teal-950 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={onlyAlkesCategory}
              onChange={(e) => setOnlyAlkesCategory(e.target.checked)}
              disabled={alkesCatalog.length === 0}
              className="w-4 h-4 rounded text-teal-600 focus:ring-teal-500 cursor-pointer"
            />
            <span>
              Tampilkan khusus kategori Alat Kesehatan / BHP / BMHP ({alkesCatalog.length} produk)
            </span>
          </label>
          <span className="text-[11px] text-teal-800">
            {onlyAlkesCategory && alkesCatalog.length > 0
              ? 'Lepas centang jika produk BHP/Alkes di Master Obat belum diberi kategori Alat Kesehatan.'
              : `Menampilkan seluruh katalog Master Obat (${medicines.length} item) dari memori lokal.`}
          </span>
        </div>

        {validationError && (
          <div className="px-6 py-2.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2 text-xs text-amber-900 font-bold shrink-0">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>{validationError}</span>
            </div>
            <button
              type="button"
              onClick={() => setValidationError(null)}
              className="text-amber-700 hover:text-amber-950 font-black cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* Body Table */}
        <div
          ref={modalBodyRef}
          className="p-5 sm:p-6 overflow-y-auto flex-1 space-y-4 bg-slate-50/60"
        >
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[980px]">
                <thead>
                  <tr className="bg-slate-100/90 border-b border-slate-200 text-[11px] font-black uppercase tracking-wider text-slate-600">
                    <th className="py-3 px-3 w-12 text-center">No</th>
                    <th className="py-3 px-4 min-w-[440px] w-[46%]">
                      <div className="flex items-center gap-1.5">
                        <Search className="w-3.5 h-3.5 text-teal-600" />
                        <span>Nama Produk ALK / BMHP (Pencarian Otomatis Master Obat)</span>
                      </div>
                    </th>
                    <th className="py-3 px-3 min-w-[180px] w-[18%] text-center">
                      QTY &amp; Satuan
                    </th>
                    <th className="py-3 px-3 min-w-[260px] w-[26%]">
                      Keterangan / Penggunaan (Opsional)
                    </th>
                    <th className="py-3 px-3 w-14 text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-slate-400">
                        <Package className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                        <p className="font-bold text-slate-600 text-sm">
                          Belum ada item ALK / BMHP
                        </p>
                        <p className="text-xs text-slate-400 mt-1">
                          Klik <strong>+ Tambah Baris ALK / BMHP</strong> untuk memilih alat
                          kesehatan atau bahan medis habis pakai.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    rows.map((row, idx) => {
                      const matchedMed = (medicines || []).find(
                        (m) =>
                          (row.medicineId && m.id === row.medicineId) ||
                          m.name.toLowerCase().trim() === (row.name || '').toLowerCase().trim()
                      );
                      const isSearchOpen = activeSearchRowIdx === idx;

                      return (
                        <tr key={`alkes-row-${idx}`} className="align-top hover:bg-teal-50/25">
                          <td className="py-3.5 px-3 text-center font-mono font-black text-slate-500 pt-5">
                            {idx + 1}
                          </td>

                          {/* Nama Produk ALK/BMHP */}
                          <td className="py-3 px-4">
                            <div
                              ref={(el) => {
                                searchWrapperRefs.current[idx] = el;
                              }}
                              onMouseEnter={() => {
                                if (activeSearchRowIdx === idx) {
                                  pointerEnteredZoneRef.current = true;
                                  clearHoverCloseTimer();
                                }
                              }}
                              onMouseLeave={() => {
                                if (activeSearchRowIdx === idx) {
                                  scheduleHoverClose();
                                }
                              }}
                              className="relative flex items-center"
                            >
                              <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
                              <input
                                ref={(el) => {
                                  nameInputRefs.current[idx] = el;
                                }}
                                type="text"
                                value={row.name}
                                onFocus={() => {
                                  clearHoverCloseTimer();
                                  setActiveSearchRowIdx(idx);
                                  setHighlightedIdx(0);
                                  updateDropdownPosition(idx);
                                }}
                                onBlur={(e) => {
                                  const related = e.relatedTarget as HTMLElement | null;
                                  const wrapper = searchWrapperRefs.current[idx];
                                  if (
                                    related &&
                                    ((wrapper && wrapper.contains(related)) ||
                                      (floatingDropdownRef.current &&
                                        floatingDropdownRef.current.contains(related)) ||
                                      related.closest('[data-alkes-dropdown="true"]'))
                                  ) {
                                    return;
                                  }
                                  window.setTimeout(() => {
                                    const activeEl = document.activeElement as HTMLElement | null;
                                    const stillInWrapper = Boolean(
                                      wrapper && activeEl && wrapper.contains(activeEl)
                                    );
                                    const stillInDropdown = Boolean(
                                      activeEl &&
                                        ((floatingDropdownRef.current &&
                                          floatingDropdownRef.current.contains(activeEl)) ||
                                          activeEl.closest('[data-alkes-dropdown="true"]'))
                                    );
                                    if (!stillInWrapper && !stillInDropdown) {
                                      clearHoverCloseTimer();
                                      pointerEnteredZoneRef.current = false;
                                      setActiveSearchRowIdx((curr) => (curr === idx ? null : curr));
                                    }
                                  }, 80);
                                }}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  const exactMed = sourcePool.find(
                                    (m) => m.name.toLowerCase() === val.trim().toLowerCase()
                                  );
                                  const nextUnit = exactMed
                                    ? exactMed.satuanKecil || exactMed.unit || row.unit
                                    : row.unit;
                                  handleUpdateRow(idx, {
                                    name: val,
                                    medicineId: exactMed ? exactMed.id : '',
                                    unit: nextUnit,
                                    price: exactMed
                                      ? resolveAlkesPriceByTier(exactMed, priceTier, nextUnit)
                                      : row.price
                                  });
                                  clearHoverCloseTimer();
                                  pointerEnteredZoneRef.current = false;
                                  setActiveSearchRowIdx(idx);
                                  setHighlightedIdx(0);
                                  updateDropdownPosition(idx);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    clearHoverCloseTimer();
                                    pointerEnteredZoneRef.current = false;
                                    setActiveSearchRowIdx(null);
                                    return;
                                  }
                                  const list = getFilteredProductsForRow(row.name);
                                  if (!isSearchOpen || list.length === 0) return;
                                  if (e.key === 'ArrowDown') {
                                    e.preventDefault();
                                    setHighlightedIdx((prev) => (prev < list.length - 1 ? prev + 1 : 0));
                                  } else if (e.key === 'ArrowUp') {
                                    e.preventDefault();
                                    setHighlightedIdx((prev) => (prev > 0 ? prev - 1 : list.length - 1));
                                  } else if (e.key === 'Enter') {
                                    e.preventDefault();
                                    const picked = list[highlightedIdx] || list[0];
                                    if (picked) {
                                      handleSelectProductForRow(idx, picked);
                                    }
                                  }
                                }}
                                placeholder="Ketik nama spuit, kasa, plester, infus set, barcode..."
                                className="w-full pl-9 pr-8 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-teal-500 shadow-2xs"
                              />
                              {row.name && (
                                <button
                                  type="button"
                                  onMouseDown={(ev) => ev.preventDefault()}
                                  onClick={() => {
                                    handleUpdateRow(idx, {
                                      medicineId: '',
                                      name: '',
                                      price: 0
                                    });
                                    clearHoverCloseTimer();
                                    pointerEnteredZoneRef.current = false;
                                    setActiveSearchRowIdx(idx);
                                    nameInputRefs.current[idx]?.focus();
                                  }}
                                  className="absolute right-2.5 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
                                  title="Bersihkan nama produk"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>

                            <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px]">
                              {matchedMed ? (
                                <div className="flex flex-wrap items-center gap-1.5 text-emerald-700 font-bold">
                                  <MedicineCategorySymbol category={matchedMed.category} size="sm" />
                                  <span>
                                    Stok: <strong>{matchedMed.stock}</strong>{' '}
                                    {matchedMed.satuanKecil || matchedMed.unit}
                                  </span>
                                  {matchedMed.rack && (
                                    <>
                                      <span>·</span>
                                      <span className="text-slate-600">{matchedMed.rack}</span>
                                    </>
                                  )}
                                  <span>·</span>
                                  <span className="font-mono text-teal-700">
                                    Rp{' '}
                                    {resolveAlkesPriceByTier(
                                      matchedMed,
                                      priceTier,
                                      row.unit || matchedMed.satuanKecil || matchedMed.unit
                                    ).toLocaleString('id-ID')}
                                    /{row.unit || matchedMed.satuanKecil || matchedMed.unit}
                                  </span>
                                </div>
                              ) : row.name.trim() ? (
                                <span className="text-amber-700 font-semibold">
                                  Produk manual (pilih dari daftar Master Obat untuk sinkron stok)
                                </span>
                              ) : (
                                <span className="text-slate-400">
                                  Klik / ketik untuk membuka daftar produk Master Obat
                                </span>
                              )}
                            </div>
                          </td>

                          {/* QTY & Satuan */}
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-1.5 justify-center">
                              <input
                                ref={(el) => {
                                  qtyInputRefs.current[idx] = el;
                                }}
                                type="number"
                                min="1"
                                value={row.qty > 0 ? row.qty : ''}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  handleUpdateRow(idx, {
                                    qty: raw === '' ? 0 : Math.max(0, parseInt(raw, 10) || 0)
                                  });
                                }}
                                placeholder="0"
                                className="w-20 px-2.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-mono font-black text-center text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                              />
                              {(() => {
                                const unitOptions = matchedMed
                                  ? getMedicineUnitOptions(matchedMed, { order: 'smallest-first' })
                                  : [];
                                if (unitOptions.length > 1 && matchedMed) {
                                  const hasCurrentUnit = unitOptions.some(
                                    (opt) =>
                                      opt.unit.toLowerCase() === (row.unit || '').trim().toLowerCase()
                                  );
                                  return (
                                    <select
                                      value={row.unit}
                                      onChange={(e) => {
                                        const nextUnit = e.target.value;
                                        handleUpdateRow(idx, {
                                          unit: nextUnit,
                                          price: resolveAlkesPriceByTier(
                                            matchedMed,
                                            priceTier,
                                            nextUnit
                                          )
                                        });
                                      }}
                                      className="w-24 px-2 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-bold text-slate-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500 cursor-pointer"
                                    >
                                      {!hasCurrentUnit && row.unit && (
                                        <option value={row.unit}>{row.unit}</option>
                                      )}
                                      {unitOptions.map((opt) => (
                                        <option key={opt.unit} value={opt.unit}>
                                          {opt.unit}
                                        </option>
                                      ))}
                                    </select>
                                  );
                                }
                                return (
                                  <input
                                    type="text"
                                    value={row.unit}
                                    onChange={(e) => handleUpdateRow(idx, { unit: e.target.value })}
                                    placeholder="Pcs"
                                    className="w-24 px-2 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-bold text-slate-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                                  />
                                );
                              })()}
                            </div>
                            {row.qty > 0 && row.price > 0 && (
                              <div className="text-[10px] font-mono font-bold text-teal-700 text-center mt-1">
                                Subtotal: Rp {(row.qty * row.price).toLocaleString('id-ID')}
                              </div>
                            )}
                          </td>

                          {/* Keterangan / Penggunaan */}
                          <td className="py-3 px-3">
                            <input
                              type="text"
                              value={row.dosage || ''}
                              onChange={(e) => handleUpdateRow(idx, { dosage: e.target.value })}
                              placeholder="Contoh: Perawatan luka / Tindakan injeksi"
                              className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                            />
                            <div className="flex flex-wrap gap-1 mt-1.5">
                              {COMMON_ALKES_USAGE_OPTIONS.map((opt) => {
                                const isActive =
                                  (row.dosage || '').trim().toLowerCase() === opt.toLowerCase();
                                return (
                                  <button
                                    key={opt}
                                    type="button"
                                    onClick={() =>
                                      handleUpdateRow(idx, { dosage: isActive ? '' : opt })
                                    }
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition cursor-pointer ${
                                      isActive
                                        ? 'bg-teal-600 text-white border-teal-600'
                                        : 'bg-slate-100 hover:bg-teal-50 text-slate-700 border-slate-200'
                                    }`}
                                  >
                                    {opt}
                                  </button>
                                );
                              })}
                            </div>
                          </td>

                          {/* Hapus */}
                          <td className="py-3 px-3 text-center pt-4">
                            <button
                              type="button"
                              onClick={() => handleRemoveRow(idx)}
                              className="p-2 text-rose-500 hover:bg-rose-50 hover:text-rose-700 rounded-xl transition cursor-pointer"
                              title="Hapus baris"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Summary Footer Bar */}
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              {!initialItem ? (
                <button
                  type="button"
                  onClick={handleAddRow}
                  className="px-3.5 py-2 bg-white hover:bg-teal-50 text-teal-700 border border-teal-200 rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> + Tambah Baris ALK / BMHP
                </button>
              ) : (
                <div />
              )}

              <div className="text-xs text-slate-600 flex items-center gap-3">
                <span>
                  Jumlah Item: <strong className="text-slate-900">{validRows.length}</strong>
                </span>
                <span>·</span>
                <span>
                  Estimasi Total ALK / BMHP:{' '}
                  <strong className="font-mono text-teal-700">
                    Rp {totalCost.toLocaleString('id-ID')}
                  </strong>
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <p className="text-xs text-slate-500">
            Item ALK / BMHP tidak membutuhkan Signa minum dan tidak dikenakan Tuslah/Embalase secara
            default.
          </p>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs font-extrabold transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-extrabold transition flex items-center gap-2 shadow-md shadow-teal-600/20 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>
                {initialItem ? 'Simpan Perubahan ALK / BMHP' : 'Tambahkan ALK / BMHP ke Resep'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Wide Floating Autocomplete Dropdown (Never Clipped by Table Overflow, Full Product Name) */}
      {activeSearchRowIdx !== null && dropdownRect && (
        <div
          ref={floatingDropdownRef}
          data-alkes-dropdown="true"
          onMouseEnter={() => {
            pointerEnteredZoneRef.current = true;
            clearHoverCloseTimer();
          }}
          onMouseLeave={() => {
            scheduleHoverClose();
          }}
          style={{
            position: 'fixed',
            left: dropdownRect.left,
            width: dropdownRect.width,
            ...(dropdownRect.openUpward
              ? { bottom: (typeof window !== 'undefined' ? window.innerHeight : 800) - dropdownRect.top + 6 }
              : { top: dropdownRect.bottom + 6 }),
            zIndex: 110
          }}
          className="bg-white border-2 border-teal-300 rounded-2xl shadow-2xl max-h-72 overflow-y-auto divide-y divide-slate-100"
        >
          {activeFilteredProducts.length === 0 ? (
            <div className="p-4 text-xs text-slate-500 text-center space-y-2">
              <p>
                Tidak ditemukan produk ALK / BMHP untuk kata kunci{' '}
                <strong>&ldquo;{activeRow?.name || ''}&rdquo;</strong>.
              </p>
              {onlyAlkesCategory && alkesCatalog.length > 0 && (
                <button
                  type="button"
                  onMouseDown={(ev) => {
                    ev.preventDefault();
                    setOnlyAlkesCategory(false);
                  }}
                  className="px-3 py-1.5 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-lg font-bold text-[11px] cursor-pointer"
                >
                  Cari di seluruh Master Obat ({medicines.length} item)
                </button>
              )}
            </div>
          ) : (
            activeFilteredProducts.map((m, mIdx) => {
              const isHighlighted = mIdx === highlightedIdx;
              const unitDisplay = m.satuanKecil || m.unit || 'Pcs';
              const priceDisplay = resolveAlkesPriceByTier(m, priceTier, unitDisplay);
              return (
                <button
                  key={m.id}
                  type="button"
                  onMouseDown={(ev) => {
                    ev.preventDefault();
                    handleSelectProductForRow(activeSearchRowIdx, m);
                  }}
                  onMouseEnter={() => setHighlightedIdx(mIdx)}
                  className={`w-full text-left px-4 py-2.5 flex items-start justify-between gap-4 transition ${
                    !allowZeroOrNegativeStock && (Number(m.stock) || 0) <= 0
                      ? 'bg-rose-50/50 opacity-70 cursor-not-allowed text-slate-700 hover:bg-rose-50'
                      : isHighlighted
                      ? 'bg-teal-50 text-teal-950 cursor-pointer'
                      : 'hover:bg-slate-50 text-slate-800 cursor-pointer'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-2">
                      <MedicineCategorySymbol category={m.category} size="sm" className="mt-0.5 shrink-0" />
                      <p className="font-extrabold text-xs text-slate-900 whitespace-normal break-words leading-snug">
                        {m.name}
                      </p>
                      {!allowZeroOrNegativeStock && (Number(m.stock) || 0) <= 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-100 border border-rose-200 text-rose-700 text-[9px] font-extrabold shrink-0">
                          Terkunci
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-500 whitespace-normal break-words mt-0.5 pl-5 leading-snug">
                      {m.category}
                      {m.kelas ? ` · ${m.kelas}` : ''}
                      {m.kekuatan ? ` · ${m.kekuatan}` : ''}
                      {m.rack ? ` · ${m.rack}` : ''}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                        m.stock <= 0
                          ? 'bg-rose-100 text-rose-700'
                          : m.stock <= m.minStock
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      Stok: {m.stock} {unitDisplay}
                    </span>
                    <p className="text-[11px] font-mono font-bold text-teal-700 mt-0.5">
                      Rp {priceDisplay.toLocaleString('id-ID')}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
