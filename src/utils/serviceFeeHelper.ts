import {
  CartItem,
  CartServiceFeeAllocation,
  DEFAULT_FEE_CONFIG,
  DEFAULT_ROLE_PERMISSIONS,
  FeeConfig,
  ServiceFeeRecipientRule,
  ServiceFeeRole,
  ServiceFeeType,
  Staff,
  StaffAttendanceRecord,
  StaffFeeItem,
  StaffFeeLedgerEntry,
  StaffRole,
  TariffItem,
  Transaction,
  isOwnerAdminRole,
  normalizeStaffRole
} from '../types';
import { demoGetItem, demoSetItem } from './demoSandbox';
import { getDeletedIdsSet } from './deletionRegistry';
import {
  calculateSundayOvertimePay,
  loadLocalPayrollConfig,
  resolveStaffSalarySetting
} from './payrollService';

export const FEE_LEDGER_STORAGE_KEY = 'latisha_fee_ledger';

export interface ServiceFeeRoleMeta {
  value: ServiceFeeRole;
  label: string;
  shortLabel: string;
  badgeClass: string;
  hint: string;
}

const CANONICAL_ROLE_META: Record<string, ServiceFeeRoleMeta> = {
  'APJ / Owner': {
    value: 'APJ / Owner',
    label: 'APJ / Owner',
    shortLabel: 'APJ / Owner',
    badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200',
    hint: 'Khusus staf dengan peran APJ / Owner aktif'
  },
  Dokter: {
    value: 'Dokter',
    label: 'Dokter',
    shortLabel: 'Dokter',
    badgeClass: 'bg-sky-100 text-sky-800 border-sky-200',
    hint: 'Khusus staf dengan peran Dokter aktif'
  },
  Apoteker: {
    value: 'Apoteker',
    label: 'Apoteker',
    shortLabel: 'Apoteker',
    badgeClass: 'bg-teal-100 text-teal-800 border-teal-200',
    hint: 'Khusus staf Apoteker aktif (telaah/konseling/swamedikasi)'
  },
  Perawat: {
    value: 'Perawat',
    label: 'Perawat',
    shortLabel: 'Perawat',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    hint: 'Khusus staf dengan peran Perawat aktif'
  },
  Bidan: {
    value: 'Bidan',
    label: 'Bidan',
    shortLabel: 'Bidan',
    badgeClass: 'bg-pink-100 text-pink-800 border-pink-200',
    hint: 'Khusus staf dengan peran Bidan aktif'
  },
  'Perawat / Bidan': {
    value: 'Perawat / Bidan',
    label: 'Perawat / Bidan (Gabungan)',
    shortLabel: 'Perawat / Bidan',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    hint: 'Staf dengan peran Perawat atau Bidan aktif'
  },
  'Perawat / Nakes Lapangan': {
    value: 'Perawat / Nakes Lapangan',
    label: 'Perawat / Nakes Lapangan',
    shortLabel: 'Nakes Lapangan',
    badgeClass: 'bg-cyan-100 text-cyan-800 border-cyan-200',
    hint: 'Khusus staf Perawat / Nakes Lapangan aktif'
  },
  'Kasir & Front Office': {
    value: 'Kasir & Front Office',
    label: 'Kasir & Front Office',
    shortLabel: 'Kasir & FO',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
    hint: 'Khusus staf Kasir & Front Office aktif'
  },
  non_petugas: {
    value: 'non_petugas',
    label: 'Non-Petugas (100% Sarana / Fasilitas)',
    shortLabel: 'Non-Petugas (Fasilitas)',
    badgeClass: 'bg-slate-200 text-slate-700 border-slate-300',
    hint: 'Komponen sarana/fasilitas klinik tanpa alokasi fee petugas'
  }
};

export const NON_PETUGAS_ROLE_META: ServiceFeeRoleMeta = CANONICAL_ROLE_META.non_petugas;

export const getServiceFeeRoleOptions = (
  rolePermissions?: Record<string, string[]> | null
): ServiceFeeRoleMeta[] => {
  const sourceKeys =
    rolePermissions && Object.keys(rolePermissions).length > 0
      ? Object.keys(rolePermissions)
      : Object.keys(DEFAULT_ROLE_PERMISSIONS);

  const canonicalOrder = Object.keys(DEFAULT_ROLE_PERMISSIONS);
  const mergedKeys = Array.from(new Set([...canonicalOrder, ...sourceKeys]));

  const roleOptions: ServiceFeeRoleMeta[] = mergedKeys.map((roleName) => {
    const existing = CANONICAL_ROLE_META[roleName];
    if (existing) return existing;
    return {
      value: roleName,
      label: roleName,
      shortLabel: roleName,
      badgeClass: 'bg-violet-100 text-violet-800 border-violet-200',
      hint: `Khusus staf dengan peran ${roleName} aktif`
    };
  });

  roleOptions.push(NON_PETUGAS_ROLE_META);
  return roleOptions;
};

export const SERVICE_FEE_ROLE_OPTIONS: ServiceFeeRoleMeta[] = getServiceFeeRoleOptions();

export const normalizeServiceFeeRole = (raw?: string | null): ServiceFeeRole => {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return 'non_petugas';
  const val = trimmed.toLowerCase();

  if (
    val === 'non_petugas' ||
    val === 'non-petugas' ||
    val === 'sarana' ||
    val === 'fasilitas'
  ) {
    return 'non_petugas';
  }
  if (val === 'dokter' || val === 'doctor') return 'Dokter';
  if (val === 'perawat') return 'Perawat';
  if (val === 'bidan') return 'Bidan';
  if (
    val === 'perawat_bidan' ||
    val === 'perawat / bidan'
  ) {
    return 'Perawat / Bidan';
  }
  if (
    val === 'perawat / nakes lapangan' ||
    val === 'perawat_nakes_lapangan' ||
    val === 'nakes lapangan' ||
    val === 'nakes'
  ) {
    return 'Perawat / Nakes Lapangan';
  }
  if (val === 'apoteker' || val === 'pharmacist') return 'Apoteker';
  if (isOwnerAdminRole(trimmed)) return 'APJ / Owner';
  if (
    val === 'kasir & front office' ||
    val === 'kasir' ||
    val === 'front office' ||
    val === 'admin'
  ) {
    return 'Kasir & Front Office';
  }

  const matchedKnown = Object.keys(CANONICAL_ROLE_META).find(
    (k) => k.toLowerCase() === val
  );
  if (matchedKnown) return matchedKnown;

  return trimmed;
};

export const getServiceFeeRoleMeta = (
  role?: ServiceFeeRole | string,
  rolePermissions?: Record<string, string[]> | null
): ServiceFeeRoleMeta => {
  const normalized = normalizeServiceFeeRole(role);
  const options = getServiceFeeRoleOptions(rolePermissions);
  return (
    options.find((opt) => opt.value.toLowerCase() === String(normalized).toLowerCase()) ||
    CANONICAL_ROLE_META[normalized] || {
      value: normalized,
      label: String(normalized),
      shortLabel: String(normalized),
      badgeClass: 'bg-violet-100 text-violet-800 border-violet-200',
      hint: `Khusus staf dengan peran ${normalized} aktif`
    }
  );
};

export const normalizeServiceFeeType = (raw?: string | null): ServiceFeeType => {
  const val = String(raw || '').trim().toLowerCase();
  return val === 'persen' || val === 'percent' || val === '%' ? 'persen' : 'nominal';
};

export const inferDefaultServiceFeeRole = (tariff: {
  id?: string;
  name?: string;
  category?: string;
}): ServiceFeeRole => {
  const id = String(tariff.id || '').toUpperCase();
  const hay = `${tariff.id || ''} ${tariff.name || ''} ${tariff.category || ''}`.toLowerCase();

  if (id === 'JASA-DOKTER-UMUM' || hay.includes('dokter') || hay.includes('poli umum')) {
    return 'Dokter';
  }
  if (
    id === 'JASA-APOTEKER' ||
    hay.includes('apoteker') ||
    hay.includes('telaah') ||
    hay.includes('konseling') ||
    hay.includes('swamedikasi')
  ) {
    return 'Apoteker';
  }
  if (id === 'JASA-ADMIN-LOKET' || hay.includes('administrasi') || hay.includes('loket') || hay.includes('sarana')) {
    return 'non_petugas';
  }
  if (
    id === 'JASA-PENUNJANG-MEDIS' ||
    id === 'JASA-HOME-VISIT'
  ) {
    return 'Perawat / Bidan';
  }
  if (hay.includes('bidan') && !hay.includes('perawat')) {
    return 'Bidan';
  }
  if (hay.includes('perawat') && !hay.includes('bidan')) {
    return 'Perawat';
  }
  if (
    hay.includes('perawat') ||
    hay.includes('bidan') ||
    hay.includes('nakes') ||
    hay.includes('home visit') ||
    hay.includes('home care') ||
    hay.includes('tindakan') ||
    hay.includes('kb') ||
    hay.includes('skrining') ||
    hay.includes('lab')
  ) {
    return 'Perawat';
  }
  return 'Perawat';
};

