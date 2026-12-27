import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  Clock,
  Edit,
  FlaskConical,
  Pill,
  Plus,
  Search,
  Sparkles,
  Stethoscope,
  Trash2,
  X
} from 'lucide-react';
import { FeeConfig, Medicine, PrescriptionItem } from '../types';
import { MedicineCategorySymbol } from './MedicineCategorySymbol';
import { RacikanBuilderModal } from './RacikanBuilderModal';
import { AlkesBmhpInputModal, isAlkesOrBmhpMedicine } from './AlkesBmhpInputModal';
import { formatDateDDMMYYYY } from '../utils/racikanBudHelper';
import {
  getRacikanIngredientBulletLines,
  isRacikanPrescriptionItem,
  normalizePrescriptionItemForRx
} from '../utils/medicationLabelHelper';
import { getMedicineUnitOptions, resolveMedicineUnitFactor } from '../utils/unitConversionHelper';
import {
  getDefaultFeesForRxType,
  resolvePrescriptionItemFees,
  resolveRxTuslahEmbalaseConfig,
  summarizePrescriptionTotals
} from '../utils/rxFeeHelper';
import { useFacilityProfiles } from '../utils/facilityProfileHelper';

export const COMMON_SIGNA_SUGGESTIONS = [
  '3x1 Tablet',
  '2x1 Tablet',
  '1x1 Tablet',
  '3x1 Kapsul',
  '2x1 Kapsul',
  '3x1 Sendok Takar (5 mL)',
  '2x1 Sendok Takar (5 mL)',
  '3x1 Bungkus',
  '2x1 Oles Tipis',
  '3x2 Tetes'
];

export const COMMON_WAKTU_MINUM_OPTIONS = [
  'Sesudah makan',
  'Sebelum makan',
  'Bersama makan',
  'Malam sebelum tidur',
  'Pagi hari',
  'Pagi & Malam',
  'Bila perlu',
  'Habiskan (Antibiotik)',
  'Pemakaian luar / oles'
];

interface RmeRxInputModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: PrescriptionItem[];
  onSave: (updatedItems: PrescriptionItem[]) => void;
  medicines: Medicine[];
  patientName?: string;
  rmId?: string;
  doctorName?: string;
  patientAllergy?: string;
  openRacikanOnMount?: boolean;
  openAlkesOnMount?: boolean;
  requireAtLeastOneItem?: boolean;
  priceTier?: 'Harga Jual 1' | 'Harga Jual 2' | 'Harga Jual 3';
  feeConfig?: FeeConfig;
  modalTitle?: string;
  saveButtonLabel?: string;
}

interface FloatingDropdownRect {
  top: number;
  bottom: number;
  left: number;
  width: number;
  openUpward: boolean;
}

