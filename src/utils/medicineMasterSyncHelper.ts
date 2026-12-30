import type {
  CartItem,
  CompoundIngredientItem,
  ConsignmentReceipt,
  ConsignmentReturnRecord,
  ConsignmentSaleLedgerEntry,
  EPrescription,
  LabConsumedProduct,
  LabTestRecord,
  Medicine,
  MitraOrder,
  PrescriptionItem,
  ProductDisposalRecord,
  PurchaseInvoice,
  PurchaseOrder,
  PurchaseReturnRecord,
  RMERecord,
  SPGroupType,
  StockMutation,
  StockOpnameRecord,
  StockTransfer,
  Transaction
} from '../types';

const normalizeText = (value?: string | null): string =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

const SYNTHETIC_CART_ID_PREFIXES = [
  'LAB-FEE-',
  'SVC-',
  'RACIK-',
  'ERESEP-',
  'JASA-',
  'ADMIN-',
  'TUSLAH-',
  'FEE-',
  'DOC-',
  'TARIF-'
];

const isSyntheticCartItemId = (id?: string | null): boolean => {
  const upper = String(id || '').trim().toUpperCase();
  if (!upper) return false;
  return SYNTHETIC_CART_ID_PREFIXES.some((prefix) => upper.startsWith(prefix));
};

const deriveSpTypeFromMedicine = (med: Medicine): SPGroupType => {
  const nappza = normalizeText(med.nappza);
  const category = normalizeText(med.category);
  if (nappza.includes('narkot')) return 'NAR';
  if (nappza.includes('psiko')) return 'PSI';
  if (nappza.includes('prekur')) return 'PRE';
  if (nappza === 'oot' || nappza.includes('obat-obat tertentu') || nappza.includes('obat tertentu')) {
    return 'OOT';
  }
  if (category.includes('alat kesehatan') || category.includes('alkes')) {
    return 'ALK';
  }
  return 'REG';
};

export const mapUpdatedUnitLabel = (
  currentUnit: string | undefined,
  prevMed: Medicine | undefined,
  nextMed: Medicine
): string => {
  const raw = String(currentUnit || '').trim();
  if (!raw || !prevMed) return raw;
  const normCurrent = normalizeText(raw);

  // 1. Cek multi-level unitLevels dengan toBaseFactor identik (aman, semantik konversi tidak berubah)
  if (
    Array.isArray(prevMed.unitLevels) &&
    Array.isArray(nextMed.unitLevels) &&
    prevMed.unitLevels.length > 0 &&
    prevMed.unitLevels.length === nextMed.unitLevels.length
  ) {
    for (let i = 0; i < prevMed.unitLevels.length; i += 1) {
      const prevLvl = prevMed.unitLevels[i];
      const nextLvl = nextMed.unitLevels[i];
      if (
        prevLvl &&
        nextLvl &&
        normalizeText(prevLvl.unit) === normCurrent &&
        Number(prevLvl.toBaseFactor) === Number(nextLvl.toBaseFactor) &&
        String(nextLvl.unit || '').trim()
      ) {
        return String(nextLvl.unit).trim();
      }
    }
  }

  const prevSmall = normalizeText(prevMed.satuanKecil);
  const nextSmall = String(nextMed.satuanKecil || '').trim();
  const prevBig = normalizeText(prevMed.satuanBesar);
  const nextBig = String(nextMed.satuanBesar || '').trim();
  const prevUnit = normalizeText(prevMed.unit);
  const nextUnit = String(nextMed.unit || '').trim();

  if (prevSmall && normCurrent === prevSmall && nextSmall && normalizeText(nextSmall) !== prevSmall) {
    return nextSmall;
  }
  if (prevBig && normCurrent === prevBig && nextBig && normalizeText(nextBig) !== prevBig) {
    return nextBig;
  }
  if (prevUnit && normCurrent === prevUnit && nextUnit && normalizeText(nextUnit) !== prevUnit) {
    return nextUnit;
  }
  return raw;
};

const matchesMedicineRecord = (
  itemMedicineId: string | undefined,
  itemName: string | undefined,
  prevMed: Medicine | undefined,
  nextMed: Medicine
): boolean => {
  const targetId = String(nextMed.id || '').trim();
  const itemId = String(itemMedicineId || '').trim();
  if (itemId && targetId && itemId === targetId) {
    return true;
  }
  if (!itemId && prevMed) {
    const prevNameNorm = normalizeText(prevMed.name);
    const itemNameNorm = normalizeText(itemName);
    if (prevNameNorm && itemNameNorm && itemNameNorm === prevNameNorm) {
      return true;
    }
  }
  return false;
};

const syncLabConsumedProducts = (
  list: LabConsumedProduct[] | undefined,
  prevMed: Medicine | undefined,
  nextMed: Medicine
): { next: LabConsumedProduct[] | undefined; changed: boolean } => {
  if (!Array.isArray(list) || list.length === 0) {
    return { next: list, changed: false };
  }
  let changed = false;
  const next = list.map((lp) => {
    if (!matchesMedicineRecord(lp.medicineId, lp.medicineName, prevMed, nextMed)) {
      return lp;
    }
    const nextUnit = lp.unit ? mapUpdatedUnitLabel(lp.unit, prevMed, nextMed) : lp.unit;
    if (
      lp.medicineId === nextMed.id &&
      lp.medicineName === nextMed.name &&
      (lp.unit || '') === (nextUnit || '')
    ) {
      return lp;
    }
    changed = true;
    return {
      ...lp,
      medicineId: nextMed.id,
      medicineName: nextMed.name,
      ...(lp.unit !== undefined ? { unit: nextUnit } : {})
    };
  });
  return { next: changed ? next : list, changed };
};