export const isFixedAdminTariff = (tariff?: {
  id?: string;
  name?: string;
  category?: string;
} | null): boolean => {
  if (!tariff) return false;
  const id = String(tariff.id || '').trim().toUpperCase();
  const name = String(tariff.name || '').trim().toLowerCase();
  const category = String(tariff.category || '').trim().toLowerCase();

  if (id === 'JASA-ADMIN-LOKET') return true;
  if (
    category === 'administrasi' ||
    category === 'jasa layanan & administrasi' ||
    category === 'jasa layanan dan administrasi'
  ) {
    return true;
  }
  if (
    (name.includes('jasa layanan') && name.includes('administrasi')) ||
    name.includes('biaya administrasi') ||
    name.includes('administrasi pendaftaran') ||
    name.includes('administrasi loket')
  ) {
    return true;
  }
  return false;
};

export const resolveTariffIsDynamicPrice = (
  tariff?: Pick<TariffItem, 'id' | 'name' | 'category' | 'is_dynamic_price'> | null
): boolean => {
  if (!tariff) return true;
  if (isFixedAdminTariff(tariff)) return false;
  if (tariff.is_dynamic_price !== undefined) {
    return Boolean(tariff.is_dynamic_price);
  }
  // Secara default seluruh jasa medis & layanan bersifat harga dinamis, terkecuali Jasa Layanan & Administrasi
  return true;
};

export interface ResolvedServiceFeeRecipientRule extends ServiceFeeRecipientRule {
  nominal_fee_preview: number;
}

export interface ResolvedTariffItem extends TariffItem {
  is_dynamic_price: boolean;
  penerima_role: ServiceFeeRole;
  wajib_pilih_petugas: boolean;
  tipe_fee: ServiceFeeType;
  nilai_fee: number;
  nominal_fee_preview: number;
  fee_recipients: ResolvedServiceFeeRecipientRule[];
  total_unit_fee_petugas: number;
  fee_fasilitas_preview: number;
  total_percent_petugas: number;
  total_nominal_petugas: number;
}

export const calculateUnitServiceFee = (
  tarifBiaya: number,
  tipeFee?: ServiceFeeType,
  nilaiFee?: number
): number => {
  const price = Math.max(0, Number(tarifBiaya) || 0);
  const val = Math.max(0, Number(nilaiFee) || 0);
  const type = normalizeServiceFeeType(tipeFee);
  if (type === 'persen') {
    const pct = Math.min(100, val);
    return Math.round((price * pct) / 100);
  }
  return Math.round(val);
};

export const calculateTotalServiceFee = (unitFee: number, qty: number): number => {
  const unit = Math.max(0, Number(unitFee) || 0);
  const q = Math.max(0, Number(qty) || 0);
  return Math.round(unit * q);
};

/**
 * Menghitung fee petugas final berdasarkan persentase bagian petugas terhadap subtotal setelah diskon.
 * - Jika tipe_fee === 'persen': totalFee = Math.round(subtotalAfterDiscount * pct / 100)
 * - Jika tipe_fee === 'nominal' dan terdapat diskon (subtotal < grossTotal):
 *   proporsi % bagian = (nilaiFee * qty) / grossTotal, lalu totalFee = Math.round(subtotalAfterDiscount * proporsi)
 * - Jika subtotal <= 0 (diskon 100%): fee petugas = 0.
 */
export const calculateDiscountedServiceFee = (params: {
  unitPrice: number;
  qty: number;
  subtotalAfterDiscount: number;
  tipeFee?: ServiceFeeType;
  nilaiFee?: number;
}): { unitFee: number; totalFee: number } => {
  const cleanQty = Math.max(1, Number(params.qty) || 1);
  const unitPrice = Math.max(0, Number(params.unitPrice) || 0);
  const subtotal = Math.max(0, Number(params.subtotalAfterDiscount) || 0);
  const val = Math.max(0, Number(params.nilaiFee) || 0);
  const type = normalizeServiceFeeType(params.tipeFee);

  if (subtotal <= 0 || val <= 0) {
    return { unitFee: 0, totalFee: 0 };
  }

  if (type === 'persen') {
    const pct = Math.min(100, val);
    const totalFee = Math.round((subtotal * pct) / 100);
    const unitFee = Math.round(totalFee / cleanQty);
    return { unitFee, totalFee };
  }

  const grossTotal = unitPrice * cleanQty;
  const rawTotalFee = Math.round(val * cleanQty);
  if (grossTotal > 0 && subtotal < grossTotal) {
    const shareRatio = Math.min(1, rawTotalFee / grossTotal);
    const totalFee = Math.round(subtotal * shareRatio);
    const unitFee = Math.round(totalFee / cleanQty);
    return { unitFee, totalFee };
  }

  const totalFee = Math.min(subtotal, rawTotalFee);
  const unitFee = Math.round(totalFee / cleanQty);
  return { unitFee, totalFee };
};

export const normalizeRecipientRule = (
  rule: Partial<ServiceFeeRecipientRule>,
  tarifPrice: number,
  idx = 0
): ResolvedServiceFeeRecipientRule => {
  const role = normalizeServiceFeeRole(rule.penerima_role || 'non_petugas');
  const tipeFee = normalizeServiceFeeType(rule.tipe_fee || 'nominal');
  const nilaiFee =
    role === 'non_petugas'
      ? 0
      : rule.nilai_fee !== undefined && rule.nilai_fee !== null && !Number.isNaN(Number(rule.nilai_fee))
        ? Math.max(0, Number(rule.nilai_fee))
        : 0;
  const wajibPilih =
    role === 'non_petugas'
      ? false
      : rule.wajib_pilih_petugas !== undefined
        ? Boolean(rule.wajib_pilih_petugas)
        : true;
  const unitPreview =
    role === 'non_petugas' ? 0 : calculateUnitServiceFee(tarifPrice, tipeFee, nilaiFee);

  return {
    id: String(rule.id || `RCP-${idx + 1}`),
    penerima_role: role,
    wajib_pilih_petugas: wajibPilih,
    tipe_fee: tipeFee,
    nilai_fee: nilaiFee,
    nominal_fee_preview: unitPreview
  };
};

export const normalizeTariffWithRules = (item: TariffItem): ResolvedTariffItem => {
  const price = Math.max(0, Number(item.price) || 0);
  const inferredRole = inferDefaultServiceFeeRole(item);

  let resolvedRecipients: ResolvedServiceFeeRecipientRule[];
  if (Array.isArray(item.fee_recipients) && item.fee_recipients.length > 0) {
    resolvedRecipients = item.fee_recipients.map((r, idx) =>
      normalizeRecipientRule(r, price, idx)
    );
  } else {
    const fallbackRole = item.penerima_role
      ? normalizeServiceFeeRole(item.penerima_role)
      : inferredRole;
    const fallbackType: ServiceFeeType = item.tipe_fee
      ? normalizeServiceFeeType(item.tipe_fee)
      : 'nominal';
    const fallbackNilai =
      item.nilai_fee !== undefined &&
      item.nilai_fee !== null &&
      !Number.isNaN(Number(item.nilai_fee))
        ? Math.max(0, Number(item.nilai_fee))
        : fallbackRole === 'non_petugas'
          ? 0
          : price;
    const fallbackWajib =
      fallbackRole === 'non_petugas'
        ? false
        : item.wajib_pilih_petugas !== undefined
          ? Boolean(item.wajib_pilih_petugas)
          : true;

    resolvedRecipients = [
      normalizeRecipientRule(
        {
          id: 'RCP-1',
          penerima_role: fallbackRole,
          wajib_pilih_petugas: fallbackWajib,
          tipe_fee: fallbackType,
          nilai_fee: fallbackNilai
        },
        price,
        0
      )
    ];
  }

  const primaryRule =
    resolvedRecipients.find((r) => r.penerima_role !== 'non_petugas') ||
    resolvedRecipients[0];

  const totalUnitFeePetugas = resolvedRecipients.reduce(
    (sum, r) => sum + (r.penerima_role === 'non_petugas' ? 0 : r.nominal_fee_preview),
    0
  );
  const totalPercentPetugas = resolvedRecipients.reduce(
    (sum, r) =>
      sum + (r.penerima_role !== 'non_petugas' && r.tipe_fee === 'persen' ? r.nilai_fee : 0),
    0
  );
  const totalNominalPetugas = resolvedRecipients.reduce(
    (sum, r) =>
      sum + (r.penerima_role !== 'non_petugas' && r.tipe_fee === 'nominal' ? r.nilai_fee : 0),
    0
  );
  const feeFasilitasPreview = Math.max(0, price - totalUnitFeePetugas);
  const isDynamicPrice = resolveTariffIsDynamicPrice(item);

  return {
    ...item,
    price,
    is_dynamic_price: isDynamicPrice,
    penerima_role: primaryRule.penerima_role,
    wajib_pilih_petugas: primaryRule.wajib_pilih_petugas,
    tipe_fee: primaryRule.tipe_fee,
    nilai_fee: primaryRule.nilai_fee,
    nominal_fee_preview: totalUnitFeePetugas,
    fee_recipients: resolvedRecipients,
    total_unit_fee_petugas: totalUnitFeePetugas,
    fee_fasilitas_preview: feeFasilitasPreview,
    total_percent_petugas: totalPercentPetugas,
    total_nominal_petugas: totalNominalPetugas
  };
};

