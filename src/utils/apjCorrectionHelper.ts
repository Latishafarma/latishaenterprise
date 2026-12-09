import {
  CartItem,
  ConsignmentSaleLedgerEntry,
  EPrescription,
  Medicine,
  PrescriptionItem,
  PurchaseInvoice,
  PurchaseItem,
  RMERecord,
  StockMutation,
  Transaction,
  isConsignmentMedicine
} from '../types';
import { addBatchStock, allocateBatchesFEFO, getMitraBoxPrice } from './batchHelper';
import { isJasaCartItem } from './transactionPrintHelper';
import { resolveMedicineUnitFactor } from './unitConversionHelper';

export const isStockProductCartItem = (item?: CartItem | null): boolean => {
  if (!item) return false;
  if (isJasaCartItem(item)) return false;
  const cleanId = String(item.id || '').trim().toUpperCase();
  if (!cleanId) return false;
  if (
    cleanId.startsWith('JASA-') ||
    cleanId.startsWith('LAB-FEE-') ||
    cleanId.startsWith('FEE-') ||
    cleanId.startsWith('SRV-') ||
    cleanId.startsWith('ADMIN-')
  ) {
    return false;
  }
  return true;
};

export const resolveMedicineUnitSellPriceForTrxType = (
  med: Medicine,
  trxType: string,
  unit?: string
): { unitPrice: number; unitHpp: number; unitFactor: number } => {
  const targetUnit = (unit || med.satuanKecil || med.unit || 'Unit').trim();
  const unitFactor = Math.max(1, resolveMedicineUnitFactor(med, targetUnit));
  const medRatio = Math.max(1, Number(med.rasioKonversi) || 1);
  const typeUpper = String(trxType || 'REGULER').trim().toUpperCase();

  let unitPrice = 0;
  if (typeUpper === 'KLINIK') {
    const baseKlinik = Number(med.sellPriceKlinik) || Number(med.sellPrice) || 0;
    unitPrice = Math.round(baseKlinik * unitFactor);
  } else if (typeUpper === 'MITRA' || typeUpper === 'FAKTUR_PENJUALAN') {
    const boxMitra = getMitraBoxPrice(med);
    if (boxMitra > 0) {
      unitPrice = Math.round((boxMitra / medRatio) * unitFactor);
    } else {
      unitPrice = Math.round((Number(med.sellPriceMitra) || Number(med.sellPrice) || 0) * unitFactor);
    }
  } else {
    unitPrice = Math.round((Number(med.sellPrice) || 0) * unitFactor);
  }

  const unitHpp = Math.round((Number(med.hpp) || 0) * unitFactor);
  return { unitPrice, unitHpp, unitFactor };
};

export interface SalesCorrectionSummaryItem {
  medicineId: string;
  medicineName: string;
  deltaBaseQty: number; // >0 = stok bertambah (pengembalian obat salah), <0 = stok berkurang (penggantian obat benar)
  unitLabel: string;
  prevStock: number;
  nextStock: number;
}

export interface SalesTransactionCorrectionResult {
  changed: boolean;
  updatedTransaction: Transaction;
  nextMedicines: Medicine[];
  modifiedMedicines: Medicine[];
  newMutations: StockMutation[];
  stockChanges: SalesCorrectionSummaryItem[];
  swappedPairs: { oldMedicineId: string; oldName: string; newItem: CartItem }[];
  removedMedicineIds: string[];
}

interface BaseConsumption {
  medicineId: string;
  medicineName: string;
  baseQty: number;
  batchNo: string;
  expDate: string;
  unitLabel: string;
}

const extractTransactionMedicineConsumption = (
  items: CartItem[],
  medById: Map<string, Medicine>
): Map<string, BaseConsumption> => {
  const map = new Map<string, BaseConsumption>();

  const addEntry = (
    medicineId: string,
    medicineName: string,
    qty: number,
    unit: string | undefined,
    batchNo?: string,
    expDate?: string
  ) => {
    const cleanId = String(medicineId || '').trim();
    if (!cleanId) return;
    const med = medById.get(cleanId);
    const factor = med ? Math.max(1, resolveMedicineUnitFactor(med, unit)) : 1;
    const baseQty = Math.max(0, Math.round((Number(qty) || 0) * factor));
    if (baseQty <= 0) return;

    const existing = map.get(cleanId);
    if (existing) {
      existing.baseQty += baseQty;
      if (!existing.batchNo && batchNo) existing.batchNo = batchNo;
      if (!existing.expDate && expDate) existing.expDate = expDate;
    } else {
      map.set(cleanId, {
        medicineId: cleanId,
        medicineName: med?.name || medicineName || cleanId,
        baseQty,
        batchNo: (batchNo || med?.batchNo || '-').trim() || '-',
        expDate: (expDate || med?.expDate || '').trim(),
        unitLabel: med?.satuanKecil || med?.unit || unit || 'Unit'
      });
    }
  };

  (items || []).forEach((item) => {
    if (!item) return;

    // 1. Produk langsung (obat/alkes reguler, klinik, mitra, faktur penjualan)
    if (
      isStockProductCartItem(item) &&
      !item.isRacikan &&
      !item.isEresepSummary
    ) {
      addEntry(item.id, item.name, item.qty, item.unit, item.batchNo, item.expDate);
    }

    // 2. Pemakaian bahan Cek Lab
    if (Array.isArray(item.labConsumedProducts)) {
      const parentQty = Math.max(1, Number(item.qty) || 1);
      item.labConsumedProducts.forEach((lp) => {
        addEntry(lp.medicineId, lp.medicineName, (Number(lp.qty) || 0) * parentQty, lp.unit);
      });
    }

    // 3. Pemakaian bahan Racikan
    if (Array.isArray(item.racikanConsumedProducts)) {
      item.racikanConsumedProducts.forEach((rc) => {
        addEntry(rc.medicineId, rc.medicineName, Number(rc.qty) || 0, rc.unit);
      });
    }

    // 4. Pemakaian bahan ringkasan E-Resep
    if (Array.isArray(item.prescriptionConsumedProducts)) {
      item.prescriptionConsumedProducts.forEach((pc) => {
        addEntry(pc.medicineId, pc.medicineName, Number(pc.qty) || 0, pc.unit);
      });
    }
  });

  return map;
};