const syncPrescriptionItems = (
  items: PrescriptionItem[] | undefined,
  prevMed: Medicine | undefined,
  nextMed: Medicine
): { next: PrescriptionItem[]; changed: boolean } => {
  if (!Array.isArray(items) || items.length === 0) {
    return { next: items || [], changed: false };
  }
  let changed = false;
  const next = items.map((item) => {
    let itemChanged = false;
    let updatedItem = item;

    // 1. Update racikan ingredients if present
    if (Array.isArray(item.racikanIngredients) && item.racikanIngredients.length > 0) {
      let ingChanged = false;
      const nextIngredients: CompoundIngredientItem[] = item.racikanIngredients.map((ing) => {
        if (!matchesMedicineRecord(ing.medicineId, ing.name, prevMed, nextMed)) {
          return ing;
        }
        const nextUnit = mapUpdatedUnitLabel(ing.unit, prevMed, nextMed);
        if (
          ing.medicineId === nextMed.id &&
          ing.name === nextMed.name &&
          ing.unit === nextUnit
        ) {
          return ing;
        }
        ingChanged = true;
        return {
          ...ing,
          medicineId: nextMed.id,
          name: nextMed.name,
          unit: nextUnit
        };
      });
      if (ingChanged) {
        itemChanged = true;
        updatedItem = { ...updatedItem, racikanIngredients: nextIngredients };
      }
    }

    // 2. Update non-racikan prescription item directly
    if (
      !item.isRacikan &&
      matchesMedicineRecord(item.medicineId, item.name, prevMed, nextMed)
    ) {
      const nextUnit = mapUpdatedUnitLabel(item.unit, prevMed, nextMed);
      if (
        updatedItem.medicineId !== nextMed.id ||
        updatedItem.name !== nextMed.name ||
        updatedItem.unit !== nextUnit
      ) {
        itemChanged = true;
        updatedItem = {
          ...updatedItem,
          medicineId: nextMed.id,
          name: nextMed.name,
          unit: nextUnit
        };
      }
    }

    if (itemChanged) changed = true;
    return updatedItem;
  });
  return { next: changed ? next : items, changed };
};

export interface CascadeMedicineMasterInput {
  prevMed?: Medicine;
  nextMed: Medicine;
  transactions: Transaction[];
  purchaseInvoices: PurchaseInvoice[];
  purchaseOrders: PurchaseOrder[];
  mitraOrders: MitraOrder[];
  stockMutations: StockMutation[];
  opnameRecords: StockOpnameRecord[];
  purchaseReturns: PurchaseReturnRecord[];
  disposalRecords: ProductDisposalRecord[];
  transfers: StockTransfer[];
  prescriptions: EPrescription[];
  rmeRecords: RMERecord[];
  labRecords: LabTestRecord[];
  consignmentReceipts: ConsignmentReceipt[];
  consignmentSalesLedger: ConsignmentSaleLedgerEntry[];
  consignmentReturns: ConsignmentReturnRecord[];
}

export interface CascadeMedicineSummaryCounts {
  transactions: number;
  purchaseInvoices: number;
  purchaseOrders: number;
  mitraOrders: number;
  stockMutations: number;
  opnameRecords: number;
  purchaseReturns: number;
  disposalRecords: number;
  transfers: number;
  prescriptions: number;
  rmeRecords: number;
  labRecords: number;
  consignmentReceipts: number;
  consignmentSalesLedger: number;
  consignmentReturns: number;
}

export interface CascadeMedicineMasterResult {
  hasAnyChange: boolean;
  totalUpdatedRecords: number;
  summaryCounts: CascadeMedicineSummaryCounts;
  summaryText: string;
  nextTransactions: Transaction[];
  changedTransactions: Transaction[];
  nextPurchaseInvoices: PurchaseInvoice[];
  changedPurchaseInvoices: PurchaseInvoice[];
  nextPurchaseOrders: PurchaseOrder[];
  changedPurchaseOrders: PurchaseOrder[];
  nextMitraOrders: MitraOrder[];
  changedMitraOrders: MitraOrder[];
  nextStockMutations: StockMutation[];
  changedStockMutations: StockMutation[];
  nextOpnameRecords: StockOpnameRecord[];
  changedOpnameRecords: StockOpnameRecord[];
  nextPurchaseReturns: PurchaseReturnRecord[];
  changedPurchaseReturns: PurchaseReturnRecord[];
  nextDisposalRecords: ProductDisposalRecord[];
  changedDisposalRecords: ProductDisposalRecord[];
  nextTransfers: StockTransfer[];
  changedTransfers: StockTransfer[];
  nextPrescriptions: EPrescription[];
  changedPrescriptions: EPrescription[];
  nextRmeRecords: RMERecord[];
  changedRmeRecords: RMERecord[];
  nextLabRecords: LabTestRecord[];
  changedLabRecords: LabTestRecord[];
  nextConsignmentReceipts: ConsignmentReceipt[];
  changedConsignmentReceipts: ConsignmentReceipt[];
  nextConsignmentSalesLedger: ConsignmentSaleLedgerEntry[];
  changedConsignmentSalesLedger: ConsignmentSaleLedgerEntry[];
  nextConsignmentReturns: ConsignmentReturnRecord[];
  changedConsignmentReturns: ConsignmentReturnRecord[];
}