const resolveMedPriceByTier = (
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

const createEmptyPrescriptionRow = (feeConfig?: FeeConfig): PrescriptionItem => {
  const def = getDefaultFeesForRxType(false, feeConfig);
  return {
    medicineId: '',
    name: '',
    qty: 0,
    unit: 'Tablet',
    price: 0,
    dosage: '',
    waktuMinum: '',
    notes: '',
    tuslah: def.tuslah,
    embalase: def.embalase
  };
};

export const RmeRxInputModal: React.FC<RmeRxInputModalProps> = ({
  isOpen,
  onClose,
  items,
  onSave,
  medicines,
  patientName,
  rmId,
  doctorName,
  patientAllergy,
  openRacikanOnMount = false,
  openAlkesOnMount = false,
  requireAtLeastOneItem = false,
  priceTier = 'Harga Jual 2',
  feeConfig,
  modalTitle = 'Form Input Resep (Rx) — Terapi Obat Pasien',
  saveButtonLabel = 'Simpan Resep (Rx)'
}) => {
  const { pharmacyProfile } = useFacilityProfiles();
  const allowZeroOrNegativeStock = Boolean(pharmacyProfile.allowPosZeroOrNegativeStock);
  const activeRxFeeConfig = useMemo(
    () => resolveRxTuslahEmbalaseConfig(feeConfig),
    [feeConfig]
  );
  const rxFeeSignature = useMemo(
    () =>
      `${activeRxFeeConfig.autoApplyOnRx ? 1 : 0}:${activeRxFeeConfig.nonRacikTuslah}:${activeRxFeeConfig.nonRacikEmbalase}:${activeRxFeeConfig.racikTuslah}:${activeRxFeeConfig.racikEmbalase}`,
    [activeRxFeeConfig]
  );
  const prevRxFeeRef = useRef(activeRxFeeConfig);
  const manualFeeEditedRef = useRef<Set<string>>(new Set());
  const [draftRows, setDraftRows] = useState<PrescriptionItem[]>([]);
  const [editingFeeInputs, setEditingFeeInputs] = useState<Record<string, string>>({});
  const [activeSearchRowIdx, setActiveSearchRowIdx] = useState<number | null>(null);
  const [highlightedMedIdx, setHighlightedMedIdx] = useState<number>(0);
  const [medDropdownRect, setMedDropdownRect] = useState<FloatingDropdownRect | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  // Racikan modal state inside Rx Modal
  const [isRacikanOpen, setIsRacikanOpen] = useState(false);
  const [editingRacikanIdx, setEditingRacikanIdx] = useState<number | null>(null);

  // ALK / BMHP modal state inside Rx Modal
  const [isAlkesOpen, setIsAlkesOpen] = useState(false);
  const [editingAlkesIdx, setEditingAlkesIdx] = useState<number | null>(null);

  const tableContainerRef = useRef<HTMLDivElement>(null);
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

  // Master obat khusus selain Alat Kesehatan / BHP / BMHP (memori lokal — hemat kuota Supabase)
  const nonAlkesMedicines = useMemo(
    () => (medicines || []).filter((m) => !isAlkesOrBmhpMedicine(m)),
    [medicines]
  );

  const updateMedDropdownPosition = useCallback((rowIdx: number | null) => {
    if (rowIdx === null) {
      setMedDropdownRect(null);
      return;
    }
    const el = nameInputRefs.current[rowIdx];
    if (!el) {
      setMedDropdownRect(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
    const desiredWidth = Math.min(Math.max(rect.width, 620), viewportW - 24);
    const clampedLeft = Math.max(12, Math.min(rect.left, viewportW - desiredWidth - 12));
    const spaceBelow = viewportH - rect.bottom;
    const openUpward = spaceBelow < 240 && rect.top > spaceBelow;

    setMedDropdownRect({
      top: rect.top,
      bottom: rect.bottom,
      left: clampedLeft,
      width: desiredWidth,
      openUpward
    });
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const normalized = (items || []).map((item) => {
      const norm = normalizePrescriptionItemForRx(item);
      const resolvedFees = resolvePrescriptionItemFees(norm, feeConfig);
      return {
        ...norm,
        tuslah: resolvedFees.tuslah,
        embalase: resolvedFees.embalase
      };
    });
    if (normalized.length > 0) {
      setDraftRows(normalized);
      setActiveSearchRowIdx(null);
    } else {
      setDraftRows([createEmptyPrescriptionRow(feeConfig)]);
      setActiveSearchRowIdx(openRacikanOnMount || openAlkesOnMount ? null : 0);
    }
    manualFeeEditedRef.current.clear();
    prevRxFeeRef.current = activeRxFeeConfig;
    setEditingFeeInputs({});
    setHighlightedMedIdx(0);
    setValidationError(null);
    setMedDropdownRect(null);

    if (openRacikanOnMount) {
      setEditingRacikanIdx(null);
      setIsRacikanOpen(true);
      setIsAlkesOpen(false);
    } else if (openAlkesOnMount) {
      setEditingAlkesIdx(null);
      setIsAlkesOpen(true);
      setIsRacikanOpen(false);
    } else {
      setIsRacikanOpen(false);
      setIsAlkesOpen(false);
      setTimeout(() => {
        const targetIdx = normalized.length === 0 ? 0 : null;
        if (targetIdx !== null) {
          nameInputRefs.current[targetIdx]?.focus();
          updateMedDropdownPosition(targetIdx);
        }
      }, 60);
    }
  }, [isOpen, items, openRacikanOnMount, openAlkesOnMount, updateMedDropdownPosition]);

  // Sinkronisasi otomatis baris resep yang belum diubah manual apabila pengaturan
  // Tuslah & Embalase Otomatis di submenu Gaji, Jasa, Fee & Lembur diperbarui secara realtime
  useEffect(() => {
    const prevCfg = prevRxFeeRef.current;
    prevRxFeeRef.current = activeRxFeeConfig;
    if (!isOpen) return;

    const prevNonRacikT = prevCfg.autoApplyOnRx ? prevCfg.nonRacikTuslah : 0;
    const prevNonRacikE = prevCfg.autoApplyOnRx ? prevCfg.nonRacikEmbalase : 0;
    const prevRacikT = prevCfg.autoApplyOnRx ? prevCfg.racikTuslah : 0;
    const prevRacikE = prevCfg.autoApplyOnRx ? prevCfg.racikEmbalase : 0;

    const nextNonRacik = getDefaultFeesForRxType(false, feeConfig);
    const nextRacik = getDefaultFeesForRxType(true, feeConfig);

    setDraftRows((prev) =>
      prev.map((row, idx) => {
        if (row.isAlkesBmhp) return row;
        const isRacik = isRacikanPrescriptionItem(row);
        const prevDefT = isRacik ? prevRacikT : prevNonRacikT;
        const prevDefE = isRacik ? prevRacikE : prevNonRacikE;
        const nextDef = isRacik ? nextRacik : nextNonRacik;
        const isBlankRow = !row.name.trim() && !row.medicineId;

        const tuslahUntouched =
          !manualFeeEditedRef.current.has(`${idx}-tuslah`) &&
          (isBlankRow || row.tuslah === undefined || Number(row.tuslah) === prevDefT);
        const embalaseUntouched =
          !manualFeeEditedRef.current.has(`${idx}-embalase`) &&
          (isBlankRow || row.embalase === undefined || Number(row.embalase) === prevDefE);

        if (!tuslahUntouched && !embalaseUntouched) return row;
        return {
          ...row,
          ...(tuslahUntouched ? { tuslah: nextDef.tuslah } : {}),
          ...(embalaseUntouched ? { embalase: nextDef.embalase } : {})
        };
      })
    );
  }, [rxFeeSignature, isOpen, feeConfig, activeRxFeeConfig]);

  useEffect(() => {
    if (!isOpen || activeSearchRowIdx === null) {
      setMedDropdownRect(null);
      return;
    }
    updateMedDropdownPosition(activeSearchRowIdx);
    const handleReposition = () => updateMedDropdownPosition(activeSearchRowIdx);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isOpen, activeSearchRowIdx, updateMedDropdownPosition]);

  // Close autocomplete dropdown when clicking outside the active search column or floating dropdown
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
          target.closest('[data-rx-med-dropdown="true"]'))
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

  const getFilteredMedicinesForRow = (rowQuery: string): Medicine[] => {
    const q = (rowQuery || '').trim().toLowerCase();
    const list = nonAlkesMedicines;
    if (!q) {
      return list.slice(0, 25);
    }
    return list
      .filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          (m.kekuatan && m.kekuatan.toLowerCase().includes(q)) ||
          (m.category && m.category.toLowerCase().includes(q)) ||
          (m.kelas && m.kelas.toLowerCase().includes(q)) ||
          (m.barcode && m.barcode.toLowerCase().includes(q)) ||
          m.id.toLowerCase().includes(q)
      )
      .slice(0, 35);
  };

  const handleAddRow = () => {
    setValidationError(null);
    const nextIdx = draftRows.length;
    setDraftRows((prev) => [...prev, createEmptyPrescriptionRow(feeConfig)]);
    setActiveSearchRowIdx(nextIdx);
    setHighlightedMedIdx(0);
    setTimeout(() => {
      nameInputRefs.current[nextIdx]?.focus();
    }, 40);
  };

  const handleApplyDefaultFeesToAllRows = () => {
    manualFeeEditedRef.current.clear();
    setEditingFeeInputs({});
    setDraftRows((prev) =>
      prev.map((row) => {
        if (row.isAlkesBmhp) return row;
        const def = getDefaultFeesForRxType(isRacikanPrescriptionItem(row), feeConfig);
        return {
          ...row,
          tuslah: def.tuslah,
          embalase: def.embalase
        };
      })
    );
  };

  const handleRemoveRow = (idx: number) => {
    setValidationError(null);
    manualFeeEditedRef.current.clear();
    setEditingFeeInputs({});
    setDraftRows((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      return next;
    });
    if (activeSearchRowIdx === idx) {
      setActiveSearchRowIdx(null);
    }
  };

  const handleUpdateRow = (idx: number, patch: Partial<PrescriptionItem>) => {
    setValidationError(null);
    setDraftRows((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, ...patch } : row))
    );
  };

  const handleSelectMedicineForRow = (rowIdx: number, med: Medicine) => {
    if (!allowZeroOrNegativeStock) {
      const liveMed = medicines.find((m) => m.id === med.id) || med;
      const avail = Number(liveMed.stock) || 0;
      const unitLabel = liveMed.satuanKecil || liveMed.unit || 'Tablet';
      if (avail <= 0) {
        setValidationError(
          `Obat "${liveMed.name}" diblokir: stok saat ini ${avail} ${unitLabel}. Pengaturan Transaksi Stok 0 / Minus sedang OFF.`
        );
        return;
      }
    }
    setValidationError(null);
    const resolvedUnit = med.satuanKecil || med.unit || 'Tablet';
    const resolvedPrice = resolveMedPriceByTier(med, priceTier, resolvedUnit);

    setDraftRows((prev) =>
      prev.map((row, i) => {
        if (i !== rowIdx) return row;
        const resolvedFees = resolvePrescriptionItemFees(
          { ...row, isRacikan: false },
          feeConfig
        );
        return {
          ...row,
          medicineId: med.id,
          name: med.name,
          unit: resolvedUnit,
          price: resolvedPrice,
          qty: row.qty > 0 ? row.qty : 1,
          tuslah: row.tuslah !== undefined ? row.tuslah : resolvedFees.tuslah,
          embalase: row.embalase !== undefined ? row.embalase : resolvedFees.embalase
        };
      })
    );
    setActiveSearchRowIdx(null);
    setHighlightedMedIdx(0);

    setTimeout(() => {
      const qtyEl = qtyInputRefs.current[rowIdx];
      if (qtyEl) {
        qtyEl.focus();
        qtyEl.select();
      }
    }, 30);
  };

  const handleSaveRacikanFromModal = (racikanItem: PrescriptionItem) => {
    const normalizedRacikan = normalizePrescriptionItemForRx(racikanItem);
    setDraftRows((prev) => {
      // Remove any completely blank placeholder row if it's the only row
      const hasOnlySingleEmptyRow =
        prev.length === 1 &&
        !prev[0].name.trim() &&
        !prev[0].medicineId &&
        !prev[0].isRacikan &&
        !prev[0].isAlkesBmhp;

      if (editingRacikanIdx !== null && editingRacikanIdx >= 0 && editingRacikanIdx < prev.length) {
        return prev.map((r, i) => (i === editingRacikanIdx ? normalizedRacikan : r));
      }
      if (hasOnlySingleEmptyRow) {
        return [normalizedRacikan];
      }
      return [...prev, normalizedRacikan];
    });
    setEditingRacikanIdx(null);
    setIsRacikanOpen(false);
  };

  const handleSaveAlkesFromModal = (alkesItems: PrescriptionItem[]) => {
    if (!alkesItems || alkesItems.length === 0) return;
    setValidationError(null);
    setDraftRows((prev) => {
      if (editingAlkesIdx !== null && editingAlkesIdx >= 0 && editingAlkesIdx < prev.length) {
        const next = [...prev];
        next.splice(editingAlkesIdx, 1, ...alkesItems);
        return next;
      }
      const cleanedPrev = prev.filter(
        (r) =>
          r.name.trim().length > 0 ||
          Boolean(r.medicineId) ||
          Boolean(r.isRacikan) ||
          Boolean(r.isAlkesBmhp)
      );
      return [...cleanedPrev, ...alkesItems];
    });
    setEditingAlkesIdx(null);
    setIsAlkesOpen(false);
  };

  const validRows = useMemo(
    () => draftRows.filter((r) => (r.name || '').trim().length > 0),
    [draftRows]
  );

  const feeTotalsSummary = useMemo(
    () => summarizePrescriptionTotals(validRows, feeConfig),
    [validRows, feeConfig]
  );
  const estimatedTotal = feeTotalsSummary.grandTotal;

  const handleConfirmSave = () => {
    // Filter out completely blank rows
    const nonEmptyRows = draftRows.filter(
      (r) =>
        (r.name || '').trim().length > 0 ||
        (r.dosage || '').trim().length > 0 ||
        (r.waktuMinum || '').trim().length > 0 ||
        Number(r.qty) > 0
    );

    if (requireAtLeastOneItem && nonEmptyRows.length === 0) {
      setValidationError(
        'Resep minimal harus memiliki 1 item obat. Jika ingin menghapus seluruh E-Resep dari antrian, gunakan tombol Hapus di kartu antrian.'
      );
      return;
    }

    for (let i = 0; i < nonEmptyRows.length; i++) {
      const r = nonEmptyRows[i];
      if (!(r.name || '').trim()) {
        setValidationError(`Baris #${i + 1}: Nama obat belum diisi.`);
        return;
      }
      if (!Number(r.qty) || Number(r.qty) <= 0) {
        setValidationError(`Baris #${i + 1} (${r.name}): Kolom QTY harus diisi lebih dari 0.`);
        return;
      }
    }

    const cleanedItems: PrescriptionItem[] = nonEmptyRows.map((r, idx) => {
      const trimmedName = (r.name || '').trim();
      const matchedMed = !r.isRacikan
        ? medicines.find(
            (m) =>
              (r.medicineId && m.id === r.medicineId) ||
              m.name.toLowerCase().trim() === trimmedName.toLowerCase()
          )
        : undefined;
      const finalUnit = (
        r.unit ||
        matchedMed?.satuanKecil ||
        matchedMed?.unit ||
        (r.isAlkesBmhp ? 'Pcs' : 'Tablet')
      ).trim();
      const resolvedFees = resolvePrescriptionItemFees(r, feeConfig);

      return {
        ...r,
        medicineId:
          r.medicineId ||
          matchedMed?.id ||
          `${r.isAlkesBmhp ? 'ALK-CUSTOM-' : 'CUSTOM-RX-'}${Date.now()}-${idx + 1}`,
        name: matchedMed ? matchedMed.name : trimmedName,
        qty: Math.max(1, Number(r.qty) || 1),
        unit: finalUnit,
        price: matchedMed
          ? resolveMedPriceByTier(matchedMed, priceTier, finalUnit)
          : Number(r.price) || 0,
        dosage: (r.dosage || '').trim(),
        waktuMinum: r.isAlkesBmhp ? '' : (r.waktuMinum || '').trim(),
        tuslah: resolvedFees.tuslah,
        embalase: resolvedFees.embalase
      };
    });

    if (!allowZeroOrNegativeStock) {
      const requestedByMed = new Map<string, { med: Medicine; requested: number }>();
      const addReq = (med: Medicine | undefined, reqQty: number, reqUnit?: string) => {
        if (!med || reqQty <= 0) return;
        const factor = Math.max(1, resolveMedicineUnitFactor(med, reqUnit));
        const prev = requestedByMed.get(med.id);
        requestedByMed.set(med.id, {
          med,
          requested: (prev?.requested || 0) + reqQty * factor
        });
      };

      cleanedItems.forEach((item) => {
        if (item.isRacikan && Array.isArray(item.racikanIngredients) && item.racikanIngredients.length > 0) {
          item.racikanIngredients.forEach((ing) => {
            const matchedIng = medicines.find(
              (m) =>
                (ing.medicineId && m.id === ing.medicineId) ||
                m.name.toLowerCase().trim() === (ing.name || '').toLowerCase().trim()
            );
            addReq(matchedIng, Math.max(0, Number(ing.totalQty) || 0), ing.unit);
          });
          return;
        }
        const matchedMed = medicines.find(
          (m) =>
            (item.medicineId && m.id === item.medicineId) ||
            m.name.toLowerCase().trim() === (item.name || '').toLowerCase().trim()
        );
        addReq(matchedMed, Math.max(0, Number(item.qty) || 0), item.unit);
      });

      const insufficient: string[] = [];
      requestedByMed.forEach(({ med, requested }) => {
        const avail = Number(med.stock) || 0;
        const unitLabel = med.satuanKecil || med.unit || 'Tablet';
        if (avail <= 0 || requested > avail) {
          insufficient.push(`${med.name} (stok: ${avail}, diminta: ${requested} ${unitLabel})`);
        }
      });
      if (insufficient.length > 0) {
        setValidationError(
          `Simpan Resep diblokir (Stok 0/Minus OFF): ${insufficient.join('; ')}.`
        );
        return;
      }
    }

    onSave(cleanedItems);
    onClose();
  };

  const activeSearchRow =
    activeSearchRowIdx !== null &&
    activeSearchRowIdx >= 0 &&
    activeSearchRowIdx < draftRows.length &&
    !draftRows[activeSearchRowIdx]?.isRacikan &&
    !draftRows[activeSearchRowIdx]?.isAlkesBmhp
      ? draftRows[activeSearchRowIdx]
      : null;
  const activeFloatingFilteredMeds = useMemo(
    () => (activeSearchRow ? getFilteredMedicinesForRow(activeSearchRow.name) : []),
    [activeSearchRow, nonAlkesMedicines]
  );

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[75] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white w-full max-w-[96vw] xl:max-w-[1440px] rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header Modal */}
        <div className="px-6 py-4 bg-gradient-to-r from-indigo-950 via-indigo-900 to-slate-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center font-serif font-black text-xl text-indigo-200 shadow-inner">
              R/
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base sm:text-lg font-black tracking-tight text-white">
                  {modalTitle}
                </h3>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-emerald-500/20 text-emerald-200 border border-emerald-400/30">
                  Auto-Sync Etiket &amp; Salinan Resep
                </span>
              </div>
              <p className="text-xs text-indigo-200/90 mt-0.5">
                {patientName ? (
                  <>
                    Pasien: <strong className="text-white">{patientName}</strong>
                    {rmId ? <span className="font-mono text-indigo-300"> ({rmId})</span> : null}
                  </>
                ) : (
                  'Ketik nama obat langsung pada kolom Nama Obat (kecuali Alkes/BHP/BMHP) atau klik Input ALK/BMHP'
                )}
                {doctorName ? (
                  <span className="ml-2 text-indigo-300">· Pemeriksa: {doctorName}</span>
                ) : null}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setEditingAlkesIdx(null);
                setIsAlkesOpen(true);
              }}
              className="px-3.5 py-2 bg-teal-600 hover:bg-teal-500 text-white rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Stethoscope className="w-3.5 h-3.5" /> + Input ALK / BMHP
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingRacikanIdx(null);
                setIsRacikanOpen(true);
              }}
              className="px-3.5 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <FlaskConical className="w-3.5 h-3.5" /> + Puyer / Racikan
            </button>
            <button
              type="button"
              onClick={handleAddRow}
              className="px-3.5 py-2 bg-indigo-500 hover:bg-indigo-400 text-white rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> + Tambah Baris Obat
            </button>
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

        {/* Allergy alert banner if patient has documented allergy */}
        {patientAllergy &&
          patientAllergy.trim() !== '' &&
          patientAllergy.trim() !== '-' &&
          patientAllergy.toLowerCase() !== 'tidak ada' && (
            <div className="px-6 py-2.5 bg-rose-50 border-b border-rose-200 flex items-center gap-2 text-xs text-rose-800 shrink-0">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>
                <strong>Perhatian Alergi Pasien:</strong> {patientAllergy}
              </span>
            </div>
          )}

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

        {/* Body Table - Wide Layout */}
        <div
          ref={tableContainerRef}
          className="p-5 sm:p-6 overflow-y-auto flex-1 space-y-3 bg-slate-50/60"
        >
          {/* Info Sinkronisasi Tarif Tuslah & Embalase Otomatis dari Submenu Gaji, Jasa, Fee & Lembur */}
          <div className="px-3.5 py-2 rounded-xl bg-teal-50/80 border border-teal-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-teal-950">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wide ${
                  activeRxFeeConfig.autoApplyOnRx
                    ? 'bg-teal-600 text-white'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {activeRxFeeConfig.autoApplyOnRx ? 'Tarif Otomatis Aktif' : 'Tarif Otomatis Nonaktif'}
              </span>
              {activeRxFeeConfig.autoApplyOnRx ? (
                <span>
                  Non-Racik: <strong className="font-mono">T Rp {activeRxFeeConfig.nonRacikTuslah.toLocaleString('id-ID')}</strong> ·{' '}
                  <strong className="font-mono">E Rp {activeRxFeeConfig.nonRacikEmbalase.toLocaleString('id-ID')}</strong>
                  <span className="mx-1.5 text-teal-400">|</span>
                  Racikan: <strong className="font-mono">T Rp {activeRxFeeConfig.racikTuslah.toLocaleString('id-ID')}</strong> ·{' '}
                  <strong className="font-mono">E Rp {activeRxFeeConfig.racikEmbalase.toLocaleString('id-ID')}</strong>
                  <span className="ml-1.5 text-teal-700">(tersinkron dari Gaji, Jasa, Fee &amp; Lembur · tetap bisa diubah dinamis per item)</span>
                </span>
              ) : (
                <span className="text-slate-600">
                  Pengaturan Tuslah &amp; Embalase Otomatis sedang nonaktif (default Rp 0 — tetap dapat diisi manual per item).
                </span>
              )}
            </div>
            {draftRows.some((r) => !r.isAlkesBmhp) && (
              <button
                type="button"
                onClick={handleApplyDefaultFeesToAllRows}
                className="px-2.5 py-1 rounded-lg bg-white hover:bg-teal-100 text-teal-800 border border-teal-300 text-[10px] font-extrabold transition cursor-pointer shrink-0"
                title="Terapkan tarif Tuslah & Embalase terbaru dari menu Gaji, Jasa, Fee & Lembur ke semua baris obat"
              >
                Terapkan Tarif Default
              </button>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-visible">
            <div className="overflow-x-auto overflow-y-visible">
              <table className="w-full text-left border-collapse min-w-[1140px]">
                <thead>
                  <tr className="bg-slate-100/90 border-b border-slate-200 text-[11px] font-black uppercase tracking-wider text-slate-600">
                    <th className="py-3 px-3 w-11 text-center">No</th>
                    <th className="py-3 px-4 min-w-[420px] xl:min-w-[480px] w-[42%]">
                      <div className="flex items-center gap-1.5">
                        <Search className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Nama Obat (Pencarian Otomatis)</span>
                      </div>
                    </th>
                    <th className="py-3 px-3 min-w-[155px] w-[14%] text-center">
                      QTY &amp; Satuan
                    </th>
                    <th className="py-3 px-3 min-w-[210px] w-[20%]">
                      Signa / Keterangan
                    </th>
                    <th className="py-3 px-3 min-w-[200px] w-[18%]">
                      <div className="flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Waktu Minum</span>
                      </div>
                    </th>
                    <th className="py-3 px-3 min-w-[140px] w-[12%] text-right">
                      Tuslah &amp; Embalase
                    </th>
                    <th className="py-3 px-3 w-12 text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {draftRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        <Pill className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                        <p className="font-bold text-slate-600 text-sm">
                          Belum ada item pada resep ini
                        </p>
                        <p className="text-xs text-slate-400 mt-1">
                          Klik tombol <strong>+ Tambah Baris Obat</strong>,{' '}
                          <strong>+ Puyer / Racikan</strong>, atau{' '}
                          <strong>+ Input ALK / BMHP</strong> untuk mulai menambahkan.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    draftRows.map((row, idx) => {
                      const isSearchOpen =
                        activeSearchRowIdx === idx && !row.isRacikan && !row.isAlkesBmhp;
                      const filteredMeds = isSearchOpen
                        ? getFilteredMedicinesForRow(row.name)
                        : [];
                      const matchedMed = !row.isRacikan
                        ? medicines.find(
                            (m) =>
                              (row.medicineId && m.id === row.medicineId) ||
                              m.name.toLowerCase().trim() === (row.name || '').toLowerCase().trim()
                          )
                        : undefined;

                      return (
                        <tr
                          key={`rx-row-${idx}`}
                          className={`align-top transition ${
                            row.isRacikan
                              ? 'bg-purple-50/40 hover:bg-purple-50/70'
                              : row.isAlkesBmhp
                              ? 'bg-teal-50/35 hover:bg-teal-50/60'
                              : 'hover:bg-indigo-50/30'
                          }`}
                        >
                          {/* No */}
                          <td className="py-3.5 px-3 text-center font-mono font-black text-slate-500 pt-5">
                            {idx + 1}
                          </td>

                          {/* Kolom Nama Obat dengan Pencarian Otomatis */}
                          <td className="py-3 px-4 relative">
                            {isRacikanPrescriptionItem(row) ? (
                              <div className="p-2.5 rounded-xl bg-white border border-purple-200 space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-purple-600 text-white">
                                      {row.racikanType || 'Puyer'}
                                    </span>
                                    <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
                                      {row.racikanMethod === 'non-dtd' ? 'Non-DTD' : 'DTD'}
                                    </span>
                                    {row.budDate && (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-50 text-amber-800 border border-amber-200 font-mono">
                                        <CalendarClock className="w-3 h-3 text-amber-600" />
                                        BUD: {formatDateDDMMYYYY(row.budDate)}
                                      </span>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingRacikanIdx(idx);
                                      setIsRacikanOpen(true);
                                    }}
                                    className="px-2.5 py-1 bg-purple-100 hover:bg-purple-200 text-purple-800 rounded-lg text-[11px] font-extrabold flex items-center gap-1 transition cursor-pointer shrink-0"
                                  >
                                    <Edit className="w-3 h-3" /> Edit Racikan
                                  </button>
                                </div>
                                <div className="space-y-1 pt-0.5">
                                  {getRacikanIngredientBulletLines(row).map((line, ingIdx) => (
                                    <div
                                      key={ingIdx}
                                      className="font-extrabold text-slate-900 text-xs leading-snug"
                                    >
                                      • {line}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            ) : row.isAlkesBmhp ? (
                              <div className="p-2.5 rounded-xl bg-white border border-teal-200 space-y-1.5">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="space-y-1 min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-teal-600 text-white">
                                        ALK / BMHP
                                      </span>
                                      {matchedMed?.category && (
                                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                                          {matchedMed.category}
                                        </span>
                                      )}
                                    </div>
                                    <p className="font-extrabold text-xs text-slate-900 whitespace-normal break-words leading-snug">
                                      {row.name}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingAlkesIdx(idx);
                                      setIsAlkesOpen(true);
                                    }}
                                    className="px-2.5 py-1 bg-teal-100 hover:bg-teal-200 text-teal-800 rounded-lg text-[11px] font-extrabold flex items-center gap-1 transition cursor-pointer shrink-0"
                                  >
                                    <Edit className="w-3 h-3" /> Edit ALK
                                  </button>
                                </div>
                                {matchedMed && (
                                  <div className="flex items-center gap-1.5 text-[10px] text-emerald-700 font-bold flex-wrap">
                                    <MedicineCategorySymbol category={matchedMed.category} size="sm" />
                                    <span>
                                      Stok: <strong>{matchedMed.stock}</strong>{' '}
                                      {matchedMed.satuanKecil || matchedMed.unit}
                                    </span>
                                    <span>·</span>
                                    <span className="font-mono text-teal-700">
                                      Rp{' '}
                                      {resolveMedPriceByTier(
                                        matchedMed,
                                        priceTier,
                                        row.unit || matchedMed.satuanKecil || matchedMed.unit
                                      ).toLocaleString('id-ID')}
                                      /{row.unit || matchedMed.satuanKecil || matchedMed.unit}
                                    </span>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div className="relative">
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
                                      setHighlightedMedIdx(0);
                                      updateMedDropdownPosition(idx);
                                    }}
                                    onBlur={(e) => {
                                      const related = e.relatedTarget as HTMLElement | null;
                                      const wrapper = searchWrapperRefs.current[idx];
                                      if (
                                        related &&
                                        ((wrapper && wrapper.contains(related)) ||
                                          (floatingDropdownRef.current &&
                                            floatingDropdownRef.current.contains(related)) ||
                                          related.closest('[data-rx-med-dropdown="true"]'))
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
                                              activeEl.closest('[data-rx-med-dropdown="true"]'))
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
                                      const exactMed = nonAlkesMedicines.find(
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
                                          ? resolveMedPriceByTier(exactMed, priceTier, nextUnit)
                                          : row.price
                                      });
                                      clearHoverCloseTimer();
                                      pointerEnteredZoneRef.current = false;
                                      setActiveSearchRowIdx(idx);
                                      setHighlightedMedIdx(0);
                                      updateMedDropdownPosition(idx);
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Escape') {
                                        clearHoverCloseTimer();
                                        pointerEnteredZoneRef.current = false;
                                        setActiveSearchRowIdx(null);
                                        return;
                                      }
                                      if (!isSearchOpen || filteredMeds.length === 0) return;
                                      if (e.key === 'ArrowDown') {
                                        e.preventDefault();
                                        setHighlightedMedIdx((prev) =>
                                          prev < filteredMeds.length - 1 ? prev + 1 : 0
                                        );
                                      } else if (e.key === 'ArrowUp') {
                                        e.preventDefault();
                                        setHighlightedMedIdx((prev) =>
                                          prev > 0 ? prev - 1 : filteredMeds.length - 1
                                        );
                                      } else if (e.key === 'Enter') {
                                        e.preventDefault();
                                        const picked =
                                          filteredMeds[highlightedMedIdx] || filteredMeds[0];
                                        if (picked) {
                                          handleSelectMedicineForRow(idx, picked);
                                        }
                                      }
                                    }}
                                    placeholder="Ketik nama obat, zat aktif, atau kategori..."
                                    className="w-full pl-9 pr-8 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 shadow-2xs"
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
                                        updateMedDropdownPosition(idx);
                                      }}
                                      className="absolute right-2.5 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
                                      title="Bersihkan nama obat"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>

                                {/* Info obat terpilih di bawah kolom Nama Obat */}
                                <div className="mt-1 flex items-center justify-between gap-2 text-[10px]">
                                  {matchedMed ? (
                                    <div className="flex items-center gap-1.5 text-emerald-700 font-bold flex-wrap">
                                      <MedicineCategorySymbol
                                        category={matchedMed.category}
                                        size="sm"
                                      />
                                      <span>
                                        Stok: <strong>{matchedMed.stock}</strong>{' '}
                                        {matchedMed.satuanKecil || matchedMed.unit}
                                      </span>
                                      <span>·</span>
                                      <span className="font-mono text-indigo-700">
                                        Rp{' '}
                                        {resolveMedPriceByTier(
                                          matchedMed,
                                          priceTier,
                                          row.unit || matchedMed.satuanKecil || matchedMed.unit
                                        ).toLocaleString('id-ID')}
                                        /{row.unit || matchedMed.satuanKecil || matchedMed.unit}
                                      </span>
                                    </div>
                                  ) : row.name.trim() ? (
                                    <span className="text-amber-700 font-semibold">
                                      Obat manual / non-katalog (pilih dari daftar untuk sinkron stok)
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">
                                      Daftar obat non-Alkes/BHP dari Master Obat
                                    </span>
                                  )}
                                </div>
                              </div>
                            )}
                          </td>

                          {/* Kolom QTY & Satuan */}
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-1.5">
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
                                className="w-18 px-2.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-mono font-black text-center text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                              />
                              {(() => {
                                const unitOptions =
                                  matchedMed && !row.isRacikan
                                    ? getMedicineUnitOptions(matchedMed, { order: 'smallest-first' })
                                    : [];
                                if (unitOptions.length > 1 && matchedMed) {
                                  const hasCurrentUnit = unitOptions.some(
                                    (opt) => opt.unit.toLowerCase() === (row.unit || '').trim().toLowerCase()
                                  );
                                  return (
                                    <select
                                      value={row.unit}
                                      onChange={(e) => {
                                        const nextUnit = e.target.value;
                                        handleUpdateRow(idx, {
                                          unit: nextUnit,
                                          price: resolveMedPriceByTier(matchedMed, priceTier, nextUnit)
                                        });
                                      }}
                                      className="w-24 px-2 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-bold text-slate-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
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
                                    onChange={(e) =>
                                      handleUpdateRow(idx, { unit: e.target.value })
                                    }
                                    placeholder="Satuan"
                                    className="w-20 px-2 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-bold text-slate-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                                  />
                                );
                              })()}
                            </div>
                            {row.qty > 0 && row.price > 0 && (
                              <div className="text-[10px] font-mono font-bold text-slate-500 text-center mt-1">
                                Subtotal: Rp {(row.qty * row.price).toLocaleString('id-ID')}
                              </div>
                            )}
                          </td>

                          {/* Kolom Signa (Aturan Pakai) / Keterangan ALK */}
                          <td className="py-3 px-3">
                            {row.isAlkesBmhp ? (
                              <>
                                <input
                                  type="text"
                                  value={row.dosage || ''}
                                  onChange={(e) =>
                                    handleUpdateRow(idx, { dosage: e.target.value })
                                  }
                                  placeholder="Keterangan pemakaian (opsional)"
                                  className="w-full px-3 py-2.5 bg-white border border-teal-300 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                                />
                                <p className="text-[10px] text-teal-700 font-semibold mt-1">
                                  Tidak wajib Signa (ALK / BMHP)
                                </p>
                              </>
                            ) : (
                              <>
                                <input
                                  type="text"
                                  list="rme-rx-signa-datalist"
                                  value={row.dosage}
                                  onChange={(e) =>
                                    handleUpdateRow(idx, { dosage: e.target.value })
                                  }
                                  placeholder="Contoh: 3x1 Tablet"
                                  className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                                />
                                <div className="flex flex-wrap gap-1 mt-1.5">
                                  {['3x1', '2x1', '1x1'].map((quickSigna) => {
                                    const fullSigna = `${quickSigna} ${row.unit || 'Tablet'}`.trim();
                                    const isActive =
                                      (row.dosage || '').trim().toLowerCase() ===
                                      fullSigna.toLowerCase();
                                    return (
                                      <button
                                        key={quickSigna}
                                        type="button"
                                        onClick={() =>
                                          handleUpdateRow(idx, { dosage: fullSigna })
                                        }
                                        className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border transition cursor-pointer ${
                                          isActive
                                            ? 'bg-indigo-600 text-white border-indigo-600'
                                            : 'bg-slate-100 hover:bg-indigo-50 text-slate-700 border-slate-200'
                                        }`}
                                      >
                                        {quickSigna}
                                      </button>
                                    );
                                  })}
                                </div>
                              </>
                            )}
                          </td>

                          {/* Kolom Waktu Minum */}
                          <td className="py-3 px-3">
                            {row.isAlkesBmhp ? (
                              <div className="px-3 py-2.5 bg-teal-50/60 border border-teal-200 rounded-xl text-[11px] font-semibold text-teal-800 text-center">
                                - (ALK / BMHP)
                              </div>
                            ) : (
                              <>
                                <input
                                  type="text"
                                  list="rme-rx-waktu-minum-datalist"
                                  value={row.waktuMinum || ''}
                                  onChange={(e) =>
                                    handleUpdateRow(idx, { waktuMinum: e.target.value })
                                  }
                                  placeholder="Pilih / ketik waktu minum..."
                                  className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                                />
                                <div className="flex flex-wrap gap-1 mt-1.5">
                                  {[
                                    'Sesudah makan',
                                    'Sebelum makan',
                                    'Malam sebelum tidur',
                                    'Bila perlu'
                                  ].map((quickWaktu) => {
                                    const isActive =
                                      (row.waktuMinum || '').trim().toLowerCase() ===
                                      quickWaktu.toLowerCase();
                                    return (
                                      <button
                                        key={quickWaktu}
                                        type="button"
                                        onClick={() =>
                                          handleUpdateRow(idx, {
                                            waktuMinum: isActive ? '' : quickWaktu
                                          })
                                        }
                                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition cursor-pointer ${
                                          isActive
                                            ? 'bg-emerald-600 text-white border-emerald-600'
                                            : 'bg-slate-100 hover:bg-emerald-50 text-slate-700 border-slate-200'
                                        }`}
                                      >
                                        {quickWaktu}
                                      </button>
                                    );
                                  })}
                                </div>
                              </>
                            )}
                          </td>

                          {/* Kolom Tuslah & Embalase */}
                          <td className="py-3 px-3">
                            {(() => {
                              const resolvedRowFees = resolvePrescriptionItemFees(row, feeConfig);
                              const tuslahKey = `${idx}-tuslah`;
                              const embalaseKey = `${idx}-embalase`;
                              const currentTuslah =
                                row.tuslah !== undefined ? row.tuslah : resolvedRowFees.tuslah;
                              const currentEmbalase =
                                row.embalase !== undefined ? row.embalase : resolvedRowFees.embalase;

                              return (
                                <div className="space-y-1">
                                  <div className="flex items-center gap-1">
                                    <span className="text-[10px] font-bold text-slate-500 w-14">Tuslah</span>
                                    <input
                                      type="number"
                                      min={0}
                                      step={100}
                                      value={
                                        editingFeeInputs[tuslahKey] !== undefined
                                          ? editingFeeInputs[tuslahKey]
                                          : currentTuslah
                                      }
                                      onFocus={(e) => e.currentTarget.select()}
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        manualFeeEditedRef.current.add(tuslahKey);
                                        setEditingFeeInputs((prev) => ({
                                          ...prev,
                                          [tuslahKey]: raw
                                        }));
                                        const parsed =
                                          raw.trim() === ''
                                            ? 0
                                            : Math.max(0, Math.round(Number(raw) || 0));
                                        handleUpdateRow(idx, { tuslah: parsed });
                                      }}
                                      onBlur={() =>
                                        setEditingFeeInputs((prev) => {
                                          const next = { ...prev };
                                          delete next[tuslahKey];
                                          return next;
                                        })
                                      }
                                      className="w-20 px-2 py-1 bg-white border border-teal-300 rounded-lg text-[11px] font-mono font-bold text-right text-teal-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                                    />
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <span className="text-[10px] font-bold text-slate-500 w-14">Embalase</span>
                                    <input
                                      type="number"
                                      min={0}
                                      step={100}
                                      value={
                                        editingFeeInputs[embalaseKey] !== undefined
                                          ? editingFeeInputs[embalaseKey]
                                          : currentEmbalase
                                      }
                                      onFocus={(e) => e.currentTarget.select()}
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        manualFeeEditedRef.current.add(embalaseKey);
                                        setEditingFeeInputs((prev) => ({
                                          ...prev,
                                          [embalaseKey]: raw
                                        }));
                                        const parsed =
                                          raw.trim() === ''
                                            ? 0
                                            : Math.max(0, Math.round(Number(raw) || 0));
                                        handleUpdateRow(idx, { embalase: parsed });
                                      }}
                                      onBlur={() =>
                                        setEditingFeeInputs((prev) => {
                                          const next = { ...prev };
                                          delete next[embalaseKey];
                                          return next;
                                        })
                                      }
                                      className="w-20 px-2 py-1 bg-white border border-teal-300 rounded-lg text-[11px] font-mono font-bold text-right text-teal-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                                    />
                                  </div>
                                </div>
                              );
                            })()}
                          </td>

                          {/* Kolom Aksi */}
                          <td className="py-3 px-3 text-center pt-4">
                            <button
                              type="button"
                              onClick={() => handleRemoveRow(idx)}
                              className="p-2 text-rose-500 hover:bg-rose-50 hover:text-rose-700 rounded-xl transition cursor-pointer"
                              title="Hapus baris obat ini"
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

            {/* Bottom bar inside table card */}
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 rounded-b-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleAddRow}
                  className="px-3.5 py-2 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> + Tambah Baris Obat
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingRacikanIdx(null);
                    setIsRacikanOpen(true);
                  }}
                  className="px-3.5 py-2 bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 cursor-pointer"
                >
                  <FlaskConical className="w-3.5 h-3.5" /> + Puyer / Racikan
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingAlkesIdx(null);
                    setIsAlkesOpen(true);
                  }}
                  className="px-3.5 py-2 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 cursor-pointer"
                >
                  <Stethoscope className="w-3.5 h-3.5" /> + Input ALK / BMHP
                </button>
              </div>

              <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2.5">
                <span>
                  Total Item: <strong className="text-slate-900">{validRows.length}</strong>
                </span>
                <span>·</span>
                <span>
                  Obat:{' '}
                  <strong className="font-mono text-slate-800">
                    Rp {feeTotalsSummary.totalObatPrice.toLocaleString('id-ID')}
                  </strong>
                </span>
                <span>·</span>
                <span>
                  Tuslah:{' '}
                  <strong className="font-mono text-teal-700">
                    Rp {feeTotalsSummary.totalTuslah.toLocaleString('id-ID')}
                  </strong>
                </span>
                <span>·</span>
                <span>
                  Embalase:{' '}
                  <strong className="font-mono text-teal-700">
                    Rp {feeTotalsSummary.totalEmbalase.toLocaleString('id-ID')}
                  </strong>
                </span>
                <span>·</span>
                <span>
                  Total Resep:{' '}
                  <strong className="font-mono text-indigo-700">
                    Rp {estimatedTotal.toLocaleString('id-ID')}
                  </strong>
                </span>
              </div>
            </div>
          </div>

          <datalist id="rme-rx-signa-datalist">
            {COMMON_SIGNA_SUGGESTIONS.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
          <datalist id="rme-rx-waktu-minum-datalist">
            {COMMON_WAKTU_MINUM_OPTIONS.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
        </div>

        {/* Footer Modal */}
        <div className="px-6 py-4 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Perubahan pada <strong>Nama Obat, QTY, Signa, dan Waktu Minum</strong> otomatis
              memperbaharui format <strong>Etiket Obat</strong> &amp; <strong>Salinan Resep</strong>.
            </span>
          </div>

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
              onClick={handleConfirmSave}
              className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold transition flex items-center gap-2 shadow-md shadow-indigo-600/20 cursor-pointer"
            >
              <Check className="w-4 h-4" /> {saveButtonLabel}
            </button>
          </div>
        </div>
      </div>

      {/* Floating Wide Medicine Autocomplete Dropdown (Uncut Names, Never Clipped) */}
      {activeSearchRowIdx !== null && activeSearchRow && medDropdownRect && (
        <div
          ref={floatingDropdownRef}
          data-rx-med-dropdown="true"
          onMouseEnter={() => {
            pointerEnteredZoneRef.current = true;
            clearHoverCloseTimer();
          }}
          onMouseLeave={() => {
            scheduleHoverClose();
          }}
          style={{
            position: 'fixed',
            left: medDropdownRect.left,
            width: medDropdownRect.width,
            ...(medDropdownRect.openUpward
              ? {
                  bottom:
                    (typeof window !== 'undefined' ? window.innerHeight : 800) -
                    medDropdownRect.top +
                    6
                }
              : { top: medDropdownRect.bottom + 6 }),
            zIndex: 90
          }}
          className="bg-white border-2 border-indigo-300 rounded-2xl shadow-2xl max-h-72 overflow-y-auto divide-y divide-slate-100"
        >
          {activeFloatingFilteredMeds.length === 0 ? (
            <div className="p-4 text-xs text-slate-500 text-center">
              Tidak ditemukan obat non-Alkes/BHP dengan kata kunci{' '}
              <strong>&ldquo;{activeSearchRow.name}&rdquo;</strong>. Gunakan tombol{' '}
              <strong>+ Input ALK / BMHP</strong> jika ingin menginput alat kesehatan / BMHP.
            </div>
          ) : (
            activeFloatingFilteredMeds.map((m, mIdx) => {
              const isHighlighted = mIdx === highlightedMedIdx;
              const unitDisplay = m.satuanKecil || m.unit || 'Tablet';
              const priceDisplay = resolveMedPriceByTier(m, priceTier, unitDisplay);
              return (
                <button
                  key={m.id}
                  type="button"
                  onMouseDown={(ev) => {
                    ev.preventDefault();
                    handleSelectMedicineForRow(activeSearchRowIdx, m);
                  }}
                  onMouseEnter={() => setHighlightedMedIdx(mIdx)}
                  className={`w-full text-left px-4 py-2.5 flex items-start justify-between gap-4 transition ${
                    !allowZeroOrNegativeStock && (Number(m.stock) || 0) <= 0
                      ? 'bg-rose-50/50 opacity-70 cursor-not-allowed text-slate-700 hover:bg-rose-50'
                      : isHighlighted
                      ? 'bg-indigo-50 text-indigo-950 cursor-pointer'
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
                    <p className="text-[11px] font-mono font-bold text-indigo-700 mt-0.5">
                      Rp {priceDisplay.toLocaleString('id-ID')}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}

      {/* Modal Racikan Terintegrasi */}
      <RacikanBuilderModal
        isOpen={isRacikanOpen}
        onClose={() => {
          setIsRacikanOpen(false);
          setEditingRacikanIdx(null);
        }}
        medicines={medicines}
        patientAllergy={patientAllergy}
        feeConfig={feeConfig}
        initialItem={
          editingRacikanIdx !== null ? draftRows[editingRacikanIdx] || null : null
        }
        onSaveRacikan={handleSaveRacikanFromModal}
      />

      {/* Modal Input ALK / BMHP Terintegrasi (Hemat Kuota - Data Master Lokal) */}
      <AlkesBmhpInputModal
        isOpen={isAlkesOpen}
        onClose={() => {
          setIsAlkesOpen(false);
          setEditingAlkesIdx(null);
        }}
        medicines={medicines}
        priceTier={priceTier}
        initialItem={editingAlkesIdx !== null ? draftRows[editingAlkesIdx] || null : null}
        onSaveAlkesItems={handleSaveAlkesFromModal}
      />
    </div>
  );
};

interface RmeRxSummarySectionProps {
  items: PrescriptionItem[];
  onOpenRxModal: () => void;
  onOpenRacikanModal?: () => void;
  onOpenAlkesModal?: () => void;
  onRemoveItem: (index: number) => void;
  feeConfig?: FeeConfig;
  title?: string;
  subtitle?: string;
  badgeText?: string;
}

export const RmeRxSummarySection: React.FC<RmeRxSummarySectionProps> = ({
  items,
  onOpenRxModal,
  onOpenRacikanModal,
  onOpenAlkesModal,
  onRemoveItem,
  feeConfig,
  title = 'Resep & Terapi Obat (E-Prescription)',
  subtitle = 'Gunakan tombol Input Rx untuk membuka form resep tampilan luas (Nama Obat, QTY, Signa, Waktu Minum)',
  badgeText
}) => {
  const normalizedItems = useMemo(
    () => (items || []).map((item) => normalizePrescriptionItemForRx(item)),
    [items]
  );

  const rxTotalsSummary = useMemo(
    () => summarizePrescriptionTotals(normalizedItems, feeConfig),
    [normalizedItems, feeConfig]
  );
  const totalCost = rxTotalsSummary.grandTotal;

  return (
    <div className="space-y-3">
      {/* Header & Tombol Input Rx */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 bg-indigo-50/70 border border-indigo-200/80 rounded-2xl p-3.5">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-serif font-black text-base shadow-xs shrink-0">
            R/
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-xs sm:text-sm font-black text-slate-900">{title}</h4>
              {badgeText && (
                <span className="text-[10px] bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded-full font-extrabold">
                  {badgeText}
                </span>
              )}
              <span className="text-[10px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-bold">
                {normalizedItems.length} Item
              </span>
            </div>
            <p className="text-[11px] text-slate-600 mt-0.5">{subtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenAlkesModal && (
            <button
              type="button"
              onClick={onOpenAlkesModal}
              className="px-3 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Stethoscope className="w-3.5 h-3.5" /> + Input ALK / BMHP
            </button>
          )}
          {onOpenRacikanModal && (
            <button
              type="button"
              onClick={onOpenRacikanModal}
              className="px-3 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <FlaskConical className="w-3.5 h-3.5" /> + Puyer / Racikan
            </button>
          )}
          <button
            type="button"
            onClick={onOpenRxModal}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 shadow-sm shadow-indigo-600/20 cursor-pointer"
          >
            <Pill className="w-3.5 h-3.5" />
            <span>
              {normalizedItems.length > 0
                ? `Input Rx (${normalizedItems.length} Item)`
                : 'Input Rx'}
            </span>
          </button>
        </div>
      </div>

      {/* Ringkasan Tabel Resep */}
      {normalizedItems.length === 0 ? (
        <div
          onClick={onOpenRxModal}
          className="p-6 text-center bg-slate-50 rounded-2xl border-2 border-dashed border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/30 transition cursor-pointer group"
        >
          <div className="w-10 h-10 rounded-2xl bg-indigo-100 text-indigo-700 flex items-center justify-center font-serif font-black text-lg mx-auto mb-2 group-hover:scale-105 transition">
            R/
          </div>
          <p className="text-xs font-extrabold text-slate-700">
            Belum ada item obat yang ditambahkan pada resep
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Klik tombol <strong className="text-indigo-700">Input Rx</strong> untuk membuka form
            input resep dengan pencarian obat otomatis, QTY, Signa, dan Waktu Minum.
          </p>
        </div>
      ) : (
        <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-3 w-9 text-center">No</th>
                  <th className="py-2.5 px-3">Nama Obat</th>
                  <th className="py-2.5 px-3 text-center w-24">QTY</th>
                  <th className="py-2.5 px-3 w-44">Signa</th>
                  <th className="py-2.5 px-3 w-44">Waktu Minum</th>
                  <th className="py-2.5 px-3 text-right w-28">Subtotal</th>
                  <th className="py-2.5 px-3 text-center w-20">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {normalizedItems.map((item, idx) => (
                  <tr
                    key={`${item.medicineId}-${idx}`}
                    className={
                      item.isRacikan
                        ? 'bg-purple-50/40 hover:bg-purple-50/70'
                        : item.isAlkesBmhp
                        ? 'bg-teal-50/35 hover:bg-teal-50/60'
                        : 'hover:bg-slate-50'
                    }
                  >
                    <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-400">
                      {idx + 1}
                    </td>
                    <td className="py-2.5 px-3">
                      {(() => {
                        const isRacik = isRacikanPrescriptionItem(item);
                        const bulletLines = isRacik ? getRacikanIngredientBulletLines(item) : [];
                        if (isRacik && bulletLines.length > 0) {
                          return (
                            <div className="space-y-1">
                              {(item.racikanType || item.budDate) && (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-purple-600 text-white">
                                    {item.racikanType || 'Puyer'}
                                  </span>
                                  {item.budDate && (
                                    <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-50 text-amber-800 border border-amber-200 font-mono">
                                      BUD: {formatDateDDMMYYYY(item.budDate)}
                                    </span>
                                  )}
                                </div>
                              )}
                              <div className="space-y-0.5">
                                {bulletLines.map((line, i) => (
                                  <div
                                    key={i}
                                    className="font-extrabold text-slate-900 text-xs leading-snug"
                                  >
                                    • {line}
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        }
                        if (item.isAlkesBmhp) {
                          return (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-teal-600 text-white shrink-0">
                                ALK / BMHP
                              </span>
                              <span className="font-extrabold text-slate-900">{item.name}</span>
                            </div>
                          );
                        }
                        return <span className="font-extrabold text-slate-900">{item.name}</span>;
                      })()}
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono font-black text-slate-800">
                      {item.qty} {item.unit}
                    </td>
                    <td className="py-2.5 px-3 font-bold text-slate-800">
                      {item.dosage || (
                        <span className="text-slate-400 italic">
                          {item.isAlkesBmhp ? 'Pemakaian ALK/BMHP' : '-'}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      {item.waktuMinum ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold">
                          <Clock className="w-3 h-3 text-emerald-600" />
                          {item.waktuMinum}
                        </span>
                      ) : (
                        <span className="text-slate-400 italic">-</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-indigo-700">
                      {(() => {
                        const fees = resolvePrescriptionItemFees(item, feeConfig);
                        const obatSub = (Number(item.price) || 0) * (Number(item.qty) || 0);
                        return (
                          <div>
                            <div>Rp {(obatSub + fees.totalFee).toLocaleString('id-ID')}</div>
                            {fees.totalFee > 0 && (
                              <div className="text-[9px] font-semibold text-teal-700">
                                +T {fees.tuslah.toLocaleString('id-ID')}
                                {fees.embalase > 0
                                  ? ` · +E ${fees.embalase.toLocaleString('id-ID')}`
                                  : ''}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={onOpenRxModal}
                          className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded-lg transition cursor-pointer"
                          title="Edit pada Form Input Rx"
                        >
                          <Edit className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveItem(idx)}
                          className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                          title="Hapus item obat"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={onOpenRxModal}
              className="text-indigo-700 hover:text-indigo-900 font-extrabold flex items-center gap-1 cursor-pointer"
            >
              <Edit className="w-3.5 h-3.5" /> Buka Form Input Rx untuk tambah / ubah obat
            </button>
            <div className="font-bold text-slate-600 flex flex-wrap items-center gap-2">
              <span>
                Obat:{' '}
                <strong className="font-mono text-slate-800">
                  Rp {rxTotalsSummary.totalObatPrice.toLocaleString('id-ID')}
                </strong>
              </span>
              <span>·</span>
              <span className="text-teal-700">
                Tuslah Rp {rxTotalsSummary.totalTuslah.toLocaleString('id-ID')}
                {rxTotalsSummary.totalEmbalase > 0
                  ? ` + Embalase Rp ${rxTotalsSummary.totalEmbalase.toLocaleString('id-ID')}`
                  : ''}
              </span>
              <span>·</span>
              <span>
                Estimasi Total:{' '}
                <span className="font-mono font-black text-indigo-700">
                  Rp {totalCost.toLocaleString('id-ID')}
                </span>
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
