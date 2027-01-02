import {
  CartItem,
  Medicine,
  MitraOrder,
  SalesDiscount
} from '../types';
import {
  DiscountEvalCartLine,
  evaluateDiscountOnCart,
  findBestCartDiscount,
  getTodayIsoDate,
  isWithinDateWindow,
  matchesChannelScope
} from './discountHelper';
import { resolveMedicineItemUnitHpp } from './hppConversionGuard';
import { getMedicineHppBox } from './batchHelper';

export type SalesHppChannel = 'REGULER' | 'KLINIK' | 'MITRA' | 'PORTAL_MITRA';

export interface SalesHppCheckItem {
  rowKey?: string | number;
  medicineId: string;
  name: string;
  unit?: string;
  qty: number;
  /** Gross unit selling price before per-item / header discounts */
  unitPrice: number;
  /** Net product subtotal after per-item discount (before transaction-level header discount) */
  lineNetBeforeHeaderDiscount: number;
  /** Optional fallback HPP per sold unit if medicine record is missing */
  fallbackUnitHpp?: number;
  /** Skip non-inventory service lines (JASA-*, LAB-FEE-*) */
  isService?: boolean;
  /** Component medicine IDs for Racikan / E-Resep bundle lines */
  componentMedicineIds?: string[];
}

export interface BelowHppViolation {
  rowKey?: string | number;
  medicineId: string;
  name: string;
  unit: string;
  qty: number;
  unitHpp: number;
  effectiveUnitPrice: number;
  lineTotalHpp: number;
  effectiveLineNet: number;
  shortfallPerUnit: number;
  shortfallTotal: number;
}

export interface BelowHppExemptItem {
  rowKey?: string | number;
  medicineId: string;
  name: string;
  matchedDiscountName: string;
}

export interface SalesHppValidationResult {
  isValid: boolean;
  violations: BelowHppViolation[];
  exemptItems: BelowHppExemptItem[];
  errorMessage: string | null;
}

export interface ValidateSalesBelowHppParams {
  items: SalesHppCheckItem[];
  medicines: Medicine[];
  salesDiscounts: SalesDiscount[];
  activeChannel: SalesHppChannel;
  /** Transaction/header-level discount in Rupiah applied ON TOP of lineNetBeforeHeaderDiscount */
  headerDiscount?: number;
  /** Optional voucher code entered in POS or Portal */
  voucherCode?: string;
  /** Reference date YYYY-MM-DD (defaults to today) */
  refDate?: string;
  /** Human-readable context label for error message (e.g. "POS Kasir", "Faktur Penjualan", "Pesanan Penjualan") */
  contextLabel?: string;
}

const isNonInventoryServiceId = (id: string): boolean => {
  const clean = String(id || '').trim().toUpperCase();
  return clean.startsWith('JASA-') || clean.startsWith('LAB-FEE-');
};

const formatRp = (val: number): string =>
  `Rp ${Math.round(Math.max(0, Number(val) || 0)).toLocaleString('id-ID')}`;

/**
 * Checks whether a specific product (or any component of a bundle) is covered by an active
 * discount rule configured in Manajemen Diskon & Promo.
 */
