import React, { useMemo, useState, useEffect } from 'react';
import {
  Search,
  MapPin,
  User,
  Stethoscope,
  Calendar,
  Download,
  RotateCcw,
  Package,
  DollarSign,
  TrendingUp,
  Layers,
  ArrowUpDown,
  ArrowUp,
  ArrowDown
} from 'lucide-react';
import { Transaction, Medicine, Branch, Staff } from '../types';
import { isOpeningReceivableTransaction } from '../utils/supabaseClient';
import { getDeletedIdsSet } from '../utils/deletionRegistry';
import { PaginationControls } from './PaginationControls';
import { resolveGuardedTransactionItemUnitHpp } from '../utils/hppConversionGuard';
import { getMitraBoxPrice, getMitraSmallPrice } from '../utils/batchHelper';

interface SalesPerItemTabProps {
  transactions: Transaction[];
  medicines: Medicine[];
  branches: Branch[];
  currentBranch: Branch;
  staffList: Staff[];
  isSuperAdmin: boolean;
}

type SortKey =
  | 'itemName'
  | 'unit'
  | 'totalQty'
  | 'totalValue'
  | 'noOfTrans'
  | 'avgSalesPerTrans'
  | 'totalHpp'
  | 'grossProfit'
  | 'percentage';

interface AggregatedItemRow {
  key: string;
  itemId: string;
  itemName: string;
  barcode: string;
  category: string;
  unit: string;
  isMasterMedicine: boolean;
  priceReguler: number | null;
  priceKlinik: number | null;
  priceMitra: number | null;
  observedPrices: number[];
  totalQty: number;
  totalValue: number;
  noOfTrans: number;
  avgSalesPerTrans: number;
  totalHpp: number;
  grossProfit: number;
  percentage: number;
}

const toLocalYMD = (d: Date): string => {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const normalizeDateToYMD = (rawDate?: string): string => {
  if (!rawDate) return '';
  const trimmed = rawDate.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const dmyMatch = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  }
  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    return toLocalYMD(parsed);
  }
  return trimmed.split(' ')[0].split('T')[0];
};

const normalizeUnitKey = (unit?: string): string =>
  String(unit || 'Pcs')
    .trim()
    .toLowerCase();

const isBigUnitMatch = (med: Medicine | undefined, unit: string): boolean => {
  if (!med || !med.satuanBesar) return false;
  const u = unit.trim().toLowerCase();
  const sb = med.satuanBesar.trim().toLowerCase();
  const sk = (med.satuanKecil || med.unit || '').trim().toLowerCase();
  return Boolean(u && sb && u === sb && sb !== sk);
};