const normalizeCartItemSnapshots = (
  items: CartItem[],
  medById: Map<string, Medicine>,
  trxType: string
): CartItem[] => {
  return (items || []).map((item) => {
    if (!isStockProductCartItem(item) || item.isRacikan || item.isEresepSummary) {
      return item;
    }
    const med = medById.get(item.id);
    if (!med) return item;

    const unit = (item.unit || med.satuanKecil || med.unit || 'Unit').trim();
    const { unitHpp, unitFactor } = resolveMedicineUnitSellPriceForTrxType(med, trxType, unit);
    const qty = Math.max(1, Number(item.qty) || 1);
    const price = Math.max(0, Math.round(Number(item.price) || 0));
    const tuslah = Math.max(0, Math.round(Number(item.tuslah) || 0));
    const embalase = Math.max(0, Math.round(Number(item.embalase) || 0));
    const discount = Math.max(0, Math.round(Number(item.discount) || 0));
    const subtotal = Math.max(0, price * qty + tuslah + embalase - discount);
    const isCons = isConsignmentMedicine(med);
    const consCostUnit = isCons
      ? Math.round((Number(med.consignmentCostPerUnit) || Number(med.hpp) || 0) * unitFactor)
      : undefined;

    return {
      ...item,
      name: med.name || item.name,
      kekuatan: med.kekuatan || item.kekuatan,
      unit,
      qty,
      price,
      tuslah,
      embalase,
      discount,
      subtotal,
      hpp: unitHpp || item.hpp || 0,
      ownershipType: isCons ? 'KONSINYASI' : 'MILIK_SENDIRI',
      consignorId: isCons ? med.consignorId || '' : undefined,
      consignorName: isCons ? med.consignorName || med.supplier || '' : undefined,
      consignmentCostPerUnit: consCostUnit,
      consignmentPayableTotal: isCons && consCostUnit !== undefined ? consCostUnit * qty : undefined,
      consignmentCommissionTotal:
        isCons && consCostUnit !== undefined ? subtotal - consCostUnit * qty : undefined
    };
  });
};