export const findActivePromoExemptionForMedicine = (
  medicineId: string,
  med: Medicine | undefined,
  salesDiscounts: SalesDiscount[],
  evalLines: DiscountEvalCartLine[],
  activeChannel: SalesHppChannel,
  voucherCodeInput?: string,
  refDate: string = getTodayIsoDate(),
  componentMedicineIds?: string[],
  medMap?: Map<string, Medicine>
): SalesDiscount | null => {
  if (!Array.isArray(salesDiscounts) || salesDiscounts.length === 0) return null;

  const overallSubtotal = evalLines.reduce(
    (sum, l) => sum + Math.max(0, Number(l.subtotal) || 0),
    0
  );

  const idsToCheck: { id: string; med?: Medicine }[] =
    componentMedicineIds && componentMedicineIds.length > 0
      ? componentMedicineIds.map((cid) => ({ id: cid, med: medMap?.get(cid) }))
      : [{ id: medicineId, med }];

  for (const d of salesDiscounts) {
    if (!d || !d.isActive) continue;
    if ((Number(d.value) || 0) <= 0) continue;
    if (!isWithinDateWindow(d.startDate, d.endDate, refDate)) continue;
    if (!matchesChannelScope(d.channelScope, activeChannel)) continue;

    // 1. Product-targeted rules (SPECIFIC_MEDICINE, CATEGORY, THERAPY_CLASS)
    if (
      d.basis === 'SPECIFIC_MEDICINE' ||
      d.basis === 'CATEGORY' ||
      d.basis === 'THERAPY_CLASS'
    ) {
      let matched = false;
      let matchingEligibleQty = 0;

      if (d.basis === 'SPECIFIC_MEDICINE') {
        const targetIds = new Set(d.targetMedicineIds || []);
        matched = idsToCheck.some((entry) => targetIds.has(entry.id));
        if (matched) {
          matchingEligibleQty = evalLines
            .filter((l) => targetIds.has(l.medicineId))
            .reduce((s, l) => s + Math.max(0, Number(l.qty) || 0), 0);
        }
      } else if (d.basis === 'CATEGORY') {
        const targetCats = new Set(
          (d.targetCategories || []).map((c) => c.trim().toLowerCase()).filter(Boolean)
        );
        matched = idsToCheck.some((entry) =>
          targetCats.has((entry.med?.category || '').trim().toLowerCase())
        );
        if (matched) {
          matchingEligibleQty = evalLines
            .filter((l) => targetCats.has((l.category || '').trim().toLowerCase()))
            .reduce((s, l) => s + Math.max(0, Number(l.qty) || 0), 0);
        }
      } else if (d.basis === 'THERAPY_CLASS') {
        const targetClasses = new Set(
          (d.targetTherapyClasses || []).map((c) => c.trim().toLowerCase()).filter(Boolean)
        );
        matched = idsToCheck.some((entry) =>
          targetClasses.has((entry.med?.kelas || '').trim().toLowerCase())
        );
        if (matched) {
          matchingEligibleQty = evalLines
            .filter((l) => targetClasses.has((l.kelas || '').trim().toLowerCase()))
            .reduce((s, l) => s + Math.max(0, Number(l.qty) || 0), 0);
        }
      }

      if (!matched) continue;

      const minPurchase = Math.max(0, Number(d.minPurchaseAmount) || 0);
      if (minPurchase > 0 && overallSubtotal < minPurchase) continue;

      const minQty = Math.max(0, Number(d.minQty) || 0);
      if (minQty > 1 && matchingEligibleQty > 0 && matchingEligibleQty < minQty) continue;

      return d;
    }

    // 2. Cart-wide rules (ALL_ITEMS, MIN_PURCHASE, MIN_QTY): must actively evaluate on cart
    const evalRes = evaluateDiscountOnCart(d, evalLines, activeChannel, voucherCodeInput);
    if (evalRes && evalRes.amount > 0) {
      return d;
    }
  }

  return null;
};

/**
 * Validates that no inventory product in a sales transaction is sold below its HPP
 * (after per-item discounts and proportional global/header discount), EXCEPT products
 * covered by an active discount/promo rule in Manajemen Diskon & Promo.
 */