export function cascadeMedicineMasterUpdate(
  input: CascadeMedicineMasterInput
): CascadeMedicineMasterResult {
  const { prevMed, nextMed } = input;
  const nowIso = new Date().toISOString();
  const nextRack = String(nextMed.rack || '').trim();
  const prevRack = String(prevMed?.rack || '').trim();
  const nextKekuatan = nextMed.kekuatan ?? '';
  const nextKelas = nextMed.kelas ?? '';
  const nextCategory = nextMed.category || '';
  const nextNappza = nextMed.nappza || 'Non-NAPPZA';
  const nextForm = nextMed.form || '';
  const nextStatusResep = nextMed.statusResep;
  const nextOwnership = nextMed.ownershipType || 'MILIK_SENDIRI';
  const isNextConsignment = nextOwnership === 'KONSINYASI';
  const nextSpType = deriveSpTypeFromMedicine(nextMed);
  const nextRatio = Math.max(1, Number(nextMed.rasioKonversi) || 1);

  // 1. Transaksi POS, Faktur Penjualan & Riwayat Penjualan
  const changedTransactions: Transaction[] = [];
  const nextTransactions = (input.transactions || []).map((trx) => {
    if (!Array.isArray(trx.items) || trx.items.length === 0) return trx;
    let trxChanged = false;
    const isDraftTrx = trx.status === 'Draft';

    const nextItems: CartItem[] = trx.items.map((item) => {
      let itemChanged = false;
      let updatedItem = item;

      // Sync nested consumed products (Lab, Racikan, E-Resep)
      const labSync = syncLabConsumedProducts(item.labConsumedProducts, prevMed, nextMed);
      if (labSync.changed) {
        itemChanged = true;
        updatedItem = { ...updatedItem, labConsumedProducts: labSync.next };
      }
      const racikanSync = syncLabConsumedProducts(item.racikanConsumedProducts, prevMed, nextMed);
      if (racikanSync.changed) {
        itemChanged = true;
        updatedItem = { ...updatedItem, racikanConsumedProducts: racikanSync.next };
      }
      const rxSync = syncLabConsumedProducts(item.prescriptionConsumedProducts, prevMed, nextMed);
      if (rxSync.changed) {
        itemChanged = true;
        updatedItem = { ...updatedItem, prescriptionConsumedProducts: rxSync.next };
      }

      // Direct product match (skip synthetic service/lab/racikan/eresep summary rows)
      const isDirectProduct =
        !item.isRacikan &&
        !item.isEresepSummary &&
        !isSyntheticCartItemId(item.id) &&
        matchesMedicineRecord(item.id, item.name, prevMed, nextMed);

      if (isDirectProduct) {
        const nextUnit = mapUpdatedUnitLabel(item.unit, prevMed, nextMed);
        const nextItemKekuatan =
          nextKekuatan !== '' ? nextKekuatan : item.kekuatan;
        const shouldUpdateOwnership =
          item.ownershipType !== undefined && item.ownershipType !== nextOwnership;
        const shouldUpdateConsignor =
          isNextConsignment &&
          (item.ownershipType === 'KONSINYASI' || shouldUpdateOwnership) &&
          ((item.consignorId || '') !== (nextMed.consignorId || '') ||
            (item.consignorName || '') !== (nextMed.consignorName || ''));

        if (
          updatedItem.id !== nextMed.id ||
          updatedItem.name !== nextMed.name ||
          (updatedItem.kekuatan || '') !== (nextItemKekuatan || '') ||
          updatedItem.unit !== nextUnit ||
          shouldUpdateOwnership ||
          shouldUpdateConsignor
        ) {
          itemChanged = true;
          updatedItem = {
            ...updatedItem,
            id: nextMed.id,
            name: nextMed.name,
            ...(nextItemKekuatan !== undefined ? { kekuatan: nextItemKekuatan } : {}),
            unit: nextUnit,
            ...(shouldUpdateOwnership ? { ownershipType: nextOwnership } : {}),
            ...(shouldUpdateConsignor
              ? {
                  consignorId: nextMed.consignorId || '',
                  consignorName: nextMed.consignorName || ''
                }
              : {})
          };
        }

        // Untuk transaksi masih Draft, ikut perbarui HPP referensi item secara aman
        if (isDraftTrx && Number.isFinite(Number(nextMed.hpp))) {
          const isBigUnit =
            nextMed.satuanBesar &&
            normalizeText(nextUnit) === normalizeText(nextMed.satuanBesar) &&
            normalizeText(nextMed.satuanBesar) !== normalizeText(nextMed.satuanKecil);
          const draftHpp = Math.max(
            0,
            Math.round(isBigUnit ? Number(nextMed.hpp) * nextRatio : Number(nextMed.hpp))
          );
          if (draftHpp > 0 && Math.round(Number(updatedItem.hpp) || 0) !== draftHpp) {
            itemChanged = true;
            updatedItem = { ...updatedItem, hpp: draftHpp };
          }
        }
      }

      if (itemChanged) trxChanged = true;
      return updatedItem;
    });

    if (!trxChanged) return trx;

    let updatedTrx: Transaction = {
      ...trx,
      items: nextItems
    };
    if (isDraftTrx) {
      const nextHppTotal = nextItems.reduce(
        (sum, it) => sum + (Number(it.hpp) || 0) * (Number(it.qty) || 0),
        0
      );
      updatedTrx = {
        ...updatedTrx,
        hppTotal: nextHppTotal,
        profit: (Number(updatedTrx.total) || 0) - nextHppTotal
      };
    }
    changedTransactions.push(updatedTrx);
    return updatedTrx;
  });

  // 2. Faktur Pembelian (PurchaseInvoice)
  const changedPurchaseInvoices: PurchaseInvoice[] = [];
  const nextPurchaseInvoices = (input.purchaseInvoices || []).map((inv) => {
    if (!Array.isArray(inv.items) || inv.items.length === 0) return inv;
    let invChanged = false;
    const nextItems = inv.items.map((item) => {
      if (!matchesMedicineRecord(item.medicineId, item.name, prevMed, nextMed)) {
        return item;
      }
      const nextUnit = mapUpdatedUnitLabel(item.unit, prevMed, nextMed);
      const shouldSyncRack =
        nextRack &&
        (!item.rack || normalizeText(item.rack) === normalizeText(prevRack));
      const targetRack = shouldSyncRack ? nextRack : item.rack;

      if (
        item.medicineId === nextMed.id &&
        item.name === nextMed.name &&
        item.unit === nextUnit &&
        (item.rack || '') === (targetRack || '')
      ) {
        return item;
      }
      invChanged = true;
      return {
        ...item,
        medicineId: nextMed.id,
        name: nextMed.name,
        unit: nextUnit,
        ...(targetRack !== undefined ? { rack: targetRack } : {})
      };
    });
    if (!invChanged) return inv;
    const updatedInv: PurchaseInvoice = { ...inv, items: nextItems };
    changedPurchaseInvoices.push(updatedInv);
    return updatedInv;
  });

  // 3. Pesanan Pembelian / Surat Pesanan (PurchaseOrder)
  const changedPurchaseOrders: PurchaseOrder[] = [];
  const nextPurchaseOrders = (input.purchaseOrders || []).map((po) => {
    if (!Array.isArray(po.items) || po.items.length === 0) return po;
    const isEditablePo = po.status === 'Draft' || po.status === 'Diajukan';
    let poChanged = false;

    const nextItems = po.items.map((item) => {
      if (!matchesMedicineRecord(item.medicineId, item.name, prevMed, nextMed)) {
        return item;
      }
      const nextSatuanBesar = String(nextMed.satuanBesar || item.satuanBesar || '').trim();
      const nextSatuanKecil = String(nextMed.satuanKecil || item.satuanKecil || '').trim();
      const nextItemForm = nextForm || item.form;
      const nextItemKekuatan = nextKekuatan !== '' ? nextKekuatan : item.kekuatan;

      if (isEditablePo) {
        const nextEstimatedHna = Math.max(
          0,
          Number(nextMed.hnaBesar) || Number(nextMed.hpp) * nextRatio || Number(item.estimatedHna) || 0
        );
        const nextQtyKecil = Math.max(0, (Number(item.qtyBesar) || 0) * nextRatio);
        const nextSubtotal = Math.round((Number(item.qtyBesar) || 0) * nextEstimatedHna);

        const unchanged =
          item.medicineId === nextMed.id &&
          item.name === nextMed.name &&
          item.category === nextCategory &&
          item.nappza === nextNappza &&
          item.spType === nextSpType &&
          item.form === nextItemForm &&
          (item.kekuatan || '') === (nextItemKekuatan || '') &&
          item.satuanBesar === nextSatuanBesar &&
          item.satuanKecil === nextSatuanKecil &&
          Number(item.rasioKonversi) === nextRatio &&
          Number(item.minStock) === (Number(nextMed.minStock) || 0) &&
          Number(item.qtyKecil) === nextQtyKecil &&
          Number(item.estimatedHna) === nextEstimatedHna &&
          Number(item.subtotal) === nextSubtotal;

        if (unchanged) return item;
        poChanged = true;
        return {
          ...item,
          medicineId: nextMed.id,
          name: nextMed.name,
          category: nextCategory || item.category,
          nappza: nextNappza,
          spType: nextSpType,
          form: nextItemForm,
          ...(nextItemKekuatan !== undefined ? { kekuatan: nextItemKekuatan } : {}),
          satuanBesar: nextSatuanBesar,
          satuanKecil: nextSatuanKecil,
          rasioKonversi: nextRatio,
          currentStock: Number(nextMed.stock) || 0,
          minStock: Number(nextMed.minStock) || 0,
          qtyKecil: nextQtyKecil,
          estimatedHna: nextEstimatedHna,
          subtotal: nextSubtotal
        };
      }

      // PO sudah Diproses / Dikirim / Selesai / Dibatalkan:
      // Jaga nilai finansial, qtyKecil, rasioKonversi, dan spType historis; sinkronkan metadata produk
      const safeSatuanBesar = mapUpdatedUnitLabel(item.satuanBesar, prevMed, nextMed) || item.satuanBesar;
      const safeSatuanKecil = mapUpdatedUnitLabel(item.satuanKecil, prevMed, nextMed) || item.satuanKecil;
      const unchanged =
        item.medicineId === nextMed.id &&
        item.name === nextMed.name &&
        item.category === (nextCategory || item.category) &&
        item.nappza === nextNappza &&
        item.form === nextItemForm &&
        (item.kekuatan || '') === (nextItemKekuatan || '') &&
        item.satuanBesar === safeSatuanBesar &&
        item.satuanKecil === safeSatuanKecil;

      if (unchanged) return item;
      poChanged = true;
      return {
        ...item,
        medicineId: nextMed.id,
        name: nextMed.name,
        category: nextCategory || item.category,
        nappza: nextNappza,
        form: nextItemForm,
        ...(nextItemKekuatan !== undefined ? { kekuatan: nextItemKekuatan } : {}),
        satuanBesar: safeSatuanBesar,
        satuanKecil: safeSatuanKecil
      };
    });

    if (!poChanged) return po;
    const nextTotalEstimatedCost = isEditablePo
      ? nextItems.reduce((sum, it) => sum + (Number(it.subtotal) || 0), 0)
      : po.totalEstimatedCost;
    const updatedPo: PurchaseOrder = {
      ...po,
      items: nextItems,
      totalEstimatedCost: nextTotalEstimatedCost,
      updatedAt: nowIso
    };
    changedPurchaseOrders.push(updatedPo);
    return updatedPo;
  });

  // 4. Pesanan Penjualan / Pesanan Mitra (MitraOrder)
  // Catatan: update harga jual pada order Pending sudah ditangani oleh syncPendingMitraOrdersRef;
  // di sini kita pastikan metadata produk (nama, kekuatan, kelas, kategori, satuan, status resep)
  // ikut sinkron di semua pesanan tanpa mengubah nominal transaksi yang sudah selesai/dikonfirmasi.
  const changedMitraOrders: MitraOrder[] = [];
  const nextMitraOrders = (input.mitraOrders || []).map((ord) => {
    if (!Array.isArray(ord.items) || ord.items.length === 0) return ord;
    let ordChanged = false;

    const nextItems = ord.items.map((item) => {
      if (!matchesMedicineRecord(item.medicineId, item.name, prevMed, nextMed)) {
        return item;
      }
      const safeSatuanBesar = mapUpdatedUnitLabel(item.satuanBesar, prevMed, nextMed) || item.satuanBesar;
      const safeSatuanKecil = mapUpdatedUnitLabel(item.satuanKecil, prevMed, nextMed) || item.satuanKecil;
      const nextItemKekuatan = nextKekuatan !== '' ? nextKekuatan : item.kekuatan;
      const nextItemKelas = nextKelas !== '' ? nextKelas : item.kelas;
      const nextItemCat = nextCategory || item.category;
      const nextRxLabel =
        nextStatusResep && nextStatusResep !== prevMed?.statusResep
          ? nextStatusResep
          : item.rxRequirementLabel;

      const unchanged =
        item.medicineId === nextMed.id &&
        item.name === nextMed.name &&
        (item.kekuatan || '') === (nextItemKekuatan || '') &&
        (item.kelas || '') === (nextItemKelas || '') &&
        (item.category || '') === (nextItemCat || '') &&
        item.satuanBesar === safeSatuanBesar &&
        item.satuanKecil === safeSatuanKecil &&
        (item.rxRequirementLabel || '') === (nextRxLabel || '');

      if (unchanged) return item;
      ordChanged = true;
      return {
        ...item,
        medicineId: nextMed.id,
        name: nextMed.name,
        ...(nextItemKekuatan !== undefined ? { kekuatan: nextItemKekuatan } : {}),
        ...(nextItemKelas !== undefined ? { kelas: nextItemKelas } : {}),
        ...(nextItemCat !== undefined ? { category: nextItemCat } : {}),
        satuanBesar: safeSatuanBesar,
        satuanKecil: safeSatuanKecil,
        ...(nextRxLabel !== undefined ? { rxRequirementLabel: nextRxLabel } : {})
      };
    });

    if (!ordChanged) return ord;
    const updatedOrd: MitraOrder = {
      ...ord,
      items: nextItems,
      updatedAt: nowIso
    };
    changedMitraOrders.push(updatedOrd);
    return updatedOrd;
  });

  // 5. Mutasi & Kartu Stok (StockMutation)
  const changedStockMutations: StockMutation[] = [];
  const nextStockMutations = (input.stockMutations || []).map((mut) => {
    if (!matchesMedicineRecord(mut.medicineId, mut.medicineName, prevMed, nextMed)) {
      return mut;
    }
    if (mut.medicineId === nextMed.id && mut.medicineName === nextMed.name) {
      return mut;
    }
    const updatedMut: StockMutation = {
      ...mut,
      medicineId: nextMed.id,
      medicineName: nextMed.name
    };
    changedStockMutations.push(updatedMut);
    return updatedMut;
  });

  // 6. Riwayat Stok Opname (StockOpnameRecord)
  const changedOpnameRecords: StockOpnameRecord[] = [];
  const nextOpnameRecords = (input.opnameRecords || []).map((rec) => {
    if (!Array.isArray(rec.items) || rec.items.length === 0) return rec;
    let recChanged = false;
    const nextItems = rec.items.map((item) => {
      if (!matchesMedicineRecord(item.medicineId, item.medicineName, prevMed, nextMed)) {
        return item;
      }
      const nextUnit = mapUpdatedUnitLabel(item.unit, prevMed, nextMed);
      if (
        item.medicineId === nextMed.id &&
        item.medicineName === nextMed.name &&
        item.unit === nextUnit
      ) {
        return item;
      }
      recChanged = true;
      return {
        ...item,
        medicineId: nextMed.id,
        medicineName: nextMed.name,
        unit: nextUnit
      };
    });
    if (!recChanged) return rec;
    const updatedRec: StockOpnameRecord = { ...rec, items: nextItems };
    changedOpnameRecords.push(updatedRec);
    return updatedRec;
  });

  // 7. Retur Pembelian (PurchaseReturnRecord)
  const changedPurchaseReturns: PurchaseReturnRecord[] = [];
  const nextPurchaseReturns = (input.purchaseReturns || []).map((ret) => {
    if (!Array.isArray(ret.items) || ret.items.length === 0) return ret;
    let retChanged = false;
    const nextItems = ret.items.map((item) => {
      if (!matchesMedicineRecord(item.medicineId, item.name, prevMed, nextMed)) {
        return item;
      }
      const nextUnit = mapUpdatedUnitLabel(item.unit, prevMed, nextMed);
      if (
        item.medicineId === nextMed.id &&
        item.name === nextMed.name &&
        item.unit === nextUnit
      ) {
        return item;
      }
      retChanged = true;
      return {
        ...item,
        medicineId: nextMed.id,
        name: nextMed.name,
        unit: nextUnit
      };
    });
    if (!retChanged) return ret;
    const updatedRet: PurchaseReturnRecord = {
      ...ret,
      items: nextItems,
      updatedAt: nowIso
    };
    changedPurchaseReturns.push(updatedRet);
    return updatedRet;
  });

  // 8. Pemusnahan Obat (ProductDisposalRecord)
  const changedDisposalRecords: ProductDisposalRecord[] = [];
  const nextDisposalRecords = (input.disposalRecords || []).map((disp) => {
    if (!Array.isArray(disp.items) || disp.items.length === 0) return disp;
    let dispChanged = false;
    const nextItems = disp.items.map((item) => {
      if (!matchesMedicineRecord(item.medicineId, item.name, prevMed, nextMed)) {
        return item;
      }
      const nextUnit = mapUpdatedUnitLabel(item.unit, prevMed, nextMed);
      if (
        item.medicineId === nextMed.id &&
        item.name === nextMed.name &&
        item.unit === nextUnit
      ) {
        return item;
      }
      dispChanged = true;
      return {
        ...item,
        medicineId: nextMed.id,
        name: nextMed.name,
        unit: nextUnit
      };
    });
    if (!dispChanged) return disp;
    const updatedDisp: ProductDisposalRecord = {
      ...disp,
      items: nextItems,
      updatedAt: nowIso
    };
    changedDisposalRecords.push(updatedDisp);
    return updatedDisp;
  });

  // 9. Transfer Stok Cabang (StockTransfer)
  const changedTransfers: StockTransfer[] = [];
  const nextTransfers = (input.transfers || []).map((tr) => {
    if (!matchesMedicineRecord(tr.medicineId, tr.medicineName, prevMed, nextMed)) {
      return tr;
    }
    const nextUnit = mapUpdatedUnitLabel(tr.unit, prevMed, nextMed);
    if (
      tr.medicineId === nextMed.id &&
      tr.medicineName === nextMed.name &&
      tr.unit === nextUnit
    ) {
      return tr;
    }
    const updatedTr: StockTransfer = {
      ...tr,
      medicineId: nextMed.id,
      medicineName: nextMed.name,
      unit: nextUnit
    };
    changedTransfers.push(updatedTr);
    return updatedTr;
  });

  // 10. E-Resep & Skrining Resep (EPrescription)
  const changedPrescriptions: EPrescription[] = [];
  const nextPrescriptions = (input.prescriptions || []).map((rx) => {
    const res = syncPrescriptionItems(rx.items, prevMed, nextMed);
    if (!res.changed) return rx;
    const updatedRx: EPrescription = { ...rx, items: res.next };
    changedPrescriptions.push(updatedRx);
    return updatedRx;
  });

  // 11. Rekam Medis Elektronik (RMERecord)
  const changedRmeRecords: RMERecord[] = [];
  const nextRmeRecords = (input.rmeRecords || []).map((rme) => {
    const res = syncPrescriptionItems(rme.prescription, prevMed, nextMed);
    if (!res.changed) return rme;
    const updatedRme: RMERecord = { ...rme, prescription: res.next };
    changedRmeRecords.push(updatedRme);
    return updatedRme;
  });

  // 12. Cek Lab & Diagnostik (LabTestRecord)
  const changedLabRecords: LabTestRecord[] = [];
  const nextLabRecords = (input.labRecords || []).map((lab) => {
    const hasItems = Array.isArray(lab.items) && lab.items.length > 0;
    const hasBhp = Array.isArray(lab.bhpItems) && lab.bhpItems.length > 0;
    if (!hasItems && !hasBhp) return lab;
    let labChanged = false;
    const nextItems = (lab.items || []).map((item) => {
      if (!item.productId && !item.productName) return item;
      if (!matchesMedicineRecord(item.productId, item.productName, prevMed, nextMed)) {
        return item;
      }
      const nextUnit = item.productUnit
        ? mapUpdatedUnitLabel(item.productUnit, prevMed, nextMed)
        : item.productUnit;
      if (
        item.productId === nextMed.id &&
        item.productName === nextMed.name &&
        (item.productUnit || '') === (nextUnit || '')
      ) {
        return item;
      }
      labChanged = true;
      return {
        ...item,
        productId: nextMed.id,
        productName: nextMed.name,
        ...(item.productUnit !== undefined ? { productUnit: nextUnit } : {})
      };
    });
    const nextBhpItems = hasBhp
      ? (lab.bhpItems || []).map((bhp) => {
          if (!bhp.productId && !bhp.productName) return bhp;
          if (!matchesMedicineRecord(bhp.productId, bhp.productName, prevMed, nextMed)) {
            return bhp;
          }
          const nextUnit = bhp.unit
            ? mapUpdatedUnitLabel(bhp.unit, prevMed, nextMed)
            : bhp.unit;
          if (
            bhp.productId === nextMed.id &&
            bhp.productName === nextMed.name &&
            (bhp.unit || '') === (nextUnit || '')
          ) {
            return bhp;
          }
          labChanged = true;
          return {
            ...bhp,
            productId: nextMed.id,
            productName: nextMed.name,
            unit: nextUnit || bhp.unit
          };
        })
      : lab.bhpItems;
    if (!labChanged) return lab;
    const updatedLab: LabTestRecord = {
      ...lab,
      items: nextItems,
      ...(hasBhp ? { bhpItems: nextBhpItems } : {})
    };
    changedLabRecords.push(updatedLab);
    return updatedLab;
  });

  // 13a. Konsinyasi — Nota Penerimaan Barang Titipan
  const changedConsignmentReceipts: ConsignmentReceipt[] = [];
  const nextConsignmentReceipts = (input.consignmentReceipts || []).map((rec) => {
    if (!Array.isArray(rec.items) || rec.items.length === 0) return rec;
    let recChanged = false;
    const nextItems = rec.items.map((item) => {
      if (!matchesMedicineRecord(item.medicineId, item.name, prevMed, nextMed)) {
        return item;
      }
      const nextUnit = mapUpdatedUnitLabel(item.unitInput, prevMed, nextMed);
      const shouldSyncRack =
        nextRack &&
        (!item.rack || normalizeText(item.rack) === normalizeText(prevRack));
      const targetRack = shouldSyncRack ? nextRack : item.rack;
      if (
        item.medicineId === nextMed.id &&
        item.name === nextMed.name &&
        item.unitInput === nextUnit &&
        (item.rack || '') === (targetRack || '')
      ) {
        return item;
      }
      recChanged = true;
      return {
        ...item,
        medicineId: nextMed.id,
        name: nextMed.name,
        unitInput: nextUnit,
        ...(targetRack !== undefined ? { rack: targetRack } : {})
      };
    });
    if (!recChanged) return rec;
    const updatedRec: ConsignmentReceipt = {
      ...rec,
      items: nextItems,
      updatedAt: nowIso
    };
    changedConsignmentReceipts.push(updatedRec);
    return updatedRec;
  });

  // 13b. Konsinyasi — Buku Penjualan Konsinyasi
  const changedConsignmentSalesLedger: ConsignmentSaleLedgerEntry[] = [];
  const nextConsignmentSalesLedger = (input.consignmentSalesLedger || []).map((entry) => {
    if (!matchesMedicineRecord(entry.medicineId, entry.medicineName, prevMed, nextMed)) {
      return entry;
    }
    const nextUnit = mapUpdatedUnitLabel(entry.unit, prevMed, nextMed);
    const canSyncConsignor =
      isNextConsignment &&
      entry.paymentStatus !== 'Lunas' &&
      Boolean(nextMed.consignorName);
    const targetConsignorId = canSyncConsignor
      ? nextMed.consignorId || entry.consignorId
      : entry.consignorId;
    const targetConsignorName = canSyncConsignor
      ? nextMed.consignorName || entry.consignorName
      : entry.consignorName;

    if (
      entry.medicineId === nextMed.id &&
      entry.medicineName === nextMed.name &&
      entry.unit === nextUnit &&
      entry.consignorId === targetConsignorId &&
      entry.consignorName === targetConsignorName
    ) {
      return entry;
    }
    const updatedEntry: ConsignmentSaleLedgerEntry = {
      ...entry,
      medicineId: nextMed.id,
      medicineName: nextMed.name,
      unit: nextUnit,
      consignorId: targetConsignorId,
      consignorName: targetConsignorName,
      updatedAt: nowIso
    };
    changedConsignmentSalesLedger.push(updatedEntry);
    return updatedEntry;
  });

  // 13c. Konsinyasi — Retur Barang Titipan
  const changedConsignmentReturns: ConsignmentReturnRecord[] = [];
  const nextConsignmentReturns = (input.consignmentReturns || []).map((ret) => {
    if (!Array.isArray(ret.items) || ret.items.length === 0) return ret;
    let retChanged = false;
    const nextItems = ret.items.map((item) => {
      if (!matchesMedicineRecord(item.medicineId, item.name, prevMed, nextMed)) {
        return item;
      }
      const nextUnit = mapUpdatedUnitLabel(item.unit, prevMed, nextMed);
      if (
        item.medicineId === nextMed.id &&
        item.name === nextMed.name &&
        item.unit === nextUnit
      ) {
        return item;
      }
      retChanged = true;
      return {
        ...item,
        medicineId: nextMed.id,
        name: nextMed.name,
        unit: nextUnit
      };
    });
    if (!retChanged) return ret;
    const updatedRet: ConsignmentReturnRecord = {
      ...ret,
      items: nextItems,
      updatedAt: nowIso
    };
    changedConsignmentReturns.push(updatedRet);
    return updatedRet;
  });

  const summaryCounts: CascadeMedicineSummaryCounts = {
    transactions: changedTransactions.length,
    purchaseInvoices: changedPurchaseInvoices.length,
    purchaseOrders: changedPurchaseOrders.length,
    mitraOrders: changedMitraOrders.length,
    stockMutations: changedStockMutations.length,
    opnameRecords: changedOpnameRecords.length,
    purchaseReturns: changedPurchaseReturns.length,
    disposalRecords: changedDisposalRecords.length,
    transfers: changedTransfers.length,
    prescriptions: changedPrescriptions.length,
    rmeRecords: changedRmeRecords.length,
    labRecords: changedLabRecords.length,
    consignmentReceipts: changedConsignmentReceipts.length,
    consignmentSalesLedger: changedConsignmentSalesLedger.length,
    consignmentReturns: changedConsignmentReturns.length
  };

  const parts: string[] = [];
  if (summaryCounts.transactions > 0) {
    parts.push(`${summaryCounts.transactions} faktur/transaksi penjualan`);
  }
  if (summaryCounts.purchaseInvoices > 0) {
    parts.push(`${summaryCounts.purchaseInvoices} faktur pembelian`);
  }
  if (summaryCounts.purchaseOrders > 0) {
    parts.push(`${summaryCounts.purchaseOrders} pesanan pembelian/SP`);
  }
  if (summaryCounts.mitraOrders > 0) {
    parts.push(`${summaryCounts.mitraOrders} pesanan penjualan`);
  }
  if (summaryCounts.stockMutations > 0) {
    parts.push(`${summaryCounts.stockMutations} kartu stok`);
  }
  if (summaryCounts.opnameRecords > 0) {
    parts.push(`${summaryCounts.opnameRecords} stok opname`);
  }
  if (summaryCounts.purchaseReturns > 0) {
    parts.push(`${summaryCounts.purchaseReturns} retur pembelian`);
  }
  if (summaryCounts.disposalRecords > 0) {
    parts.push(`${summaryCounts.disposalRecords} pemusnahan`);
  }
  if (summaryCounts.transfers > 0) {
    parts.push(`${summaryCounts.transfers} transfer stok`);
  }
  if (summaryCounts.prescriptions > 0) {
    parts.push(`${summaryCounts.prescriptions} e-resep`);
  }
  if (summaryCounts.rmeRecords > 0) {
    parts.push(`${summaryCounts.rmeRecords} rekam medis`);
  }
  if (summaryCounts.labRecords > 0) {
    parts.push(`${summaryCounts.labRecords} catatan lab`);
  }
  const consignmentTotal =
    summaryCounts.consignmentReceipts +
    summaryCounts.consignmentSalesLedger +
    summaryCounts.consignmentReturns;
  if (consignmentTotal > 0) {
    parts.push(`${consignmentTotal} data konsinyasi`);
  }

  const totalUpdatedRecords =
    summaryCounts.transactions +
    summaryCounts.purchaseInvoices +
    summaryCounts.purchaseOrders +
    summaryCounts.mitraOrders +
    summaryCounts.stockMutations +
    summaryCounts.opnameRecords +
    summaryCounts.purchaseReturns +
    summaryCounts.disposalRecords +
    summaryCounts.transfers +
    summaryCounts.prescriptions +
    summaryCounts.rmeRecords +
    summaryCounts.labRecords +
    consignmentTotal;

  return {
    hasAnyChange: totalUpdatedRecords > 0,
    totalUpdatedRecords,
    summaryCounts,
    summaryText: parts.join(', '),
    nextTransactions,
    changedTransactions,
    nextPurchaseInvoices,
    changedPurchaseInvoices,
    nextPurchaseOrders,
    changedPurchaseOrders,
    nextMitraOrders,
    changedMitraOrders,
    nextStockMutations,
    changedStockMutations,
    nextOpnameRecords,
    changedOpnameRecords,
    nextPurchaseReturns,
    changedPurchaseReturns,
    nextDisposalRecords,
    changedDisposalRecords,
    nextTransfers,
    changedTransfers,
    nextPrescriptions,
    changedPrescriptions,
    nextRmeRecords,
    changedRmeRecords,
    nextLabRecords,
    changedLabRecords,
    nextConsignmentReceipts,
    changedConsignmentReceipts,
    nextConsignmentSalesLedger,
    changedConsignmentSalesLedger,
    nextConsignmentReturns,
    changedConsignmentReturns
  };
}