export const resolveAllTariffsWithRules = (
  feeConfig?: Partial<FeeConfig> | null
): ResolvedTariffItem[] => {
  const cfg = feeConfig || DEFAULT_FEE_CONFIG;
  const overrides = cfg.systemTariffConfigs || {};

  const buildSystemItem = (
    id: string,
    defaultName: string,
    defaultCategory: string,
    defaultPrice: number,
    defaultDesc: string,
    defaultRole: ServiceFeeRole,
    defaultWajib: boolean
  ): TariffItem => {
    const ov = overrides[id];
    const resolvedPrice = ov?.price !== undefined ? Number(ov.price) || 0 : defaultPrice;
    const resolvedName = ov?.name || defaultName;
    const resolvedCategory = ov?.category || defaultCategory;
    const defaultDynamic = !isFixedAdminTariff({
      id,
      name: resolvedName,
      category: resolvedCategory
    });
    const resolvedDynamic = isFixedAdminTariff({
      id,
      name: resolvedName,
      category: resolvedCategory
    })
      ? false
      : ov?.is_dynamic_price !== undefined
        ? Boolean(ov.is_dynamic_price)
        : defaultDynamic;

    return {
      id,
      name: resolvedName,
      category: resolvedCategory,
      price: resolvedPrice,
      is_dynamic_price: resolvedDynamic,
      description: ov?.description ?? defaultDesc,
      isSystem: true,
      penerima_role: ov?.penerima_role ?? defaultRole,
      wajib_pilih_petugas: ov?.wajib_pilih_petugas ?? defaultWajib,
      tipe_fee: ov?.tipe_fee ?? 'nominal',
      nilai_fee:
        ov?.nilai_fee !== undefined
          ? Number(ov.nilai_fee) || 0
          : defaultRole === 'non_petugas'
            ? 0
            : resolvedPrice,
      ...(Array.isArray(ov?.fee_recipients) && ov.fee_recipients.length > 0
        ? { fee_recipients: ov.fee_recipients }
        : {})
    };
  };

  const coreBase: TariffItem[] = [
    buildSystemItem(
      'JASA-DOKTER-UMUM',
      'Jasa Dokter Umum / Pasien',
      'Poli Umum',
      cfg.doctorFee ?? DEFAULT_FEE_CONFIG.doctorFee,
      'Diberikan per pasien poli umum yang berobat.',
      'Dokter',
      true
    ),
    buildSystemItem(
      'JASA-PENUNJANG-MEDIS',
      'Jasa Penunjang Medis (Perawat / Bidan)',
      'Skrining & Nakes',
      cfg.medicalSupportFee ?? DEFAULT_FEE_CONFIG.medicalSupportFee,
      'Alokasi skrining tanda vital dan tindakan perawat.',
      'Perawat / Bidan',
      true
    ),
    buildSystemItem(
      'JASA-ADMIN-LOKET',
      'Biaya Administrasi Pendaftaran',
      'Administrasi',
      cfg.adminFee ?? DEFAULT_FEE_CONFIG.adminFee,
      'Biaya kartu rekam medis & administrasi loket.',
      'non_petugas',
      false
    ),
    buildSystemItem(
      'JASA-HOME-VISIT',
      'Jasa Kunjungan Rumah (Home Visit)',
      'Home Care',
      cfg.homeVisitFee ?? DEFAULT_FEE_CONFIG.homeVisitFee,
      'Tarif khusus pemeriksaan home care luar gedung.',
      'Perawat / Bidan',
      true
    ),
    buildSystemItem(
      'JASA-APOTEKER',
      'Jasa Apoteker',
      'Telaah & Konseling',
      cfg.pharmacistFee ?? DEFAULT_FEE_CONFIG.pharmacistFee,
      'Tarif jasa pelayanan kefarmasian, telaah resep, & konseling apoteker.',
      'Apoteker',
      true
    )
  ];

  const customList = Array.isArray(cfg.customTariffs) ? cfg.customTariffs : [];
  return [...coreBase, ...customList].map(normalizeTariffWithRules);
};

export const getStaffRoleList = (staff: Pick<Staff, 'role' | 'roles'>): StaffRole[] => {
  const list: StaffRole[] = [];
  if (staff.role) list.push(staff.role);
  if (Array.isArray(staff.roles)) {
    staff.roles.forEach((r) => {
      if (r && !list.includes(r)) list.push(r);
    });
  }
  return list;
};

export const staffMatchesServiceRole = (
  staff: Staff,
  penerimaRole: ServiceFeeRole
): boolean => {
  if (staff.status === 'Non-Aktif') return false;
  const targetRole = normalizeServiceFeeRole(penerimaRole);
  if (targetRole === 'non_petugas') return false;

  const targetLow = String(targetRole).trim().toLowerCase();
  const roles = getStaffRoleList(staff);

  return roles.some((r) => {
    const normalizedStaffRole = normalizeStaffRole(r, r as StaffRole);
    const rLow = String(r || '').trim().toLowerCase();
    const normLow = String(normalizedStaffRole || '').trim().toLowerCase();

    if (targetLow === 'apj / owner' || isOwnerAdminRole(targetRole)) {
      return isOwnerAdminRole(r) || normLow === 'apj / owner';
    }
    if (targetLow === 'dokter') {
      return normLow === 'dokter' || rLow.includes('dokter');
    }
    if (targetLow === 'perawat') {
      return (
        normLow === 'perawat' ||
        normLow === 'perawat / nakes lapangan' ||
        rLow === 'perawat' ||
        rLow === 'perawat / bidan' ||
        rLow === 'perawat / nakes lapangan'
      );
    }
    if (targetLow === 'bidan') {
      return (
        normLow === 'bidan' ||
        rLow === 'bidan' ||
        rLow === 'perawat / bidan'
      );
    }
    if (targetLow === 'perawat / bidan') {
      return (
        normLow === 'perawat' ||
        normLow === 'bidan' ||
        normLow === 'perawat / bidan' ||
        normLow === 'perawat / nakes lapangan' ||
        rLow === 'perawat' ||
        rLow === 'bidan' ||
        rLow === 'perawat / bidan' ||
        rLow === 'perawat / nakes lapangan'
      );
    }
    if (targetLow === 'perawat / nakes lapangan') {
      return (
        normLow === 'perawat / nakes lapangan' ||
        normLow === 'perawat' ||
        rLow === 'perawat / nakes lapangan' ||
        rLow === 'perawat' ||
        rLow.includes('nakes lapangan')
      );
    }
    if (targetLow === 'apoteker') {
      return normLow === 'apoteker' || rLow === 'apoteker';
    }
    if (targetLow === 'kasir & front office') {
      return (
        normLow === 'kasir & front office' ||
        rLow === 'kasir & front office' ||
        rLow.includes('kasir') ||
        rLow.includes('front office')
      );
    }
    return rLow === targetLow || normLow === targetLow;
  });
};

export const filterEligibleStaffForService = (
  staffList: Staff[],
  penerimaRole: ServiceFeeRole
): Staff[] => {
  return (staffList || []).filter((st) => staffMatchesServiceRole(st, penerimaRole));
};

export const calculateFacilityShareForCartItem = (
  item: Pick<
    CartItem,
    'price' | 'qty' | 'subtotal' | 'fee_allocations' | 'total_fee_item' | 'total_fee_fasilitas' | 'penerima_role'
  >
): { totalServiceFee: number; facilityShare: number; subtotalLayanan: number } => {
  const qty = Math.max(1, Number(item.qty) || 1);
  const price = Math.max(0, Number(item.price) || 0);
  const subtotalLayanan =
    item.subtotal !== undefined && item.subtotal !== null && !Number.isNaN(Number(item.subtotal))
      ? Math.max(0, Number(item.subtotal))
      : Math.max(0, price * qty);

  let totalServiceFee = 0;
  if (Array.isArray(item.fee_allocations) && item.fee_allocations.length > 0) {
    totalServiceFee = item.fee_allocations.reduce((sum, alloc) => {
      if (normalizeServiceFeeRole(alloc.penerima_role) === 'non_petugas') return sum;
      if (!String(alloc.petugas_id || '').trim()) return sum;
      return sum + Math.max(0, Number(alloc.total_fee_item) || 0);
    }, 0);
  } else if (normalizeServiceFeeRole(item.penerima_role) !== 'non_petugas') {
    totalServiceFee = Math.max(0, Number(item.total_fee_item) || 0);
  }

  const facilityShare = Math.max(0, subtotalLayanan - totalServiceFee);
  return {
    totalServiceFee,
    facilityShare,
    subtotalLayanan
  };
};