export const validateSalesBelowHpp = ({
  items,
  medicines,
  salesDiscounts,
  activeChannel,
  headerDiscount = 0,
  voucherCode,
  refDate = getTodayIsoDate(),
  contextLabel = 'Transaksi Penjualan'
}: ValidateSalesBelowHppParams): SalesHppValidationResult => {
  if (!Array.isArray(items) || items.length === 0) {
    return { isValid: true, violations: [], exemptItems: [], errorMessage: null };
  }

  const medMap = new Map<string, Medicine>();
  for (const m of medicines || []) {
    if (m?.id) medMap.set(m.id, m);
  }

  const productItems = items.filter(
    (it) => !it.isService && !isNonInventoryServiceId(it.medicineId) && (Number(it.qty) || 0) > 0
  );

  if (productItems.length === 0) {
    return { isValid: true, violations: [], exemptItems: [], errorMessage: null };
  }

  // Build evaluation cart lines for Manajemen Diskon & Promo matching
  const evalLines: DiscountEvalCartLine[] = [];
  for (const it of productItems) {
    const med = medMap.get(it.medicineId);
    const grossLine = Math.max(0, Number(it.unitPrice) || 0) * Math.max(1, Number(it.qty) || 1);
    const rawLineNet = Number(it.lineNetBeforeHeaderDiscount);
    const lineSub = Number.isFinite(rawLineNet) ? Math.max(0, rawLineNet) : grossLine;
    evalLines.push({
      medicineId: it.medicineId,
      category: med?.category,
      kelas: med?.kelas,
      qty: Math.max(1, Number(it.qty) || 1),
      subtotal: lineSub
    });
  }

  // Separate header discount that comes from an active cart promo vs extra manual header discount,
  // so a product-specific promo applied in header discount never falsely penalizes non-promo items.
  const cleanHeaderDiscount = Math.max(0, Number(headerDiscount) || 0);
  let excessManualHeaderDiscount = cleanHeaderDiscount;

  if (cleanHeaderDiscount > 0 && Array.isArray(salesDiscounts) && salesDiscounts.length > 0) {
    const bestPromo = findBestCartDiscount(
      salesDiscounts,
      evalLines,
      activeChannel,
      voucherCode
    ).activeApplied;

    if (bestPromo && bestPromo.amount > 0) {
      const promoCovered = Math.min(cleanHeaderDiscount, bestPromo.amount);
      excessManualHeaderDiscount = Math.max(0, cleanHeaderDiscount - promoCovered);
    }
  }

  const totalNetBaseForExcess = productItems.reduce(
    (sum, it) => sum + Math.max(0, Number(it.lineNetBeforeHeaderDiscount) || 0),
    0
  );

  const violations: BelowHppViolation[] = [];
  const exemptItems: BelowHppExemptItem[] = [];

  for (const it of productItems) {
    const qty = Math.max(1, Number(it.qty) || 1);
    const med = medMap.get(it.medicineId);
    const unitLabel = it.unit || med?.satuanKecil || med?.unit || 'Unit';
    const unitHpp = med
      ? resolveMedicineItemUnitHpp(med, unitLabel, it.fallbackUnitHpp || 0)
      : Math.max(0, Math.round(Number(it.fallbackUnitHpp) || 0));

    // Only enforce HPP floor when the item has a positive HPP
    if (unitHpp <= 0) continue;

    const lineNetBeforeHeader = Math.max(0, Number(it.lineNetBeforeHeaderDiscount) || 0);
    const allocatedExcessHeaderDisc =
      excessManualHeaderDiscount > 0 && totalNetBaseForExcess > 0
        ? (lineNetBeforeHeader / totalNetBaseForExcess) * excessManualHeaderDiscount
        : 0;

    const effectiveLineNet = Math.max(0, lineNetBeforeHeader - allocatedExcessHeaderDisc);
    const lineTotalHpp = unitHpp * qty;

    // Tolerance: exact Rupiah when no proportional split; 0.5 Rp tolerance only for fractional header split
    const tolerance = allocatedExcessHeaderDisc > 0 ? 0.5 : 0.001;
    const isBelowHpp = effectiveLineNet + tolerance < lineTotalHpp;

    if (!isBelowHpp) continue;

    const exemptDiscount = findActivePromoExemptionForMedicine(
      it.medicineId,
      med,
      salesDiscounts || [],
      evalLines,
      activeChannel,
      voucherCode,
      refDate,
      it.componentMedicineIds,
      medMap
    );

    if (exemptDiscount) {
      exemptItems.push({
        rowKey: it.rowKey,
        medicineId: it.medicineId,
        name: it.name,
        matchedDiscountName: exemptDiscount.name
      });
      continue;
    }

    const effectiveUnitPrice = Math.floor(effectiveLineNet / qty);
    const shortfallPerUnit = Math.max(1, Math.round(unitHpp - effectiveLineNet / qty));
    const shortfallTotal = Math.max(1, Math.round(lineTotalHpp - effectiveLineNet));

    violations.push({
      rowKey: it.rowKey,
      medicineId: it.medicineId,
      name: it.name,
      unit: unitLabel,
      qty,
      unitHpp,
      effectiveUnitPrice,
      lineTotalHpp,
      effectiveLineNet: Math.round(effectiveLineNet),
      shortfallPerUnit,
      shortfallTotal
    });
  }

  if (violations.length === 0) {
    return { isValid: true, violations: [], exemptItems, errorMessage: null };
  }

  const detailText = violations
    .slice(0, 4)
    .map(
      (v) =>
        `${v.name} (Jual: ${formatRp(v.effectiveUnitPrice)}/${v.unit} < HPP: ${formatRp(v.unitHpp)}/${v.unit})`
    )
    .join('; ');
  const moreSuffix =
    violations.length > 4 ? ` dan ${violations.length - 4} produk lainnya` : '';

  const errorMessage = `${contextLabel} ditolak! Terdapat produk yang dijual di bawah nilai HPP dan tidak diatur pada Manajemen Diskon & Promo: ${detailText}${moreSuffix}. Naikkan harga/kurangi diskon atau daftarkan program diskon di Manajemen Diskon & Promo.`;

  return {
    isValid: false,
    violations,
    exemptItems,
    errorMessage
  };
};

