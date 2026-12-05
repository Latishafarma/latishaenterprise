import {
  CartItem,
  Medicine,
  StockOpnameItemRecord,
  StockOpnameRecord,
  Transaction
} from '../types';
import { resolveMedicineUnitFactor } from './unitConversionHelper';

export interface MedicineHppBreakdown {
  ratio: number;
  hppBesar: number;
  hppKecil: number;
}

export interface SuggestedRatioInfo {
  ratio: number;
  reason: string;
}

export interface MasterMedicineRatioValidation {
  isBlockingError: boolean;
  isWarning: boolean;
  message: string;
  suggestedRatio: SuggestedRatioInfo | null;
}

export const isBigUnitForMedicine = (
  med: Pick<Medicine, 'satuanBesar' | 'satuanKecil' | 'unit'> | undefined,
  targetUnit?: string
): boolean => {
  if (!med || !med.satuanBesar) return false;
  const u = String(targetUnit || '').trim().toLowerCase();
  const sb = String(med.satuanBesar || '').trim().toLowerCase();
  const sk = String(med.satuanKecil || med.unit || '').trim().toLowerCase();
  return Boolean(u && sb && u === sb && sb !== sk);
};

export const computeMedicineHppValues = (
  med: Partial<Medicine> | undefined
): MedicineHppBreakdown => {
  if (!med) {
    return { ratio: 1, hppBesar: 0, hppKecil: 0 };
  }
  const ratio = Math.max(1, Number(med.rasioKonversi) || 1);
  const rawHnaBesar = Math.max(0, Number(med.hnaBesar) || 0);
  const rawHppKecil = Math.max(0, Math.round(Number(med.hpp) || 0));

  const hppBesar =
    rawHnaBesar > 0
      ? Math.round(rawHnaBesar * 1.11)
      : Math.round(rawHppKecil * ratio);

  let hppKecil = rawHppKecil;
  if (hppKecil <= 0 && hppBesar > 0) {
    hppKecil = Math.round(hppBesar / ratio);
  } else if (
    ratio > 1 &&
    rawHnaBesar > 0 &&
    hppBesar > 0 &&
    Math.abs(rawHppKecil - hppBesar) <= 2
  ) {
    // Handle stale in-memory objects where `hpp` still holds Box HPP despite `rasioKonversi > 1`
    hppKecil = Math.round(hppBesar / ratio);
  }

  return { ratio, hppBesar, hppKecil };
};

export const resolveMedicineItemUnitHpp = (
  med: Medicine | undefined,
  targetUnit?: string,
  fallbackHpp = 0
): number => {
  if (!med) return Math.max(0, Math.round(Number(fallbackHpp) || 0));
  const { ratio, hppBesar, hppKecil } = computeMedicineHppValues(med);
  const unitFactor = resolveMedicineUnitFactor(med, targetUnit);
  if (unitFactor > 1) {
    if (unitFactor === ratio && hppBesar > 0) {
      return hppBesar;
    }
    if (hppBesar > 0 && ratio > 0) {
      return Math.round((hppBesar * unitFactor) / ratio);
    }
    return Math.round(hppKecil * unitFactor);
  }
  return hppKecil > 0 ? hppKecil : Math.max(0, Math.round(Number(fallbackHpp) || 0));
};