export const syncJasaCartItemWithAssignedStaff = (
  item: CartItem,
  assignedStaff: { staffId: string; staffName: string; role: string; fee?: number }[] = [],
  staffList: Staff[] = []
): { item: CartItem; changed: boolean } => {
  const existingAllocations: CartServiceFeeAllocation[] =
    Array.isArray(item.fee_allocations) && item.fee_allocations.length > 0
      ? item.fee_allocations
      : [
          {
            rule_id: 'RCP-1',
            penerima_role: normalizeServiceFeeRole(item.penerima_role || 'non_petugas'),
            wajib_pilih_petugas: Boolean(item.wajib_pilih_petugas),
            tipe_fee: normalizeServiceFeeType(item.tipe_fee || 'nominal'),
            nilai_fee: Number(item.nilai_fee ?? item.nominal_fee_satuan ?? 0),
            nominal_fee_satuan: Number(item.nominal_fee_satuan) || 0,
            total_fee_item: Number(item.total_fee_item) || 0,
            petugas_id: item.petugas_id || '',
            nama_petugas: item.nama_petugas || '',
            role_petugas: item.role_petugas || ''
          }
        ];

  const cleanQty = Math.max(1, Number(item.qty) || 1);
  const price = Math.max(0, Number(item.price) || 0);
  const subtotal = Math.max(
    0,
    price * cleanQty + (Number(item.tuslah) || 0) + (Number(item.embalase) || 0) - (Number(item.discount) || 0)
  );

  let changed = false;

  const updatedAllocations: CartServiceFeeAllocation[] = existingAllocations.map((alloc) => {
    const role = normalizeServiceFeeRole(alloc.penerima_role);
    const tipeFee = normalizeServiceFeeType(alloc.tipe_fee);
    const nilaiFee = role === 'non_petugas' ? 0 : Math.max(0, Number(alloc.nilai_fee) || 0);
    const { unitFee, totalFee } =
      role === 'non_petugas'
        ? { unitFee: 0, totalFee: 0 }
        : calculateDiscountedServiceFee({
            unitPrice: price,
            qty: cleanQty,
            subtotalAfterDiscount: subtotal,
            tipeFee,
            nilaiFee
          });

    if (role === 'non_petugas') {
      return {
        ...alloc,
        penerima_role: role,
        tipe_fee: tipeFee,
        nilai_fee: 0,
        nominal_fee_satuan: 0,
        total_fee_item: 0,
        petugas_id: '',
        nama_petugas: '',
        role_petugas: ''
      };
    }

    const eligibleStaff = filterEligibleStaffForService(staffList, role);
    const matchedFromPool = eligibleStaff.find((st) =>
      assignedStaff.some(
        (a) =>
          (a.staffId && a.staffId === st.id) ||
          (a.staffName && a.staffName.trim().toLowerCase() === st.name.trim().toLowerCase())
      )
    );

    const matchedDirect = !matchedFromPool
      ? assignedStaff.find((a) =>
          staffMatchesServiceRole(
            {
              id: a.staffId,
              name: a.staffName,
              role: a.role as Staff['role'],
              roles: [a.role as Staff['role']],
              status: 'Aktif',
              phone: '',
              branchId: ''
            },
            role
          )
        )
      : undefined;

    const nextPetugasId = matchedFromPool?.id || matchedDirect?.staffId || '';
    const nextNamaPetugas = matchedFromPool?.name || matchedDirect?.staffName || '';
    const nextRolePetugas = matchedFromPool?.role || matchedDirect?.role || '';

    if (
      (alloc.petugas_id || '') !== nextPetugasId ||
      (alloc.nama_petugas || '') !== nextNamaPetugas ||
      (alloc.role_petugas || '') !== nextRolePetugas ||
      (Number(alloc.nominal_fee_satuan) || 0) !== unitFee ||
      (Number(alloc.total_fee_item) || 0) !== totalFee
    ) {
      changed = true;
    }

    return {
      ...alloc,
      penerima_role: role,
      tipe_fee: tipeFee,
      nilai_fee: nilaiFee,
      nominal_fee_satuan: unitFee,
      total_fee_item: totalFee,
      petugas_id: nextPetugasId,
      nama_petugas: nextNamaPetugas,
      role_petugas: nextRolePetugas
    };
  });

  const selectedAllocs = updatedAllocations.filter(
    (a) =>
      normalizeServiceFeeRole(a.penerima_role) !== 'non_petugas' &&
      Boolean(String(a.petugas_id || '').trim())
  );
  const primaryAlloc =
    selectedAllocs[0] ||
    updatedAllocations.find((a) => normalizeServiceFeeRole(a.penerima_role) !== 'non_petugas') ||
    updatedAllocations[0];

  const totalStaffUnitFee = selectedAllocs.reduce((sum, a) => sum + a.nominal_fee_satuan, 0);
  const totalStaffFeeItem = selectedAllocs.reduce((sum, a) => sum + a.total_fee_item, 0);
  const netUnitPrice = Math.round(subtotal / cleanQty);
  const feeFasilitasSatuan = Math.max(0, netUnitPrice - totalStaffUnitFee);
  const totalFeeFasilitas = Math.max(0, subtotal - totalStaffFeeItem);

  const selectedNames = Array.from(
    new Set(selectedAllocs.map((a) => a.nama_petugas).filter(Boolean))
  ).join(', ');
  const selectedRoles = Array.from(
    new Set(selectedAllocs.map((a) => a.role_petugas).filter(Boolean))
  ).join(', ');

  if (
    (item.petugas_id || '') !== (selectedAllocs[0]?.petugas_id || '') ||
    (item.nama_petugas || '') !== selectedNames ||
    (Number(item.total_fee_item) || 0) !== totalStaffFeeItem ||
    (Number(item.total_fee_fasilitas) || 0) !== totalFeeFasilitas
  ) {
    changed = true;
  }

  return {
    changed,
    item: {
      ...item,
      qty: cleanQty,
      subtotal,
      fee_allocations: updatedAllocations,
      penerima_role: primaryAlloc?.penerima_role || item.penerima_role || 'non_petugas',
      wajib_pilih_petugas: updatedAllocations.some(
        (a) => a.wajib_pilih_petugas && a.penerima_role !== 'non_petugas'
      ),
      tipe_fee: primaryAlloc?.tipe_fee || item.tipe_fee || 'nominal',
      nilai_fee: primaryAlloc?.nilai_fee ?? item.nilai_fee ?? 0,
      petugas_id: selectedAllocs[0]?.petugas_id || '',
      nama_petugas: selectedNames,
      role_petugas: selectedRoles,
      nominal_fee_satuan: totalStaffUnitFee,
      total_fee_item: totalStaffFeeItem,
      fee_fasilitas_satuan: feeFasilitasSatuan,
      total_fee_fasilitas: totalFeeFasilitas
    }
  };
};

export const normalizeTransactionDateToYMD = (dateStr?: string): string => {
  if (!dateStr) return new Date().toISOString().split('T')[0];
  const clean = String(dateStr).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(clean)) return clean.slice(0, 10);

  // Handles ID date strings like "24/11/2026 09:30:11" or "24/11/2026, 09.30.11" or "24-11-2026"
  const idMatch = clean.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (idMatch) {
    const [, d, m, y] = idMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  const parsed = new Date(clean);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  return new Date().toISOString().split('T')[0];
};

export const resolveStaffMatch = (
  staffId?: string | null,
  staffName?: string | null,
  staffList: Staff[] = []
): Staff | undefined => {
  const cleanId = String(staffId || '').trim();
  const cleanName = String(staffName || '').trim().toLowerCase();
  if (cleanId) {
    const byId = (staffList || []).find((s) => String(s.id || '').trim() === cleanId);
    if (byId) return byId;
  }
  if (cleanName) {
    const byName = (staffList || []).find(
      (s) => String(s.name || '').trim().toLowerCase() === cleanName
    );
    if (byName) return byName;

    // Fallback: unique token/prefix match for shorthand names (e.g. "Angga" -> "Angga Faryanto")
    if (cleanName.length >= 4) {
      const partialMatches = (staffList || []).filter((s) => {
        const sLow = String(s.name || '').trim().toLowerCase();
        if (!sLow) return false;
        const words = sLow.split(/[\s,.\-\/]+/).filter((w) => w.length >= 3);
        return words.includes(cleanName) || sLow.startsWith(`${cleanName} `);
      });
      if (partialMatches.length === 1) return partialMatches[0];
    }
  }
  return undefined;
};