export const reconcileSalesTransactionCorrection = (params: {
  prevTrx: Transaction;
  nextItems: CartItem[];
  currentMedicines: Medicine[];
  reason: string;
  petugas: string;
  branchId: string;
  allowNegativeStock: boolean;
  explicitSwaps?: { oldMedicineId: string; oldName: string; newItem: CartItem }[];
}): SalesTransactionCorrectionResult => {
  const {
    prevTrx,
    nextItems: rawNextItems,
    currentMedicines,
    reason,
    petugas,
    branchId,
    allowNegativeStock,
    explicitSwaps = []
  } = params;

  const workingMeds: Medicine[] = currentMedicines.map((m) => ({
    ...m,
    batches: m.batches ? m.batches.map((b) => ({ ...b })) : undefined
  }));
  const medIdxById = new Map<string, number>();
  const medById = new Map<string, Medicine>();
  workingMeds.forEach((m, idx) => {
    medIdxById.set(m.id, idx);
    medById.set(m.id, m);
  });

  const normalizedNextItems = normalizeCartItemSnapshots(rawNextItems, medById, prevTrx.type);

  const prevCons = extractTransactionMedicineConsumption(prevTrx.items || [], medById);
  const nextCons = extractTransactionMedicineConsumption(normalizedNextItems, medById);

  const allMedIds = new Set<string>([...prevCons.keys(), ...nextCons.keys()]);
  const modifiedMedIds = new Set<string>();
  const newMutations: StockMutation[] = [];
  const stockChanges: SalesCorrectionSummaryItem[] = [];
  const allocatedBatchByMedId = new Map<string, { batchNo: string; expDate: string }>();

  const cleanReason = (reason || 'Koreksi salah pilih obat oleh APJ/Owner').trim();
  const todayStr = new Date().toISOString().split('T')[0];
  const nowClock = new Date().toLocaleTimeString('id-ID');
  const nowStamp = Date.now();
  let mutSeq = 0;

  // Step 1: Return stock first (old/wrong medicines or reduced qty), then deduct new/increased medicines
  const returnList: { medId: string; returnQty: number; oldInfo: BaseConsumption }[] = [];
  const deductList: { medId: string; deductQty: number; newInfo: BaseConsumption }[] = [];

  allMedIds.forEach((medId) => {
    const oldQty = prevCons.get(medId)?.baseQty || 0;
    const newQty = nextCons.get(medId)?.baseQty || 0;
    const diff = newQty - oldQty;
    if (diff < 0) {
      returnList.push({
        medId,
        returnQty: Math.abs(diff),
        oldInfo: prevCons.get(medId)!
      });
    } else if (diff > 0) {
      deductList.push({
        medId,
        deductQty: diff,
        newInfo: nextCons.get(medId)!
      });
    }
  });

  // Apply stock returns (obat salah dikembalikan ke stok & batch asal)
  returnList.forEach(({ medId, returnQty, oldInfo }) => {
    const mIdx = medIdxById.get(medId);
    if (mIdx === undefined) return;
    const med = workingMeds[mIdx];
    const prevStock = Number(med.stock) || 0;
    const bNo = (oldInfo.batchNo || med.batchNo || '-').trim() || '-';
    const eDate = (oldInfo.expDate || med.expDate || '').trim();
    const restocked = addBatchStock(med, bNo, eDate, returnQty);

    workingMeds[mIdx] = {
      ...med,
      stock: restocked.stock,
      batchNo: restocked.batchNo,
      expDate: restocked.expDate,
      batches: restocked.batches
    };
    medById.set(med.id, workingMeds[mIdx]);
    modifiedMedIds.add(med.id);

    stockChanges.push({
      medicineId: med.id,
      medicineName: med.name,
      deltaBaseQty: returnQty,
      unitLabel: med.satuanKecil || med.unit || oldInfo.unitLabel,
      prevStock,
      nextStock: restocked.stock
    });

    mutSeq += 1;
    newMutations.push({
      id: `MUT-KOR-IN-${nowStamp}-${mutSeq}-${Math.random().toString(36).slice(2, 5)}`,
      date: todayStr,
      time: nowClock,
      medicineId: med.id,
      medicineName: med.name,
      refNo: prevTrx.id,
      type: 'PENYESUAIAN',
      inQty: returnQty,
      outQty: 0,
      balance: restocked.stock,
      ket: `Koreksi APJ Penjualan #${prevTrx.id} (Kembalikan stok obat salah) — ${cleanReason}`,
      petugas,
      branchId: prevTrx.branchId || branchId,
      hpp: med.hpp,
      batchNo: bNo,
      expDate: eDate,
      batchDetails: [{ batchNo: bNo, expDate: eDate, qty: returnQty }]
    });
  });

  // Apply FEFO deductions (obat pengganti/tambahan dipotong dari stok & batch FEFO)
  deductList.forEach(({ medId, deductQty, newInfo }) => {
    const mIdx = medIdxById.get(medId);
    if (mIdx === undefined) return;
    const med = workingMeds[mIdx];
    const prevStock = Number(med.stock) || 0;
    const allocated = allocateBatchesFEFO(
      med,
      deductQty,
      newInfo.batchNo !== '-' ? newInfo.batchNo : undefined,
      newInfo.expDate || undefined,
      allowNegativeStock
    );

    workingMeds[mIdx] = {
      ...med,
      stock: allocated.stock,
      batchNo: allocated.batchNo,
      expDate: allocated.expDate,
      batches: allocated.batches
    };
    medById.set(med.id, workingMeds[mIdx]);
    modifiedMedIds.add(med.id);

    allocatedBatchByMedId.set(med.id, {
      batchNo: allocated.batchNo,
      expDate: allocated.expDate
    });

    stockChanges.push({
      medicineId: med.id,
      medicineName: med.name,
      deltaBaseQty: -deductQty,
      unitLabel: med.satuanKecil || med.unit || newInfo.unitLabel,
      prevStock,
      nextStock: allocated.stock
    });

    mutSeq += 1;
    newMutations.push({
      id: `MUT-KOR-OUT-${nowStamp}-${mutSeq}-${Math.random().toString(36).slice(2, 5)}`,
      date: todayStr,
      time: nowClock,
      medicineId: med.id,
      medicineName: med.name,
      refNo: prevTrx.id,
      type: 'PENJUALAN',
      inQty: 0,
      outQty: deductQty,
      balance: allocated.stock,
      ket: `Koreksi APJ Penjualan #${prevTrx.id} (Obat pengganti/koreksi) — ${cleanReason}`,
      petugas,
      branchId: prevTrx.branchId || branchId,
      hpp: med.hpp,
      batchNo: allocated.batchNo,
      expDate: allocated.expDate,
      batchDetails:
        allocated.allocations.length > 0
          ? allocated.allocations
          : [{ batchNo: allocated.batchNo, expDate: allocated.expDate, qty: deductQty }]
    });
  });

  // Update batch/ED metadata on corrected cart items
  const finalItems: CartItem[] = normalizedNextItems.map((it) => {
    const allocMeta = allocatedBatchByMedId.get(it.id);
    if (allocMeta && isStockProductCartItem(it)) {
      return {
        ...it,
        batchNo: allocMeta.batchNo || it.batchNo || '-',
        expDate: allocMeta.expDate || it.expDate || ''
      };
    }
    return it;
  });

  // Recalculate transaction financial summary cleanly
  const nextSubtotal = finalItems.reduce((sum, it) => sum + Math.max(0, Math.round(Number(it.subtotal) || 0)), 0);
  const trxDiscount = Math.min(nextSubtotal, Math.max(0, Math.round(Number(prevTrx.discount) || 0)));
  const serviceCharge = Math.max(0, Math.round(Number(prevTrx.serviceCharge) || 0));
  const shippingFee = Math.max(0, Math.round(Number(prevTrx.shippingFee) || 0));
  const pembulatan = Math.round(Number(prevTrx.pembulatan) || 0);
  const chargeCC = Math.max(0, Math.round(Number(prevTrx.chargeCC) || 0));

  const netBeforeTax = Math.max(0, nextSubtotal - trxDiscount);
  const usePpn = Boolean(prevTrx.usePpn);
  const nextDpp = usePpn ? netBeforeTax : prevTrx.dpp;
  const nextPpn = usePpn ? Math.round(netBeforeTax * 0.11) : 0;
  const nextTotal = Math.max(0, netBeforeTax + nextPpn + serviceCharge + shippingFee + chargeCC + pembulatan);

  const nextHppTotal = finalItems.reduce((sum, it) => {
    if (!isStockProductCartItem(it)) return sum;
    return sum + Math.max(0, Math.round((Number(it.hpp) || 0) * (Number(it.qty) || 1)));
  }, 0);
  const nextProfit = nextTotal - nextHppTotal;

  // Adjust payment / receivable status safely
  const isCreditPayment =
    prevTrx.paymentStatus === 'Belum Lunas' ||
    prevTrx.paymentStatus === 'Sebagian' ||
    prevTrx.paymentStatus === 'Tempo';

  let nextPaymentStatus = prevTrx.paymentStatus;
  let nextPaidAmount = prevTrx.paidAmount;
  let nextRemainingAmount = prevTrx.remainingAmount;
  let nextPayAmount = prevTrx.payAmount;
  let nextChange = prevTrx.change;

  if (isCreditPayment) {
    const alreadyPaid = Math.max(0, Math.round(Number(prevTrx.paidAmount) || 0));
    nextPaidAmount = Math.min(alreadyPaid, nextTotal);
    nextRemainingAmount = Math.max(0, nextTotal - alreadyPaid);
    if (nextRemainingAmount === 0 && nextTotal > 0) {
      nextPaymentStatus = 'Lunas';
    } else if (alreadyPaid > 0) {
      nextPaymentStatus = 'Sebagian';
    } else {
      nextPaymentStatus = 'Belum Lunas';
    }
  } else {
    nextRemainingAmount = 0;
    nextPaidAmount = nextTotal;
    if ((Number(prevTrx.payAmount) || 0) >= nextTotal) {
      nextChange = Math.max(0, (Number(prevTrx.payAmount) || 0) - nextTotal);
    } else {
      nextPayAmount = nextTotal;
      nextChange = 0;
    }
  }

  const correctionTag = `[Koreksi APJ ${todayStr}: ${cleanReason}]`;
  const existingDesc = (prevTrx.description || '').trim();
  const nextDescription = existingDesc.includes(correctionTag)
    ? existingDesc
    : existingDesc
    ? `${existingDesc} | ${correctionTag}`
    : correctionTag;

  const updatedTransaction: Transaction = {
    ...prevTrx,
    items: finalItems,
    subtotal: nextSubtotal,
    discount: trxDiscount,
    ...(usePpn ? { dpp: nextDpp, ppn: nextPpn } : {}),
    total: nextTotal,
    payAmount: nextPayAmount,
    change: nextChange,
    hppTotal: nextHppTotal,
    profit: nextProfit,
    paymentStatus: nextPaymentStatus,
    paidAmount: nextPaidAmount,
    remainingAmount: nextRemainingAmount,
    description: nextDescription
  };

  const itemsChanged =
    JSON.stringify(prevTrx.items || []) !== JSON.stringify(finalItems) ||
    prevTrx.total !== nextTotal;

  const removedMedicineIds = returnList
    .filter(({ medId }) => !nextCons.has(medId))
    .map(({ medId }) => medId);

  return {
    changed: itemsChanged || modifiedMedIds.size > 0,
    updatedTransaction,
    nextMedicines: workingMeds,
    modifiedMedicines: workingMeds.filter((m) => modifiedMedIds.has(m.id)),
    newMutations,
    stockChanges,
    swappedPairs: explicitSwaps,
    removedMedicineIds
  };
};