export const inferSuggestedRatioFromMedicineName = (
  name: string,
  satuanBesar?: string,
  satuanKecil?: string
): SuggestedRatioInfo | null => {
  const cleanName = String(name || '').trim().toUpperCase();
  if (!cleanName) return null;

  const sk = String(satuanKecil || '').trim().toLowerCase();
  const sb = String(satuanBesar || '').trim().toLowerCase();
  if (sb && sk && sb === sk) return null;

  // Pattern 1: e.g. "BOX 10 STR @ 10 TAB" or "BOX 10 VIAL @ 9 ML" or "25 STR @ 4 TAB"
  const nestedMatch = cleanName.match(
    /(\d+)\s*(STR|STRIP|BLISTER|BLST|SCHT|SACHET|FLS|BTL|BOTOL|AMP|AMPUL|VIAL|TUBE)\s*(?:@|X|\*)\s*(\d+)\s*(TAB|TABLET|KAPL|KAPLET|CAP|CAPS|KAPSUL|BUTIR|PCS|BTR|ML|GR|GRAM|MG|MCG|TETES)/i
  );
  if (nestedMatch) {
    const outerQty = parseInt(nestedMatch[1], 10);
    const outerUnit = nestedMatch[2].toUpperCase();
    const innerQty = parseInt(nestedMatch[3], 10);
    const innerUnit = nestedMatch[4].toUpperCase();
    const isSmallUnitVolumeOrMass = /^(ml|gr|gram|mg|mcg|tetes)$/i.test(sk);
    const isSmallUnitOuter =
      !isSmallUnitVolumeOrMass &&
      /(strip|str|blister|blst|scht|sachet|fls|btl|botol|amp|ampul|vial|tube)/i.test(sk) &&
      sk === outerUnit.toLowerCase();

    if (isSmallUnitOuter && outerQty > 1) {
      return {
        ratio: outerQty,
        reason: `${outerQty} ${outerUnit} per ${satuanBesar || 'Box'}`
      };
    }
    const totalInner = outerQty * innerQty;
    if (totalInner > 1) {
      return {
        ratio: totalInner,
        reason: `${outerQty} ${outerUnit} × ${innerQty} ${innerUnit}`
      };
    }
  }

  // Pattern 2: e.g. "BOX 5 SCHT", "BOX @ 30 TAB", "BTL 60 KAPL", "DUS 10 VIAL"
  const singlePackMatch = cleanName.match(
    /(?:BOX|DUS|KARTON|PACK|BTL|BOTOL|FLS|TUBE)\s*(?:@|ISI)?\s*(\d+)\s*(SCHT|SACHET|BKS|STRIP|STR|TAB|TABLET|KAPL|KAPLET|CAP|CAPS|KAPSUL|VIAL|AMPUL|AMP|BTL|BOTOL|PCS|TUBE|SUPP|OVULA)/i
  );
  if (singlePackMatch) {
    const qty = parseInt(singlePackMatch[1], 10);
    const u = singlePackMatch[2].toUpperCase();
    if (qty > 1) {
      return {
        ratio: qty,
        reason: `Kemasan ${qty} ${u}`
      };
    }
  }

  // Pattern 3: e.g. "@ 10 TAB" or "ISI 100" or "100'S"
  const atMatch =
    cleanName.match(
      /(?:@|ISI)\s*(\d+)\s*(TAB|TABLET|KAPL|KAPLET|CAP|CAPS|KAPSUL|SCHT|SACHET|STRIP|STR|PCS|VIAL|AMP|BTL)/i
    ) || cleanName.match(/\b(\d+)\s*'S\b/i);
  if (atMatch) {
    const qty = parseInt(atMatch[1], 10);
    if (qty > 1) {
      return {
        ratio: qty,
        reason: `Keterangan kemasan @ ${qty}`
      };
    }
  }

  return null;
};

export const detectMasterMedicineRatioIssue = (params: {
  name: string;
  satuanBesar: string;
  satuanKecil: string;
  rasioKonversi: number;
  hppBesar: number;
  hppKecil: number;
  sellPriceReguler: number;
}): MasterMedicineRatioValidation => {
  const {
    name,
    satuanBesar,
    satuanKecil,
    rasioKonversi,
    hppBesar,
    hppKecil,
    sellPriceReguler
  } = params;

  const sb = String(satuanBesar || '').trim().toLowerCase();
  const sk = String(satuanKecil || '').trim().toLowerCase();
  const isDifferentUnits = Boolean(sb && sk && sb !== sk);
  const ratio = Math.max(1, Number(rasioKonversi) || 1);
  const suggestedRatio = inferSuggestedRatioFromMedicineName(
    name,
    satuanBesar,
    satuanKecil
  );

  if (isDifferentUnits && ratio <= 1 && hppBesar > 0) {
    if (sellPriceReguler > 0 && hppKecil > sellPriceReguler) {
      return {
        isBlockingError: true,
        isWarning: true,
        suggestedRatio,
        message: `Rasio Konversi masih 1 (${satuanBesar} → ${satuanKecil}) sehingga HPP Satuan Kecil (Rp ${hppKecil.toLocaleString('id-ID')}) melebihi Harga Jual Reguler (Rp ${sellPriceReguler.toLocaleString('id-ID')}). Perbaiki Rasio Konversi agar laporan Laba Rugi tidak mencatat lonjakan HPP / rugi semu.`
      };
    }

    if (suggestedRatio && suggestedRatio.ratio > 1) {
      return {
        isBlockingError: true,
        isWarning: true,
        suggestedRatio,
        message: `Produk terdeteksi berisi kemasan majemuk (${suggestedRatio.reason}) dengan satuan berbeda (${satuanBesar} ≠ ${satuanKecil}), tetapi Rasio Konversi masih 1. Ubah Rasio Konversi ke ${suggestedRatio.ratio} sebelum menyimpan.`
      };
    }

    return {
      isBlockingError: false,
      isWarning: true,
      suggestedRatio,
      message: `Satuan Besar (${satuanBesar}) berbeda dengan Satuan Terkecil (${satuanKecil}) dan Rasio Konversi = 1. Pastikan isi 1 ${satuanBesar} memang 1 ${satuanKecil} (mis. sirup/botol/tube); jika lebih, perbarui Rasio Konversi.`
    };
  }

  if (sellPriceReguler > 0 && hppKecil > sellPriceReguler && hppKecil > 0) {
    return {
      isBlockingError: false,
      isWarning: true,
      suggestedRatio,
      message: `Perhatian: HPP/${satuanKecil || 'Satuan'} (Rp ${hppKecil.toLocaleString('id-ID')}) lebih tinggi dari Harga Jual Reguler (Rp ${sellPriceReguler.toLocaleString('id-ID')}). Periksa HNA atau Rasio Konversi agar tidak menjual rugi.`
    };
  }

  return {
    isBlockingError: false,
    isWarning: false,
    suggestedRatio: null,
    message: ''
  };
};

const isAnomalousBoxHppOnSmallUnit = (
  med: Medicine | undefined,
  unit: string | undefined,
  recordedHpp: number,
  sellingPricePerUnit: number
): { isAnomalous: boolean; correctedHpp: number } => {
  if (!med) return { isAnomalous: false, correctedHpp: recordedHpp };
  const { ratio, hppBesar, hppKecil } = computeMedicineHppValues(med);
  if (ratio <= 1 || hppKecil <= 0 || hppBesar <= hppKecil) {
    return { isAnomalous: false, correctedHpp: recordedHpp };
  }
  const unitFactor = resolveMedicineUnitFactor(med, unit);
  if (unitFactor > 1 || isBigUnitForMedicine(med, unit)) {
    return { isAnomalous: false, correctedHpp: recordedHpp };
  }

  // Must match unmistakable Box-HPP-on-small-unit signature:
  // recorded HPP matches Box HPP (~>= 80% of HPP Besar), is nearly 2x+ small-unit HPP,
  // and unit selling price was below recorded HPP (indicating unit mismatch rather than inflation).
  if (
    recordedHpp >= hppBesar * 0.8 &&
    recordedHpp > hppKecil * 1.8 &&
    sellingPricePerUnit < recordedHpp
  ) {
    return { isAnomalous: true, correctedHpp: hppKecil };
  }

  return { isAnomalous: false, correctedHpp: recordedHpp };
};

export const resolveGuardedTransactionItemUnitHpp = (
  item: CartItem,
  med: Medicine | undefined,
  displayUnit?: string
): number => {
  const cleanId = String(item.id || '').trim();
  if (cleanId.startsWith('JASA-')) return 0;

  const rawUnit = displayUnit || item.unit;
  const recordedHpp = Number(item.hpp);

  if (
    cleanId.startsWith('LAB-FEE-') ||
    cleanId.startsWith('RACIKAN-') ||
    cleanId.startsWith('ERESEP-') ||
    item.isEresepSummary
  ) {
    return Number.isFinite(recordedHpp) ? Math.max(0, recordedHpp) : 0;
  }

  if (!Number.isFinite(recordedHpp) || (recordedHpp <= 0 && med)) {
    return resolveMedicineItemUnitHpp(med, rawUnit, 0);
  }

  const check = isAnomalousBoxHppOnSmallUnit(
    med,
    rawUnit,
    recordedHpp,
    Number(item.price) || 0
  );
  return check.isAnomalous ? check.correctedHpp : Math.max(0, recordedHpp);
};

export const reconcileTransactionWithMedicineHppGuard = (
  trx: Transaction,
  medicineById: Map<string, Medicine>,
  medicineByName?: Map<string, Medicine>
): { changed: boolean; transaction: Transaction } => {
  if (!trx || !Array.isArray(trx.items) || trx.items.length === 0) {
    return { changed: false, transaction: trx };
  }

  let anyItemChanged = false;
  const nextItems: CartItem[] = trx.items.map((item) => {
    const cleanId = String(item.id || '').trim();
    if (cleanId.startsWith('JASA-') || cleanId.startsWith('LAB-FEE-')) {
      return item;
    }

    if (cleanId.startsWith('RACIKAN-') && Array.isArray(item.racikanConsumedProducts)) {
      let ingChanged = false;
      const nextIngredients = item.racikanConsumedProducts.map((ing) => {
        const med =
          medicineById.get(String(ing.medicineId || '').trim()) ||
          medicineByName?.get(String(ing.medicineName || '').trim().toLowerCase());
        const recIngHpp = Number(ing.hpp) || 0;
        const check = isAnomalousBoxHppOnSmallUnit(
          med,
          ing.unit,
          recIngHpp,
          Number(ing.unitPrice) || 0
        );
        if (check.isAnomalous) {
          ingChanged = true;
          return { ...ing, hpp: check.correctedHpp };
        }
        return ing;
      });
      if (ingChanged) {
        anyItemChanged = true;
        const totalIngHpp = Math.round(
          nextIngredients.reduce(
            (sum, rc) => sum + (Number(rc.hpp) || 0) * Math.max(0, Number(rc.qty) || 0),
            0
          )
        );
        return {
          ...item,
          hpp: totalIngHpp,
          racikanConsumedProducts: nextIngredients
        };
      }
      return item;
    }

    if (
      (cleanId.startsWith('ERESEP-') || item.isEresepSummary) &&
      Array.isArray(item.prescriptionConsumedProducts)
    ) {
      let rxIngChanged = false;
      const nextRxProducts = item.prescriptionConsumedProducts.map((pc) => {
        const med =
          medicineById.get(String(pc.medicineId || '').trim()) ||
          medicineByName?.get(String(pc.medicineName || '').trim().toLowerCase());
        const recPcHpp = Number(pc.hpp) || 0;
        const check = isAnomalousBoxHppOnSmallUnit(
          med,
          pc.unit,
          recPcHpp,
          Number(pc.unitPrice) || 0
        );
        if (check.isAnomalous) {
          rxIngChanged = true;
          return { ...pc, hpp: check.correctedHpp };
        }
        return pc;
      });
      if (rxIngChanged) {
        anyItemChanged = true;
        const totalRxHpp = Math.round(
          nextRxProducts.reduce(
            (sum, pc) => sum + (Number(pc.hpp) || 0) * Math.max(0, Number(pc.qty) || 0),
            0
          )
        );
        return {
          ...item,
          hpp: totalRxHpp,
          prescriptionConsumedProducts: nextRxProducts
        };
      }
      return item;
    }

    const med =
      (cleanId ? medicineById.get(cleanId) : undefined) ||
      medicineByName?.get(String(item.name || '').trim().toLowerCase());
    const recHpp = Number(item.hpp) || 0;
    const check = isAnomalousBoxHppOnSmallUnit(
      med,
      item.unit,
      recHpp,
      Number(item.price) || 0
    );
    if (check.isAnomalous) {
      anyItemChanged = true;
      return { ...item, hpp: check.correctedHpp };
    }
    return item;
  });

  if (!anyItemChanged) {
    return { changed: false, transaction: trx };
  }

  const nextHppTotal = Math.round(
    nextItems.reduce(
      (sum, it) => sum + Math.max(0, Number(it.hpp) || 0) * Math.max(0, Number(it.qty) || 0),
      0
    )
  );
  const trxType = String(trx.type || '').trim().toUpperCase();
  const revenueBase =
    trxType === 'FAKTUR_PENJUALAN'
      ? Number(trx.dpp ?? trx.total) || 0
      : Number(trx.total) || 0;
  const nextProfit = Math.round(revenueBase - nextHppTotal);

  return {
    changed: true,
    transaction: {
      ...trx,
      items: nextItems,
      hppTotal: nextHppTotal,
      profit: nextProfit
    }
  };
};

export const reconcileTransactionsWithMedicinesHppGuard = (
  transactions: Transaction[],
  medicines: Medicine[]
): { changedTransactions: Transaction[]; reconciledList: Transaction[] } => {
  if (!Array.isArray(transactions) || transactions.length === 0 || !Array.isArray(medicines) || medicines.length === 0) {
    return { changedTransactions: [], reconciledList: transactions };
  }

  const medicineById = new Map<string, Medicine>();
  const medicineByName = new Map<string, Medicine>();
  for (const m of medicines) {
    if (m?.id) medicineById.set(m.id, m);
    const nKey = String(m?.name || '').trim().toLowerCase();
    if (nKey && !medicineByName.has(nKey)) medicineByName.set(nKey, m);
  }

  const changedTransactions: Transaction[] = [];
  const reconciledList = transactions.map((trx) => {
    const res = reconcileTransactionWithMedicineHppGuard(
      trx,
      medicineById,
      medicineByName
    );
    if (res.changed) {
      changedTransactions.push(res.transaction);
      return res.transaction;
    }
    return trx;
  });

  return { changedTransactions, reconciledList };
};

export const reconcileOpnameRecordWithMedicineHppGuard = (
  rec: StockOpnameRecord,
  medicineById: Map<string, Medicine>,
  medicineByName?: Map<string, Medicine>
): { changed: boolean; record: StockOpnameRecord } => {
  if (!rec || !Array.isArray(rec.items) || rec.items.length === 0) {
    return { changed: false, record: rec };
  }

  let anyChanged = false;
  const nextItems: StockOpnameItemRecord[] = rec.items.map((item) => {
    const med =
      medicineById.get(String(item.medicineId || '').trim()) ||
      medicineByName?.get(String(item.medicineName || '').trim().toLowerCase());
    const recHpp = Number(item.hpp) || 0;
    const check = isAnomalousBoxHppOnSmallUnit(
      med,
      item.unit,
      recHpp,
      Number(item.sellPrice) || 0
    );
    if (check.isAnomalous) {
      anyChanged = true;
      const diff = Number(item.difference) || 0;
      return {
        ...item,
        hpp: check.correctedHpp,
        nominalDiffHpp: Math.round(diff * check.correctedHpp)
      };
    }
    return item;
  });

  if (!anyChanged) {
    return { changed: false, record: rec };
  }

  let surplusNominal = 0;
  let deficitNominal = 0;
  for (const item of nextItems) {
    const nom = Number(item.nominalDiffHpp) || 0;
    if (nom > 0) surplusNominal += nom;
    else if (nom < 0) deficitNominal += Math.abs(nom);
  }

  return {
    changed: true,
    record: {
      ...rec,
      items: nextItems,
      totalSurplusNominal: Math.round(surplusNominal),
      totalDeficitNominal: Math.round(deficitNominal),
      netNominalDiff: Math.round(surplusNominal - deficitNominal)
    }
  };
};