export const resolveEffectiveEntryRole = (
  entry: Pick<StaffFeeLedgerEntry, 'penerima_role' | 'role_petugas' | 'petugas_id' | 'nama_petugas'>,
  staffList: Staff[] = []
): ServiceFeeRole => {
  if (entry.penerima_role) {
    const norm = normalizeServiceFeeRole(entry.penerima_role);
    if (norm !== 'non_petugas') return norm;
  }
  if (entry.role_petugas) {
    const normRole = normalizeServiceFeeRole(entry.role_petugas);
    if (normRole !== 'non_petugas') return normRole;
  }
  const matched = resolveStaffMatch(entry.petugas_id, entry.nama_petugas, staffList);
  if (matched?.role) {
    const normMatched = normalizeServiceFeeRole(matched.role);
    if (normMatched !== 'non_petugas') return normMatched;
  }
  return 'non_petugas';
};

export const buildFeeLedgerEntriesForTransaction = (
  trx: Transaction,
  feeConfig?: Partial<FeeConfig> | null,
  staffList: Staff[] = []
): StaffFeeLedgerEntry[] => {
  if (!trx || !trx.id) return [];
  const items = Array.isArray(trx.items) ? trx.items : [];
  const isCancelled = trx.status === 'Dibatalkan' || trx.status === 'Diretur';
  const ymd = normalizeTransactionDateToYMD(trx.date);
  const nowIso = new Date().toISOString();
  const resolvedTariffs = resolveAllTariffsWithRules(feeConfig);
  const tariffMap = new Map(resolvedTariffs.map((t) => [t.id, t]));

  const entries: StaffFeeLedgerEntry[] = [];

  items.forEach((item, idx) => {
    const matchedRule = tariffMap.get(item.id);
    const qty = Math.max(1, Number(item.qty) || 1);
    const tarifBiaya = Math.max(0, Number(item.price) || 0);
    const subtotalLayanan =
      item.subtotal !== undefined && item.subtotal !== null && !Number.isNaN(Number(item.subtotal))
        ? Math.max(0, Number(item.subtotal))
        : Math.max(0, tarifBiaya * qty - (Number(item.discount) || 0));
    const isDiscountedItem =
      (Number(item.discount) || 0) > 0 || subtotalLayanan < tarifBiaya * qty;

    if (Array.isArray(item.fee_allocations) && item.fee_allocations.length > 0) {
      const validAllocations = item.fee_allocations
        .map((alloc, allocIdx) => {
          const petugasId = String(alloc.petugas_id || '').trim();
          const matchedStaff = resolveStaffMatch(petugasId, alloc.nama_petugas, staffList);
          let role = normalizeServiceFeeRole(alloc.penerima_role);
          if (role === 'non_petugas' && (alloc.role_petugas || matchedStaff?.role)) {
            const fallbackRole = normalizeServiceFeeRole(alloc.role_petugas || matchedStaff?.role);
            if (fallbackRole !== 'non_petugas') role = fallbackRole;
          }
          if (!petugasId || role === 'non_petugas') return null;
          const tipeFee = normalizeServiceFeeType(alloc.tipe_fee);
          const nilaiFee = Math.max(0, Number(alloc.nilai_fee) || 0);
          const discountedCalc = calculateDiscountedServiceFee({
            unitPrice: tarifBiaya,
            qty,
            subtotalAfterDiscount: subtotalLayanan,
            tipeFee,
            nilaiFee
          });
          const unitFee =
            isDiscountedItem
              ? discountedCalc.unitFee
              : alloc.nominal_fee_satuan !== undefined && alloc.nominal_fee_satuan !== null
              ? Math.max(0, Number(alloc.nominal_fee_satuan))
              : discountedCalc.unitFee;
          const totalFeeItem =
            isDiscountedItem
              ? discountedCalc.totalFee
              : alloc.total_fee_item !== undefined && alloc.total_fee_item !== null
              ? Math.max(0, Number(alloc.total_fee_item))
              : discountedCalc.totalFee;
          if (totalFeeItem <= 0) return null;
          return {
            alloc,
            allocIdx,
            petugasId,
            matchedStaff,
            role,
            tipeFee,
            nilaiFee,
            unitFee,
            totalFeeItem
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      if (validAllocations.length === 0) return;

      const totalAllocatedFees = validAllocations.reduce((s, x) => s + x.totalFeeItem, 0);
      const feeFasilitasItem = Math.max(0, subtotalLayanan - totalAllocatedFees);

      validAllocations.forEach((x) => {
        const entryId =
          item.fee_allocations!.length === 1
            ? `FEE-${trx.id}-${idx + 1}`
            : `FEE-${trx.id}-${idx + 1}-${x.allocIdx + 1}`;
        const canonicalStaffId = x.matchedStaff?.id || x.petugasId;
        const namaPetugas = x.matchedStaff?.name || x.alloc.nama_petugas || 'Petugas';
        const rolePetugas =
          x.matchedStaff?.role ||
          x.alloc.role_petugas ||
          getServiceFeeRoleMeta(x.role).shortLabel;
        entries.push({
          id: entryId,
          transaction_id: trx.id,
          transaction_date: ymd,
          transaction_datetime: trx.date,
          customer_name: trx.customerName || 'Reguler',
          trx_type: trx.type || 'REGULER',
          service_id: item.id,
          service_name: item.name,
          penerima_role: x.role,
          qty,
          tarif_biaya: tarifBiaya,
          subtotal_layanan: subtotalLayanan,
          tipe_fee: x.tipeFee,
          nilai_fee: x.nilaiFee,
          nominal_fee_satuan: x.unitFee,
          total_fee_item: x.totalFeeItem,
          fee_fasilitas: feeFasilitasItem,
          allocation_id: x.alloc.rule_id,
          petugas_id: canonicalStaffId,
          nama_petugas: namaPetugas,
          role_petugas: rolePetugas,
          status_pembayaran: isCancelled ? 'dibatalkan' : 'belum_dibayar',
          cancelled_reason: isCancelled
            ? trx.cancelReason || trx.returnReason || trx.status
            : undefined,
          branch_id: trx.branchId || 'BR-01',
          created_at: nowIso,
          updated_at: nowIso
        });
      });
      return;
    }

    // Legacy single-recipient fallback
    const petugasId = String(item.petugas_id || '').trim();
    if (!petugasId) return;

    const tipeFee: ServiceFeeType = item.tipe_fee
      ? normalizeServiceFeeType(item.tipe_fee)
      : matchedRule?.tipe_fee || 'nominal';
    const nilaiFee =
      item.nilai_fee !== undefined && item.nilai_fee !== null
        ? Math.max(0, Number(item.nilai_fee))
        : matchedRule?.nilai_fee ?? 0;

    const discountedLegacy = calculateDiscountedServiceFee({
      unitPrice: tarifBiaya,
      qty,
      subtotalAfterDiscount: subtotalLayanan,
      tipeFee,
      nilaiFee
    });
    const unitFee =
      isDiscountedItem
        ? discountedLegacy.unitFee
        : item.nominal_fee_satuan !== undefined && item.nominal_fee_satuan !== null
        ? Math.max(0, Number(item.nominal_fee_satuan))
        : discountedLegacy.unitFee;
    const totalFeeItem =
      isDiscountedItem
        ? discountedLegacy.totalFee
        : item.total_fee_item !== undefined && item.total_fee_item !== null
        ? Math.max(0, Number(item.total_fee_item))
        : discountedLegacy.totalFee;

    if (totalFeeItem <= 0) return;

    const matchedStaff = resolveStaffMatch(petugasId, item.nama_petugas, staffList);
    let penerimaRole: ServiceFeeRole = item.penerima_role
      ? normalizeServiceFeeRole(item.penerima_role)
      : matchedRule?.penerima_role || inferDefaultServiceFeeRole(item);
    if (penerimaRole === 'non_petugas' && (item.role_petugas || matchedStaff?.role)) {
      const resolvedFallback = normalizeServiceFeeRole(item.role_petugas || matchedStaff?.role);
      if (resolvedFallback !== 'non_petugas') penerimaRole = resolvedFallback;
    }
    const feeFasilitasItem = Math.max(0, subtotalLayanan - totalFeeItem);
    const canonicalStaffId = matchedStaff?.id || petugasId;
    const namaPetugas = matchedStaff?.name || item.nama_petugas || 'Petugas';
    const rolePetugas =
      matchedStaff?.role || item.role_petugas || getServiceFeeRoleMeta(penerimaRole).shortLabel;

    entries.push({
      id: `FEE-${trx.id}-${idx + 1}`,
      transaction_id: trx.id,
      transaction_date: ymd,
      transaction_datetime: trx.date,
      customer_name: trx.customerName || 'Reguler',
      trx_type: trx.type || 'REGULER',
      service_id: item.id,
      service_name: item.name,
      penerima_role: penerimaRole,
      qty,
      tarif_biaya: tarifBiaya,
      subtotal_layanan: subtotalLayanan,
      tipe_fee: tipeFee,
      nilai_fee: nilaiFee,
      nominal_fee_satuan: unitFee,
      total_fee_item: totalFeeItem,
      fee_fasilitas: feeFasilitasItem,
      petugas_id: canonicalStaffId,
      nama_petugas: namaPetugas,
      role_petugas: rolePetugas,
      status_pembayaran: isCancelled ? 'dibatalkan' : 'belum_dibayar',
      cancelled_reason: isCancelled ? trx.cancelReason || trx.returnReason || trx.status : undefined,
      branch_id: trx.branchId || 'BR-01',
      created_at: nowIso,
      updated_at: nowIso
    });
  });

  // Pencatatan fee petugas hanya berasal dari item Jasa Layanan yang benar-benar diterapkan pada transaksi
  // (pemilihan Petugas Layanan / assignedStaff di header POS tanpa item Jasa Layanan tidak menghasilkan fee sintetis)
  return entries;
};

/** Upah Lembur (Lembur Terencana & Lembur di Luar Jadwal) tercatat otomatis mulai 1 Desember 2026 */
export const OVERTIME_PAY_EFFECTIVE_DATE = '2026-12-01';
/** Tunjangan Uang Lauk/Pauk Lembur berlaku mulai 10 Desember 2026 */
export const OVERTIME_MEAL_EFFECTIVE_DATE = '2026-12-10';
export const OVERTIME_REKAP_FEE_EFFECTIVE_DATE = OVERTIME_MEAL_EFFECTIVE_DATE;

export const isOvertimePayLedgerEntry = (
  entry?: Partial<StaffFeeLedgerEntry> | null
): boolean => {
  if (!entry) return false;
  const id = String(entry.id || '').trim().toUpperCase();
  const trxType = String(entry.trx_type || '').trim().toUpperCase();
  const serviceId = String(entry.service_id || '').trim().toUpperCase();
  return (
    trxType === 'LEMBUR_TERENCANA' ||
    trxType === 'LEMBUR_LUAR_JADWAL' ||
    id.startsWith('FEE-OVTPAY-') ||
    serviceId === 'LEMBUR-TERENCANA' ||
    serviceId === 'LEMBUR-LUAR-JADWAL'
  );
};

export const isOvertimeMealOnlyLedgerEntry = (
  entry?: Partial<StaffFeeLedgerEntry> | null
): boolean => {
  if (!entry) return false;
  if (isOvertimePayLedgerEntry(entry)) return false;
  const id = String(entry.id || '').trim().toUpperCase();
  const trxType = String(entry.trx_type || '').trim().toUpperCase();
  const serviceId = String(entry.service_id || '').trim().toUpperCase();
  return (
    trxType === 'LEMBUR_LAUK_PAUK' ||
    id.startsWith('FEE-OVT-') ||
    serviceId.startsWith('LEMBUR-LAUK-PAUK')
  );
};

export const isOvertimeLedgerEntry = (
  entry?: Partial<StaffFeeLedgerEntry> | null
): boolean => isOvertimePayLedgerEntry(entry) || isOvertimeMealOnlyLedgerEntry(entry);

/**
 * Umbrella guard untuk seluruh entri ledger yang diturunkan dari absensi lembur
 * (baik Upah Lembur Terencana/Luar Jadwal maupun Uang Lauk/Pauk) agar tidak terhapus
 * saat rekonsiliasi transaksi POS maupun terhitung ganda sebagai Biaya Layanan Pasien.
 */
export const isOvertimeMealLedgerEntry = (
  entry?: Partial<StaffFeeLedgerEntry> | null
): boolean => isOvertimeLedgerEntry(entry);

export const getOvertimeLedgerCategory = (
  entry?: Partial<StaffFeeLedgerEntry> | null
): 'planned' | 'unscheduled' | null => {
  if (!entry || !isOvertimeLedgerEntry(entry)) return null;
  const trxType = String(entry.trx_type || '').trim().toUpperCase();
  const serviceId = String(entry.service_id || '').trim().toUpperCase();
  const text = `${entry.service_name || ''} ${entry.customer_name || ''}`.toLowerCase();
  if (
    trxType === 'LEMBUR_TERENCANA' ||
    serviceId.includes('TERENCANA') ||
    text.includes('terencana')
  ) {
    return 'planned';
  }
  if (
    trxType === 'LEMBUR_LUAR_JADWAL' ||
    serviceId.includes('LUAR-JADWAL') ||
    text.includes('luar jadwal')
  ) {
    return 'unscheduled';
  }
  return 'unscheduled';
};

const formatOvertimeDurationShort = (minutes: number): string => {
  const safe = Math.max(0, Math.round(minutes || 0));
  if (safe <= 0) return '';
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h > 0 && m > 0) return `${h}j ${m}m`;
  if (h > 0) return `${h} jam`;
  return `${m} mnt`;
};

export const buildOvertimeMealLedgerEntries = (
  attendanceRecords: StaffAttendanceRecord[] = [],
  feeConfig?: Partial<FeeConfig> | null,
  staffList: Staff[] = []
): StaffFeeLedgerEntry[] => {
  if (!Array.isArray(attendanceRecords) || attendanceRecords.length === 0) return [];
  const payrollConfig = loadLocalPayrollConfig(feeConfig as FeeConfig | null | undefined);
  const nowIso = new Date().toISOString();
  const entries: StaffFeeLedgerEntry[] = [];

  attendanceRecords.forEach((rec) => {
    if (!rec || !rec.id || rec.status !== 'Lembur') return;
    const ymd = normalizeTransactionDateToYMD(rec.date);
    // Upah lembur berlaku mulai 1 Desember 2026; uang lauk pauk mulai 10 Desember 2026
    if (!ymd || ymd < OVERTIME_PAY_EFFECTIVE_DATE) return;

    const matchedStaff = resolveStaffMatch(rec.staffId, rec.staffName, staffList);
    const staffForSetting = matchedStaff || {
      id: rec.staffId,
      name: rec.staffName,
      role: rec.staffRole
    };
    const staffSetting = resolveStaffSalarySetting(staffForSetting, payrollConfig);
    const calc = calculateSundayOvertimePay(rec, payrollConfig, staffSetting);
    if (!calc.eligible || !calc.category) return;

    const rawRole = matchedStaff?.role || rec.staffRole || '';
    const normRole = normalizeServiceFeeRole(rawRole);
    const penerimaRole: ServiceFeeRole =
      normRole === 'non_petugas' ? normalizeServiceFeeRole(normalizeStaffRole(rawRole, 'Apoteker')) : normRole;
    const safeRole: ServiceFeeRole =
      penerimaRole === 'non_petugas' ? 'Kasir & Front Office' : penerimaRole;
    const roleMeta = getServiceFeeRoleMeta(safeRole);
    const timeLabel = `${rec.checkInTime || '--:--'}–${rec.checkOutTime || '--:--'}`;
    const isPlanned = calc.category === 'Lembur Terencana';
    const durationText =
      payrollConfig.sundayOvertime.calculationMode === 'per-sesi'
        ? '1 sesi'
        : formatOvertimeDurationShort(calc.billedMinutes);

    const commonFields = {
      transaction_id: `OVT-${ymd}-${rec.id}`,
      transaction_date: ymd,
      transaction_datetime: rec.updatedAt || rec.createdAt || ymd,
      customer_name: `${calc.category} (${timeLabel} WIB)`,
      penerima_role: safeRole,
      qty: 1,
      tarif_biaya: 0,
      subtotal_layanan: 0,
      tipe_fee: 'nominal' as const,
      fee_fasilitas: 0,
      petugas_id: matchedStaff?.id || rec.staffId || rec.staffName,
      nama_petugas: matchedStaff?.name || rec.staffName || 'Petugas',
      role_petugas: matchedStaff?.role || rec.staffRole || roleMeta.shortLabel,
      status_pembayaran: 'belum_dibayar' as const,
      branch_id: matchedStaff?.branchId || 'BR-01',
      created_at: rec.createdAt || nowIso,
      updated_at: rec.updatedAt || nowIso
    };

    // 1. Upah Lembur (Lembur Terencana maupun Lembur di Luar Jadwal)
    const baseOvertimeAmount = Math.max(0, Math.round(calc.baseAmount));
    if (baseOvertimeAmount > 0) {
      entries.push({
        ...commonFields,
        id: `FEE-OVTPAY-${rec.id}`,
        trx_type: isPlanned ? 'LEMBUR_TERENCANA' : 'LEMBUR_LUAR_JADWAL',
        service_id: isPlanned ? 'LEMBUR-TERENCANA' : 'LEMBUR-LUAR-JADWAL',
        service_name: `Upah ${calc.category}${durationText ? ` (${durationText})` : ''}`,
        nilai_fee: baseOvertimeAmount,
        nominal_fee_satuan: baseOvertimeAmount,
        total_fee_item: baseOvertimeAmount
      });
    }

    // 2. Uang Lauk / Pauk Lembur (berlaku mulai 10 Desember 2026)
    const mealAmount =
      ymd >= OVERTIME_MEAL_EFFECTIVE_DATE ? Math.max(0, Math.round(calc.mealAllowance)) : 0;
    if (mealAmount > 0) {
      entries.push({
        ...commonFields,
        id: `FEE-OVT-${rec.id}`,
        trx_type: 'LEMBUR_LAUK_PAUK',
        service_id: isPlanned ? 'LEMBUR-LAUK-PAUK-TERENCANA' : 'LEMBUR-LAUK-PAUK-LUAR-JADWAL',
        service_name: `Uang Lauk/Pauk — ${calc.category}`,
        nilai_fee: mealAmount,
        nominal_fee_satuan: mealAmount,
        total_fee_item: mealAmount
      });
    }
  });

  return entries;
};

/**
 * Menghitung ringkasan bagi hasil jasa layanan (Biaya Layanan Pasien vs Hak Fee Petugas vs Bagian Fasilitas)
 * dengan deduplikasi baris layanan agar multi-penerima pada satu jasa tidak menghitung ganda Biaya Layanan.
 */
export const summarizeLedgerRevenueSplit = (
  entries: StaffFeeLedgerEntry[] = []
): {
  totalBiayaLayanan: number;
  totalFeePetugas: number;
  totalFeeFasilitas: number;
  serviceLineCount: number;
} => {
  const lineGroups = new Map<
    string,
    { subtotalLayanan: number; totalFeePetugas: number }
  >();

  entries.forEach((entry) => {
    if (entry.status_pembayaran === 'dibatalkan') return;
    if (isOvertimeMealLedgerEntry(entry)) return;
    // Extract line key: FEE-TRX123-1-2 -> FEE-TRX123-1, while FEE-TRX123-AS-... uses its own unique entry.id
    const entryIdStr = String(entry.id || '');
    const isAssignedStaffEntry = /-AS-/.test(entryIdStr);
    const idParts = !isAssignedStaffEntry ? entryIdStr.match(/^(FEE-.+?-\d+)(?:-\d+)?$/) : null;
    const lineKey = isAssignedStaffEntry
      ? entryIdStr
      : idParts
      ? `${idParts[1]}__${entry.service_id}`
      : `${entry.transaction_id}__${entry.service_id}__${entry.qty}`;

    const subtotal = Math.max(
      0,
      Number(entry.subtotal_layanan) || (Number(entry.tarif_biaya) || 0) * (Number(entry.qty) || 1)
    );
    const feeItem = Math.max(0, Number(entry.total_fee_item) || 0);

    const existing = lineGroups.get(lineKey);
    if (existing) {
      existing.totalFeePetugas += feeItem;
      if (subtotal > existing.subtotalLayanan) {
        existing.subtotalLayanan = subtotal;
      }
    } else {
      lineGroups.set(lineKey, {
        subtotalLayanan: subtotal,
        totalFeePetugas: feeItem
      });
    }
  });

  let totalBiayaLayanan = 0;
  let totalFeePetugas = 0;
  let totalFeeFasilitas = 0;

  lineGroups.forEach((grp) => {
    totalBiayaLayanan += grp.subtotalLayanan;
    totalFeePetugas += grp.totalFeePetugas;
    totalFeeFasilitas += Math.max(0, grp.subtotalLayanan - grp.totalFeePetugas);
  });

  return {
    totalBiayaLayanan,
    totalFeePetugas,
    totalFeeFasilitas,
    serviceLineCount: lineGroups.size
  };
};

/**
 * Menggabungkan entri log_fee_petugas yang sudah tersimpan dengan snapshot transaksi POS
 * (termasuk item jasa, fee_allocations multi-role, dan assignedStaff klinik/e-resep)
 * sehingga seluruh petugas & role yang tercatat di POS maupun sistem langsung terekap tanpa duplikasi.
 */
export const reconcileFeeLedgerWithTransactions = (
  feeLedger: StaffFeeLedgerEntry[] = [],
  transactions: Transaction[] = [],
  feeConfig?: Partial<FeeConfig> | null,
  staffList: Staff[] = [],
  options?: {
    deletedTransactionIds?: Set<string>;
    deletedLedgerIds?: Set<string>;
    pruneMissingTransactions?: boolean;
    attendanceRecords?: StaffAttendanceRecord[];
  }
): StaffFeeLedgerEntry[] => {
  const deletedTrxSet = options?.deletedTransactionIds || getDeletedIdsSet('transactions');
  const deletedLedgerSet = options?.deletedLedgerIds || getDeletedIdsSet('fee_ledger');
  const pruneMissing = Boolean(options?.pruneMissingTransactions);
  const hasAuthoritativeAttendance =
    Array.isArray(options?.attendanceRecords) && options!.attendanceRecords!.length > 0;
  const overtimeMealEntries = hasAuthoritativeAttendance
    ? buildOvertimeMealLedgerEntries(options!.attendanceRecords!, feeConfig, staffList)
    : [];
  const activeOvertimeById = new Map<string, StaffFeeLedgerEntry>(
    overtimeMealEntries.map((e) => [e.id, e])
  );

  const trxMap = new Map<string, Transaction>();
  (transactions || []).forEach((t) => {
    if (t && t.id && !deletedTrxSet.has(String(t.id).trim())) {
      trxMap.set(String(t.id).trim(), t);
    }
  });

  const extractLineSlot = (entryId: string, trxId: string): string | null => {
    const cleanId = String(entryId || '').trim();
    const cleanTrx = String(trxId || '').trim();
    if (!cleanId || !cleanTrx) return null;
    const prefix = `FEE-${cleanTrx}-`;
    if (!cleanId.startsWith(prefix)) return null;
    const rest = cleanId.slice(prefix.length);
    const slotMatch = rest.match(/^(\d+)(?:-\d+)?$/);
    return slotMatch ? slotMatch[1] : null;
  };

  const byId = new Map<string, StaffFeeLedgerEntry>();
  const persistedSlotStaffKeys = new Set<string>();
  const persistedLegacyServiceStaffKeys = new Set<string>();
  const persistedAsPaidTrxStaffKeys = new Set<string>();

  (feeLedger || []).forEach((entry) => {
    if (!entry || !entry.id) return;
    const cleanEntryId = String(entry.id).trim();
    const cleanTrxId = String(entry.transaction_id || '').trim();
    const isOvtMeal = isOvertimeMealLedgerEntry(entry);
    const matchedTrx = cleanTrxId ? trxMap.get(cleanTrxId) : undefined;
    if (!isOvtMeal && cleanTrxId && deletedTrxSet.has(cleanTrxId)) return;
    // Hanya hormati tombstone fee_ledger apabila transaksi induknya TIDAK aktif di trxMap
    if (!isOvtMeal && deletedLedgerSet.has(cleanEntryId) && !matchedTrx) return;

    if (isOvtMeal) {
      const matchedActiveOvt = activeOvertimeById.get(cleanEntryId);
      if (hasAuthoritativeAttendance && !matchedActiveOvt && entry.status_pembayaran !== 'dibayar') {
        // Attendance deleted/rejected or outside active policy while still unpaid -> omit from active ledger
        return;
      }
      const effectiveRole = resolveEffectiveEntryRole(entry, staffList);
      const matchedStaff = resolveStaffMatch(entry.petugas_id, entry.nama_petugas, staffList);
      const baseOvt = matchedActiveOvt || entry;
      const keepPaidAmount = entry.status_pembayaran === 'dibayar';
      byId.set(cleanEntryId, {
        ...baseOvt,
        petugas_id: matchedStaff?.id || baseOvt.petugas_id || entry.petugas_id,
        penerima_role:
          effectiveRole !== 'non_petugas' ? effectiveRole : baseOvt.penerima_role,
        nama_petugas: matchedStaff?.name || baseOvt.nama_petugas || 'Petugas',
        role_petugas:
          matchedStaff?.role ||
          baseOvt.role_petugas ||
          (effectiveRole !== 'non_petugas' ? getServiceFeeRoleMeta(effectiveRole).shortLabel : 'Petugas'),
        nominal_fee_satuan: keepPaidAmount
          ? Number(entry.nominal_fee_satuan) || baseOvt.nominal_fee_satuan
          : baseOvt.nominal_fee_satuan,
        nilai_fee: keepPaidAmount ? Number(entry.nilai_fee) || baseOvt.nilai_fee : baseOvt.nilai_fee,
        total_fee_item: keepPaidAmount
          ? Number(entry.total_fee_item) || baseOvt.total_fee_item
          : baseOvt.total_fee_item,
        status_pembayaran: entry.status_pembayaran,
        paid_at: entry.paid_at,
        paid_by: entry.paid_by,
        updated_at: entry.updated_at || baseOvt.updated_at
      });
      return;
    }

    if (pruneMissing && !matchedTrx) return;
    // Abaikan entri sintetis lama (-AS-) yang belum dibayar karena fee kini wajib berasal dari item Jasa Layanan pada transaksi
    if (/-AS-/i.test(cleanEntryId) && entry.status_pembayaran !== 'dibayar' && matchedTrx) {
      return;
    }

    const trxCancelled =
      matchedTrx && (matchedTrx.status === 'Dibatalkan' || matchedTrx.status === 'Diretur');
    const effectiveRole = resolveEffectiveEntryRole(entry, staffList);
    const matchedStaff = resolveStaffMatch(entry.petugas_id, entry.nama_petugas, staffList);
    const canonStaffId = matchedStaff?.id || String(entry.petugas_id || '').trim();
    const canonStaffName = String(matchedStaff?.name || entry.nama_petugas || '').trim().toLowerCase();

    const normalizedEntry: StaffFeeLedgerEntry = {
      ...entry,
      petugas_id: canonStaffId,
      penerima_role: effectiveRole !== 'non_petugas' ? effectiveRole : entry.penerima_role,
      nama_petugas: matchedStaff?.name || entry.nama_petugas || 'Petugas',
      role_petugas:
        matchedStaff?.role ||
        entry.role_petugas ||
        (effectiveRole !== 'non_petugas' ? getServiceFeeRoleMeta(effectiveRole).shortLabel : 'Petugas'),
      ...(trxCancelled && entry.status_pembayaran !== 'dibatalkan'
        ? {
            status_pembayaran: 'dibatalkan' as const,
            cancelled_reason:
              matchedTrx!.cancelReason || matchedTrx!.returnReason || matchedTrx!.status
          }
        : {})
    };

    byId.set(entry.id, normalizedEntry);
    if (cleanTrxId) {
      const slot = extractLineSlot(cleanEntryId, cleanTrxId);
      const cleanServiceId = String(entry.service_id || '').trim();
      if (/-AS-/i.test(cleanEntryId) && entry.status_pembayaran === 'dibayar') {
        if (canonStaffId) persistedAsPaidTrxStaffKeys.add(`${cleanTrxId}__${canonStaffId}`);
        if (canonStaffName) persistedAsPaidTrxStaffKeys.add(`${cleanTrxId}__${canonStaffName}`);
      } else if (slot) {
        if (canonStaffId) persistedSlotStaffKeys.add(`${cleanTrxId}__${slot}__${canonStaffId}`);
        if (canonStaffName) persistedSlotStaffKeys.add(`${cleanTrxId}__${slot}__${canonStaffName}`);
      } else {
        if (canonStaffId) {
          persistedLegacyServiceStaffKeys.add(`${cleanTrxId}__${cleanServiceId}__${canonStaffId}`);
        }
        if (canonStaffName) {
          persistedLegacyServiceStaffKeys.add(`${cleanTrxId}__${cleanServiceId}__${canonStaffName}`);
        }
      }
    }
  });

  (transactions || []).forEach((trx) => {
    if (!trx || !trx.id || deletedTrxSet.has(String(trx.id).trim())) return;
    const cleanTrxId = String(trx.id).trim();
    const derived = buildFeeLedgerEntriesForTransaction(trx, feeConfig, staffList);
    derived.forEach((entry) => {
      if (byId.has(entry.id)) return;
      const canonStaffId = String(entry.petugas_id || '').trim();
      const canonStaffName = String(entry.nama_petugas || '').trim().toLowerCase();
      const cleanServiceId = String(entry.service_id || '').trim();
      const derivedSlot = extractLineSlot(entry.id, cleanTrxId);

      if (
        (canonStaffId && persistedAsPaidTrxStaffKeys.has(`${cleanTrxId}__${canonStaffId}`)) ||
        (canonStaffName && persistedAsPaidTrxStaffKeys.has(`${cleanTrxId}__${canonStaffName}`))
      ) {
        return;
      }
      if (
        derivedSlot &&
        ((canonStaffId && persistedSlotStaffKeys.has(`${cleanTrxId}__${derivedSlot}__${canonStaffId}`)) ||
          (canonStaffName && persistedSlotStaffKeys.has(`${cleanTrxId}__${derivedSlot}__${canonStaffName}`)))
      ) {
        return;
      }
      if (
        (canonStaffId &&
          persistedLegacyServiceStaffKeys.has(`${cleanTrxId}__${cleanServiceId}__${canonStaffId}`)) ||
        (canonStaffName &&
          persistedLegacyServiceStaffKeys.has(`${cleanTrxId}__${cleanServiceId}__${canonStaffName}`))
      ) {
        return;
      }
      byId.set(entry.id, entry);
    });
  });

  overtimeMealEntries.forEach((entry) => {
    if (byId.has(entry.id)) return;
    byId.set(entry.id, entry);
  });

  return Array.from(byId.values()).sort((a, b) => {
    const da = `${b.transaction_date || ''} ${b.created_at || ''}`;
    const db = `${a.transaction_date || ''} ${a.created_at || ''}`;
    return da.localeCompare(db);
  });
};

export const isDemoFeeLedgerId = (id?: string): boolean => {
  if (!id) return false;
  return id.toUpperCase().startsWith('FEE-DEMO-');
};

export const loadLocalFeeLedger = (): StaffFeeLedgerEntry[] => {
  try {
    const raw = demoGetItem(FEE_LEDGER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const saveLocalFeeLedger = (entries: StaffFeeLedgerEntry[]): boolean => {
  try {
    return demoSetItem(FEE_LEDGER_STORAGE_KEY, JSON.stringify(entries));
  } catch (err) {
    console.warn('Gagal menyimpan log_fee_petugas ke storage lokal:', err);
    return false;
  }
};

export const resolveTransactionStaffFees = (
  trx: Transaction,
  feeLedgerEntries: StaffFeeLedgerEntry[] = [],
  staffList: Staff[] = []
): StaffFeeItem[] => {
  if (!trx || trx.status === 'Dibatalkan' || trx.status === 'Diretur') {
    return [];
  }

  const activeLedgerRows = (feeLedgerEntries || []).filter((e) => {
    return (
      e.transaction_id === trx.id &&
      e.status_pembayaran !== 'dibatalkan' &&
      (Number(e.total_fee_item) || 0) > 0
    );
  });

  const byStaffId = new Map<string, StaffFeeItem>();

  if (activeLedgerRows.length > 0) {
    activeLedgerRows.forEach((row) => {
      const matched = resolveStaffMatch(row.petugas_id, row.nama_petugas, staffList);
      const pid = String(matched?.id || row.petugas_id || '').trim();
      if (!pid) return;
      const prev = byStaffId.get(pid);
      if (prev) {
        prev.fee += Number(row.total_fee_item) || 0;
      } else {
        byStaffId.set(pid, {
          staffId: pid,
          staffName: matched?.name || row.nama_petugas || 'Petugas',
          role: matched?.role || row.role_petugas || getServiceFeeRoleMeta(row.penerima_role).shortLabel,
          fee: Number(row.total_fee_item) || 0
        });
      }
    });
  } else {
    // Fallback ke snapshot di CartItem transaksi jika ledger belum terbentuk
    (trx.items || []).forEach((item) => {
      if (Array.isArray(item.fee_allocations) && item.fee_allocations.length > 0) {
        item.fee_allocations.forEach((alloc) => {
          const matched = resolveStaffMatch(alloc.petugas_id, alloc.nama_petugas, staffList);
          const pid = String(matched?.id || alloc.petugas_id || '').trim();
          const allocFee = Math.max(0, Number(alloc.total_fee_item) || 0);
          if (!pid || allocFee <= 0 || normalizeServiceFeeRole(alloc.penerima_role) === 'non_petugas') {
            return;
          }
          const prev = byStaffId.get(pid);
          if (prev) {
            prev.fee += allocFee;
          } else {
            byStaffId.set(pid, {
              staffId: pid,
              staffName: matched?.name || alloc.nama_petugas || 'Petugas',
              role: matched?.role || alloc.role_petugas || getServiceFeeRoleMeta(alloc.penerima_role).shortLabel,
              fee: allocFee
            });
          }
        });
        return;
      }

      const matched = resolveStaffMatch(item.petugas_id, item.nama_petugas, staffList);
      const pid = String(matched?.id || item.petugas_id || '').trim();
      const itemFee = Math.max(0, Number(item.total_fee_item) || 0);
      if (!pid || itemFee <= 0) return;
      const prev = byStaffId.get(pid);
      if (prev) {
        prev.fee += itemFee;
      } else {
        byStaffId.set(pid, {
          staffId: pid,
          staffName: matched?.name || item.nama_petugas || 'Petugas',
          role: matched?.role || item.role_petugas || getServiceFeeRoleMeta(item.penerima_role).shortLabel,
          fee: itemFee
        });
      }
    });
  }

  // Merge Petugas Bertugas (assignedStaff) yang dipilih pada transaksi dan belum terwakili oleh item jasa (fee: 0)
  if (Array.isArray(trx.assignedStaff) && trx.assignedStaff.length > 0) {
    trx.assignedStaff.forEach((st) => {
      if (!st || (!st.staffId && !st.staffName)) return;
      const matched = resolveStaffMatch(st.staffId, st.staffName, staffList);
      const pid = String(matched?.id || st.staffId || '').trim();
      if (!pid) return;
      if (!byStaffId.has(pid)) {
        byStaffId.set(pid, {
          ...st,
          staffId: pid,
          staffName: matched?.name || st.staffName,
          role: matched?.role || st.role,
          fee: 0
        });
      }
    });
  }

  return Array.from(byStaffId.values());
};