/**
 * Reconcile consignment sales ledger entries for a corrected sales transaction.
 * Cancels/removes old unpaid consignment lines that were removed and creates/updates lines for new consignment items.
 */
export const reconcileConsignmentLedgerForCorrectedTransaction = (params: {
  prevLedger: ConsignmentSaleLedgerEntry[];
  updatedTrx: Transaction;
  medicines: Medicine[];
  reason: string;
}): {
  nextLedger: ConsignmentSaleLedgerEntry[];
  changedEntries: ConsignmentSaleLedgerEntry[];
  changed: boolean;
} => {
  const { prevLedger, updatedTrx, medicines, reason } = params;
  const nowIso = new Date().toISOString();
  const trxYmd =
    String(updatedTrx.date || '').match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ||
    new Date().toISOString().split('T')[0];

  const medById = new Map(medicines.map((m) => [m.id, m]));
  const existingForTrx = prevLedger.filter((e) => e.transactionId === updatedTrx.id);
  const newConsItems = (updatedTrx.items || []).filter((it) => {
    if (!isStockProductCartItem(it)) return false;
    const med = medById.get(it.id);
    return Boolean((med && isConsignmentMedicine(med)) || it.ownershipType === 'KONSINYASI');
  });

  if (existingForTrx.length === 0 && newConsItems.length === 0) {
    return { nextLedger: prevLedger, changedEntries: [], changed: false };
  }

  const changedMap = new Map<string, ConsignmentSaleLedgerEntry>();
  const remainingNewByMedId = new Map<string, CartItem>();
  newConsItems.forEach((it) => remainingNewByMedId.set(it.id, it));

  let changed = false;
  const updatedExisting = prevLedger.map((entry) => {
    if (entry.transactionId !== updatedTrx.id) return entry;
    const matchedItem = remainingNewByMedId.get(entry.medicineId);

    if (!matchedItem) {
      if (entry.transactionStatus === 'DIBATALKAN' && entry.remainingAmount === 0) {
        return entry;
      }
      changed = true;
      const cancelled: ConsignmentSaleLedgerEntry = {
        ...entry,
        transactionStatus: 'DIBATALKAN',
        remainingAmount: 0,
        updatedAt: nowIso
      };
      changedMap.set(cancelled.id, cancelled);
      return cancelled;
    }

    remainingNewByMedId.delete(entry.medicineId);
    const med = medById.get(matchedItem.id);
    const qty = Math.max(1, Number(matchedItem.qty) || 1);
    const grossLine = Math.max(0, Math.round(Number(matchedItem.subtotal) || (Number(matchedItem.price) || 0) * qty));
    const unitFactor = med ? Math.max(1, resolveMedicineUnitFactor(med, matchedItem.unit)) : 1;
    const setorUnit = Math.max(
      0,
      Math.round(
        Number(matchedItem.consignmentCostPerUnit) ||
          (Number(med?.consignmentCostPerUnit) || Number(med?.hpp) || Number(matchedItem.hpp) || 0) *
            unitFactor
      )
    );
    const setorTotal = setorUnit * qty;
    const commissionTotal = grossLine - setorTotal;
    const paidAmt = Math.max(0, Number(entry.paidAmount) || 0);
    const remAmt = Math.max(0, setorTotal - paidAmt);
    const payStatus: 'Lunas' | 'Sebagian' | 'Belum Lunas' =
      remAmt === 0 && setorTotal > 0 ? 'Lunas' : paidAmt > 0 ? 'Sebagian' : 'Belum Lunas';

    if (
      entry.qty === qty &&
      entry.grossSaleTotal === grossLine &&
      entry.setorTotal === setorTotal &&
      entry.transactionStatus === 'AKTIF'
    ) {
      return entry;
    }

    changed = true;
    const patched: ConsignmentSaleLedgerEntry = {
      ...entry,
      medicineName: matchedItem.name,
      qty,
      unit: matchedItem.unit || entry.unit,
      batchNo: matchedItem.batchNo || entry.batchNo,
      expDate: matchedItem.expDate || entry.expDate,
      sellPriceUnit: Math.round(Number(matchedItem.price) || (qty > 0 ? grossLine / qty : 0)),
      grossSaleTotal: grossLine,
      setorUnit,
      setorTotal,
      commissionTotal,
      remainingAmount: remAmt,
      paymentStatus: payStatus,
      transactionStatus: 'AKTIF',
      updatedAt: nowIso
    };
    changedMap.set(patched.id, patched);
    return patched;
  });

  const appendedEntries: ConsignmentSaleLedgerEntry[] = [];
  let seq = 0;
  remainingNewByMedId.forEach((item) => {
    seq += 1;
    const med = medById.get(item.id);
    const qty = Math.max(1, Number(item.qty) || 1);
    const grossLine = Math.max(0, Math.round(Number(item.subtotal) || (Number(item.price) || 0) * qty));
    const unitFactor = med ? Math.max(1, resolveMedicineUnitFactor(med, item.unit)) : 1;
    const setorUnit = Math.max(
      0,
      Math.round(
        Number(item.consignmentCostPerUnit) ||
          (Number(med?.consignmentCostPerUnit) || Number(med?.hpp) || Number(item.hpp) || 0) *
            unitFactor
      )
    );
    const setorTotal = setorUnit * qty;
    const entry: ConsignmentSaleLedgerEntry = {
      id: `KSNL-KOR-${updatedTrx.id}-${seq}-${Date.now().toString().slice(-4)}`,
      transactionId: updatedTrx.id,
      transactionDate: trxYmd,
      customerName: updatedTrx.customerName || 'Reguler',
      medicineId: item.id,
      medicineName: item.name,
      consignorId: med?.consignorId || item.consignorId || '',
      consignorName:
        (med?.consignorName || item.consignorName || med?.supplier || '').trim() ||
        'Penitip Belum Ditentukan',
      qty,
      unit: item.unit || med?.satuanKecil || med?.unit || 'Unit',
      batchNo: item.batchNo || med?.batchNo || '-',
      expDate: item.expDate || med?.expDate || '',
      sellPriceUnit: Math.round(Number(item.price) || (qty > 0 ? grossLine / qty : 0)),
      grossSaleTotal: grossLine,
      setorUnit,
      setorTotal,
      commissionTotal: grossLine - setorTotal,
      paymentStatus: 'Belum Lunas',
      paidAmount: 0,
      remainingAmount: setorTotal,
      transactionStatus: 'AKTIF',
      branchId: updatedTrx.branchId || 'BR-01',
      createdAt: nowIso,
      updatedAt: nowIso
    };
    changed = true;
    appendedEntries.push(entry);
    changedMap.set(entry.id, entry);
  });

  return {
    nextLedger: appendedEntries.length > 0 ? [...appendedEntries, ...updatedExisting] : updatedExisting,
    changedEntries: Array.from(changedMap.values()),
    changed
  };
};

