import { FeeConfig, PrescriptionItem, RxTuslahEmbalaseConfig } from '../types';

export const DEFAULT_RX_TUSLAH_EMBALASE_CONFIG: RxTuslahEmbalaseConfig = {
  autoApplyOnRx: true,
  nonRacikTuslah: 1000,
  nonRacikEmbalase: 1000,
  racikTuslah: 2000,
  racikEmbalase: 3000
};

export function resolveRxTuslahEmbalaseConfig(
  feeConfig?: FeeConfig | null
): RxTuslahEmbalaseConfig {
  const raw = feeConfig?.rxFeeConfig;
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_RX_TUSLAH_EMBALASE_CONFIG };
  }
  const toSafeFee = (val: unknown, fallback: number): number => {
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
  };
  return {
    autoApplyOnRx:
      typeof raw.autoApplyOnRx === 'boolean'
        ? raw.autoApplyOnRx
        : DEFAULT_RX_TUSLAH_EMBALASE_CONFIG.autoApplyOnRx,
    nonRacikTuslah: toSafeFee(
      raw.nonRacikTuslah,
      DEFAULT_RX_TUSLAH_EMBALASE_CONFIG.nonRacikTuslah
    ),
    nonRacikEmbalase: toSafeFee(
      raw.nonRacikEmbalase,
      DEFAULT_RX_TUSLAH_EMBALASE_CONFIG.nonRacikEmbalase
    ),
    racikTuslah: toSafeFee(raw.racikTuslah, DEFAULT_RX_TUSLAH_EMBALASE_CONFIG.racikTuslah),
    racikEmbalase: toSafeFee(
      raw.racikEmbalase,
      DEFAULT_RX_TUSLAH_EMBALASE_CONFIG.racikEmbalase
    )
  };
}

export function getDefaultFeesForRxType(
  isRacikan: boolean,
  feeConfig?: FeeConfig | null
): { tuslah: number; embalase: number } {
  const cfg = resolveRxTuslahEmbalaseConfig(feeConfig);
  if (!cfg.autoApplyOnRx) {
    return { tuslah: 0, embalase: 0 };
  }
  if (isRacikan) {
    return {
      tuslah: cfg.racikTuslah,
      embalase: cfg.racikEmbalase
    };
  }
  return {
    tuslah: cfg.nonRacikTuslah,
    embalase: cfg.nonRacikEmbalase
  };
}

export function resolvePrescriptionItemFees(
  item: Partial<PrescriptionItem>,
  feeConfig?: FeeConfig | null
): { tuslah: number; embalase: number; totalFee: number } {
  const isRacikan = Boolean(
    item.isRacikan ||
      (item.medicineId && String(item.medicineId).startsWith('RACIKAN-')) ||
      (Array.isArray(item.racikanIngredients) && item.racikanIngredients.length > 0)
  );
  const isAlkesBmhp = Boolean(item.isAlkesBmhp);
  const defaults = isAlkesBmhp
    ? { tuslah: 0, embalase: 0 }
    : getDefaultFeesForRxType(isRacikan, feeConfig);

  const hasExplicitTuslah =
    typeof item.tuslah === 'number' && Number.isFinite(item.tuslah) && item.tuslah >= 0;
  const hasExplicitEmbalase =
    typeof item.embalase === 'number' && Number.isFinite(item.embalase) && item.embalase >= 0;

  const tuslah = hasExplicitTuslah ? Math.round(Number(item.tuslah)) : defaults.tuslah;
  const embalase = hasExplicitEmbalase ? Math.round(Number(item.embalase)) : defaults.embalase;
  return {
    tuslah,
    embalase,
    totalFee: tuslah + embalase
  };
}

export function summarizePrescriptionTotals(
  items: PrescriptionItem[],
  feeConfig?: FeeConfig | null
): {
  totalObatPrice: number;
  totalTuslah: number;
  totalEmbalase: number;
  grandTotal: number;
} {
  let totalObatPrice = 0;
  let totalTuslah = 0;
  let totalEmbalase = 0;

  for (const it of items || []) {
    const lineObatPrice = Math.max(0, Math.round((Number(it.price) || 0) * (Number(it.qty) || 0)));
    const fees = resolvePrescriptionItemFees(it, feeConfig);
    totalObatPrice += lineObatPrice;
    totalTuslah += fees.tuslah;
    totalEmbalase += fees.embalase;
  }

  return {
    totalObatPrice,
    totalTuslah,
    totalEmbalase,
    grandTotal: totalObatPrice + totalTuslah + totalEmbalase
  };
}