export const SalesPerItemTab: React.FC<SalesPerItemTabProps> = ({
  transactions,
  medicines,
  branches,
  currentBranch,
  staffList,
  isSuperAdmin
}) => {
  // Filters: Lokasi, Petugas, Dokter, Range Date, Nama Obat
  const [branchFilter, setBranchFilter] = useState<string>('ALL');
  const [staffFilter, setStaffFilter] = useState<string>('ALL');
  const [doctorFilter, setDoctorFilter] = useState<string>('ALL');
  const [datePreset, setDatePreset] = useState<'all' | 'today' | '7days' | 'month' | 'custom'>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [itemSearch, setItemSearch] = useState<string>('');

  // Sorting & Pagination
  const [sortKey, setSortKey] = useState<SortKey>('totalValue');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(25);

  const handleSelectDatePreset = (preset: 'all' | 'today' | '7days' | 'month') => {
    setDatePreset(preset);
    const now = new Date();
    const todayStr = toLocalYMD(now);
    if (preset === 'all') {
      setStartDate('');
      setEndDate('');
    } else if (preset === 'today') {
      setStartDate(todayStr);
      setEndDate(todayStr);
    } else if (preset === '7days') {
      const d = new Date(now);
      d.setDate(d.getDate() - 6);
      setStartDate(toLocalYMD(d));
      setEndDate(todayStr);
    } else if (preset === 'month') {
      const first = new Date(now.getFullYear(), now.getMonth(), 1);
      setStartDate(toLocalYMD(first));
      setEndDate(todayStr);
    }
  };

  const handleResetFilters = () => {
    setBranchFilter('ALL');
    setStaffFilter('ALL');
    setDoctorFilter('ALL');
    setDatePreset('all');
    setStartDate('');
    setEndDate('');
    setItemSearch('');
  };

  const hasActiveFilter =
    branchFilter !== 'ALL' ||
    staffFilter !== 'ALL' ||
    doctorFilter !== 'ALL' ||
    Boolean(startDate) ||
    Boolean(endDate) ||
    Boolean(itemSearch.trim());

  // Build lookup maps
  const medicineById = useMemo(() => {
    const map = new Map<string, Medicine>();
    medicines.forEach((m) => {
      if (m?.id) map.set(m.id, m);
    });
    return map;
  }, [medicines]);

  const medicineByName = useMemo(() => {
    const map = new Map<string, Medicine>();
    medicines.forEach((m) => {
      const key = String(m?.name || '').trim().toLowerCase();
      if (key && !map.has(key)) map.set(key, m);
    });
    return map;
  }, [medicines]);

  // Active non-deleted, non-cancelled, non-returned sales transactions
  const activeSalesTransactions = useMemo(() => {
    const deletedIds = getDeletedIdsSet('transactions');
    return transactions.filter((t) => {
      if (!t?.id || deletedIds.has(String(t.id).trim())) return false;
      if (isOpeningReceivableTransaction(t)) return false;
      const status = t.status || 'Selesai';
      if (status === 'Draft' || status === 'Dibatalkan' || status === 'Diretur') return false;
      return true;
    });
  }, [transactions]);

  // Dropdown filter options: Lokasi
  const branchOptions = useMemo(() => {
    const map = new Map<string, string>();
    if (currentBranch?.id) {
      map.set(currentBranch.id, currentBranch.name || currentBranch.id);
    }
    branches.forEach((b) => {
      if (b?.id) map.set(b.id, b.name || b.id);
    });
    activeSalesTransactions.forEach((t) => {
      const bid = String(t.branchId || '').trim();
      if (bid && !map.has(bid)) {
        map.set(bid, bid);
      }
    });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [branches, currentBranch, activeSalesTransactions]);

  // Dropdown filter options: Petugas (Kasir)
  const staffOptions = useMemo(() => {
    const set = new Set<string>();
    staffList.forEach((s) => {
      const n = String(s?.name || '').trim();
      if (n) set.add(n);
    });
    activeSalesTransactions.forEach((t) => {
      const k = String(t.kasir || '').trim();
      if (k && k !== '-') set.add(k);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id-ID'));
  }, [staffList, activeSalesTransactions]);

  // Dropdown filter options: Dokter
  const doctorOptions = useMemo(() => {
    const set = new Set<string>();
    staffList.forEach((s) => {
      const roleLow = String(s?.role || '').toLowerCase();
      const rolesLow = (s?.roles || []).map((r) => String(r).toLowerCase());
      const isDoc = roleLow.includes('dokter') || rolesLow.some((r) => r.includes('dokter'));
      if (isDoc && s.name?.trim()) {
        set.add(s.name.trim());
      }
    });
    activeSalesTransactions.forEach((t) => {
      const doc = String(t.doctorName || '').trim();
      if (doc && doc !== '-' && doc.toLowerCase() !== 'internal' && doc.toLowerCase() !== 'umum / tanpa dokter') {
        set.add(doc);
      } else if (doc && (doc.toLowerCase() === 'internal' || doc.toLowerCase() === 'umum / tanpa dokter')) {
        set.add(doc);
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id-ID'));
  }, [staffList, activeSalesTransactions]);

  // Filter transactions by Lokasi, Petugas, Dokter, Range Date
  const filteredSalesTransactions = useMemo(() => {
    return activeSalesTransactions.filter((t) => {
      if (branchFilter !== 'ALL') {
        const trxBranch = String(t.branchId || currentBranch?.id || '').trim();
        if (trxBranch !== branchFilter) return false;
      }
      if (staffFilter !== 'ALL') {
        const trxKasir = String(t.kasir || '').trim().toLowerCase();
        if (trxKasir !== staffFilter.trim().toLowerCase()) return false;
      }
      if (doctorFilter !== 'ALL') {
        const trxDoc = String(t.doctorName || '').trim().toLowerCase();
        if (trxDoc !== doctorFilter.trim().toLowerCase()) return false;
      }
      if (startDate || endDate) {
        const trxYmd = normalizeDateToYMD(t.date);
        if (!trxYmd) return false;
        if (startDate && trxYmd < startDate) return false;
        if (endDate && trxYmd > endDate) return false;
      }
      return true;
    });
  }, [activeSalesTransactions, branchFilter, staffFilter, doctorFilter, startDate, endDate, currentBranch?.id]);

  // Aggregate sales per item + unit
  const aggregatedItems = useMemo(() => {
    interface Acc {
      key: string;
      itemId: string;
      itemName: string;
      barcode: string;
      category: string;
      unit: string;
      med?: Medicine;
      totalQty: number;
      totalValue: number;
      totalHpp: number;
      trxIds: Set<string>;
      observedPricesSet: Set<number>;
      channelPrices: {
        reguler: Set<number>;
        klinik: Set<number>;
        mitra: Set<number>;
      };
    }

    const accMap = new Map<string, Acc>();

    filteredSalesTransactions.forEach((trx) => {
      const items = Array.isArray(trx.items) ? trx.items : [];
      if (items.length === 0) return;

      const trxType = String(trx.type || 'REGULER').trim().toUpperCase();
      const rawItemsSubtotalSum = items.reduce((sum, it) => {
        const sub = Number(it.subtotal);
        if (Number.isFinite(sub) && sub >= 0) return sum + sub;
        return sum + Math.max(0, (Number(it.price) || 0) * (Number(it.qty) || 0) + (Number(it.tuslah) || 0) + (Number(it.embalase) || 0) - (Number(it.discount) || 0));
      }, 0);

      // Proportional allocation if transaction has a global header discount (e.g. POS overallDiscount or Faktur total discount)
      const headerDiscount = Math.max(0, Number(trx.discount) || 0);
      const effectiveGlobalDiscount =
        trxType === 'FAKTUR_PENJUALAN'
          ? Math.max(0, rawItemsSubtotalSum - (Number(trx.dpp ?? trx.subtotal) || 0))
          : headerDiscount;

      items.forEach((it) => {
        const qty = Number(it.qty) || 0;
        if (qty <= 0) return;

        const cleanId = String(it.id || '').trim();
        const rawName = String(it.name || 'Item Tanpa Nama').trim();
        const rawItemSub = Number.isFinite(Number(it.subtotal))
          ? Math.max(0, Number(it.subtotal))
          : Math.max(0, (Number(it.price) || 0) * qty + (Number(it.tuslah) || 0) + (Number(it.embalase) || 0) - (Number(it.discount) || 0));

        const allocatedDisc =
          effectiveGlobalDiscount > 0 && rawItemsSubtotalSum > 0
            ? (rawItemSub / rawItemsSubtotalSum) * Math.min(effectiveGlobalDiscount, rawItemsSubtotalSum)
            : 0;
        const netItemValue = Math.max(0, rawItemSub - allocatedDisc);

        const pushToAcc = (
          cId: string,
          cName: string,
          cUnit: string,
          cQty: number,
          cValue: number,
          cHppTotal: number,
          cUnitPrice: number,
          isSvc: boolean
        ) => {
          const cMed =
            (cId ? medicineById.get(cId) : undefined) ||
            medicineByName.get(cName.toLowerCase());
          const dUnit = String(cUnit || cMed?.satuanKecil || cMed?.unit || 'Pcs').trim() || 'Pcs';
          const uKey = normalizeUnitKey(dUnit);
          const bGroupKey = cMed
            ? `MED::${cMed.id}`
            : isSvc
            ? `SVC::${cName.toLowerCase()}`
            : cId
            ? `ID::${cId}`
            : `NAME::${cName.toLowerCase()}`;
          const rKey = `${bGroupKey}::${uKey}`;

          let entry = accMap.get(rKey);
          if (!entry) {
            entry = {
              key: rKey,
              itemId: cMed?.id || cId || '-',
              itemName: cMed?.name || cName,
              barcode: cMed?.barcode || '',
              category: cMed?.category || (cId.startsWith('JASA-') ? 'Jasa Layanan' : cId.startsWith('LAB-FEE-') ? 'Cek Lab' : ''),
              unit: dUnit,
              med: cMed,
              totalQty: 0,
              totalValue: 0,
              totalHpp: 0,
              trxIds: new Set<string>(),
              observedPricesSet: new Set<number>(),
              channelPrices: {
                reguler: new Set<number>(),
                klinik: new Set<number>(),
                mitra: new Set<number>()
              }
            };
            accMap.set(rKey, entry);
          }

          entry.totalQty += cQty;
          entry.totalValue += cValue;
          entry.totalHpp += cHppTotal;
          entry.trxIds.add(trx.id);
          if (cUnitPrice > 0) {
            entry.observedPricesSet.add(cUnitPrice);
            if (trxType === 'KLINIK') entry.channelPrices.klinik.add(cUnitPrice);
            else if (trxType === 'MITRA' || trxType === 'FAKTUR_PENJUALAN') entry.channelPrices.mitra.add(cUnitPrice);
            else entry.channelPrices.reguler.add(cUnitPrice);
          }
        };

        if (
          (it.isEresepSummary || cleanId.startsWith('ERESEP-')) &&
          Array.isArray(it.prescriptionConsumedProducts) &&
          it.prescriptionConsumedProducts.length > 0
        ) {
          const entries = it.prescriptionConsumedProducts
            .map((pc) => {
              const pId = String(pc.medicineId || '').trim();
              const pName = String(pc.medicineName || 'Obat E-Resep').trim();
              const pMed =
                (pId ? medicineById.get(pId) : undefined) ||
                medicineByName.get(pName.toLowerCase());
              const pUnit = String(pc.unit || pMed?.satuanKecil || pMed?.unit || 'Pcs').trim() || 'Pcs';
              const pQty = Math.max(0, Number(pc.qty) || 0) * qty;
              const pPrice = Math.max(
                0,
                Math.round(Number(pc.unitPrice) || Number(pMed?.sellPriceKlinik) || Number(pMed?.sellPrice) || 0)
              );
              const weight = pPrice * pQty;
              const pUnitHpp = pMed
                ? resolveGuardedTransactionItemUnitHpp(
                    {
                      id: pMed.id,
                      name: pName,
                      qty: pQty,
                      unit: pUnit,
                      tuslah: 0,
                      price: pPrice,
                      discount: 0,
                      subtotal: weight,
                      hpp: Number(pc.hpp) || 0
                    },
                    pMed,
                    pUnit
                  )
                : Math.max(0, Number(pc.hpp) || 0);
              return { pId, pName, pUnit, pQty, pPrice, weight, pUnitHpp };
            })
            .filter((e) => e.pQty > 0);

          if (entries.length > 0) {
            const totalWeight = entries.reduce((sum, e) => sum + e.weight, 0);
            const equalVal = netItemValue / entries.length;
            entries.forEach((e) => {
              const allocVal = totalWeight > 0 ? (netItemValue * e.weight) / totalWeight : equalVal;
              pushToAcc(
                e.pId,
                e.pName,
                e.pUnit,
                e.pQty,
                allocVal,
                Math.max(0, e.pUnitHpp) * e.pQty,
                e.pPrice,
                false
              );
            });
            return;
          }
        }

        const med =
          (cleanId ? medicineById.get(cleanId) : undefined) ||
          medicineByName.get(rawName.toLowerCase());

        const displayUnit = String(it.unit || med?.satuanKecil || med?.unit || 'Pcs').trim() || 'Pcs';
        const isLabOrService =
          cleanId.startsWith('LAB-FEE-') ||
          cleanId.startsWith('JASA-') ||
          cleanId.startsWith('RACIKAN-') ||
          cleanId.startsWith('ERESEP-');

        // Compute guarded HPP for item line (protects against Box-HPP-on-small-unit anomalies)
        const unitHpp = resolveGuardedTransactionItemUnitHpp(it, med, displayUnit);
        const lineHpp = Math.max(0, unitHpp) * qty;
        const unitPrice = Math.max(0, Math.round(Number(it.price) || (qty > 0 ? rawItemSub / qty : 0)));

        pushToAcc(cleanId, rawName, displayUnit, qty, netItemValue, lineHpp, unitPrice, isLabOrService);
      });
    });

    const rows: AggregatedItemRow[] = [];
    accMap.forEach((acc) => {
      const noOfTrans = acc.trxIds.size;
      const totalValue = Math.round(acc.totalValue);
      const totalHpp = Math.round(acc.totalHpp);
      const grossProfit = totalValue - totalHpp;
      const percentage = totalValue > 0 ? (grossProfit / totalValue) * 100 : 0;
      const avgSalesPerTrans = noOfTrans > 0 ? Math.round(totalValue / noOfTrans) : 0;

      const med = acc.med;
      const isBig = isBigUnitMatch(med, acc.unit);
      const ratio = Math.max(1, Number(med?.rasioKonversi) || 1);
      const mult = isBig ? ratio : 1;

      let priceReguler: number | null = null;
      let priceKlinik: number | null = null;
      let priceMitra: number | null = null;

      if (med) {
        if ((Number(med.sellPrice) || 0) > 0) priceReguler = Math.round(Number(med.sellPrice) * mult);
        if ((Number(med.sellPriceKlinik) || 0) > 0) priceKlinik = Math.round(Number(med.sellPriceKlinik) * mult);
        if (isBig) {
          const mitraBig = getMitraBoxPrice(med);
          if (mitraBig > 0) priceMitra = mitraBig;
        } else if ((Number(med.sellPriceMitra) || 0) > 0) {
          priceMitra = getMitraSmallPrice(med);
        }
      } else {
        const regArr = Array.from(acc.channelPrices.reguler);
        const kliArr = Array.from(acc.channelPrices.klinik);
        const mitArr = Array.from(acc.channelPrices.mitra);
        if (regArr.length > 0) priceReguler = regArr[regArr.length - 1];
        if (kliArr.length > 0) priceKlinik = kliArr[kliArr.length - 1];
        if (mitArr.length > 0) priceMitra = mitArr[mitArr.length - 1];
      }

      rows.push({
        key: acc.key,
        itemId: acc.itemId,
        itemName: acc.itemName,
        barcode: acc.barcode,
        category: acc.category,
        unit: acc.unit,
        isMasterMedicine: Boolean(med),
        priceReguler,
        priceKlinik,
        priceMitra,
        observedPrices: Array.from(acc.observedPricesSet).sort((a, b) => a - b),
        totalQty: acc.totalQty,
        totalValue,
        noOfTrans,
        avgSalesPerTrans,
        totalHpp,
        grossProfit,
        percentage
      });
    });

    return rows;
  }, [filteredSalesTransactions, medicineById, medicineByName]);

  // Filter by Nama Obat (itemSearch)
  const searchedRows = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    if (!q) return aggregatedItems;
    return aggregatedItems.filter(
      (r) =>
        r.itemName.toLowerCase().includes(q) ||
        r.itemId.toLowerCase().includes(q) ||
        r.barcode.toLowerCase().includes(q) ||
        r.unit.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q)
    );
  }, [aggregatedItems, itemSearch]);

  // Sort rows
  const sortedRows = useMemo(() => {
    const copy = [...searchedRows];
    copy.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'itemName') {
        cmp = a.itemName.localeCompare(b.itemName, 'id-ID');
      } else if (sortKey === 'unit') {
        cmp = a.unit.localeCompare(b.unit, 'id-ID');
      } else {
        cmp = (a[sortKey] as number) - (b[sortKey] as number);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [searchedRows, sortKey, sortDir]);

  // Reset to page 1 when filters/search/sort change
  useEffect(() => {
    setPage(1);
  }, [branchFilter, staffFilter, doctorFilter, startDate, endDate, itemSearch, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return sortedRows.slice(start, start + pageSize);
  }, [sortedRows, safePage, pageSize]);

  // Grand Totals across filtered rows
  const totals = useMemo(() => {
    let totalQty = 0;
    let totalValue = 0;
    let totalHpp = 0;
    let sumTransAppearances = 0;
    for (const r of sortedRows) {
      totalQty += r.totalQty;
      totalValue += r.totalValue;
      totalHpp += r.totalHpp;
      sumTransAppearances += r.noOfTrans;
    }
    const grossProfit = totalValue - totalHpp;
    const percentage = totalValue > 0 ? (grossProfit / totalValue) * 100 : 0;
    const uniqueTransCount = filteredSalesTransactions.length;
    const avgSalesPerTrans =
      sumTransAppearances > 0 ? Math.round(totalValue / sumTransAppearances) : 0;
    return {
      skuCount: sortedRows.length,
      totalQty,
      totalValue,
      totalHpp,
      grossProfit,
      percentage,
      sumTransAppearances,
      uniqueTransCount,
      avgSalesPerTrans
    };
  }, [sortedRows, filteredSalesTransactions.length]);

  const handleToggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'itemName' || key === 'unit' ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-indigo-600 shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-indigo-600 shrink-0" />
    );
  };

  const handleExportCsv = () => {
    const headers = isSuperAdmin
      ? [
          'No',
          'Kode Item',
          'Item Name',
          'Harga Reguler',
          'Harga Klinik',
          'Harga Mitra',
          'Unit',
          'Total Qty',
          'Total Value',
          'No of Trans',
          'Avg Sales/Trans',
          'Total HPP',
          'Laba Kotor',
          'Percentage (%)'
        ]
      : [
          'No',
          'Kode Item',
          'Item Name',
          'Harga Reguler',
          'Harga Klinik',
          'Harga Mitra',
          'Unit',
          'Total Qty',
          'Total Value',
          'No of Trans',
          'Avg Sales/Trans'
        ];

    const escapeCell = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;

    const lines = sortedRows.map((r, idx) => {
      const base = [
        idx + 1,
        r.itemId,
        r.itemName,
        r.priceReguler ?? 0,
        r.priceKlinik ?? 0,
        r.priceMitra ?? 0,
        r.unit,
        r.totalQty,
        r.totalValue,
        r.noOfTrans,
        r.avgSalesPerTrans
      ];
      if (isSuperAdmin) {
        base.push(r.totalHpp, r.grossProfit, Number(r.percentage.toFixed(2)));
      }
      return base.map(escapeCell).join(',');
    });

    const csvContent = '\uFEFF' + [headers.map(escapeCell).join(','), ...lines].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const rangeTag = startDate || endDate ? `${startDate || 'awal'}_sd_${endDate || 'akhir'}` : 'semua_periode';
    a.download = `Penjualan_Per_Item_${rangeTag}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* KPI Summary Strip */}
      <div className={`grid grid-cols-2 ${isSuperAdmin ? 'lg:grid-cols-5' : 'lg:grid-cols-3'} gap-3`}>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Item Terjual</p>
            <Package className="w-4 h-4 text-indigo-600" />
          </div>
          <p className="text-lg font-black text-slate-900 font-mono tabular-nums mt-1">
            {totals.totalQty.toLocaleString('id-ID')} <span className="text-xs font-bold text-slate-500">Unit</span>
          </p>
          <p className="text-[10px] text-slate-500 mt-0.5">
            {totals.skuCount} variasi produk · {totals.uniqueTransCount} transaksi aktif
          </p>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Value</p>
            <DollarSign className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-lg font-black text-slate-900 font-mono tabular-nums mt-1">
            Rp {totals.totalValue.toLocaleString('id-ID')}
          </p>
          <p className="text-[10px] text-slate-500 mt-0.5">
            Rata-rata Rp {totals.avgSalesPerTrans.toLocaleString('id-ID')} / baris trx
          </p>
        </div>

        {!isSuperAdmin && (
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Jumlah Transaksi</p>
              <Layers className="w-4 h-4 text-sky-600" />
            </div>
            <p className="text-lg font-black text-slate-900 font-mono tabular-nums mt-1">
              {totals.uniqueTransCount.toLocaleString('id-ID')} Trx
            </p>
            <p className="text-[10px] text-slate-500 mt-0.5">Transaksi selesai sesuai filter</p>
          </div>
        )}

        {isSuperAdmin && (
          <>
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total HPP</p>
                <Layers className="w-4 h-4 text-amber-600" />
              </div>
              <p className="text-lg font-black text-amber-700 font-mono tabular-nums mt-1">
                Rp {totals.totalHpp.toLocaleString('id-ID')}
              </p>
              <p className="text-[10px] text-slate-500 mt-0.5">Harga pokok produk terjual</p>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Laba Kotor</p>
                <TrendingUp className={`w-4 h-4 ${totals.grossProfit < 0 ? 'text-rose-600' : 'text-emerald-600'}`} />
              </div>
              <p
                className={`text-lg font-black font-mono tabular-nums mt-1 ${
                  totals.grossProfit < 0 ? 'text-rose-600' : 'text-emerald-700'
                }`}
              >
                {totals.grossProfit < 0 ? '-' : ''}Rp {Math.abs(totals.grossProfit).toLocaleString('id-ID')}
              </p>
              <p className="text-[10px] text-slate-500 mt-0.5">Total Value dikurangi Total HPP</p>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Margin (Percentage)</p>
                <TrendingUp className="w-4 h-4 text-sky-600" />
              </div>
              <p
                className={`text-lg font-black font-mono tabular-nums mt-1 ${
                  totals.percentage < 0
                    ? 'text-rose-600'
                    : totals.percentage < 15
                    ? 'text-amber-600'
                    : 'text-sky-700'
                }`}
              >
                {totals.percentage.toLocaleString('id-ID', {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1
                })}
                %
              </p>
              <p className="text-[10px] text-slate-500 mt-0.5">Persentase laba kotor rata-rata</p>
            </div>
          </>
        )}
      </div>

      {/* Filter Panel: Nama Obat, Range Date, Lokasi, Petugas, Dokter */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          {/* Nama Obat */}
          <div className="lg:col-span-4">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Nama Obat / Item
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Cari nama obat, kode, barcode, atau satuan..."
                value={itemSearch}
                onChange={(e) => setItemSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-xs font-medium bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Lokasi */}
          <div className="lg:col-span-3">
            <label className="flex items-center gap-1 text-[11px] font-bold text-slate-600 mb-1">
              <MapPin className="w-3.5 h-3.5 text-indigo-500" />
              <span>Lokasi / Cabang</span>
            </label>
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold bg-slate-50 text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-none cursor-pointer"
            >
              <option value="ALL">Semua Lokasi</option>
              {branchOptions.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          {/* Petugas */}
          <div className="lg:col-span-2">
            <label className="flex items-center gap-1 text-[11px] font-bold text-slate-600 mb-1">
              <User className="w-3.5 h-3.5 text-emerald-600" />
              <span>Petugas</span>
            </label>
            <select
              value={staffFilter}
              onChange={(e) => setStaffFilter(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold bg-slate-50 text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-none cursor-pointer"
            >
              <option value="ALL">Semua Petugas</option>
              {staffOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          {/* Dokter */}
          <div className="lg:col-span-3">
            <label className="flex items-center gap-1 text-[11px] font-bold text-slate-600 mb-1">
              <Stethoscope className="w-3.5 h-3.5 text-sky-600" />
              <span>Dokter</span>
            </label>
            <select
              value={doctorFilter}
              onChange={(e) => setDoctorFilter(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold bg-slate-50 text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-none cursor-pointer"
            >
              <option value="ALL">Semua Dokter</option>
              {doctorOptions.map((doc) => (
                <option key={doc} value={doc}>
                  {doc}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Row 2: Range Date + Presets + Export/Reset */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200">
              <Calendar className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
              <span className="text-[11px] font-bold text-slate-700 whitespace-nowrap">Range Date:</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setDatePreset('custom');
                }}
                className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-800 focus:ring-1 focus:ring-indigo-500 outline-none"
                aria-label="Tanggal mulai"
              />
              <span className="text-slate-400 text-xs font-bold">s/d</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setDatePreset('custom');
                }}
                className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-800 focus:ring-1 focus:ring-indigo-500 outline-none"
                aria-label="Tanggal akhir"
              />
            </div>

            <div className="inline-flex items-center gap-1">
              {(
                [
                  { id: 'all', label: 'Semua' },
                  { id: 'today', label: 'Hari Ini' },
                  { id: '7days', label: '7 Hari' },
                  { id: 'month', label: 'Bulan Ini' }
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectDatePreset(p.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${
                    datePreset === p.id
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasActiveFilter && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Filter</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={sortedRows.length === 0}
              className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Table: Penjualan Per Item */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 text-slate-600 font-black uppercase text-[10px] tracking-wider border-b border-slate-200">
              <tr>
                <th className="p-3 w-10 text-center">No</th>
                <th className="p-3 min-w-[220px]">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('itemName')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer uppercase"
                  >
                    <span>Item Name</span>
                    {renderSortIcon('itemName')}
                  </button>
                </th>
                <th className="p-3 min-w-[175px]">Sales Price (Bertingkat)</th>
                <th className="p-3 text-center">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('unit')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer uppercase"
                  >
                    <span>Unit</span>
                    {renderSortIcon('unit')}
                  </button>
                </th>
                <th className="p-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('totalQty')}
                    className="inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer uppercase ml-auto"
                  >
                    <span>Total Qty</span>
                    {renderSortIcon('totalQty')}
                  </button>
                </th>
                <th className="p-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('totalValue')}
                    className="inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer uppercase ml-auto"
                  >
                    <span>Total Value</span>
                    {renderSortIcon('totalValue')}
                  </button>
                </th>
                <th className="p-3 text-center">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('noOfTrans')}
                    className="inline-flex items-center justify-center gap-1 hover:text-slate-900 cursor-pointer uppercase mx-auto"
                  >
                    <span>No of Trans</span>
                    {renderSortIcon('noOfTrans')}
                  </button>
                </th>
                <th className="p-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('avgSalesPerTrans')}
                    className="inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer uppercase ml-auto"
                  >
                    <span>Avg Sales/Trans</span>
                    {renderSortIcon('avgSalesPerTrans')}
                  </button>
                </th>
                {isSuperAdmin && (
                  <>
                    <th className="p-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('totalHpp')}
                        className="inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer uppercase ml-auto"
                      >
                        <span>Total HPP</span>
                        {renderSortIcon('totalHpp')}
                      </button>
                    </th>
                    <th className="p-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('grossProfit')}
                        className="inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer uppercase ml-auto"
                      >
                        <span>Laba Kotor</span>
                        {renderSortIcon('grossProfit')}
                      </button>
                    </th>
                    <th className="p-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('percentage')}
                        className="inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer uppercase ml-auto"
                      >
                        <span>Percentage</span>
                        {renderSortIcon('percentage')}
                      </button>
                    </th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paginatedRows.length === 0 ? (
                <tr>
                  <td colSpan={isSuperAdmin ? 11 : 8} className="p-10 text-center text-slate-400">
                    <Package className="w-8 h-8 mx-auto mb-2 opacity-40 text-slate-400" />
                    <p className="font-bold text-slate-600">Tidak ada data penjualan per item yang sesuai filter.</p>
                    <p className="text-[11px] mt-0.5">
                      Coba ubah filter lokasi, petugas, dokter, rentang tanggal, atau kata kunci nama obat.
                    </p>
                  </td>
                </tr>
              ) : (
                paginatedRows.map((row, idx) => {
                  const rowNum = (safePage - 1) * pageSize + idx + 1;
                  const hasTierPrices =
                    row.priceReguler !== null || row.priceKlinik !== null || row.priceMitra !== null;

                  return (
                    <tr key={row.key} className="hover:bg-slate-50/80 transition-colors align-top">
                      <td className="p-3 text-center font-mono text-slate-400 font-semibold">
                        {rowNum}
                      </td>
                      <td className="p-3">
                        <div className="font-bold text-slate-900 leading-snug">{row.itemName}</div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10px] text-slate-500 font-mono">
                          <span>{row.itemId}</span>
                          {row.category && (
                            <span className="font-sans px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 font-semibold">
                              {row.category}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-3">
                        {hasTierPrices ? (
                          <div className="space-y-0.5 font-mono tabular-nums text-[11px]">
                            {row.priceReguler !== null && (
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-sans text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded">
                                  Reguler
                                </span>
                                <span className="font-bold text-slate-800">
                                  Rp {row.priceReguler.toLocaleString('id-ID')}
                                </span>
                              </div>
                            )}
                            {row.priceKlinik !== null && (
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-sans text-[10px] font-bold text-rose-700 bg-rose-50 px-1.5 py-0.2 rounded">
                                  Klinik
                                </span>
                                <span className="font-bold text-slate-800">
                                  Rp {row.priceKlinik.toLocaleString('id-ID')}
                                </span>
                              </div>
                            )}
                            {row.priceMitra !== null && (
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-sans text-[10px] font-bold text-blue-700 bg-blue-50 px-1.5 py-0.2 rounded">
                                  Mitra
                                </span>
                                <span className="font-bold text-slate-800">
                                  Rp {row.priceMitra.toLocaleString('id-ID')}
                                </span>
                              </div>
                            )}
                          </div>
                        ) : row.observedPrices.length > 0 ? (
                          <div className="space-y-0.5 font-mono tabular-nums text-[11px] font-bold text-slate-800">
                            {row.observedPrices.map((p) => (
                              <div key={p}>Rp {p.toLocaleString('id-ID')}</div>
                            ))}
                          </div>
                        ) : (
                          <span className="text-slate-400 font-mono">-</span>
                        )}
                      </td>
                      <td className="p-3 text-center">
                        <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold text-[11px] uppercase">
                          {row.unit}
                        </span>
                      </td>
                      <td className="p-3 text-right font-mono tabular-nums font-black text-slate-900">
                        {row.totalQty.toLocaleString('id-ID')}
                      </td>
                      <td className="p-3 text-right font-mono tabular-nums font-black text-slate-900 whitespace-nowrap">
                        Rp {row.totalValue.toLocaleString('id-ID')}
                      </td>
                      <td className="p-3 text-center font-mono tabular-nums font-bold text-indigo-700">
                        {row.noOfTrans.toLocaleString('id-ID')}
                      </td>
                      <td className="p-3 text-right font-mono tabular-nums font-semibold text-slate-700 whitespace-nowrap">
                        Rp {row.avgSalesPerTrans.toLocaleString('id-ID')}
                      </td>
                      {isSuperAdmin && (
                        <>
                          <td className="p-3 text-right font-mono tabular-nums font-semibold text-amber-800 whitespace-nowrap">
                            Rp {row.totalHpp.toLocaleString('id-ID')}
                          </td>
                          <td
                            className={`p-3 text-right font-mono tabular-nums font-black whitespace-nowrap ${
                              row.grossProfit < 0 ? 'text-rose-600' : 'text-emerald-700'
                            }`}
                          >
                            {row.grossProfit < 0 ? '-' : ''}Rp {Math.abs(row.grossProfit).toLocaleString('id-ID')}
                          </td>
                          <td className="p-3 text-right font-mono tabular-nums font-bold whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-black ${
                                row.percentage < 0
                                  ? 'bg-rose-100 text-rose-700'
                                  : row.percentage < 15
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {row.percentage.toLocaleString('id-ID', {
                                minimumFractionDigits: 1,
                                maximumFractionDigits: 1
                              })}
                              %
                            </span>
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>

            {sortedRows.length > 0 && (
              <tfoot className="bg-slate-900 text-white font-mono tabular-nums text-xs border-t-2 border-slate-700">
                <tr>
                  <td colSpan={4} className="p-3 font-sans font-extrabold uppercase tracking-wide text-[11px]">
                    Total Keseluruhan ({totals.skuCount} Item)
                  </td>
                  <td className="p-3 text-right font-black">
                    {totals.totalQty.toLocaleString('id-ID')}
                  </td>
                  <td className="p-3 text-right font-black whitespace-nowrap">
                    Rp {totals.totalValue.toLocaleString('id-ID')}
                  </td>
                  <td className="p-3 text-center font-bold text-indigo-300">
                    {totals.uniqueTransCount.toLocaleString('id-ID')} trx
                  </td>
                  <td className="p-3 text-right font-bold text-slate-200 whitespace-nowrap">
                    Rp {totals.avgSalesPerTrans.toLocaleString('id-ID')}
                  </td>
                  {isSuperAdmin && (
                    <>
                      <td className="p-3 text-right font-bold text-amber-300 whitespace-nowrap">
                        Rp {totals.totalHpp.toLocaleString('id-ID')}
                      </td>
                      <td
                        className={`p-3 text-right font-black whitespace-nowrap ${
                          totals.grossProfit < 0 ? 'text-rose-400' : 'text-emerald-400'
                        }`}
                      >
                        {totals.grossProfit < 0 ? '-' : ''}Rp {Math.abs(totals.grossProfit).toLocaleString('id-ID')}
                      </td>
                      <td className="p-3 text-right font-black whitespace-nowrap">
                        <span
                          className={
                            totals.percentage < 0 ? 'text-rose-400' : 'text-sky-300'
                          }
                        >
                          {totals.percentage.toLocaleString('id-ID', {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 1
                          })}
                          %
                        </span>
                      </td>
                    </>
                  )}
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        <PaginationControls
          currentPage={safePage}
          totalPages={totalPages}
          totalCount={sortedRows.length}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(sz) => {
            setPageSize(sz);
            setPage(1);
          }}
          itemLabel="item produk"
        />
      </div>
    </div>
  );
};