/**
 * Maps prescription medicine edits (from RME edit) onto a linked completed Sales Transaction's CartItems.
 * Preserves services (JASA-*), lab items, and unrelated OTC items intact.
 */
export const buildCorrectedSalesItemsFromRmePrescription = (params: {
  trx: Transaction;
  prevPrescription: PrescriptionItem[];
  nextPrescription: PrescriptionItem[];
  medicines: Medicine[];
}): { nextItems: CartItem[]; changed: boolean } => {
  const { trx, prevPrescription, nextPrescription, medicines } = params;
  const medById = new Map(medicines.map((m) => [m.id, m]));
  const prevRxIds = new Set((prevPrescription || []).map((p) => String(p.medicineId || '').trim()).filter(Boolean));
  const prevRxNames = new Set((prevPrescription || []).map((p) => String(p.name || '').trim().toLowerCase()).filter(Boolean));

  const nextRxSignature = JSON.stringify(
    (nextPrescription || []).map((p) => ({
      id: p.medicineId,
      name: p.name,
      qty: Number(p.qty) || 0,
      unit: p.unit,
      isRacikan: Boolean(p.isRacikan),
      ing: (p.racikanIngredients || []).map((i) => ({ id: i.medicineId, qty: i.totalQty }))
    }))
  );
  const prevRxSignature = JSON.stringify(
    (prevPrescription || []).map((p) => ({
      id: p.medicineId,
      name: p.name,
      qty: Number(p.qty) || 0,
      unit: p.unit,
      isRacikan: Boolean(p.isRacikan),
      ing: (p.racikanIngredients || []).map((i) => ({ id: i.medicineId, qty: i.totalQty }))
    }))
  );

  if (nextRxSignature === prevRxSignature) {
    return { nextItems: trx.items || [], changed: false };
  }

  // Case A: Transaction contains an E-Resep Summary line (isEresepSummary)
  const hasSummaryLine = (trx.items || []).some((it) => it.isEresepSummary);
  if (hasSummaryLine) {
    const nextConsumed = (nextPrescription || []).flatMap((p) => {
      if (p.isRacikan && Array.isArray(p.racikanIngredients) && p.racikanIngredients.length > 0) {
        return p.racikanIngredients.map((ing) => {
          const med = medById.get(ing.medicineId);
          return {
            medicineId: ing.medicineId,
            medicineName: med?.name || ing.name,
            qty: Math.max(1, Math.ceil(Number(ing.totalQty) || 1)),
            unit: med?.satuanKecil || ing.unit || 'Unit',
            unitPrice: med ? resolveMedicineUnitSellPriceForTrxType(med, trx.type, med.satuanKecil).unitPrice : ing.price || 0,
            hpp: med?.hpp || ing.hpp || 0
          };
        });
      }
      const med = medById.get(p.medicineId);
      const { unitPrice, unitHpp } = med
        ? resolveMedicineUnitSellPriceForTrxType(med, trx.type, p.unit)
        : { unitPrice: Number(p.price) || 0, unitHpp: 0 };
      return [
        {
          medicineId: p.medicineId,
          medicineName: med?.name || p.name,
          qty: Math.max(1, Number(p.qty) || 1),
          unit: p.unit || med?.satuanKecil || 'Unit',
          unitPrice,
          hpp: unitHpp
        }
      ];
    });

    const nextTotalRxPrice = nextConsumed.reduce(
      (sum, c) => sum + Math.round((Number(c.unitPrice) || 0) * (Number(c.qty) || 1)),
      0
    );
    const nextTotalRxHpp = nextConsumed.reduce(
      (sum, c) => sum + Math.round((Number(c.hpp) || 0) * (Number(c.qty) || 1)),
      0
    );

    const nextItems = (trx.items || []).map((it) => {
      if (!it.isEresepSummary) return it;
      const disc = Math.max(0, Number(it.discount) || 0);
      const tuslah = Math.max(0, Number(it.tuslah) || 0);
      const embalase = Math.max(0, Number(it.embalase) || 0);
      return {
        ...it,
        price: nextTotalRxPrice,
        subtotal: Math.max(0, nextTotalRxPrice + tuslah + embalase - disc),
        hpp: nextTotalRxHpp,
        prescriptionConsumedProducts: nextConsumed
      };
    });

    return { nextItems, changed: true };
  }

  // Case B: Transaction stores individual medicine CartItems
  const existingByMedId = new Map<string, CartItem>();
  const keptNonRxItems: CartItem[] = [];

  (trx.items || []).forEach((it) => {
    const cleanId = String(it.id || '').trim();
    const cleanName = String(it.name || '').trim().toLowerCase();
    const isMatchedOldRx =
      isStockProductCartItem(it) && (prevRxIds.has(cleanId) || prevRxNames.has(cleanName));
    if (isMatchedOldRx) {
      existingByMedId.set(cleanId, it);
    } else {
      keptNonRxItems.push(it);
    }
  });

  // Only rewrite if at least one previous Rx item existed in this transaction
  if (existingByMedId.size === 0 && prevPrescription.length > 0) {
    return { nextItems: trx.items || [], changed: false };
  }

  const rebuiltRxCartItems: CartItem[] = (nextPrescription || [])
    .filter((p) => !p.isRacikan && p.medicineId)
    .map((p) => {
      const existing = existingByMedId.get(p.medicineId);
      const med = medById.get(p.medicineId);
      const unit = (p.unit || existing?.unit || med?.satuanKecil || med?.unit || 'Unit').trim();
      const qty = Math.max(1, Number(p.qty) || 1);
      const pricing = med
        ? resolveMedicineUnitSellPriceForTrxType(med, trx.type, unit)
        : {
            unitPrice: existing?.price ?? Number(p.price) ?? 0,
            unitHpp: existing?.hpp ?? 0,
            unitFactor: 1
          };
      const price = existing && existing.unit === unit ? existing.price : pricing.unitPrice;
      const tuslah = existing ? Number(existing.tuslah) || 0 : 0;
      const embalase = existing ? Number(existing.embalase) || 0 : 0;
      const discount = existing ? Number(existing.discount) || 0 : 0;

      return {
        ...(existing || {}),
        id: p.medicineId,
        name: med?.name || p.name,
        kekuatan: med?.kekuatan || existing?.kekuatan,
        batchNo: existing?.batchNo || med?.batchNo || '-',
        expDate: existing?.expDate || med?.expDate || '',
        qty,
        unit,
        tuslah,
        embalase,
        price,
        discount,
        subtotal: Math.max(0, price * qty + tuslah + embalase - discount),
        hpp: pricing.unitHpp
      };
    });

  return {
    nextItems: [...rebuiltRxCartItems, ...keptNonRxItems],
    changed: true
  };
};