/**
 * Convenience helper to validate POS CartItem[] (used by POSCashierView & SalesMedicineCorrectionModal).
 */
export const validateCartItemsBelowHpp = (params: {
  cart: CartItem[];
  medicines: Medicine[];
  salesDiscounts: SalesDiscount[];
  activeChannel: SalesHppChannel;
  overallDiscount?: number;
  voucherCode?: string;
  contextLabel?: string;
}): SalesHppValidationResult => {
  const checkItems: SalesHppCheckItem[] = (params.cart || []).map((item, idx) => {
    const isService =
      isNonInventoryServiceId(item.id) ||
      Boolean(item.penerima_role && item.hpp <= 0 && !params.medicines.some((m) => m.id === item.id));
    const qty = Math.max(1, Number(item.qty) || 1);
    const grossPriceOnly = Math.max(0, Number(item.price) || 0) * qty;
    const itemDisc = Math.max(0, Number(item.discount) || 0);
    // Exclude tuslah/embalase from product price floor comparison so service fees don't mask below-HPP medicine price
    const lineNetBeforeHeaderDiscount = Math.max(0, grossPriceOnly - itemDisc);

    const componentMedicineIds: string[] = [];
    if (Array.isArray(item.racikanConsumedProducts)) {
      item.racikanConsumedProducts.forEach((rc) => {
        if (rc.medicineId) componentMedicineIds.push(rc.medicineId);
      });
    }
    if (Array.isArray(item.prescriptionConsumedProducts)) {
      item.prescriptionConsumedProducts.forEach((pc) => {
        if (pc.medicineId) componentMedicineIds.push(pc.medicineId);
      });
    }
    if (Array.isArray(item.labConsumedProducts)) {
      item.labConsumedProducts.forEach((lc) => {
        if (lc.medicineId) componentMedicineIds.push(lc.medicineId);
      });
    }

    return {
      rowKey: idx,
      medicineId: item.id,
      name: item.name,
      unit: item.unit,
      qty,
      unitPrice: Math.max(0, Number(item.price) || 0),
      lineNetBeforeHeaderDiscount,
      fallbackUnitHpp: Math.max(0, Number(item.hpp) || 0),
      isService,
      componentMedicineIds: componentMedicineIds.length > 0 ? componentMedicineIds : undefined
    };
  });

  return validateSalesBelowHpp({
    items: checkItems,
    medicines: params.medicines,
    salesDiscounts: params.salesDiscounts,
    activeChannel: params.activeChannel,
    headerDiscount: params.overallDiscount || 0,
    voucherCode: params.voucherCode,
    contextLabel: params.contextLabel || 'Transaksi POS'
  });
};