/**
 * Synchronizes medicine swap/correction from Sales History back to linked RME & E-Prescription items.
 */
export const syncPrescriptionItemsFromSalesCorrection = (params: {
  items: PrescriptionItem[];
  swappedPairs: { oldMedicineId: string; oldName: string; newItem: CartItem }[];
  removedMedicineIds: string[];
  finalCartItems: CartItem[];
  medicines: Medicine[];
}): { nextPrescription: PrescriptionItem[]; changed: boolean } => {
  const { items, swappedPairs, removedMedicineIds, finalCartItems, medicines } = params;
  if (!Array.isArray(items) || items.length === 0) {
    return { nextPrescription: items || [], changed: false };
  }

  const swapByOldId = new Map(swappedPairs.map((p) => [p.oldMedicineId, p.newItem]));
  const removedSet = new Set(removedMedicineIds);
  const cartByMedId = new Map(finalCartItems.filter(isStockProductCartItem).map((c) => [c.id, c]));
  const medById = new Map(medicines.map((m) => [m.id, m]));

  let changed = false;
  const nextPrescription: PrescriptionItem[] = [];

  items.forEach((rxItem) => {
    const swapped = swapByOldId.get(rxItem.medicineId);
    if (swapped) {
      changed = true;
      const med = medById.get(swapped.id);
      nextPrescription.push({
        ...rxItem,
        medicineId: swapped.id,
        name: med?.name || swapped.name,
        qty: swapped.qty,
        unit: swapped.unit,
        price: swapped.price
      });
      return;
    }

    if (removedSet.has(rxItem.medicineId)) {
      changed = true;
      return;
    }

    const updatedSame = cartByMedId.get(rxItem.medicineId);
    if (updatedSame && (updatedSame.qty !== rxItem.qty || updatedSame.unit !== rxItem.unit)) {
      changed = true;
      nextPrescription.push({
        ...rxItem,
        qty: updatedSame.qty,
        unit: updatedSame.unit,
        price: updatedSame.price
      });
      return;
    }

    nextPrescription.push(rxItem);
  });

  return { nextPrescription, changed };
};

/**
 * Reconciles stock, FEFO batches, pricing, and Kartu Stok mutations when APJ/Owner corrects
 * an ALREADY-PROCESSED Purchase Invoice (e.g. wrong medicine selected or wrong qty/unit/batch).
 */
export interface PurchaseCorrectionResult {
  updatedInvoice: PurchaseInvoice;
  nextMedicines: Medicine[];
  modifiedMedicines: Medicine[];
  newMutations: StockMutation[];
  stockChanges: SalesCorrectionSummaryItem[];
}

export const reconcileProcessedPurchaseInvoiceCorrection = (params: {
  existing: PurchaseInvoice;
  updated: PurchaseInvoice;
  currentMedicines: Medicine[];
  computePricing: (
    baseMed: Medicine,
    invItem: PurchaseItem | undefined,
    addedBaseQty: number,
    invoice: PurchaseInvoice,
    prevStock: number
  ) => {
    hnaBesar: number;
    hpp: number;
    sellPrice: number;
    sellPriceKlinik: number;
    sellPriceMitra: number;
    markupReguler?: number;
    markupKlinik?: number;
    markupMitra?: number;
  };
  reason: string;
  petugas: string;
  branchId: string;
}): PurchaseCorrectionResult => {
  const { existing, updated, currentMedicines, computePricing, reason, petugas, branchId } = params;

  const workingMeds: Medicine[] = currentMedicines.map((m) => ({
    ...m,
    batches: m.batches ? m.batches.map((b) => ({ ...b })) : undefined
  }));
  const medIdxById = new Map<string, number>();
  const medIdxByName = new Map<string, number>();
  workingMeds.forEach((m, idx) => {
    medIdxById.set(m.id, idx);
    if (m.name) medIdxByName.set(m.name.trim().toLowerCase(), idx);
  });

  const resolveMedIdx = (it: PurchaseItem): number | undefined => {
    if (it.medicineId && medIdxById.has(it.medicineId)) return medIdxById.get(it.medicineId);
    if (it.name) return medIdxByName.get(it.name.trim().toLowerCase());
    return undefined;
  };

  interface PurchaseAgg {
    medId: string;
    totalBaseQty: number;
    items: PurchaseItem[];
  }

  const buildAgg = (list: PurchaseItem[]): Map<string, PurchaseAgg> => {
    const map = new Map<string, PurchaseAgg>();
    (list || []).forEach((it) => {
      const mIdx = resolveMedIdx(it);
      if (mIdx === undefined) return;
      const med = workingMeds[mIdx];
      const factor = Math.max(1, resolveMedicineUnitFactor(med, it.unit));
      const baseQty = Math.max(0, Math.round((Number(it.qty) || 0) * factor));
      const prev = map.get(med.id);
      if (prev) {
        prev.totalBaseQty += baseQty;
        prev.items.push(it);
      } else {
        map.set(med.id, { medId: med.id, totalBaseQty: baseQty, items: [it] });
      }
    });
    return map;
  };

  const oldAgg = buildAgg(existing.items || []);
  const newAgg = buildAgg(updated.items || []);
  const allMedIds = new Set<string>([...oldAgg.keys(), ...newAgg.keys()]);

  const modifiedMedIds = new Set<string>();
  const newMutations: StockMutation[] = [];
  const stockChanges: SalesCorrectionSummaryItem[] = [];

  const cleanReason = (reason || 'Koreksi salah pilih obat faktur pembelian oleh APJ/Owner').trim();
  const todayStr = new Date().toISOString().split('T')[0];
  const nowClock = new Date().toLocaleTimeString('id-ID');
  const nowStamp = Date.now();
  let mutSeq = 0;

  allMedIds.forEach((medId) => {
    const mIdx = medIdxById.get(medId);
    if (mIdx === undefined) return;

    const oldEntry = oldAgg.get(medId);
    const newEntry = newAgg.get(medId);
    const oldQty = oldEntry?.totalBaseQty || 0;
    const newQty = newEntry?.totalBaseQty || 0;

    // Check if medicine item(s) are completely identical (same qty, batch, exp, price, disc, unit)
    const oldSig = JSON.stringify(
      (oldEntry?.items || []).map((i) => ({
        q: i.qty,
        u: i.unit,
        b: i.batchNo,
        e: i.expDate,
        p: i.price,
        d: i.disc,
        r: i.rack || ''
      }))
    );
    const newSig = JSON.stringify(
      (newEntry?.items || []).map((i) => ({
        q: i.qty,
        u: i.unit,
        b: i.batchNo,
        e: i.expDate,
        p: i.price,
        d: i.disc,
        r: i.rack || ''
      }))
    );
    if (oldSig === newSig && oldQty === newQty) {
      return; // Untouched item: 0 stock mutation, 0 Supabase write!
    }

    let med = workingMeds[mIdx];
    const prevStock = Number(med.stock) || 0;

    // 1. If removed or qty reduced or batch changed, deduct old incoming stock via FEFO targeting old batch
    const delta = newQty - oldQty;
    const batchChanged =
      oldEntry &&
      newEntry &&
      ((oldEntry.items[0]?.batchNo || '').trim() !== (newEntry.items[0]?.batchNo || '').trim() ||
        (oldEntry.items[0]?.expDate || '').trim() !== (newEntry.items[0]?.expDate || '').trim());

    if (delta < 0) {
      const qtyToRemove = Math.abs(delta);
      const oldPrimary = oldEntry?.items[0];
      const bNo = (oldPrimary?.batchNo || med.batchNo || '-').trim() || '-';
      const eDate = (oldPrimary?.expDate || med.expDate || '').trim();
      const allocated = allocateBatchesFEFO(med, qtyToRemove, bNo, eDate, false);
      med = {
        ...med,
        stock: allocated.stock,
        batchNo: allocated.batchNo,
        expDate: allocated.expDate,
        batches: allocated.batches
      };
      workingMeds[mIdx] = med;
      modifiedMedIds.add(med.id);

      stockChanges.push({
        medicineId: med.id,
        medicineName: med.name,
        deltaBaseQty: -qtyToRemove,
        unitLabel: med.satuanKecil || med.unit || 'Unit',
        prevStock,
        nextStock: allocated.stock
      });

      mutSeq += 1;
      newMutations.push({
        id: `MUT-KOR-BELI-OUT-${nowStamp}-${mutSeq}-${Math.random().toString(36).slice(2, 5)}`,
        date: todayStr,
        time: nowClock,
        medicineId: med.id,
        medicineName: med.name,
        refNo: updated.invoiceNo,
        type: 'PENYESUAIAN',
        inQty: 0,
        outQty: qtyToRemove,
        balance: allocated.stock,
        ket: `Koreksi APJ Faktur PBF #${updated.invoiceNo} (${updated.pbfName}) — Batal/kurangi obat salah — ${cleanReason}`,
        petugas,
        branchId: updated.branchId || branchId,
        hpp: med.hpp,
        batchNo: bNo,
        expDate: eDate,
        batchDetails:
          allocated.allocations.length > 0
            ? allocated.allocations
            : [{ batchNo: bNo, expDate: eDate, qty: qtyToRemove }]
      });
    } else if (delta > 0 || batchChanged) {
      // If batch changed with same qty, remove old batch first then re-add to new batch
      let stockBeforeAdd = prevStock;
      if (batchChanged && oldQty > 0) {
        const oldPrimary = oldEntry?.items[0];
        const removed = allocateBatchesFEFO(
          med,
          oldQty,
          oldPrimary?.batchNo,
          oldPrimary?.expDate,
          false
        );
        med = {
          ...med,
          stock: removed.stock,
          batchNo: removed.batchNo,
          expDate: removed.expDate,
          batches: removed.batches
        };
        stockBeforeAdd = removed.stock;
      }

      const qtyToAdd = batchChanged ? newQty : delta;
      const newPrimary = newEntry?.items[0];
      const bNo = (newPrimary?.batchNo || med.batchNo || '-').trim() || '-';
      const eDate = (newPrimary?.expDate || med.expDate || '').trim();
      const added = addBatchStock(med, bNo, eDate, qtyToAdd);
      const pricing = computePricing(med, newPrimary, newQty, updated, stockBeforeAdd);

      med = {
        ...med,
        stock: added.stock,
        hnaBesar: pricing.hnaBesar,
        hpp: pricing.hpp,
        sellPrice: pricing.sellPrice,
        sellPriceKlinik: pricing.sellPriceKlinik,
        sellPriceMitra: pricing.sellPriceMitra,
        markupReguler: pricing.markupReguler,
        markupKlinik: pricing.markupKlinik,
        markupMitra: pricing.markupMitra,
        batchNo: added.batchNo,
        expDate: added.expDate,
        batches: added.batches,
        rack: (newPrimary?.rack || '').trim() || med.rack
      };
      workingMeds[mIdx] = med;
      modifiedMedIds.add(med.id);

      if (delta > 0) {
        stockChanges.push({
          medicineId: med.id,
          medicineName: med.name,
          deltaBaseQty: delta,
          unitLabel: med.satuanKecil || med.unit || 'Unit',
          prevStock,
          nextStock: added.stock
        });

        mutSeq += 1;
        newMutations.push({
          id: `MUT-KOR-BELI-IN-${nowStamp}-${mutSeq}-${Math.random().toString(36).slice(2, 5)}`,
          date: todayStr,
          time: nowClock,
          medicineId: med.id,
          medicineName: med.name,
          refNo: updated.invoiceNo,
          type: 'PEMBELIAN',
          inQty: delta,
          outQty: 0,
          balance: added.stock,
          ket: `Koreksi APJ Faktur PBF #${updated.invoiceNo} (${updated.pbfName}) — Obat pengganti/tambahan — ${cleanReason}`,
          petugas,
          branchId: updated.branchId || branchId,
          hpp: med.hpp,
          batchNo: bNo,
          expDate: eDate,
          batchDetails: [{ batchNo: bNo, expDate: eDate, qty: delta }]
        });
      }
    } else if (newEntry) {
      // Same qty & batch, only price/disc/rack changed -> update HNA/HPP/sellPrice without stock mutation
      const newPrimary = newEntry.items[0];
      const pricing = computePricing(med, newPrimary, newQty, updated, Math.max(0, prevStock - newQty));
      med = {
        ...med,
        hnaBesar: pricing.hnaBesar,
        hpp: pricing.hpp,
        sellPrice: pricing.sellPrice,
        sellPriceKlinik: pricing.sellPriceKlinik,
        sellPriceMitra: pricing.sellPriceMitra,
        markupReguler: pricing.markupReguler,
        markupKlinik: pricing.markupKlinik,
        markupMitra: pricing.markupMitra,
        rack: (newPrimary?.rack || '').trim() || med.rack
      };
      workingMeds[mIdx] = med;
      modifiedMedIds.add(med.id);
    }
  });

  // Preserve payment progress and recompute remainingAmount & status accurately
  const prevPaid =
    existing.status === 'Lunas'
      ? Math.max(Number(existing.paidAmount) || 0, Number(existing.totalTagihan) || 0)
      : Math.max(0, Number(existing.paidAmount) || 0);
  const nextTotal = Math.max(0, Math.round(Number(updated.totalTagihan) || 0));
  const nextRemaining = Math.max(0, nextTotal - prevPaid);
  let nextStatus: 'Lunas' | 'Belum Lunas' | 'Sebagian' = 'Belum Lunas';
  if (nextRemaining === 0 && nextTotal > 0 && prevPaid > 0) {
    nextStatus = 'Lunas';
  } else if (prevPaid > 0) {
    nextStatus = 'Sebagian';
  }

  const correctionNote = `[Koreksi APJ ${todayStr}: ${cleanReason}]`;
  const existingNote = (updated.notes || existing.notes || '').trim();
  const nextNotes = existingNote.includes(correctionNote)
    ? existingNote
    : existingNote
    ? `${existingNote} | ${correctionNote}`
    : correctionNote;

  const finalInvoice: PurchaseInvoice = {
    ...existing,
    ...updated,
    processingStatus: 'PROCESSED',
    processedAt: existing.processedAt || updated.processedAt || new Date().toISOString(),
    status: nextStatus,
    paidAmount: Math.min(prevPaid, nextTotal),
    remainingAmount: nextRemaining,
    notes: nextNotes
  };

  return {
    updatedInvoice: finalInvoice,
    nextMedicines: workingMeds,
    modifiedMedicines: workingMeds.filter((m) => modifiedMedIds.has(m.id)),
    newMutations,
    stockChanges
  };
};