/**
 * Convenience helper to validate a MitraOrder (Pesanan Penjualan) before save or conversion to Faktur.
 */
export const validateMitraOrderBelowHpp = (params: {
  order: Pick<
    MitraOrder,
    'items' | 'orderRoom' | 'orderCode' | 'mitraCategory' | 'discountAmount' | 'totalAmount' | 'pembulatan'
  >;
  medicines: Medicine[];
  salesDiscounts: SalesDiscount[];
  voucherCode?: string;
  activeChannelOverride?: SalesHppChannel;
  contextLabel?: string;
}): SalesHppValidationResult => {
  const { order, medicines, salesDiscounts, voucherCode, activeChannelOverride, contextLabel } = params;
  const codeUpper = String(order.orderCode || '').toUpperCase();
  const isReguler =
    order.orderRoom === 'REGULER' ||
    codeUpper.startsWith('REG-') ||
    codeUpper.startsWith('PO-REG-') ||
    String(order.mitraCategory || '').toLowerCase().includes('reguler');
  const isPortalMitra = !isReguler && codeUpper.startsWith('MTR-');

  const activeChannel: SalesHppChannel =
    activeChannelOverride || (isReguler ? 'REGULER' : isPortalMitra ? 'PORTAL_MITRA' : 'MITRA');
  const medMap = new Map(medicines.map((m) => [m.id, m]));

  const checkItems: SalesHppCheckItem[] = (order.items || []).map((item, idx) => {
    const med = medMap.get(item.medicineId);
    const isSmall = item.unitMode === 'KECIL';
    const qty = Math.max(1, Number(item.qtyBox) || 1);
    const unitPrice = Math.max(0, Number(item.unitPriceBox) || 0);
    const unitLabel = isSmall
      ? med?.satuanKecil || med?.unit || item.satuanKecil || 'Tablet'
      : med?.satuanBesar || item.satuanBesar || 'Box';
    const fallbackHpp = med
      ? isSmall
        ? resolveMedicineItemUnitHpp(med, unitLabel, item.hppBox || 0)
        : getMedicineHppBox(med)
      : Math.max(0, Number(item.hppBox) || 0);

    const gross = unitPrice * qty;
    const rawDisc = Math.max(0, Number(item.discount) || 0);
    const discNom =
      rawDisc > 0
        ? item.discountType === 'nominal' || (!item.discountType && rawDisc > 100)
          ? Math.min(gross, Math.round(rawDisc))
          : Math.round((gross * Math.min(100, rawDisc)) / 100)
        : 0;
    const lineNet =
      Number(item.subtotal) >= 0 && Number.isFinite(Number(item.subtotal))
        ? Math.min(gross, Math.max(0, Number(item.subtotal)))
        : Math.max(0, gross - discNom);

    return {
      rowKey: idx,
      medicineId: item.medicineId,
      name: item.name,
      unit: unitLabel,
      qty,
      unitPrice,
      lineNetBeforeHeaderDiscount: lineNet,
      fallbackUnitHpp: fallbackHpp
    };
  });

  const netItemsTotal = checkItems.reduce((s, it) => s + it.lineNetBeforeHeaderDiscount, 0);
  const explicitDisc = Math.max(0, Math.round(Number(order.discountAmount) || 0));
  const orderPembulatan = Math.max(0, Math.round(Number(order.pembulatan) || 0));
  const orderBaseNet = Math.max(0, Math.round(Number(order.totalAmount) || 0) - orderPembulatan);
  const inferredDisc = orderBaseNet > 0 ? Math.max(0, netItemsTotal - orderBaseNet) : 0;
  const headerDiscount = Math.min(netItemsTotal, explicitDisc > 0 ? explicitDisc : inferredDisc);

  return validateSalesBelowHpp({
    items: checkItems,
    medicines,
    salesDiscounts,
    activeChannel,
    headerDiscount,
    voucherCode,
    contextLabel: contextLabel || 'Pesanan Penjualan'
  });
};
