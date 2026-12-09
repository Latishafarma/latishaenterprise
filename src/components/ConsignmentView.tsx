import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Handshake,
  PackagePlus,
  Scale,
  Wallet,
  RotateCcw,
  Package,
  Search,
  Plus,
  Trash2,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertCircle,
  Printer,
  Download,
  RefreshCw,
  Copy,
  Check,
  Database,
  Edit2,
  X,
  ArrowUpRight,
  Calendar,
  Building2,
  Layers,
  Info
} from 'lucide-react';
import {
  ConsignmentReceipt,
  ConsignmentReceiptItem,
  ConsignmentReturnItem,
  ConsignmentReturnRecord,
  ConsignmentSaleLedgerEntry,
  ConsignmentSettlementRecord,
  ConsignorPartyType,
  Medicine,
  MedicineOwnershipType,
  Mitra,
  Staff,
  StockMutation,
  Supplier,
  isConsignmentMedicine
} from '../types';
import { getNormalizedBatches } from '../utils/batchHelper';
import { useFacilityProfiles } from '../utils/facilityProfileHelper';
import {
  buildRegisteredPaymentMethodOptions,
  getReceivablePaymentMethods
} from '../utils/paymentMethodHelper';
import {
  CONSIGNMENT_SUPABASE_SQL,
  computeConsignmentReconciliation,
  resolveConsignmentSetorPerUnit
} from '../utils/consignmentService';
import { MasterMedicineFormModal } from './MasterMedicineFormModal';
import { ConsignorSearchInput } from './ConsignorSearchInput';
import { printWithDocumentTitle } from '../utils/printHelper';

export interface ConsignmentSettlementPayload {
  consignorId: string;
  consignorName: string;
  ledgerEntryIds: string[];
  amount: number;
  paymentDate: string;
  paymentMethod: string;
  referenceNo?: string;
  notes?: string;
  petugas: string;
}

interface ConsignmentViewProps {
  medicines: Medicine[];
  suppliers: Supplier[];
  mitraList: Mitra[];
  staffList: Staff[];
  stockMutations: StockMutation[];
  receipts: ConsignmentReceipt[];
  salesLedger: ConsignmentSaleLedgerEntry[];
  settlements: ConsignmentSettlementRecord[];
  returns: ConsignmentReturnRecord[];
  activeRole: string;
  activeStaffName?: string;
  branchId: string;
  isDemoSandbox?: boolean;
  needsTableSetup?: boolean;
  onSaveReceipt: (receipt: ConsignmentReceipt) => Promise<void> | void;
  onSettleConsignment: (payload: ConsignmentSettlementPayload) => Promise<void> | void;
  onProcessReturn: (record: ConsignmentReturnRecord) => Promise<void> | void;
  onUpdateMedicineOwnership: (
    medicineId: string,
    payload: {
      ownershipType: MedicineOwnershipType;
      consignorId?: string;
      consignorName?: string;
      consignorType?: ConsignorPartyType;
      consignmentCostPerUnit?: number;
      consignmentCommissionPercent?: number;
      hpp?: number;
      sellPrice?: number;
      sellPriceKlinik?: number;
      sellPriceMitra?: number;
    }
  ) => Promise<void> | void;
  onAddMedicine: (med: Medicine, options?: { recordInitialStock?: boolean }) => Promise<any> | void;
  onSyncSupabase: () => Promise<{ success: boolean; message: string; needsTableSetup?: boolean }>;
  onNavigateToDebt?: () => void;
}

type ConsignmentSubTab = 'penerimaan' | 'rekonsiliasi' | 'pelunasan' | 'retur' | 'produk';

const formatRp = (val: number) =>
  `Rp ${Math.round(Number(val) || 0).toLocaleString('id-ID')}`;

const getTodayIso = () => {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const generateDocCode = (prefix: string) => {
  const now = new Date();
  const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const seq = String(Date.now()).slice(-4);
  return `${prefix}-${ymd}-${seq}`;
};

interface DraftReceiptRow {
  rowId: string;
  medicineId: string;
  name: string;
  satuanBesar: string;
  satuanKecil: string;
  rasioKonversi: number;
  unitMode: 'BESAR' | 'KECIL';
  qtyInput: number;
  batchNo: string;
  expDate: string;
  setorPricePerInputUnit: number;
  sellPriceRef: number;
  rack: string;
}

interface DraftReturnRow {
  rowId: string;
  medicineId: string;
  name: string;
  unit: string;
  batchId: string;
  batchNo: string;
  expDate: string;
  availableBatchStock: number;
  qtyKecil: number;
  setorUnit: number;
  reason: string;
}

export const ConsignmentView: React.FC<ConsignmentViewProps> = ({
  medicines,
  suppliers,
  mitraList,
  staffList,
  stockMutations,
  receipts,
  salesLedger,
  settlements,
  returns,
  activeRole,
  activeStaffName = 'Apoteker',
  branchId,
  isDemoSandbox = false,
  needsTableSetup = false,
  onSaveReceipt,
  onSettleConsignment,
  onProcessReturn,
  onUpdateMedicineOwnership,
  onAddMedicine,
  onSyncSupabase,
  onNavigateToDebt
}) => {
  const [activeSubTab, setActiveSubTab] = useState<ConsignmentSubTab>('penerimaan');
  const [banner, setBanner] = useState<{
    type: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);

  const showBanner = (type: 'success' | 'warning' | 'error', message: string) => {
    setBanner({ type, message });
    setTimeout(() => {
      setBanner((prev) => (prev?.message === message ? null : prev));
    }, 6000);
  };

  const extraConsignorNames = useMemo(() => {
    const names: string[] = [];
    medicines.forEach((m) => {
      if (m.consignorName) names.push(m.consignorName);
      if (m.supplier) names.push(m.supplier);
    });
    receipts.forEach((r) => {
      if (r.consignorName) names.push(r.consignorName);
    });
    return names;
  }, [medicines, receipts]);

  const activeStaffOptions = useMemo(() => {
    const names = (staffList || [])
      .filter((s) => s.status === 'Aktif' || !s.status)
      .map((s) => s.name)
      .filter(Boolean);
    if (activeStaffName && !names.includes(activeStaffName)) {
      names.unshift(activeStaffName);
    }
    return names.length > 0 ? names : ['Apoteker Penanggung Jawab'];
  }, [staffList, activeStaffName]);

  // Reconciliation engine (re-used across KPIs & Tab 2)
  const reconciliation = useMemo(
    () =>
      computeConsignmentReconciliation({
        medicines,
        receipts,
        salesLedger,
        returns,
        stockMutations
      }),
    [medicines, receipts, salesLedger, returns, stockMutations]
  );

  const consignmentMedicines = useMemo(
    () => medicines.filter((m) => isConsignmentMedicine(m)),
    [medicines]
  );

  // ============================================================================
  // TAB 1: PENERIMAAN BARANG TITIPAN STATE
  // ============================================================================
  const [receiptNotaNo, setReceiptNotaNo] = useState(() => generateDocCode('KSN-IN'));
  const [receiptDate, setReceiptDate] = useState(() => getTodayIso());
  const [receiptConsignor, setReceiptConsignor] = useState<{
    consignorId: string;
    consignorName: string;
    consignorType: ConsignorPartyType;
  }>({
    consignorId: '',
    consignorName: '',
    consignorType: 'SUPPLIER'
  });
  const [receiptReturnDeadline, setReceiptReturnDeadline] = useState('');
  const [receiptReturnTerms, setReceiptReturnTerms] = useState(
    'Barang tidak laku / mendekati ED minimal H-30 dapat diretur ke penitip.'
  );
  const [receiptNotes, setReceiptNotes] = useState('');
  const [receiptPetugas, setReceiptPetugas] = useState(activeStaffName || 'Apoteker');
  const [receiptRows, setReceiptRows] = useState<DraftReceiptRow[]>([]);

  const [medSearchQuery, setMedSearchQuery] = useState('');
  const [isMedDropdownOpen, setIsMedDropdownOpen] = useState(false);
  const medSearchBoxRef = useRef<HTMLDivElement>(null);

  const [isNewMedModalOpen, setIsNewMedModalOpen] = useState(false);
  const [expandedReceiptId, setExpandedReceiptId] = useState<string | null>(null);
  const [receiptHistorySearch, setReceiptHistorySearch] = useState('');
  const [isSubmittingReceipt, setIsSubmittingReceipt] = useState(false);

  useEffect(() => {
    if (!isMedDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (medSearchBoxRef.current && !medSearchBoxRef.current.contains(e.target as Node)) {
        setIsMedDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isMedDropdownOpen]);

  const resolvedReceiptConsignor = useMemo(() => {
    const clean = receiptConsignor.consignorName.trim();
    if (!clean) {
      return { id: '', name: '', type: 'SUPPLIER' as ConsignorPartyType };
    }
    if (receiptConsignor.consignorId) {
      return {
        id: receiptConsignor.consignorId,
        name: clean,
        type: receiptConsignor.consignorType
      };
    }
    return {
      id: `MANUAL-${clean.toUpperCase().replace(/[^A-Z0-9]+/g, '-').slice(0, 24)}`,
      name: clean,
      type: receiptConsignor.consignorType || ('LAINNYA' as ConsignorPartyType)
    };
  }, [receiptConsignor]);

  const filteredMedPicker = useMemo(() => {
    const q = medSearchQuery.trim().toLowerCase();
    const sorted = [...medicines].sort((a, b) => {
      const aCons = isConsignmentMedicine(a) ? 0 : 1;
      const bCons = isConsignmentMedicine(b) ? 0 : 1;
      if (aCons !== bCons) return aCons - bCons;
      return a.name.localeCompare(b.name);
    });
    if (!q) return sorted.slice(0, 35);
    return sorted
      .filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          (m.barcode || '').toLowerCase().includes(q) ||
          (m.consignorName || '').toLowerCase().includes(q) ||
          (m.id || '').toLowerCase().includes(q)
      )
      .slice(0, 35);
  }, [medicines, medSearchQuery]);

  const addMedicineToReceiptRows = (med: Medicine) => {
    const ratio = Math.max(1, Number(med.rasioKonversi) || 1);
    const defaultSetorKecil = resolveConsignmentSetorPerUnit(med);
    const hasBesar = Boolean(med.satuanBesar && ratio > 1);
    const unitMode: 'BESAR' | 'KECIL' = hasBesar ? 'BESAR' : 'KECIL';
    const setorPerInput = unitMode === 'BESAR' ? defaultSetorKecil * ratio : defaultSetorKecil;

    setReceiptRows((prev) => [
      ...prev,
      {
        rowId: `CR-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        medicineId: med.id,
        name: med.name,
        satuanBesar: med.satuanBesar || med.satuanKecil || med.unit || 'Box',
        satuanKecil: med.satuanKecil || med.unit || 'Pcs',
        rasioKonversi: ratio,
        unitMode,
        qtyInput: 1,
        batchNo: '',
        expDate: '',
        setorPricePerInputUnit: setorPerInput,
        sellPriceRef: Number(med.sellPrice) || 0,
        rack: med.rack || ''
      }
    ]);
    setMedSearchQuery('');
    setIsMedDropdownOpen(false);
  };

  const updateReceiptRow = (rowId: string, patch: Partial<DraftReceiptRow>) => {
    setReceiptRows((prev) =>
      prev.map((row) => {
        if (row.rowId !== rowId) return row;
        const next = { ...row, ...patch };
        // Adjust setorPricePerInputUnit smoothly when toggling BESAR <-> KECIL
        if (patch.unitMode && patch.unitMode !== row.unitMode && row.rasioKonversi > 1) {
          if (patch.unitMode === 'BESAR') {
            next.setorPricePerInputUnit = Math.round(row.setorPricePerInputUnit * row.rasioKonversi);
          } else {
            next.setorPricePerInputUnit = Math.round(row.setorPricePerInputUnit / row.rasioKonversi);
          }
        }
        return next;
      })
    );
  };

  const removeReceiptRow = (rowId: string) => {
    setReceiptRows((prev) => prev.filter((r) => r.rowId !== rowId));
  };

  const draftReceiptTotals = useMemo(() => {
    let totalQtyKecil = 0;
    let totalSetor = 0;
    let totalEstRetail = 0;
    receiptRows.forEach((row) => {
      const mult = row.unitMode === 'BESAR' ? Math.max(1, row.rasioKonversi) : 1;
      const qtyKecil = Math.max(0, Number(row.qtyInput) || 0) * mult;
      const setorKecil =
        mult > 1
          ? Math.round((Number(row.setorPricePerInputUnit) || 0) / mult)
          : Math.round(Number(row.setorPricePerInputUnit) || 0);
      totalQtyKecil += qtyKecil;
      totalSetor += Math.round(qtyKecil * setorKecil);
      totalEstRetail += Math.round(qtyKecil * (Number(row.sellPriceRef) || 0));
    });
    return {
      totalQtyKecil,
      totalSetor,
      totalEstRetail,
      estCommission: totalEstRetail - totalSetor
    };
  }, [receiptRows]);

  const handleSubmitReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingReceipt) return;
    if (!resolvedReceiptConsignor.name) {
      showBanner('error', 'Pilih penitip (Supplier / Mitra) atau isi nama penitip terlebih dahulu.');
      return;
    }
    if (receiptRows.length === 0) {
      showBanner('error', 'Tambahkan minimal 1 produk konsinyasi yang dititipkan.');
      return;
    }

    for (const row of receiptRows) {
      if ((Number(row.qtyInput) || 0) <= 0) {
        showBanner('error', `Jumlah titipan untuk "${row.name}" harus lebih dari 0.`);
        return;
      }
      if (!row.batchNo.trim()) {
        showBanner('error', `No. Batch untuk "${row.name}" wajib diisi demi pelacakan FEFO.`);
        return;
      }
      if (!row.expDate.trim()) {
        showBanner('error', `Expired Date untuk "${row.name}" wajib diisi demi urutan FEFO.`);
        return;
      }
    }

    const items: ConsignmentReceiptItem[] = receiptRows.map((row) => {
      const mult = row.unitMode === 'BESAR' ? Math.max(1, row.rasioKonversi) : 1;
      const qtyInput = Math.max(1, Number(row.qtyInput) || 1);
      const qtyKecil = qtyInput * mult;
      const setorPerInput = Math.max(0, Math.round(Number(row.setorPricePerInputUnit) || 0));
      const setorPerKecil = mult > 1 ? Math.round(setorPerInput / mult) : setorPerInput;
      const sellRef = Number(row.sellPriceRef) || 0;
      const commissionPercent =
        sellRef > 0 ? Math.round(((sellRef - setorPerKecil) / sellRef) * 1000) / 10 : 0;

      return {
        medicineId: row.medicineId,
        name: row.name,
        qtyInput,
        unitInput: row.unitMode === 'BESAR' ? row.satuanBesar : row.satuanKecil,
        unitMode: row.unitMode,
        rasioKonversi: row.rasioKonversi,
        qtyKecil,
        batchNo: row.batchNo.trim(),
        expDate: row.expDate.trim(),
        setorPricePerInputUnit: setorPerInput,
        setorPricePerKecil: setorPerKecil,
        commissionPercent,
        sellPriceRef: sellRef,
        subtotalSetor: Math.round(qtyKecil * setorPerKecil),
        rack: row.rack
      };
    });

    const newReceipt: ConsignmentReceipt = {
      id: `KSNR-${Date.now()}`,
      notaNo: receiptNotaNo.trim() || generateDocCode('KSN-IN'),
      date: receiptDate || getTodayIso(),
      consignorId: resolvedReceiptConsignor.id,
      consignorName: resolvedReceiptConsignor.name,
      consignorType: resolvedReceiptConsignor.type,
      returnTerms: receiptReturnTerms.trim(),
      returnDeadline: receiptReturnDeadline.trim(),
      notes: receiptNotes.trim(),
      petugas: receiptPetugas.trim() || activeStaffName || 'Apoteker',
      branchId: branchId || 'cabang-pusat',
      items,
      totalQtyKecil: items.reduce((s, it) => s + it.qtyKecil, 0),
      totalSetorValue: items.reduce((s, it) => s + it.subtotalSetor, 0),
      status: 'AKTIF',
      createdAt: new Date().toISOString()
    };

    setIsSubmittingReceipt(true);
    try {
      await Promise.resolve(onSaveReceipt(newReceipt));
      setReceiptRows([]);
      setReceiptNotaNo(generateDocCode('KSN-IN'));
      setReceiptNotes('');
      setReceiptReturnDeadline('');
      showBanner(
        'success',
        `Nota titipan ${newReceipt.notaNo} dari ${newReceipt.consignorName} (${newReceipt.totalQtyKecil} unit) masuk ke stok FEFO & Kartu Stok (MASUK_KONSINYASI) tanpa menambah hutang PBF reguler.`
      );
    } catch (err: any) {
      showBanner('error', err?.message || 'Gagal menyimpan nota penerimaan konsinyasi.');
    } finally {
      setIsSubmittingReceipt(false);
    }
  };

  const filteredReceiptHistory = useMemo(() => {
    const q = receiptHistorySearch.trim().toLowerCase();
    if (!q) return receipts;
    return receipts.filter(
      (r) =>
        r.notaNo.toLowerCase().includes(q) ||
        r.consignorName.toLowerCase().includes(q) ||
        (r.petugas || '').toLowerCase().includes(q) ||
        (r.items || []).some((it) => it.name.toLowerCase().includes(q))
    );
  }, [receipts, receiptHistorySearch]);

  // ============================================================================
  // TAB 2: REKONSILIASI STATE
  // ============================================================================
  const [reconcilFilterParty, setReconcilFilterParty] = useState('ALL');
  const [reconcilSearch, setReconcilSearch] = useState('');
  const [expandedPartyKey, setExpandedPartyKey] = useState<string | null>(null);

  const filteredReconcilParties = useMemo(() => {
    const q = reconcilSearch.trim().toLowerCase();
    return reconciliation.byParty.filter((p) => {
      if (reconcilFilterParty !== 'ALL' && p.consignorName !== reconcilFilterParty) return false;
      if (!q) return true;
      return (
        p.consignorName.toLowerCase().includes(q) ||
        p.items.some((it) => it.medicineName.toLowerCase().includes(q))
      );
    });
  }, [reconciliation.byParty, reconcilFilterParty, reconcilSearch]);

  const handleExportReconciliationCsv = () => {
    const headers = [
      'Penitip',
      'Produk',
      'Satuan',
      'Stok Awal',
      'Masuk',
      'Terjual',
      'Retur',
      'Sisa Stok',
      'Harga Setor/Unit',
      'Nilai Sisa Titipan',
      'Omzet Terjual',
      'Kewajiban Setor',
      'Komisi Apotek',
      'Sudah Dibayar',
      'Sisa Kewajiban'
    ];
    const rows = filteredReconcilParties.flatMap((p) =>
      p.items.map((it) => [
        `"${p.consignorName.replace(/"/g, '""')}"`,
        `"${it.medicineName.replace(/"/g, '""')}"`,
        `"${it.unit}"`,
        it.stokAwal,
        it.qtyMasuk,
        it.qtyTerjual,
        it.qtyRetur,
        it.sisaStokAktual,
        it.setorUnit,
        it.nilaiSisaSetor,
        it.omzetTerjual,
        it.kewajibanSetor,
        it.komisiApotek,
        it.sudahDibayar,
        it.sisaKewajiban
      ])
    );
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Rekonsiliasi-Konsinyasi-${getTodayIso()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // ============================================================================
  // TAB 3: KEWAJIBAN & PELUNASAN PENITIP STATE
  // ============================================================================
  const [ledgerFilterParty, setLedgerFilterParty] = useState('ALL');
  const [ledgerFilterStatus, setLedgerFilterStatus] = useState<'UNPAID' | 'ALL' | 'LUNAS'>('UNPAID');
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [selectedLedgerIds, setSelectedLedgerIds] = useState<string[]>([]);
  const { pharmacyProfile } = useFacilityProfiles();
  const settlementPaymentOptions = useMemo(
    () => buildRegisteredPaymentMethodOptions(getReceivablePaymentMethods(pharmacyProfile)),
    [pharmacyProfile]
  );

  const [isSettleModalOpen, setIsSettleModalOpen] = useState(false);
  const [settleAmount, setSettleAmount] = useState(0);
  const [settleDate, setSettleDate] = useState(() => getTodayIso());
  const [settleMethod, setSettleMethod] = useState<string>(
    () => buildRegisteredPaymentMethodOptions(getReceivablePaymentMethods(pharmacyProfile))[0]?.value || ''
  );
  const [settleRefNo, setSettleRefNo] = useState('');
  const [settleNotes, setSettleNotes] = useState('');
  const [isSubmittingSettle, setIsSubmittingSettle] = useState(false);

  useEffect(() => {
    if (settlementPaymentOptions.length === 0) {
      if (settleMethod) setSettleMethod('');
      return;
    }
    if (!settlementPaymentOptions.some((o) => o.value === settleMethod)) {
      setSettleMethod(settlementPaymentOptions[0].value);
    }
  }, [settlementPaymentOptions, settleMethod]);

  const uniqueLedgerParties = useMemo(() => {
    const set = new Set<string>();
    salesLedger.forEach((l) => {
      if (l.consignorName) set.add(l.consignorName);
    });
    return Array.from(set).sort();
  }, [salesLedger]);

  const filteredLedgerEntries = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    return salesLedger.filter((l) => {
      if (l.transactionStatus === 'DIBATALKAN') return false;
      if (ledgerFilterParty !== 'ALL' && l.consignorName !== ledgerFilterParty) return false;
      if (ledgerFilterStatus === 'UNPAID' && l.paymentStatus === 'Lunas') return false;
      if (ledgerFilterStatus === 'LUNAS' && l.paymentStatus !== 'Lunas') return false;
      if (!q) return true;
      return (
        l.medicineName.toLowerCase().includes(q) ||
        l.consignorName.toLowerCase().includes(q) ||
        l.transactionId.toLowerCase().includes(q) ||
        (l.customerName || '').toLowerCase().includes(q)
      );
    });
  }, [salesLedger, ledgerFilterParty, ledgerFilterStatus, ledgerSearch]);

  const selectedLedgerEntries = useMemo(
    () =>
      salesLedger.filter(
        (l) =>
          selectedLedgerIds.includes(l.id) &&
          l.transactionStatus !== 'DIBATALKAN' &&
          l.remainingAmount > 0
      ),
    [salesLedger, selectedLedgerIds]
  );

  const selectedLedgerRemainingSum = useMemo(
    () => selectedLedgerEntries.reduce((sum, l) => sum + Math.max(0, Number(l.remainingAmount) || 0), 0),
    [selectedLedgerEntries]
  );

  const toggleLedgerSelection = (entry: ConsignmentSaleLedgerEntry) => {
    if (entry.remainingAmount <= 0 || entry.transactionStatus === 'DIBATALKAN') return;
    setSelectedLedgerIds((prev) => {
      if (prev.includes(entry.id)) {
        return prev.filter((id) => id !== entry.id);
      }
      // Enforce same consignor per settlement voucher for clean accounting
      if (prev.length > 0) {
        const firstEntry = salesLedger.find((l) => l.id === prev[0]);
        if (firstEntry && firstEntry.consignorName !== entry.consignorName) {
          showBanner(
            'warning',
            `Pilih item dari penitip yang sama (${firstEntry.consignorName}) dalam 1 bukti pelunasan, atau kosongkan pilihan terlebih dahulu.`
          );
          return prev;
        }
      }
      return [...prev, entry.id];
    });
  };

  const openSettlementModalForSelected = () => {
    if (selectedLedgerEntries.length === 0) {
      showBanner('warning', 'Centang minimal 1 item penjualan konsinyasi yang belum lunas.');
      return;
    }
    setSettleAmount(selectedLedgerRemainingSum);
    setSettleDate(getTodayIso());
    setSettleMethod(settlementPaymentOptions[0]?.value || '');
    setSettleRefNo('');
    setSettleNotes('');
    setIsSettleModalOpen(true);
  };

  const handleConfirmSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingSettle || selectedLedgerEntries.length === 0) return;
    if (!settleMethod || !settlementPaymentOptions.some((o) => o.value === settleMethod)) {
      showBanner(
        'error',
        'Belum ada metode pembayaran aktif yang dipilih. Silakan daftarkan di menu Setup & Pengaturan -> Metode Pembayaran.'
      );
      return;
    }
    const payVal = Math.max(0, Math.round(Number(settleAmount) || 0));
    if (payVal <= 0) {
      showBanner('error', 'Nominal pelunasan harus lebih dari Rp 0.');
      return;
    }
    const primaryParty = selectedLedgerEntries[0];
    setIsSubmittingSettle(true);
    try {
      await Promise.resolve(
        onSettleConsignment({
          consignorId: primaryParty.consignorId,
          consignorName: primaryParty.consignorName,
          ledgerEntryIds: selectedLedgerEntries.map((l) => l.id),
          amount: Math.min(payVal, selectedLedgerRemainingSum),
          paymentDate: settleDate || getTodayIso(),
          paymentMethod: settleMethod,
          referenceNo: settleRefNo.trim(),
          notes: settleNotes.trim(),
          petugas: activeStaffName || 'Apoteker'
        })
      );
      setIsSettleModalOpen(false);
      setSelectedLedgerIds([]);
      showBanner(
        'success',
        `Pelunasan konsinyasi ke ${primaryParty.consignorName} sebesar ${formatRp(
          Math.min(payVal, selectedLedgerRemainingSum)
        )} berhasil dicatat & otomatis masuk Buku Kas (Pelunasan Konsinyasi).`
      );
    } catch (err: any) {
      showBanner('error', err?.message || 'Gagal mencatat pelunasan konsinyasi.');
    } finally {
      setIsSubmittingSettle(false);
    }
  };

  // ============================================================================
  // TAB 4: RETUR KONSINYASI STATE
  // ============================================================================
  const [returnNo, setReturnNo] = useState(() => generateDocCode('KSN-RET'));
  const [returnDate, setReturnDate] = useState(() => getTodayIso());
  const [returnConsignorName, setReturnConsignorName] = useState('');
  const [returnGlobalReason, setReturnGlobalReason] = useState('Mendekati Expired Date (ED)');
  const [returnRows, setReturnRows] = useState<DraftReturnRow[]>([]);
  const [selectedReturnMedId, setSelectedReturnMedId] = useState('');
  const [returnMedSearchQuery, setReturnMedSearchQuery] = useState('');
  const [isReturnMedDropdownOpen, setIsReturnMedDropdownOpen] = useState(false);
  const [returnMedActiveIdx, setReturnMedActiveIdx] = useState(0);
  const returnMedSearchBoxRef = useRef<HTMLDivElement>(null);
  const [isSubmittingReturn, setIsSubmittingReturn] = useState(false);
  const [expandedReturnId, setExpandedReturnId] = useState<string | null>(null);

  useEffect(() => {
    if (!isReturnMedDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        returnMedSearchBoxRef.current &&
        !returnMedSearchBoxRef.current.contains(e.target as Node)
      ) {
        setIsReturnMedDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isReturnMedDropdownOpen]);

  const consignmentPartiesWithStock = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    consignmentMedicines.forEach((m) => {
      const name = (m.consignorName || m.supplier || 'Penitip Belum Ditentukan').trim();
      if (!map.has(name)) {
        map.set(name, { id: m.consignorId || '', name });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [consignmentMedicines]);

  const returnCandidateMedicines = useMemo(() => {
    return consignmentMedicines.filter((m) => {
      if ((Number(m.stock) || 0) <= 0) return false;
      if (!returnConsignorName) return true;
      const party = (m.consignorName || m.supplier || 'Penitip Belum Ditentukan').trim();
      return party === returnConsignorName;
    });
  }, [consignmentMedicines, returnConsignorName]);

  const filteredReturnCandidateMedicines = useMemo(() => {
    const selectedMed = selectedReturnMedId
      ? returnCandidateMedicines.find((m) => m.id === selectedReturnMedId)
      : undefined;
    const q = returnMedSearchQuery.trim().toLowerCase();
    // If input matches currently selected item name exactly, show all candidates so user can switch easily
    if (!q || (selectedMed && selectedMed.name.toLowerCase() === q)) {
      return returnCandidateMedicines;
    }
    return returnCandidateMedicines.filter((m) => {
      const nameMatch = (m.name || '').toLowerCase().includes(q);
      const barcodeMatch = (m.barcode || '').toLowerCase().includes(q);
      const idMatch = (m.id || '').toLowerCase().includes(q);
      const partyMatch = (m.consignorName || m.supplier || '').toLowerCase().includes(q);
      const rackMatch = (m.rack || '').toLowerCase().includes(q);
      const batchMatch =
        (m.batchNo || '').toLowerCase().includes(q) ||
        getNormalizedBatches(m, false).some((b) => (b.batchNo || '').toLowerCase().includes(q));
      return nameMatch || barcodeMatch || idMatch || partyMatch || rackMatch || batchMatch;
    });
  }, [returnCandidateMedicines, returnMedSearchQuery, selectedReturnMedId]);

  useEffect(() => {
    if (selectedReturnMedId && !returnCandidateMedicines.some((m) => m.id === selectedReturnMedId)) {
      setSelectedReturnMedId('');
      setReturnMedSearchQuery('');
    }
  }, [returnCandidateMedicines, selectedReturnMedId]);

  useEffect(() => {
    setReturnMedActiveIdx(0);
  }, [returnMedSearchQuery, returnConsignorName]);

  const handleSelectReturnCandidate = (med: Medicine) => {
    setSelectedReturnMedId(med.id);
    setReturnMedSearchQuery(med.name);
    setIsReturnMedDropdownOpen(false);
  };

  const handleAddReturnMedicine = (overrideMedId?: string) => {
    const targetId = overrideMedId || selectedReturnMedId;
    const med = consignmentMedicines.find((m) => m.id === targetId);
    if (!med) return;
    const batches = getNormalizedBatches(med, false).filter((b) => b.stock > 0);
    const firstBatch = batches[0] || {
      id: `${med.id}-B1`,
      batchNo: med.batchNo || '-',
      expDate: med.expDate || '',
      stock: Math.max(0, Number(med.stock) || 0)
    };
    const setorUnit = resolveConsignmentSetorPerUnit(med);
    if (!returnConsignorName) {
      setReturnConsignorName((med.consignorName || med.supplier || 'Penitip Belum Ditentukan').trim());
    }
    setReturnRows((prev) => [
      ...prev,
      {
        rowId: `RET-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        medicineId: med.id,
        name: med.name,
        unit: med.satuanKecil || med.unit || 'Unit',
        batchId: firstBatch.id || '',
        batchNo: firstBatch.batchNo || '-',
        expDate: firstBatch.expDate || '',
        availableBatchStock: firstBatch.stock,
        qtyKecil: Math.min(1, firstBatch.stock),
        setorUnit,
        reason: returnGlobalReason
      }
    ]);
    setSelectedReturnMedId('');
    setReturnMedSearchQuery('');
    setIsReturnMedDropdownOpen(false);
  };

  const handleSubmitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingReturn) return;
    if (returnRows.length === 0) {
      showBanner('error', 'Tambahkan minimal 1 barang konsinyasi yang akan diretur.');
      return;
    }

    for (const row of returnRows) {
      if ((Number(row.qtyKecil) || 0) <= 0) {
        showBanner('error', `Qty retur untuk "${row.name}" harus lebih dari 0.`);
        return;
      }
      if (row.qtyKecil > row.availableBatchStock) {
        showBanner(
          'error',
          `Qty retur "${row.name}" (${row.qtyKecil}) melebihi stok batch tersedia (${row.availableBatchStock}).`
        );
        return;
      }
    }

    const partyName =
      returnConsignorName ||
      (() => {
        const firstMed = medicines.find((m) => m.id === returnRows[0].medicineId);
        return (firstMed?.consignorName || firstMed?.supplier || 'Penitip').trim();
      })();
    const matchedParty = consignmentPartiesWithStock.find((p) => p.name === partyName);

    const items: ConsignmentReturnItem[] = returnRows.map((r) => ({
      medicineId: r.medicineId,
      name: r.name,
      batchId: r.batchId,
      batchNo: r.batchNo,
      expDate: r.expDate,
      qtyKecil: Math.max(1, Math.round(Number(r.qtyKecil) || 1)),
      unit: r.unit,
      setorUnit: Math.max(0, Math.round(Number(r.setorUnit) || 0)),
      subtotalSetor: Math.round(
        Math.max(1, Math.round(Number(r.qtyKecil) || 1)) * Math.max(0, Math.round(Number(r.setorUnit) || 0))
      ),
      reason: r.reason || returnGlobalReason
    }));

    const now = new Date();
    const record: ConsignmentReturnRecord = {
      id: `KSNRET-${Date.now()}`,
      returnNo: returnNo.trim() || generateDocCode('KSN-RET'),
      date: returnDate || getTodayIso(),
      time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
      consignorId: matchedParty?.id || '',
      consignorName: partyName,
      items,
      totalQtyKecil: items.reduce((s, it) => s + it.qtyKecil, 0),
      totalSetorValue: items.reduce((s, it) => s + it.subtotalSetor, 0),
      reason: returnGlobalReason,
      petugas: activeStaffName || 'Apoteker',
      branchId: branchId || 'cabang-pusat',
      createdAt: now.toISOString()
    };

    setIsSubmittingReturn(true);
    try {
      await Promise.resolve(onProcessReturn(record));
      setReturnRows([]);
      setReturnNo(generateDocCode('KSN-RET'));
      showBanner(
        'success',
        `Retur Konsinyasi ${record.returnNo} ke ${record.consignorName} (${record.totalQtyKecil} unit) selesai. Stok batch FEFO berkurang & mutasi RETUR_KONSINYASI tercatat.`
      );
    } catch (err: any) {
      showBanner('error', err?.message || 'Gagal memproses retur konsinyasi.');
    } finally {
      setIsSubmittingReturn(false);
    }
  };

  // ============================================================================
  // TAB 5: PRODUK KONSINYASI & SYNC SUPABASE STATE
  // ============================================================================
  const [prodSearch, setProdSearch] = useState('');
  const [editingMedOwnership, setEditingMedOwnership] = useState<Medicine | null>(null);
  const [editOwnershipForm, setEditOwnershipForm] = useState<{
    ownershipType: MedicineOwnershipType;
    consignorId: string;
    consignorName: string;
    consignorType: ConsignorPartyType;
    consignmentCostPerUnit: number;
    consignmentCommissionPercent: number;
    sellPrice: number;
    sellPriceKlinik: number;
    sellPriceMitra: number;
    syncAllTiers: boolean;
  }>({
    ownershipType: 'KONSINYASI',
    consignorId: '',
    consignorName: '',
    consignorType: 'SUPPLIER',
    consignmentCostPerUnit: 0,
    consignmentCommissionPercent: 0,
    sellPrice: 0,
    sellPriceKlinik: 0,
    sellPriceMitra: 0,
    syncAllTiers: true
  });
  const [tagExistingMedId, setTagExistingMedId] = useState('');
  const [tagMedSearchQuery, setTagMedSearchQuery] = useState('');
  const [isTagMedDropdownOpen, setIsTagMedDropdownOpen] = useState(false);
  const [tagMedHighlightIdx, setTagMedHighlightIdx] = useState(0);
  const tagMedBoxRef = useRef<HTMLDivElement>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [showSqlPanel, setShowSqlPanel] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  useEffect(() => {
    if (!isTagMedDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (tagMedBoxRef.current && !tagMedBoxRef.current.contains(e.target as Node)) {
        setIsTagMedDropdownOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsTagMedDropdownOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isTagMedDropdownOpen]);

  const filteredConsignmentMeds = useMemo(() => {
    const q = prodSearch.trim().toLowerCase();
    if (!q) return consignmentMedicines;
    return consignmentMedicines.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        (m.consignorName || '').toLowerCase().includes(q) ||
        (m.batchNo || '').toLowerCase().includes(q)
    );
  }, [consignmentMedicines, prodSearch]);

  const nonConsignmentMedicines = useMemo(
    () =>
      medicines
        .filter((m) => !isConsignmentMedicine(m))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [medicines]
  );

  const filteredTagMedicines = useMemo(() => {
    const q = tagMedSearchQuery.trim().toLowerCase();
    if (!q) return nonConsignmentMedicines;
    const tokens = q.split(/\s+/).filter(Boolean);
    return nonConsignmentMedicines.filter((m) => {
      const hay = `${m.name} ${m.id || ''} ${m.barcode || ''} ${m.category || ''} ${m.supplier || ''} ${m.rack || ''}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [nonConsignmentMedicines, tagMedSearchQuery]);

  useEffect(() => {
    setTagMedHighlightIdx(0);
  }, [tagMedSearchQuery, isTagMedDropdownOpen]);

  const calcCommissionPercent = (setor: number, sell: number): number => {
    if (sell <= 0) return 0;
    return Math.round(((sell - setor) / sell) * 1000) / 10;
  };

  const calcMarkupPercent = (hpp: number, sell: number): number => {
    if (hpp <= 0) return 0;
    return Math.round(((sell - hpp) / hpp) * 1000) / 10;
  };

  const openEditOwnershipModal = (med: Medicine, forceConsignment = false) => {
    setEditingMedOwnership(med);
    const initialSetor = Math.max(
      0,
      Math.round(resolveConsignmentSetorPerUnit(med) || Number(med.hpp) || 0)
    );
    const initialSellReg = Math.max(0, Math.round(Number(med.sellPrice) || 0));
    const initialSellKlinik = Math.max(
      0,
      Math.round(Number(med.sellPriceKlinik) || initialSellReg)
    );
    const initialSellMitra = Math.max(
      0,
      Math.round(Number(med.sellPriceMitra) || initialSellReg)
    );
    const initialCommPct =
      initialSellReg > 0
        ? calcCommissionPercent(initialSetor, initialSellReg)
        : Number(med.consignmentCommissionPercent) || 0;

    setEditOwnershipForm({
      ownershipType: forceConsignment ? 'KONSINYASI' : med.ownershipType || 'KONSINYASI',
      consignorId: med.consignorId || '',
      consignorName: med.consignorName || med.supplier || '',
      consignorType: med.consignorType || 'SUPPLIER',
      consignmentCostPerUnit: initialSetor,
      consignmentCommissionPercent: Math.max(0, Math.min(100, initialCommPct)),
      sellPrice: initialSellReg,
      sellPriceKlinik: initialSellKlinik,
      sellPriceMitra: initialSellMitra,
      syncAllTiers: initialSellKlinik === initialSellReg && initialSellMitra === initialSellReg
    });
  };

  const handleOwnershipSetorChange = (rawVal: number) => {
    const nextSetor = Math.max(0, Math.round(Number(rawVal) || 0));
    setEditOwnershipForm((f) => ({
      ...f,
      consignmentCostPerUnit: nextSetor,
      consignmentCommissionPercent:
        f.sellPrice > 0
          ? Math.max(0, Math.min(100, calcCommissionPercent(nextSetor, f.sellPrice)))
          : f.consignmentCommissionPercent
    }));
  };

  const handleOwnershipSellPriceChange = (rawVal: number) => {
    const nextSell = Math.max(0, Math.round(Number(rawVal) || 0));
    setEditOwnershipForm((f) => ({
      ...f,
      sellPrice: nextSell,
      sellPriceKlinik: f.syncAllTiers ? nextSell : f.sellPriceKlinik,
      sellPriceMitra: f.syncAllTiers ? nextSell : f.sellPriceMitra,
      consignmentCommissionPercent:
        nextSell > 0
          ? Math.max(0, Math.min(100, calcCommissionPercent(f.consignmentCostPerUnit, nextSell)))
          : 0
    }));
  };

  const handleOwnershipCommissionPercentChange = (rawVal: number) => {
    const nextPct = Math.max(0, Math.min(99.9, Number(rawVal) || 0));
    setEditOwnershipForm((f) => {
      if (f.consignmentCostPerUnit > 0) {
        const nextSell = Math.max(
          0,
          Math.round(f.consignmentCostPerUnit / (1 - nextPct / 100))
        );
        return {
          ...f,
          consignmentCommissionPercent: nextPct,
          sellPrice: nextSell,
          sellPriceKlinik: f.syncAllTiers ? nextSell : f.sellPriceKlinik,
          sellPriceMitra: f.syncAllTiers ? nextSell : f.sellPriceMitra
        };
      }
      if (f.sellPrice > 0) {
        const nextSetor = Math.max(0, Math.round(f.sellPrice * (1 - nextPct / 100)));
        return {
          ...f,
          consignmentCommissionPercent: nextPct,
          consignmentCostPerUnit: nextSetor
        };
      }
      return {
        ...f,
        consignmentCommissionPercent: nextPct
      };
    });
  };

  const handleOwnershipCommissionRpChange = (rawVal: number) => {
    const nextCommRp = Math.round(Number(rawVal) || 0);
    setEditOwnershipForm((f) => {
      const nextSell = Math.max(0, f.consignmentCostPerUnit + nextCommRp);
      return {
        ...f,
        sellPrice: nextSell,
        sellPriceKlinik: f.syncAllTiers ? nextSell : f.sellPriceKlinik,
        sellPriceMitra: f.syncAllTiers ? nextSell : f.sellPriceMitra,
        consignmentCommissionPercent:
          nextSell > 0
            ? Math.max(0, Math.min(100, calcCommissionPercent(f.consignmentCostPerUnit, nextSell)))
            : 0
      };
    });
  };

  const handleSaveEditOwnership = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMedOwnership) return;
    if (
      editOwnershipForm.ownershipType === 'KONSINYASI' &&
      !editOwnershipForm.consignorName.trim()
    ) {
      showBanner('error', 'Nama penitip wajib diisi untuk produk berstatus Konsinyasi.');
      return;
    }
    const isConsign = editOwnershipForm.ownershipType === 'KONSINYASI';
    const nextSetorHpp = Math.max(0, Math.round(Number(editOwnershipForm.consignmentCostPerUnit) || 0));
    const nextSellReg = Math.max(0, Math.round(Number(editOwnershipForm.sellPrice) || 0));
    const nextSellKlinik = Math.max(
      0,
      Math.round(
        Number(editOwnershipForm.syncAllTiers ? nextSellReg : editOwnershipForm.sellPriceKlinik) || 0
      )
    );
    const nextSellMitra = Math.max(
      0,
      Math.round(
        Number(editOwnershipForm.syncAllTiers ? nextSellReg : editOwnershipForm.sellPriceMitra) || 0
      )
    );
    const computedCommPct =
      nextSellReg > 0
        ? Math.max(0, Math.min(100, calcCommissionPercent(nextSetorHpp, nextSellReg)))
        : Math.max(0, Math.min(100, Number(editOwnershipForm.consignmentCommissionPercent) || 0));

    await Promise.resolve(
      onUpdateMedicineOwnership(editingMedOwnership.id, {
        ownershipType: editOwnershipForm.ownershipType,
        consignorId: isConsign ? editOwnershipForm.consignorId : '',
        consignorName: isConsign ? editOwnershipForm.consignorName.trim() : '',
        consignorType: editOwnershipForm.consignorType,
        consignmentCostPerUnit: isConsign ? nextSetorHpp : 0,
        consignmentCommissionPercent: isConsign ? computedCommPct : 0,
        ...(isConsign
          ? {
              hpp: nextSetorHpp,
              sellPrice: nextSellReg,
              sellPriceKlinik: nextSellKlinik,
              sellPriceMitra: nextSellMitra
            }
          : {})
      })
    );
    showBanner(
      'success',
      isConsign
        ? `Produk "${editingMedOwnership.name}" diperbarui sebagai KONSINYASI. HPP (${formatRp(
            nextSetorHpp
          )}) & seluruh harga jual bertingkat di Master Obat berhasil disinkronkan.`
        : `Status kepemilikan "${editingMedOwnership.name}" diperbarui menjadi MILIK SENDIRI.`
    );
    setEditingMedOwnership(null);
  };

  const handleRunSupabaseSync = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      const res = await onSyncSupabase();
      showBanner(
        res.success ? 'success' : res.needsTableSetup ? 'warning' : 'error',
        res.message
      );
      if (res.needsTableSetup) {
        setShowSqlPanel(true);
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(CONSIGNMENT_SUPABASE_SQL);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      showBanner('warning', 'Salin SQL secara manual dari kotak teks di bawah.');
    }
  };

  return (
    <div className="space-y-5">
      {/* HEADER */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-violet-100 text-violet-700 flex items-center justify-center shrink-0">
            <Handshake className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-black text-slate-900 tracking-tight">
                Pengelolaan Produk Konsinyasi (Barang Titipan)
              </h2>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-violet-100 text-violet-700">
                Terpisah dari Stok Milik Sendiri &amp; Hutang PBF
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Penerimaan barang titipan (FEFO), pemisahan kewajiban setor &amp; komisi apotek saat penjualan POS, rekonsiliasi per penitip, pelunasan, dan retur konsinyasi.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {onNavigateToDebt && (
            <button
              type="button"
              onClick={onNavigateToDebt}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition"
            >
              <ArrowUpRight className="w-4 h-4" />
              <span>Buka Hutang &amp; Piutang</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleRunSupabaseSync}
            disabled={isSyncing}
            className="px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-60 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition shadow-xs"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Menyinkronkan...' : 'Sync Supabase 2-Arah'}</span>
          </button>
        </div>
      </div>

      {/* FEEDBACK BANNER */}
      {banner && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-3 ${
            banner.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : banner.type === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{banner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 rounded-lg hover:bg-black/5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* MIGRATION NOTICE IF NEEDED */}
      {needsTableSetup && !isDemoSandbox && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Database className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-extrabold">
                Skema tabel konsinyasi di Supabase belum dijalankan (Data tetap aman tersimpan lokal).
              </p>
              <p className="text-[11px] text-amber-700 mt-0.5">
                Jalankan skrip SQL idempotent di tab &ldquo;Produk &amp; Sinkronisasi&rdquo; pada SQL Editor Supabase untuk mengaktifkan sinkronisasi cloud 2-arah penuh.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setActiveSubTab('produk');
              setShowSqlPanel(true);
            }}
            className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-[11px] shrink-0 cursor-pointer"
          >
            Lihat Skrip SQL
          </button>
        </div>
      )}

      {/* SUMMARY KPI STRIP */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <p className="text-[11px] font-bold uppercase text-slate-400">Nilai Stok Titipan Aktif</p>
          <p className="text-xl font-black text-violet-700 mt-1">
            {formatRp(reconciliation.totals.totalNilaiSisaSetor)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {reconciliation.totals.totalProducts} SKU • {reconciliation.totals.totalSisaStok.toLocaleString('id-ID')} unit (Bukan aset milik apotek)
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <p className="text-[11px] font-bold uppercase text-slate-400">Sisa Kewajiban ke Penitip</p>
          <p className="text-xl font-black text-rose-600 mt-1">
            {formatRp(reconciliation.totals.totalSisaKewajiban)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Dari total kewajiban {formatRp(reconciliation.totals.totalKewajibanSetor)} (Terbayar{' '}
            {formatRp(reconciliation.totals.totalSudahDibayar)})
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <p className="text-[11px] font-bold uppercase text-slate-400">Komisi / Margin Apotek</p>
          <p className="text-xl font-black text-emerald-600 mt-1">
            {formatRp(reconciliation.totals.totalKomisiApotek)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Omzet konsinyasi terjual: {formatRp(reconciliation.totals.totalOmzetTerjual)}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <p className="text-[11px] font-bold uppercase text-slate-400">Penitip &amp; Aktivitas</p>
          <p className="text-xl font-black text-slate-800 mt-1">
            {reconciliation.byParty.length} Penitip
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {receipts.length} Nota Masuk • {settlements.length} Pelunasan • {returns.length} Retur
          </p>
        </div>
      </div>

      {/* SUB-TABS NAVIGATION */}
      <div className="bg-white rounded-2xl border border-slate-200 p-1.5 flex flex-wrap gap-1.5 shadow-xs">
        {[
          { id: 'penerimaan', label: '1. Penerimaan Titipan', icon: PackagePlus },
          { id: 'rekonsiliasi', label: '2. Rekonsiliasi Per Penitip', icon: Scale },
          {
            id: 'pelunasan',
            label: `3. Kewajiban & Pelunasan`,
            icon: Wallet,
            badge:
              salesLedger.filter((l) => l.transactionStatus !== 'DIBATALKAN' && l.paymentStatus !== 'Lunas')
                .length || 0
          },
          { id: 'retur', label: '4. Retur Konsinyasi', icon: RotateCcw },
          { id: 'produk', label: `5. Produk Konsinyasi (${consignmentMedicines.length})`, icon: Package }
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id as ConsignmentSubTab)}
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-2 transition cursor-pointer ${
                active
                  ? 'bg-violet-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
              {tab.badge && tab.badge > 0 ? (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                    active ? 'bg-white/20 text-white' : 'bg-rose-100 text-rose-700'
                  }`}
                >
                  {tab.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* ======================================================================== */}
      {/* TAB 1: PENERIMAAN BARANG TITIPAN                                        */}
      {/* ======================================================================== */}
      {activeSubTab === 'penerimaan' && (
        <div className="space-y-5">
          <form
            onSubmit={handleSubmitReceipt}
            className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-5"
          >
            <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <PackagePlus className="w-4 h-4 text-violet-600" />
                  Form Penerimaan Barang Titipan (Masuk Konsinyasi)
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Menambah stok FEFO &amp; mencatat mutasi <strong>MASUK_KONSINYASI</strong> tanpa menimbulkan hutang dagang PBF sebelum barang terjual.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-xl bg-violet-50 border border-violet-200 text-violet-700 text-[11px] font-bold">
                Kewajiban bayar dicatat otomatis saat laku di POS
              </span>
            </div>

            {/* Header Metadata */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">No. Nota Titipan *</label>
                <input
                  type="text"
                  required
                  value={receiptNotaNo}
                  onChange={(e) => setReceiptNotaNo(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-xl font-mono font-bold bg-white focus:ring-2 focus:ring-violet-500 outline-none"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Tanggal Masuk *</label>
                <input
                  type="date"
                  required
                  value={receiptDate}
                  onChange={(e) => setReceiptDate(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white focus:ring-2 focus:ring-violet-500 outline-none"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Penitip (Supplier / Mitra) *
                </label>
                <ConsignorSearchInput
                  value={receiptConsignor.consignorName}
                  selectedId={receiptConsignor.consignorId}
                  selectedType={receiptConsignor.consignorType}
                  suppliers={suppliers}
                  mitraList={mitraList}
                  extraNames={extraConsignorNames}
                  required
                  placeholder="Cari Supplier / PBF, Mitra, atau ketik..."
                  inputClassName="!border-slate-200"
                  onChange={(sel) => setReceiptConsignor(sel)}
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Petugas Penerima</label>
                <select
                  value={receiptPetugas}
                  onChange={(e) => setReceiptPetugas(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white focus:ring-2 focus:ring-violet-500 outline-none"
                >
                  {activeStaffOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Batas Tanggal Retur (Opsional)</label>
                <input
                  type="date"
                  value={receiptReturnDeadline}
                  onChange={(e) => setReceiptReturnDeadline(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white focus:ring-2 focus:ring-violet-500 outline-none"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Ketentuan Retur / Perjanjian</label>
                <input
                  type="text"
                  placeholder="Contoh: Retur maksimal H-30 ED, pembayaran setiap tanggal 5"
                  value={receiptReturnTerms}
                  onChange={(e) => setReceiptReturnTerms(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-xl font-medium bg-white focus:ring-2 focus:ring-violet-500 outline-none"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Catatan Tambahan</label>
                <input
                  type="text"
                  placeholder="Catatan kondisi fisik barang / nota titipan..."
                  value={receiptNotes}
                  onChange={(e) => setReceiptNotes(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-xl font-medium bg-white focus:ring-2 focus:ring-violet-500 outline-none"
                />
              </div>
            </div>

            {/* Product Search & Add */}
            <div ref={medSearchBoxRef} className="relative">
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Cari &amp; Tambahkan Produk Konsinyasi
              </label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="Ketik nama obat, barcode, atau nama penitip..."
                    value={medSearchQuery}
                    onFocus={() => setIsMedDropdownOpen(true)}
                    onChange={(e) => {
                      setMedSearchQuery(e.target.value);
                      setIsMedDropdownOpen(true);
                    }}
                    className="w-full pl-9 pr-3 py-2.5 border border-slate-200 rounded-xl text-xs font-bold bg-slate-50 focus:bg-white focus:ring-2 focus:ring-violet-500 outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setIsNewMedModalOpen(true)}
                  title="Tambah Produk Konsinyasi Baru ke Master Obat"
                  className="px-3.5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer transition"
                >
                  <Plus className="w-4 h-4" />
                  <span>Produk Baru</span>
                </button>
              </div>

              {isMedDropdownOpen && (
                <div className="absolute left-0 right-0 top-full mt-1.5 z-40 bg-white border border-slate-200 rounded-2xl shadow-xl max-h-64 overflow-y-auto custom-scrollbar divide-y divide-slate-100">
                  {filteredMedPicker.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-400">
                      Produk tidak ditemukan. Klik tombol &ldquo;+ Produk Baru&rdquo; untuk mendaftarkan ke Master Obat.
                    </div>
                  ) : (
                    filteredMedPicker.map((med) => {
                      const isCons = isConsignmentMedicine(med);
                      return (
                        <button
                          key={med.id}
                          type="button"
                          onClick={() => addMedicineToReceiptRows(med)}
                          className="w-full px-3.5 py-2.5 text-left hover:bg-violet-50/70 flex items-center justify-between gap-3 cursor-pointer transition"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-extrabold text-slate-800 truncate">
                                {med.name}
                              </span>
                              {isCons ? (
                                <span className="px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 text-[10px] font-black">
                                  KONSINYASI
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px] font-bold">
                                  Akan ditandai Konsinyasi
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              Stok: <strong>{med.stock}</strong> {med.satuanKecil || med.unit}
                              {med.consignorName ? ` • Penitip: ${med.consignorName}` : ''}
                              {med.rack ? ` • Rak: ${med.rack}` : ''}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-[11px] font-bold text-slate-700">
                              Jual: {formatRp(med.sellPrice)}
                            </p>
                            <p className="text-[10px] text-violet-600 font-bold">
                              Setor: {formatRp(resolveConsignmentSetorPerUnit(med))}
                            </p>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Draft Receipt Items Table */}
            <div className="overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase font-black text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2.5">Produk</th>
                    <th className="px-2.5 py-2.5 w-28">Kemasan</th>
                    <th className="px-2.5 py-2.5 w-20 text-center">Qty</th>
                    <th className="px-2.5 py-2.5 w-24 text-center">Total Kecil</th>
                    <th className="px-2.5 py-2.5 w-32">No. Batch *</th>
                    <th className="px-2.5 py-2.5 w-36">Expired Date *</th>
                    <th className="px-2.5 py-2.5 w-36 text-right">Harga Setor</th>
                    <th className="px-2.5 py-2.5 w-32 text-right">Est. Komisi</th>
                    <th className="px-2.5 py-2.5 w-32 text-right">Subtotal Setor</th>
                    <th className="px-2 py-2.5 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {receiptRows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-slate-400">
                        Belum ada produk ditambahkan. Gunakan kolom pencarian di atas untuk memilih produk konsinyasi.
                      </td>
                    </tr>
                  ) : (
                    receiptRows.map((row) => {
                      const mult = row.unitMode === 'BESAR' ? Math.max(1, row.rasioKonversi) : 1;
                      const qtyKecil = Math.max(0, Number(row.qtyInput) || 0) * mult;
                      const setorPerKecil =
                        mult > 1
                          ? Math.round((Number(row.setorPricePerInputUnit) || 0) / mult)
                          : Math.round(Number(row.setorPricePerInputUnit) || 0);
                      const subtotalSetor = Math.round(qtyKecil * setorPerKecil);
                      const estMarginPerKecil = (Number(row.sellPriceRef) || 0) - setorPerKecil;
                      const estCommPct =
                        row.sellPriceRef > 0
                          ? Math.round((estMarginPerKecil / row.sellPriceRef) * 1000) / 10
                          : 0;

                      return (
                        <tr key={row.rowId} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2">
                            <p className="font-extrabold text-slate-800">{row.name}</p>
                            <p className="text-[10px] text-slate-400">
                              Jual POS: {formatRp(row.sellPriceRef)}/{row.satuanKecil}
                              {row.rack ? ` • Rak ${row.rack}` : ''}
                            </p>
                          </td>
                          <td className="px-2.5 py-2">
                            <select
                              value={row.unitMode}
                              onChange={(e) =>
                                updateReceiptRow(row.rowId, {
                                  unitMode: e.target.value as 'BESAR' | 'KECIL'
                                })
                              }
                              className="w-full p-1.5 border border-slate-200 rounded-lg font-bold bg-white text-[11px]"
                            >
                              {row.rasioKonversi > 1 && (
                                <option value="BESAR">
                                  {row.satuanBesar} (×{row.rasioKonversi})
                                </option>
                              )}
                              <option value="KECIL">{row.satuanKecil}</option>
                            </select>
                          </td>
                          <td className="px-2.5 py-2">
                            <input
                              type="number"
                              min={1}
                              value={row.qtyInput}
                              onChange={(e) =>
                                updateReceiptRow(row.rowId, {
                                  qtyInput: Math.max(1, Number(e.target.value) || 0)
                                })
                              }
                              className="w-full p-1.5 border border-slate-200 rounded-lg text-center font-extrabold bg-white"
                            />
                          </td>
                          <td className="px-2.5 py-2 text-center font-bold text-violet-700">
                            {qtyKecil} {row.satuanKecil}
                          </td>
                          <td className="px-2.5 py-2">
                            <input
                              type="text"
                              placeholder="No. Batch"
                              value={row.batchNo}
                              onChange={(e) =>
                                updateReceiptRow(row.rowId, { batchNo: e.target.value })
                              }
                              className="w-full p-1.5 border border-slate-200 rounded-lg font-mono font-bold bg-white"
                            />
                          </td>
                          <td className="px-2.5 py-2">
                            <input
                              type="date"
                              value={row.expDate}
                              onChange={(e) =>
                                updateReceiptRow(row.rowId, { expDate: e.target.value })
                              }
                              className="w-full p-1.5 border border-slate-200 rounded-lg font-bold bg-white"
                            />
                          </td>
                          <td className="px-2.5 py-2">
                            <input
                              type="number"
                              min={0}
                              value={row.setorPricePerInputUnit}
                              onChange={(e) =>
                                updateReceiptRow(row.rowId, {
                                  setorPricePerInputUnit: Math.max(0, Number(e.target.value) || 0)
                                })
                              }
                              className="w-full p-1.5 border border-slate-200 rounded-lg text-right font-extrabold bg-white"
                            />
                            <p className="text-[10px] text-slate-400 text-right mt-0.5">
                              {formatRp(setorPerKecil)}/{row.satuanKecil}
                            </p>
                          </td>
                          <td className="px-2.5 py-2 text-right">
                            <span
                              className={`font-extrabold ${
                                estMarginPerKecil >= 0 ? 'text-emerald-600' : 'text-rose-600'
                              }`}
                            >
                              {formatRp(estMarginPerKecil * qtyKecil)}
                            </span>
                            <p className="text-[10px] text-slate-400">{estCommPct}%</p>
                          </td>
                          <td className="px-2.5 py-2 text-right font-black text-slate-800">
                            {formatRp(subtotalSetor)}
                          </td>
                          <td className="px-2 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => removeReceiptRow(row.rowId)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Footer Totals & Submit */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <div>
                  <span className="text-slate-400 font-bold">Total Qty Masuk: </span>
                  <span className="font-black text-slate-800">
                    {draftReceiptTotals.totalQtyKecil.toLocaleString('id-ID')} unit kecil
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 font-bold">Nilai Titipan (Setor): </span>
                  <span className="font-black text-violet-700">
                    {formatRp(draftReceiptTotals.totalSetor)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 font-bold">Estimasi Komisi Apotek: </span>
                  <span className="font-black text-emerald-600">
                    {formatRp(draftReceiptTotals.estCommission)}
                  </span>
                </div>
              </div>
              <button
                type="submit"
                disabled={isSubmittingReceipt || receiptRows.length === 0}
                className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer transition shadow-sm"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {isSubmittingReceipt
                    ? 'Menyimpan...'
                    : 'Simpan Nota Titipan & Masukkan Stok FEFO'}
                </span>
              </button>
            </div>
          </form>

          {/* Riwayat Penerimaan Barang Titipan */}
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 className="text-sm font-black text-slate-900">
                Riwayat Nota Penerimaan Barang Titipan ({receipts.length})
              </h3>
              <div className="relative w-full sm:w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Cari no. nota, penitip, produk..."
                  value={receiptHistorySearch}
                  onChange={(e) => setReceiptHistorySearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-violet-500"
                />
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase font-black text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-3.5 py-2.5">No. Nota &amp; Tanggal</th>
                    <th className="px-3.5 py-2.5">Penitip</th>
                    <th className="px-3.5 py-2.5">Batas &amp; Ketentuan Retur</th>
                    <th className="px-3.5 py-2.5 text-center">Item / Qty</th>
                    <th className="px-3.5 py-2.5 text-right">Nilai Titipan (Setor)</th>
                    <th className="px-3.5 py-2.5">Petugas</th>
                    <th className="px-3.5 py-2.5 text-center">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredReceiptHistory.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                        Belum ada riwayat penerimaan barang konsinyasi.
                      </td>
                    </tr>
                  ) : (
                    filteredReceiptHistory.map((r) => {
                      const isExpanded = expandedReceiptId === r.id;
                      return (
                        <React.Fragment key={r.id}>
                          <tr className="hover:bg-slate-50/70">
                            <td className="px-3.5 py-2.5">
                              <p className="font-mono font-black text-violet-700">{r.notaNo}</p>
                              <p className="text-[11px] text-slate-500">{r.date}</p>
                            </td>
                            <td className="px-3.5 py-2.5">
                              <p className="font-extrabold text-slate-800">{r.consignorName}</p>
                              <span className="text-[10px] font-bold text-slate-400">
                                {r.consignorType}
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5 max-w-xs">
                              {r.returnDeadline && (
                                <p className="text-[11px] font-bold text-amber-700 flex items-center gap-1">
                                  <Calendar className="w-3 h-3" /> Batas: {r.returnDeadline}
                                </p>
                              )}
                              <p className="text-[11px] text-slate-500 truncate">
                                {r.returnTerms || '-'}
                              </p>
                            </td>
                            <td className="px-3.5 py-2.5 text-center font-bold text-slate-700">
                              {r.items.length} SKU • {r.totalQtyKecil.toLocaleString('id-ID')} unit
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-black text-slate-900">
                              {formatRp(r.totalSetorValue)}
                            </td>
                            <td className="px-3.5 py-2.5 font-semibold text-slate-600">
                              {r.petugas || '-'}
                            </td>
                            <td className="px-3.5 py-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => setExpandedReceiptId(isExpanded ? null : r.id)}
                                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-violet-100 text-slate-700 hover:text-violet-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                {isExpanded ? (
                                  <>
                                    <ChevronUp className="w-3.5 h-3.5" /> Tutup
                                  </>
                                ) : (
                                  <>
                                    <ChevronDown className="w-3.5 h-3.5" /> Detail
                                  </>
                                )}
                              </button>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-violet-50/40">
                              <td colSpan={7} className="px-4 py-3">
                                <div className="bg-white rounded-xl border border-violet-200 overflow-hidden">
                                  <table className="w-full text-[11px]">
                                    <thead className="bg-violet-50 text-violet-800 font-black uppercase text-[10px]">
                                      <tr>
                                        <th className="px-3 py-2 text-left">Produk</th>
                                        <th className="px-3 py-2 text-left">Batch &amp; ED</th>
                                        <th className="px-3 py-2 text-center">Qty Input</th>
                                        <th className="px-3 py-2 text-center">Qty Kecil</th>
                                        <th className="px-3 py-2 text-right">Setor / Unit</th>
                                        <th className="px-3 py-2 text-right">Subtotal Setor</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {r.items.map((it, idx) => (
                                        <tr key={`${r.id}-${idx}`}>
                                          <td className="px-3 py-2 font-bold text-slate-800">
                                            {it.name}
                                          </td>
                                          <td className="px-3 py-2 font-mono text-slate-600">
                                            {it.batchNo} • ED: {it.expDate || '-'}
                                          </td>
                                          <td className="px-3 py-2 text-center font-bold">
                                            {it.qtyInput} {it.unitInput}
                                          </td>
                                          <td className="px-3 py-2 text-center font-bold text-violet-700">
                                            {it.qtyKecil}
                                          </td>
                                          <td className="px-3 py-2 text-right">
                                            {formatRp(it.setorPricePerKecil)}
                                          </td>
                                          <td className="px-3 py-2 text-right font-black">
                                            {formatRp(it.subtotalSetor)}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                  {r.notes && (
                                    <p className="px-3 py-2 text-[11px] text-slate-500 border-t border-slate-100">
                                      Catatan: {r.notes}
                                    </p>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================================== */}
      {/* TAB 2: REKONSILIASI & REKAP PER PENITIP                                 */}
      {/* ======================================================================== */}
      {activeSubTab === 'rekonsiliasi' && (
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-black text-slate-900">
                Rekonsiliasi Stok &amp; Keuangan Konsinyasi per Penitip
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Formula: <strong>Stok Awal + Masuk - Terjual - Retur = Sisa Stok</strong>. Klik baris penitip untuk melihat rincian SKU.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={reconcilFilterParty}
                onChange={(e) => setReconcilFilterParty(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold bg-white"
              >
                <option value="ALL">Semua Penitip ({reconciliation.byParty.length})</option>
                {reconciliation.byParty.map((p) => (
                  <option key={p.consignorKey} value={p.consignorName}>
                    {p.consignorName}
                  </option>
                ))}
              </select>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  placeholder="Cari penitip / produk..."
                  value={reconcilSearch}
                  onChange={(e) => setReconcilSearch(e.target.value)}
                  className="pl-8 pr-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-violet-500"
                />
              </div>
              <button
                type="button"
                onClick={handleExportReconciliationCsv}
                className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
              <button
                type="button"
                onClick={() =>
                  printWithDocumentTitle(
                    `Rekonsiliasi Konsinyasi Obat - ${new Date().toISOString().split('T')[0]}`
                  )
                }
                className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Cetak
              </button>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-2xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase font-black text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-3.5 py-2.5">Penitip / Mitra</th>
                  <th className="px-2.5 py-2.5 text-center">Awal</th>
                  <th className="px-2.5 py-2.5 text-center">Masuk</th>
                  <th className="px-2.5 py-2.5 text-center">Terjual</th>
                  <th className="px-2.5 py-2.5 text-center">Retur</th>
                  <th className="px-2.5 py-2.5 text-center">Sisa Stok</th>
                  <th className="px-3 py-2.5 text-right">Nilai Sisa Titipan</th>
                  <th className="px-3 py-2.5 text-right">Kewajiban Setor</th>
                  <th className="px-3 py-2.5 text-right">Komisi Apotek</th>
                  <th className="px-3 py-2.5 text-right">Sisa Hutang</th>
                  <th className="px-3 py-2.5 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredReconcilParties.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-4 py-10 text-center text-slate-400">
                      Belum ada data rekonsiliasi konsinyasi. Catat penerimaan barang titipan atau tandai produk sebagai Konsinyasi terlebih dahulu.
                    </td>
                  </tr>
                ) : (
                  filteredReconcilParties.map((p) => {
                    const isOpen = expandedPartyKey === p.consignorKey;
                    return (
                      <React.Fragment key={p.consignorKey}>
                        <tr className="hover:bg-slate-50/70">
                          <td className="px-3.5 py-2.5">
                            <button
                              type="button"
                              onClick={() => setExpandedPartyKey(isOpen ? null : p.consignorKey)}
                              className="text-left flex items-center gap-2 cursor-pointer"
                            >
                              {isOpen ? (
                                <ChevronUp className="w-4 h-4 text-violet-600 shrink-0" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                              )}
                              <div>
                                <p className="font-extrabold text-slate-900">{p.consignorName}</p>
                                <p className="text-[10px] text-slate-400">
                                  {p.totalProducts} SKU Konsinyasi
                                </p>
                              </div>
                            </button>
                          </td>
                          <td className="px-2.5 py-2.5 text-center font-semibold text-slate-600">
                            {p.stokAwal}
                          </td>
                          <td className="px-2.5 py-2.5 text-center font-bold text-violet-700">
                            +{p.qtyMasuk}
                          </td>
                          <td className="px-2.5 py-2.5 text-center font-bold text-emerald-700">
                            -{p.qtyTerjual}
                          </td>
                          <td className="px-2.5 py-2.5 text-center font-bold text-rose-600">
                            -{p.qtyRetur}
                          </td>
                          <td className="px-2.5 py-2.5 text-center font-black text-slate-900">
                            {p.sisaStok}
                          </td>
                          <td className="px-3 py-2.5 text-right font-bold text-violet-700">
                            {formatRp(p.nilaiSisaSetor)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-bold text-slate-700">
                            {formatRp(p.kewajibanSetor)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-bold text-emerald-600">
                            {formatRp(p.komisiApotek)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-black text-rose-600">
                            {formatRp(p.sisaKewajiban)}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            {p.sisaKewajiban > 0 ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setLedgerFilterParty(p.consignorName);
                                  setLedgerFilterStatus('UNPAID');
                                  setActiveSubTab('pelunasan');
                                }}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold cursor-pointer"
                              >
                                Lunasi
                              </button>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                                Lunas / 0
                              </span>
                            )}
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="bg-slate-50/70">
                            <td colSpan={11} className="px-4 py-3">
                              <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
                                <table className="w-full text-[11px]">
                                  <thead className="bg-slate-100 text-slate-600 font-black uppercase text-[10px]">
                                    <tr>
                                      <th className="px-3 py-2 text-left">Produk</th>
                                      <th className="px-2 py-2 text-center">ED Terdekat</th>
                                      <th className="px-2 py-2 text-center">Awal</th>
                                      <th className="px-2 py-2 text-center">Masuk</th>
                                      <th className="px-2 py-2 text-center">Terjual</th>
                                      <th className="px-2 py-2 text-center">Retur</th>
                                      <th className="px-2 py-2 text-center">Sisa</th>
                                      <th className="px-3 py-2 text-right">Setor/Unit</th>
                                      <th className="px-3 py-2 text-right">Nilai Sisa</th>
                                      <th className="px-3 py-2 text-right">Komisi</th>
                                      <th className="px-3 py-2 text-right">Sisa Hutang</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {p.items.map((it) => (
                                      <tr key={it.medicineId}>
                                        <td className="px-3 py-2 font-bold text-slate-800">
                                          {it.medicineName}{' '}
                                          <span className="text-[10px] text-slate-400">
                                            ({it.unit})
                                          </span>
                                        </td>
                                        <td className="px-2 py-2 text-center font-mono text-slate-600">
                                          {it.nearestExpDate || '-'}
                                        </td>
                                        <td className="px-2 py-2 text-center">{it.stokAwal}</td>
                                        <td className="px-2 py-2 text-center text-violet-700 font-bold">
                                          +{it.qtyMasuk}
                                        </td>
                                        <td className="px-2 py-2 text-center text-emerald-700 font-bold">
                                          -{it.qtyTerjual}
                                        </td>
                                        <td className="px-2 py-2 text-center text-rose-600 font-bold">
                                          -{it.qtyRetur}
                                        </td>
                                        <td className="px-2 py-2 text-center font-black">
                                          {it.sisaStokAktual}
                                        </td>
                                        <td className="px-3 py-2 text-right">
                                          {formatRp(it.setorUnit)}
                                        </td>
                                        <td className="px-3 py-2 text-right font-bold text-violet-700">
                                          {formatRp(it.nilaiSisaSetor)}
                                        </td>
                                        <td className="px-3 py-2 text-right font-bold text-emerald-600">
                                          {formatRp(it.komisiApotek)}
                                        </td>
                                        <td className="px-3 py-2 text-right font-black text-rose-600">
                                          {formatRp(it.sisaKewajiban)}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ======================================================================== */}
      {/* TAB 3: KEWAJIBAN & PELUNASAN PENITIP                                    */}
      {/* ======================================================================== */}
      {activeSubTab === 'pelunasan' && (
        <div className="space-y-5">
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  Buku Kewajiban Setor Penjualan Konsinyasi
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Otomatis terisi setiap kali produk konsinyasi terjual di POS Kasir Multi-Tier. Centang item dari penitip yang sama untuk mencatat pelunasan.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={ledgerFilterParty}
                  onChange={(e) => {
                    setLedgerFilterParty(e.target.value);
                    setSelectedLedgerIds([]);
                  }}
                  className="px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold bg-white"
                >
                  <option value="ALL">Semua Penitip</option>
                  {uniqueLedgerParties.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
                <select
                  value={ledgerFilterStatus}
                  onChange={(e) => setLedgerFilterStatus(e.target.value as any)}
                  className="px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold bg-white"
                >
                  <option value="UNPAID">Belum Lunas / Sebagian</option>
                  <option value="ALL">Semua Status</option>
                  <option value="LUNAS">Sudah Lunas</option>
                </select>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    placeholder="Cari transaksi / produk..."
                    value={ledgerSearch}
                    onChange={(e) => setLedgerSearch(e.target.value)}
                    className="pl-8 pr-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-violet-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={openSettlementModalForSelected}
                  disabled={selectedLedgerEntries.length === 0}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Wallet className="w-4 h-4" />
                  <span>
                    Lunasi Terpilih ({selectedLedgerEntries.length}) •{' '}
                    {formatRp(selectedLedgerRemainingSum)}
                  </span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase font-black text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2.5 w-10 text-center">Pilih</th>
                    <th className="px-3 py-2.5">Tgl &amp; No. Transaksi</th>
                    <th className="px-3 py-2.5">Penitip</th>
                    <th className="px-3 py-2.5">Produk &amp; Qty</th>
                    <th className="px-3 py-2.5 text-right">Nilai Jual</th>
                    <th className="px-3 py-2.5 text-right">Kewajiban Setor</th>
                    <th className="px-3 py-2.5 text-right">Komisi Apotek</th>
                    <th className="px-3 py-2.5 text-right">Sisa Hutang</th>
                    <th className="px-3 py-2.5 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredLedgerEntries.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                        Tidak ada catatan kewajiban penjualan konsinyasi pada filter ini.
                      </td>
                    </tr>
                  ) : (
                    filteredLedgerEntries.map((entry) => {
                      const checked = selectedLedgerIds.includes(entry.id);
                      const selectable = entry.remainingAmount > 0 && entry.paymentStatus !== 'Lunas';
                      return (
                        <tr
                          key={entry.id}
                          className={checked ? 'bg-emerald-50/50' : 'hover:bg-slate-50/70'}
                        >
                          <td className="px-3 py-2.5 text-center">
                            <input
                              type="checkbox"
                              disabled={!selectable}
                              checked={checked}
                              onChange={() => toggleLedgerSelection(entry)}
                              className="w-4 h-4 rounded accent-emerald-600 cursor-pointer disabled:opacity-30"
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <p className="font-mono font-bold text-slate-800">
                              {entry.transactionId}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {entry.transactionDate} • {entry.customerName || 'Umum'}
                            </p>
                          </td>
                          <td className="px-3 py-2.5 font-extrabold text-violet-700">
                            {entry.consignorName}
                          </td>
                          <td className="px-3 py-2.5">
                            <p className="font-bold text-slate-800">{entry.medicineName}</p>
                            <p className="text-[11px] text-slate-500">
                              {entry.qty} {entry.unit}
                              {entry.batchNo ? ` • Batch ${entry.batchNo}` : ''}
                            </p>
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold text-slate-700">
                            {formatRp(entry.grossSaleTotal)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-extrabold text-slate-900">
                            {formatRp(entry.setorTotal)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-bold text-emerald-600">
                            {formatRp(entry.commissionTotal)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-black text-rose-600">
                            {formatRp(entry.remainingAmount)}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                                entry.paymentStatus === 'Lunas'
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : entry.paymentStatus === 'Sebagian'
                                  ? 'bg-amber-100 text-amber-700'
                                  : 'bg-rose-100 text-rose-700'
                              }`}
                            >
                              {entry.paymentStatus}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Riwayat Pelunasan Penitip */}
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-black text-slate-900">
              Riwayat Pembayaran / Pelunasan Penitip ({settlements.length})
            </h3>
            <div className="overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase font-black text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-3.5 py-2.5">No. Bukti &amp; Tanggal</th>
                    <th className="px-3.5 py-2.5">Penitip</th>
                    <th className="px-3.5 py-2.5">Metode &amp; Referensi</th>
                    <th className="px-3.5 py-2.5 text-center">Jumlah Item</th>
                    <th className="px-3.5 py-2.5 text-right">Nominal Dibayar</th>
                    <th className="px-3.5 py-2.5">Petugas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {settlements.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                        Belum ada riwayat pelunasan ke penitip konsinyasi.
                      </td>
                    </tr>
                  ) : (
                    settlements.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="px-3.5 py-2.5">
                          <p className="font-mono font-black text-emerald-700">{s.settlementNo}</p>
                          <p className="text-[11px] text-slate-500">{s.paymentDate}</p>
                        </td>
                        <td className="px-3.5 py-2.5 font-extrabold text-slate-900">
                          {s.consignorName}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <p className="font-bold text-slate-700">{s.paymentMethod}</p>
                          {s.referenceNo && (
                            <p className="text-[11px] font-mono text-slate-400">
                              Ref: {s.referenceNo}
                            </p>
                          )}
                          {s.notes && <p className="text-[11px] text-slate-500">{s.notes}</p>}
                        </td>
                        <td className="px-3.5 py-2.5 text-center font-bold text-slate-600">
                          {s.ledgerEntryIds.length} trx
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-black text-emerald-700">
                          {formatRp(s.amount)}
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-600 font-semibold">{s.petugas}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================================== */}
      {/* TAB 4: RETUR KONSINYASI                                                 */}
      {/* ======================================================================== */}
      {activeSubTab === 'retur' && (
        <div className="space-y-5">
          <form
            onSubmit={handleSubmitReturn}
            className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4"
          >
            <div className="border-b border-slate-100 pb-3">
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-rose-600" />
                Form Retur Barang Konsinyasi ke Penitip
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Mengembalikan barang titipan tidak laku atau mendekati ED, mengurangi stok batch FEFO terkait, dan mencatat mutasi <strong>RETUR_KONSINYASI</strong>.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">No. Dokumen Retur *</label>
                <input
                  type="text"
                  required
                  value={returnNo}
                  onChange={(e) => setReturnNo(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-xl font-mono font-bold bg-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Tanggal Retur *</label>
                <input
                  type="date"
                  required
                  value={returnDate}
                  onChange={(e) => setReturnDate(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Filter Penitip</label>
                <select
                  value={returnConsignorName}
                  onChange={(e) => setReturnConsignorName(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                >
                  <option value="">Semua Penitip (Stok &gt; 0)</option>
                  {consignmentPartiesWithStock.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Alasan Retur Utama</label>
                <select
                  value={returnGlobalReason}
                  onChange={(e) => setReturnGlobalReason(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                >
                  <option value="Mendekati Expired Date (ED)">Mendekati Expired Date (ED)</option>
                  <option value="Barang Tidak Laku / Slow Moving">
                    Barang Tidak Laku / Slow Moving
                  </option>
                  <option value="Akhir Periode Penitipan">Akhir Periode Penitipan</option>
                  <option value="Kemasan Rusak / Penarikan Penitip">
                    Kemasan Rusak / Penarikan Penitip
                  </option>
                </select>
              </div>
            </div>

            {/* Picker produk retur dengan pencarian otomatis */}
            <div className="flex flex-col sm:flex-row gap-2 text-xs">
              <div ref={returnMedSearchBoxRef} className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={returnMedSearchQuery}
                  onFocus={() => setIsReturnMedDropdownOpen(true)}
                  onChange={(e) => {
                    const val = e.target.value;
                    setReturnMedSearchQuery(val);
                    setIsReturnMedDropdownOpen(true);
                    if (selectedReturnMedId) {
                      const sel = returnCandidateMedicines.find((m) => m.id === selectedReturnMedId);
                      if (!sel || sel.name !== val) {
                        setSelectedReturnMedId('');
                      }
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setIsReturnMedDropdownOpen(true);
                      setReturnMedActiveIdx((prev) =>
                        filteredReturnCandidateMedicines.length === 0
                          ? 0
                          : Math.min(prev + 1, filteredReturnCandidateMedicines.length - 1)
                      );
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setReturnMedActiveIdx((prev) => Math.max(0, prev - 1));
                    } else if (e.key === 'Enter') {
                      if (isReturnMedDropdownOpen && filteredReturnCandidateMedicines.length > 0) {
                        e.preventDefault();
                        const chosen =
                          filteredReturnCandidateMedicines[returnMedActiveIdx] ||
                          filteredReturnCandidateMedicines[0];
                        if (chosen) {
                          handleSelectReturnCandidate(chosen);
                        }
                      } else if (selectedReturnMedId) {
                        e.preventDefault();
                        handleAddReturnMedicine();
                      }
                    } else if (e.key === 'Escape') {
                      setIsReturnMedDropdownOpen(false);
                    }
                  }}
                  placeholder="-- Cari & Pilih Produk Konsinyasi yang Akan Diretur (nama, batch, barcode, penitip) --"
                  className="w-full pl-9 pr-14 py-2.5 border border-slate-200 rounded-xl font-bold bg-slate-50 focus:bg-white focus:ring-2 focus:ring-rose-500 outline-none"
                />
                <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                  {(returnMedSearchQuery || selectedReturnMedId) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedReturnMedId('');
                        setReturnMedSearchQuery('');
                        setIsReturnMedDropdownOpen(true);
                      }}
                      title="Hapus pencarian"
                      className="p-1 text-slate-400 hover:text-rose-600 rounded-md cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsReturnMedDropdownOpen((prev) => !prev)}
                    title="Tampilkan daftar produk konsinyasi"
                    className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
                  >
                    <ChevronDown
                      className={`w-4 h-4 transition-transform ${
                        isReturnMedDropdownOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                </div>

                {isReturnMedDropdownOpen && (
                  <div className="absolute left-0 right-0 top-full mt-1.5 z-40 bg-white border border-slate-200 rounded-2xl shadow-xl max-h-64 overflow-y-auto custom-scrollbar divide-y divide-slate-100">
                    {filteredReturnCandidateMedicines.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-400">
                        {returnCandidateMedicines.length === 0
                          ? 'Tidak ada produk konsinyasi dengan stok > 0 untuk penitip yang dipilih.'
                          : `Produk konsinyasi "${returnMedSearchQuery}" tidak ditemukan.`}
                      </div>
                    ) : (
                      filteredReturnCandidateMedicines.map((m, idx) => {
                        const isSelected = selectedReturnMedId === m.id;
                        const isHighlighted = idx === returnMedActiveIdx;
                        const activeBatches = getNormalizedBatches(m, false).filter((b) => b.stock > 0);
                        const nearestBatch = activeBatches[0];
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onMouseEnter={() => setReturnMedActiveIdx(idx)}
                            onClick={() => handleSelectReturnCandidate(m)}
                            onDoubleClick={() => handleAddReturnMedicine(m.id)}
                            className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 cursor-pointer transition ${
                              isSelected
                                ? 'bg-rose-50'
                                : isHighlighted
                                ? 'bg-slate-50'
                                : 'hover:bg-rose-50/50'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-extrabold text-slate-800 truncate">
                                  {m.name}
                                </span>
                                {isSelected && (
                                  <Check className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                                Stok: <strong className="text-slate-700">{m.stock}</strong>{' '}
                                {m.satuanKecil || m.unit}
                                {' • '}Penitip:{' '}
                                <span className="font-semibold text-slate-700">
                                  {m.consignorName || m.supplier || 'Umum'}
                                </span>
                                {nearestBatch?.expDate ? ` • ED terdekat: ${nearestBatch.expDate}` : ''}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="inline-block px-2 py-0.5 rounded-lg bg-rose-50 text-rose-700 text-[10px] font-bold">
                                Setor: {formatRp(resolveConsignmentSetorPerUnit(m))}
                              </span>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => handleAddReturnMedicine()}
                disabled={!selectedReturnMedId}
                className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white font-extrabold flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" /> Tambah ke Daftar Retur
              </button>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase font-black text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2.5">Produk Konsinyasi</th>
                    <th className="px-3 py-2.5">Pilih Batch / ED (FEFO)</th>
                    <th className="px-3 py-2.5 text-center w-24">Stok Batch</th>
                    <th className="px-3 py-2.5 text-center w-24">Qty Retur</th>
                    <th className="px-3 py-2.5 text-right w-32">Nilai Setor</th>
                    <th className="px-3 py-2.5">Alasan</th>
                    <th className="px-2 py-2.5 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {returnRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                        Belum ada produk dipilih untuk diretur ke penitip.
                      </td>
                    </tr>
                  ) : (
                    returnRows.map((row) => {
                      const med = medicines.find((m) => m.id === row.medicineId);
                      const batches = med
                        ? getNormalizedBatches(med, false).filter((b) => b.stock > 0)
                        : [];
                      return (
                        <tr key={row.rowId}>
                          <td className="px-3 py-2 font-extrabold text-slate-800">{row.name}</td>
                          <td className="px-3 py-2">
                            <select
                              value={row.batchId}
                              onChange={(e) => {
                                const b = batches.find((x) => (x.id || '') === e.target.value);
                                if (!b) return;
                                setReturnRows((prev) =>
                                  prev.map((r) =>
                                    r.rowId === row.rowId
                                      ? {
                                          ...r,
                                          batchId: b.id || '',
                                          batchNo: b.batchNo,
                                          expDate: b.expDate,
                                          availableBatchStock: b.stock,
                                          qtyKecil: Math.min(r.qtyKecil, b.stock)
                                        }
                                      : r
                                  )
                                );
                              }}
                              className="w-full p-1.5 border border-slate-200 rounded-lg font-mono text-[11px] font-bold bg-white"
                            >
                              {batches.map((b) => (
                                <option key={b.id} value={b.id}>
                                  {b.batchNo} • ED: {b.expDate || '-'} (Stok: {b.stock})
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3 py-2 text-center font-bold text-slate-600">
                            {row.availableBatchStock} {row.unit}
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="number"
                              min={1}
                              max={row.availableBatchStock}
                              value={row.qtyKecil}
                              onChange={(e) =>
                                setReturnRows((prev) =>
                                  prev.map((r) =>
                                    r.rowId === row.rowId
                                      ? { ...r, qtyKecil: Math.max(1, Number(e.target.value) || 0) }
                                      : r
                                  )
                                )
                              }
                              className="w-full p-1.5 border border-slate-200 rounded-lg text-center font-black bg-white"
                            />
                          </td>
                          <td className="px-3 py-2 text-right font-black text-rose-700">
                            {formatRp(row.qtyKecil * row.setorUnit)}
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="text"
                              value={row.reason}
                              onChange={(e) =>
                                setReturnRows((prev) =>
                                  prev.map((r) =>
                                    r.rowId === row.rowId ? { ...r, reason: e.target.value } : r
                                  )
                                )
                              }
                              className="w-full p-1.5 border border-slate-200 rounded-lg bg-white text-[11px]"
                            />
                          </td>
                          <td className="px-2 py-2 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                setReturnRows((prev) => prev.filter((r) => r.rowId !== row.rowId))
                              }
                              className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSubmittingReturn || returnRows.length === 0}
                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white text-xs font-black flex items-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>
                  {isSubmittingReturn
                    ? 'Memproses Retur...'
                    : 'Konfirmasi Retur & Kurangi Stok Titipan'}
                </span>
              </button>
            </div>
          </form>

          {/* Riwayat Retur Konsinyasi */}
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-black text-slate-900">
              Riwayat Retur Konsinyasi ({returns.length})
            </h3>
            <div className="overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase font-black text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-3.5 py-2.5">No. Retur &amp; Tanggal</th>
                    <th className="px-3.5 py-2.5">Penitip</th>
                    <th className="px-3.5 py-2.5">Alasan</th>
                    <th className="px-3.5 py-2.5 text-center">Total Qty</th>
                    <th className="px-3.5 py-2.5 text-right">Nilai Retur (Setor)</th>
                    <th className="px-3.5 py-2.5 text-center">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {returns.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                        Belum ada riwayat retur barang konsinyasi.
                      </td>
                    </tr>
                  ) : (
                    returns.map((ret) => {
                      const open = expandedReturnId === ret.id;
                      return (
                        <React.Fragment key={ret.id}>
                          <tr className="hover:bg-slate-50/70">
                            <td className="px-3.5 py-2.5">
                              <p className="font-mono font-black text-rose-700">{ret.returnNo}</p>
                              <p className="text-[11px] text-slate-500">
                                {ret.date} {ret.time}
                              </p>
                            </td>
                            <td className="px-3.5 py-2.5 font-extrabold text-slate-900">
                              {ret.consignorName}
                            </td>
                            <td className="px-3.5 py-2.5 text-slate-600">{ret.reason || '-'}</td>
                            <td className="px-3.5 py-2.5 text-center font-bold">
                              {ret.totalQtyKecil} unit ({ret.items.length} SKU)
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-black text-rose-700">
                              {formatRp(ret.totalSetorValue)}
                            </td>
                            <td className="px-3.5 py-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => setExpandedReturnId(open ? null : ret.id)}
                                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-rose-100 text-slate-700 text-[11px] font-bold cursor-pointer"
                              >
                                {open ? 'Tutup' : 'Detail'}
                              </button>
                            </td>
                          </tr>
                          {open && (
                            <tr className="bg-rose-50/40">
                              <td colSpan={6} className="px-4 py-3">
                                <div className="bg-white rounded-xl border border-rose-200 overflow-hidden">
                                  <table className="w-full text-[11px]">
                                    <thead className="bg-rose-50 text-rose-800 text-[10px] font-black uppercase">
                                      <tr>
                                        <th className="px-3 py-2 text-left">Produk</th>
                                        <th className="px-3 py-2 text-left">Batch &amp; ED</th>
                                        <th className="px-3 py-2 text-center">Qty</th>
                                        <th className="px-3 py-2 text-right">Subtotal Setor</th>
                                        <th className="px-3 py-2 text-left">Alasan</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {ret.items.map((it, idx) => (
                                        <tr key={`${ret.id}-${idx}`}>
                                          <td className="px-3 py-2 font-bold">{it.name}</td>
                                          <td className="px-3 py-2 font-mono">
                                            {it.batchNo} • ED: {it.expDate || '-'}
                                          </td>
                                          <td className="px-3 py-2 text-center font-bold">
                                            {it.qtyKecil} {it.unit}
                                          </td>
                                          <td className="px-3 py-2 text-right font-black">
                                            {formatRp(it.subtotalSetor)}
                                          </td>
                                          <td className="px-3 py-2 text-slate-500">{it.reason}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================================== */}
      {/* TAB 5: PRODUK KONSINYASI AKTIF & SKEMA SQL SUPABASE                     */}
      {/* ======================================================================== */}
      {activeSubTab === 'produk' && (
        <div className="space-y-5">
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  Daftar Produk Berstatus Konsinyasi ({consignmentMedicines.length} SKU)
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Seluruh produk lain tetap berstatus default <strong>MILIK_SENDIRI</strong>. Anda dapat menandai produk lama atau mengedit harga setor &amp; penitip di sini.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <div ref={tagMedBoxRef} className="relative w-64 sm:w-72">
                    <div className="relative flex items-center">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                      <input
                        type="text"
                        autoComplete="off"
                        placeholder="Tandai Obat Master Jadi Konsinyasi..."
                        value={tagMedSearchQuery}
                        onFocus={() => setIsTagMedDropdownOpen(true)}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setTagMedSearchQuery(nextVal);
                          setIsTagMedDropdownOpen(true);
                          const exact = nonConsignmentMedicines.find(
                            (m) => m.name.toLowerCase() === nextVal.trim().toLowerCase()
                          );
                          setTagExistingMedId(exact ? exact.id : '');
                        }}
                        onKeyDown={(e) => {
                          const visible = filteredTagMedicines.slice(0, 40);
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            if (!isTagMedDropdownOpen) {
                              setIsTagMedDropdownOpen(true);
                            } else if (visible.length > 0) {
                              setTagMedHighlightIdx((prev) => (prev + 1) % visible.length);
                            }
                          } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            if (!isTagMedDropdownOpen) {
                              setIsTagMedDropdownOpen(true);
                            } else if (visible.length > 0) {
                              setTagMedHighlightIdx((prev) =>
                                prev <= 0 ? visible.length - 1 : prev - 1
                              );
                            }
                          } else if (e.key === 'Enter') {
                            if (isTagMedDropdownOpen && visible.length > 0) {
                              e.preventDefault();
                              const picked = visible[tagMedHighlightIdx] || visible[0];
                              if (picked) {
                                setTagExistingMedId(picked.id);
                                setTagMedSearchQuery(picked.name);
                                setIsTagMedDropdownOpen(false);
                              }
                            } else if (tagExistingMedId) {
                              e.preventDefault();
                              const med = medicines.find((m) => m.id === tagExistingMedId);
                              if (med) {
                                openEditOwnershipModal(med, true);
                                setTagExistingMedId('');
                                setTagMedSearchQuery('');
                              }
                            }
                          } else if (e.key === 'Escape') {
                            setIsTagMedDropdownOpen(false);
                          }
                        }}
                        className="w-full pl-8 pr-12 py-2 border border-slate-200 rounded-xl text-xs font-bold bg-white outline-none focus:ring-2 focus:ring-violet-500 placeholder:text-slate-400 placeholder:font-semibold"
                      />
                      <div className="absolute right-2 flex items-center gap-0.5">
                        {(tagMedSearchQuery || tagExistingMedId) && (
                          <button
                            type="button"
                            onClick={() => {
                              setTagExistingMedId('');
                              setTagMedSearchQuery('');
                              setIsTagMedDropdownOpen(true);
                            }}
                            aria-label="Hapus pencarian obat"
                            className="p-0.5 rounded text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setIsTagMedDropdownOpen((prev) => !prev)}
                          aria-label="Buka daftar obat master"
                          className="p-0.5 rounded text-slate-400 hover:text-violet-600 cursor-pointer"
                        >
                          <ChevronDown
                            className={`w-3.5 h-3.5 transition-transform duration-150 ${
                              isTagMedDropdownOpen ? 'rotate-180 text-violet-600' : ''
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    {isTagMedDropdownOpen && (
                      <div
                        role="listbox"
                        aria-label="Daftar Obat Master untuk Konsinyasi"
                        className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden"
                      >
                        <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between text-[10px] font-bold text-slate-500">
                          <span>Obat Master ({nonConsignmentMedicines.length} SKU)</span>
                          {tagMedSearchQuery.trim() && (
                            <span className="text-violet-700 font-extrabold">
                              {filteredTagMedicines.length} cocok
                            </span>
                          )}
                        </div>
                        <div className="max-h-60 overflow-y-auto custom-scrollbar divide-y divide-slate-100">
                          {filteredTagMedicines.length === 0 ? (
                            <div className="px-3 py-4 text-center text-[11px] text-slate-400">
                              {nonConsignmentMedicines.length === 0
                                ? 'Seluruh produk master sudah berstatus konsinyasi.'
                                : `Obat "${tagMedSearchQuery.trim()}" tidak ditemukan.`}
                            </div>
                          ) : (
                            filteredTagMedicines.slice(0, 40).map((m, idx) => {
                              const isSelected = m.id === tagExistingMedId;
                              const isHighlighted = idx === tagMedHighlightIdx;
                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  role="option"
                                  aria-selected={isSelected}
                                  onMouseEnter={() => setTagMedHighlightIdx(idx)}
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    setTagExistingMedId(m.id);
                                    setTagMedSearchQuery(m.name);
                                    setIsTagMedDropdownOpen(false);
                                  }}
                                  className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                                    isSelected
                                      ? 'bg-violet-50'
                                      : isHighlighted
                                      ? 'bg-slate-50'
                                      : 'bg-white hover:bg-slate-50'
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <p className="font-extrabold text-xs text-slate-800 truncate">
                                      {m.name}
                                    </p>
                                    <p className="text-[10px] text-slate-500 truncate mt-0.5">
                                      Stok: <strong>{m.stock}</strong> {m.satuanKecil || m.unit} • HPP:{' '}
                                      {formatRp(m.hpp)}
                                      {m.category ? ` • ${m.category}` : ''}
                                    </p>
                                  </div>
                                  {isSelected && (
                                    <Check className="w-4 h-4 text-violet-600 shrink-0" />
                                  )}
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={!tagExistingMedId}
                    onClick={() => {
                      const med = medicines.find((m) => m.id === tagExistingMedId);
                      if (med) {
                        openEditOwnershipModal(med, true);
                        setTagExistingMedId('');
                        setTagMedSearchQuery('');
                      }
                    }}
                    className="px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-40 text-white text-xs font-extrabold cursor-pointer shrink-0"
                  >
                    Tandai
                  </button>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    placeholder="Cari SKU konsinyasi..."
                    value={prodSearch}
                    onChange={(e) => setProdSearch(e.target.value)}
                    className="pl-8 pr-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-violet-500"
                  />
                </div>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase font-black text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-3.5 py-2.5">Produk</th>
                    <th className="px-3.5 py-2.5">Penitip</th>
                    <th className="px-3.5 py-2.5">Batch FEFO &amp; ED</th>
                    <th className="px-3 py-2.5 text-center">Stok Sisa</th>
                    <th className="px-3 py-2.5 text-right">Harga Setor</th>
                    <th className="px-3 py-2.5 text-right">Harga Jual POS</th>
                    <th className="px-3 py-2.5 text-right">Nilai Titipan</th>
                    <th className="px-3 py-2.5 text-center">Ubah</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredConsignmentMeds.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                        Belum ada produk berstatus KONSINYASI. Gunakan form Penerimaan Titipan atau tombol &ldquo;Tandai&rdquo; di atas.
                      </td>
                    </tr>
                  ) : (
                    filteredConsignmentMeds.map((med) => {
                      const setorUnit = resolveConsignmentSetorPerUnit(med);
                      const batches = getNormalizedBatches(med, false);
                      return (
                        <tr key={med.id} className="hover:bg-slate-50/70">
                          <td className="px-3.5 py-2.5">
                            <p className="font-extrabold text-slate-900">{med.name}</p>
                            <p className="text-[10px] text-slate-400">
                              {med.id} • {med.category}
                              {med.rack ? ` • Rak ${med.rack}` : ''}
                            </p>
                          </td>
                          <td className="px-3.5 py-2.5">
                            <p className="font-bold text-violet-700 flex items-center gap-1">
                              <Building2 className="w-3.5 h-3.5" />
                              {med.consignorName || med.supplier || 'Belum Ditentukan'}
                            </p>
                            <span className="text-[10px] text-slate-400">
                              {med.consignorType || 'SUPPLIER'}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="space-y-0.5">
                              {batches.slice(0, 2).map((b, i) => (
                                <p key={b.id || i} className="font-mono text-[11px] text-slate-600">
                                  {b.batchNo} • ED: {b.expDate || '-'} ({b.stock})
                                </p>
                              ))}
                              {batches.length > 2 && (
                                <p className="text-[10px] text-violet-600 font-bold flex items-center gap-1">
                                  <Layers className="w-3 h-3" /> +{batches.length - 2} batch FEFO lain
                                </p>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-center font-black text-slate-900">
                            {med.stock} {med.satuanKecil || med.unit}
                          </td>
                          <td className="px-3 py-2.5 text-right font-bold text-violet-700">
                            {formatRp(setorUnit)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-bold text-slate-700">
                            {formatRp(med.sellPrice)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-black text-slate-900">
                            {formatRp(Math.max(0, med.stock) * setorUnit)}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <button
                              type="button"
                              onClick={() => openEditOwnershipModal(med)}
                              className="p-1.5 rounded-lg bg-slate-100 hover:bg-violet-100 text-slate-600 hover:text-violet-700 cursor-pointer"
                              title="Edit Penitip / Harga Setor / Status Kepemilikan"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Supabase SQL Migration Card */}
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Database className="w-5 h-5 text-violet-600 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    Skema SQL Supabase Konsinyasi (Idempotent / Aman Dijalankan Berulang)
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Menambahkan kolom opsional pada <code className="font-mono">master_obat</code> (default <code className="font-mono">MILIK_SENDIRI</code>) dan 4 tabel modular konsinyasi tanpa merubah data lama.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowSqlPanel((v) => !v)}
                  className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-extrabold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {showSqlPanel ? 'Sembunyikan SQL' : 'Tampilkan SQL'}
                </button>
                <button
                  type="button"
                  onClick={handleCopySql}
                  className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedSql ? 'Tersalin!' : 'Salin SQL'}</span>
                </button>
              </div>
            </div>
            {showSqlPanel && (
              <pre className="p-4 rounded-2xl bg-slate-950 text-emerald-300 text-[11px] font-mono overflow-x-auto max-h-80 custom-scrollbar leading-relaxed">
                {CONSIGNMENT_SUPABASE_SQL}
              </pre>
            )}
          </div>
        </div>
      )}

      {/* ======================================================================== */}
      {/* MODAL: PELUNASAN KEWAJIBAN PENITIP                                      */}
      {/* ======================================================================== */}
      {isSettleModalOpen && selectedLedgerEntries.length > 0 && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-50 p-3">
          <div className="bg-white rounded-3xl w-full max-w-lg shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <h3 className="text-sm font-black">Catat Pelunasan Konsinyasi ke Penitip</h3>
              <button
                type="button"
                onClick={() => setIsSettleModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleConfirmSettlement} className="p-5 space-y-4 text-xs">
              <div className="p-3.5 rounded-2xl bg-violet-50 border border-violet-200 space-y-1">
                <p className="text-[11px] text-violet-600 font-bold">Penitip / Penerima Pembayaran</p>
                <p className="text-sm font-black text-violet-950">
                  {selectedLedgerEntries[0].consignorName}
                </p>
                <p className="text-[11px] text-violet-700">
                  {selectedLedgerEntries.length} item terjual dipilih • Total sisa kewajiban:{' '}
                  <strong>{formatRp(selectedLedgerRemainingSum)}</strong>
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal Bayar *</label>
                  <input
                    type="date"
                    required
                    value={settleDate}
                    onChange={(e) => setSettleDate(e.target.value)}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Metode Pembayaran *</label>
                  <select
                    value={settleMethod}
                    onChange={(e) => setSettleMethod(e.target.value)}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold bg-white"
                  >
                    {settlementPaymentOptions.length === 0 ? (
                      <option value="">-- Belum ada metode di Menu Metode Pembayaran --</option>
                    ) : (
                      settlementPaymentOptions.map((opt) => (
                        <option key={opt.method.id} value={opt.value}>
                          {opt.optionLabel}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Nominal Pelunasan (Rp) *
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  max={selectedLedgerRemainingSum}
                  value={settleAmount}
                  onChange={(e) => setSettleAmount(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full p-2.5 border border-slate-200 rounded-xl font-black text-base text-emerald-700"
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  Bisa dibayar penuh atau sebagian (dialokasikan berurutan ke item yang dipilih). Otomatis tercatat sebagai arus kas keluar kategori &ldquo;Pelunasan Konsinyasi&rdquo;.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">No. Referensi / Bukti</label>
                  <input
                    type="text"
                    placeholder="No. bukti transfer / kwitansi"
                    value={settleRefNo}
                    onChange={(e) => setSettleRefNo(e.target.value)}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Catatan</label>
                  <input
                    type="text"
                    placeholder="Keterangan pelunasan periode..."
                    value={settleNotes}
                    onChange={(e) => setSettleNotes(e.target.value)}
                    className="w-full p-2.5 border border-slate-200 rounded-xl"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsSettleModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingSettle}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black cursor-pointer"
                >
                  {isSubmittingSettle ? 'Menyimpan...' : 'Konfirmasi Pelunasan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================================== */}
      {/* MODAL: EDIT STATUS KEPEMILIKAN & PENITIP PRODUK                         */}
      {/* ======================================================================== */}
      {editingMedOwnership && (() => {
        const setorHpp = Math.max(0, Math.round(Number(editOwnershipForm.consignmentCostPerUnit) || 0));
        const sellReg = Math.max(0, Math.round(Number(editOwnershipForm.sellPrice) || 0));
        const sellKlinik = Math.max(
          0,
          Math.round(
            Number(editOwnershipForm.syncAllTiers ? sellReg : editOwnershipForm.sellPriceKlinik) || 0
          )
        );
        const sellMitra = Math.max(
          0,
          Math.round(
            Number(editOwnershipForm.syncAllTiers ? sellReg : editOwnershipForm.sellPriceMitra) || 0
          )
        );
        const commissionRp = sellReg - setorHpp;
        const commissionPctExact = calcCommissionPercent(setorHpp, sellReg);
        const markupReg = calcMarkupPercent(setorHpp, sellReg);
        const unitLabel = editingMedOwnership.satuanKecil || editingMedOwnership.unit || 'Unit';

        return (
          <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-50 p-3 overflow-y-auto">
            <div className="bg-white rounded-3xl w-full max-w-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92vh] flex flex-col">
              <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between shrink-0">
                <h3 className="text-sm font-black">Pengaturan Kepemilikan &amp; Konsinyasi Produk</h3>
                <button
                  type="button"
                  onClick={() => setEditingMedOwnership(null)}
                  className="p-1 rounded-lg text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form
                onSubmit={handleSaveEditOwnership}
                className="p-5 space-y-4 text-xs overflow-y-auto custom-scrollbar flex-1"
              >
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="font-black text-slate-900">{editingMedOwnership.name}</p>
                    <p className="text-[11px] text-slate-500">
                      Stok: <strong>{editingMedOwnership.stock}</strong> {unitLabel} • HPP Master saat ini:{' '}
                      <strong>{formatRp(editingMedOwnership.hpp)}</strong>
                    </p>
                  </div>
                  <div className="text-[11px] text-slate-500 sm:text-right">
                    <span className="font-bold text-slate-700">
                      Harga Jual Master: {formatRp(editingMedOwnership.sellPrice)}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Status Kepemilikan</label>
                  <div className="grid grid-cols-2 gap-2">
                    {(['MILIK_SENDIRI', 'KONSINYASI'] as MedicineOwnershipType[]).map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setEditOwnershipForm((f) => ({ ...f, ownershipType: opt }))}
                        className={`p-2.5 rounded-xl border font-extrabold text-center cursor-pointer transition ${
                          editOwnershipForm.ownershipType === opt
                            ? opt === 'KONSINYASI'
                              ? 'bg-violet-600 text-white border-violet-600'
                              : 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {opt === 'KONSINYASI' ? 'Produk Konsinyasi' : 'Milik Sendiri (Default)'}
                      </button>
                    ))}
                  </div>
                </div>

                {editOwnershipForm.ownershipType === 'KONSINYASI' && (
                  <div className="space-y-3.5">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Nama Penitip (Supplier / PBF / Mitra) *
                      </label>
                      <ConsignorSearchInput
                        value={editOwnershipForm.consignorName}
                        selectedId={editOwnershipForm.consignorId}
                        selectedType={editOwnershipForm.consignorType}
                        suppliers={suppliers}
                        mitraList={mitraList}
                        extraNames={extraConsignorNames}
                        required
                        placeholder="Cari Supplier / PBF, Mitra, atau ketik..."
                        inputClassName="!border-slate-200"
                        onChange={(sel) =>
                          setEditOwnershipForm((f) => ({
                            ...f,
                            consignorId: sel.consignorId,
                            consignorName: sel.consignorName,
                            consignorType: sel.consignorType
                          }))
                        }
                      />
                    </div>

                    {/* Harga Setor (= HPP) & Harga Jual Utama */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">
                          Harga Setor / Satuan Kecil (Rp) = HPP *
                        </label>
                        <input
                          type="number"
                          min={0}
                          required
                          value={editOwnershipForm.consignmentCostPerUnit}
                          onChange={(e) => handleOwnershipSetorChange(Number(e.target.value))}
                          className="w-full p-2.5 border border-slate-200 rounded-xl font-mono font-extrabold bg-white focus:ring-2 focus:ring-violet-500 outline-none"
                        />
                        <p className="text-[10px] text-slate-500 mt-1">
                          Otomatis memperbarui nilai <strong>HPP</strong> di Master Obat.
                        </p>
                      </div>
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">
                          Harga Jual / {unitLabel} (Rp) *
                        </label>
                        <input
                          type="number"
                          min={0}
                          required
                          value={editOwnershipForm.sellPrice}
                          onChange={(e) => handleOwnershipSellPriceChange(Number(e.target.value))}
                          className="w-full p-2.5 border border-violet-300 rounded-xl font-mono font-extrabold bg-white focus:ring-2 focus:ring-violet-500 outline-none text-violet-900"
                        />
                        <p className="text-[10px] text-slate-500 mt-1">
                          Harga Jual Reguler / POS • Markup HPP:{' '}
                          <strong className={markupReg < 0 ? 'text-rose-600' : 'text-slate-700'}>
                            {markupReg}%
                          </strong>
                        </p>
                      </div>
                    </div>

                    {/* Komisi Apotek Otomatis (% dan Rp) */}
                    <div
                      className={`p-3.5 rounded-2xl border space-y-2.5 ${
                        commissionRp < 0
                          ? 'bg-rose-50/70 border-rose-200'
                          : 'bg-emerald-50/60 border-emerald-200'
                      }`}
                    >
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <span className="text-[11px] font-black uppercase tracking-wide text-slate-800">
                          Komisi / Margin Apotek Otomatis (per {unitLabel})
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-lg text-[10px] font-black ${
                            commissionRp < 0
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {commissionRp < 0
                            ? `Rugi ${formatRp(Math.abs(commissionRp))}`
                            : `${formatRp(commissionRp)} (${commissionPctExact}%)`}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">
                            Komisi Apotek (%)
                          </label>
                          <div className="relative">
                            <input
                              type="number"
                              min={0}
                              max={99.9}
                              step="0.1"
                              value={editOwnershipForm.consignmentCommissionPercent}
                              onChange={(e) =>
                                handleOwnershipCommissionPercentChange(Number(e.target.value))
                              }
                              className="w-full p-2.5 pr-8 border border-slate-200 rounded-xl font-mono font-extrabold bg-white focus:ring-2 focus:ring-emerald-500 outline-none"
                            />
                            <span className="absolute right-3 top-2.5 font-black text-slate-400">
                              %
                            </span>
                          </div>
                        </div>
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">
                            Komisi Apotek (Rp)
                          </label>
                          <div className="relative">
                            <span className="absolute left-3 top-2.5 font-bold text-slate-400">
                              Rp
                            </span>
                            <input
                              type="number"
                              value={commissionRp}
                              onChange={(e) =>
                                handleOwnershipCommissionRpChange(Number(e.target.value))
                              }
                              className={`w-full pl-9 pr-2.5 py-2.5 border border-slate-200 rounded-xl font-mono font-extrabold bg-white focus:ring-2 focus:ring-emerald-500 outline-none ${
                                commissionRp < 0 ? 'text-rose-600' : 'text-emerald-700'
                              }`}
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Sinkronisasi Harga Jual Bertingkat Master Obat */}
                    <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <p className="font-black text-[11px] uppercase tracking-wide text-slate-800">
                            Sinkronisasi Harga Jual Bertingkat (Master Obat)
                          </p>
                          <p className="text-[10px] text-slate-500">
                            Saat disimpan, HPP &amp; seluruh harga jual bertingkat di Master Obat langsung mengikuti form ini.
                          </p>
                        </div>
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-violet-700 cursor-pointer shrink-0 select-none">
                          <input
                            type="checkbox"
                            checked={editOwnershipForm.syncAllTiers}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setEditOwnershipForm((f) => ({
                                ...f,
                                syncAllTiers: checked,
                                ...(checked
                                  ? {
                                      sellPriceKlinik: f.sellPrice,
                                      sellPriceMitra: f.sellPrice
                                    }
                                  : {})
                              }));
                            }}
                            className="w-4 h-4 accent-violet-600 rounded cursor-pointer"
                          />
                          <span>Samakan semua tier</span>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                          <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">
                            Tier 1: Reguler / POS
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={sellReg}
                            onChange={(e) => handleOwnershipSellPriceChange(Number(e.target.value))}
                            className="w-full p-2 border border-slate-200 rounded-lg font-mono font-extrabold text-slate-900 bg-slate-50/50 focus:bg-white focus:ring-2 focus:ring-violet-500 outline-none"
                          />
                          <p className="text-[10px] text-slate-500 mt-1">
                            Komisi:{' '}
                            <strong
                              className={
                                sellReg - setorHpp < 0 ? 'text-rose-600' : 'text-emerald-700'
                              }
                            >
                              {formatRp(sellReg - setorHpp)} ({calcCommissionPercent(setorHpp, sellReg)}%)
                            </strong>
                          </p>
                        </div>

                        <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                          <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">
                            Tier 2: Klinik / Dokter
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={sellKlinik}
                            onChange={(e) => {
                              const val = Math.max(0, Math.round(Number(e.target.value) || 0));
                              setEditOwnershipForm((f) => ({
                                ...f,
                                syncAllTiers: false,
                                sellPriceKlinik: val
                              }));
                            }}
                            className="w-full p-2 border border-slate-200 rounded-lg font-mono font-extrabold text-slate-900 bg-white focus:ring-2 focus:ring-violet-500 outline-none"
                          />
                          <p className="text-[10px] text-slate-500 mt-1">
                            Komisi:{' '}
                            <strong
                              className={
                                sellKlinik - setorHpp < 0 ? 'text-rose-600' : 'text-emerald-700'
                              }
                            >
                              {formatRp(sellKlinik - setorHpp)} ({calcCommissionPercent(setorHpp, sellKlinik)}%)
                            </strong>
                          </p>
                        </div>

                        <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                          <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">
                            Tier 3: Mitra / Grosir
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={sellMitra}
                            onChange={(e) => {
                              const val = Math.max(0, Math.round(Number(e.target.value) || 0));
                              setEditOwnershipForm((f) => ({
                                ...f,
                                syncAllTiers: false,
                                sellPriceMitra: val
                              }));
                            }}
                            className="w-full p-2 border border-slate-200 rounded-lg font-mono font-extrabold text-slate-900 bg-white focus:ring-2 focus:ring-violet-500 outline-none"
                          />
                          <p className="text-[10px] text-slate-500 mt-1">
                            Komisi:{' '}
                            <strong
                              className={
                                sellMitra - setorHpp < 0 ? 'text-rose-600' : 'text-emerald-700'
                              }
                            >
                              {formatRp(sellMitra - setorHpp)} ({calcCommissionPercent(setorHpp, sellMitra)}%)
                            </strong>
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-xl bg-violet-50 border border-violet-200 text-[11px] text-violet-800 flex items-start gap-2">
                      <Info className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        <strong>Harga Setor / Satuan Kecil (Rp) = HPP.</strong> Saat klik Simpan Perubahan, data HPP, HNA Besar, dan seluruh harga jual bertingkat (Reguler, Klinik, Mitra) di Master Obat otomatis mengikuti harga pada form ini.
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setEditingMedOwnership(null)}
                    className="px-4 py-2 rounded-xl border border-slate-200 font-bold text-slate-600 cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-black cursor-pointer"
                  >
                    Simpan Perubahan
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MASTER MEDICINE FORM MODAL (NEW CONSIGNMENT PRODUCT) */}
      <MasterMedicineFormModal
        isOpen={isNewMedModalOpen}
        onClose={() => setIsNewMedModalOpen(false)}
        medicines={medicines}
        suppliers={suppliers}
        mitraList={mitraList}
        activeRole={activeRole}
        branchId={branchId}
        initialName={medSearchQuery}
        initialSupplier={resolvedReceiptConsignor.name}
        initialOwnershipType="KONSINYASI"
        initialConsignorId={resolvedReceiptConsignor.id}
        initialConsignorName={resolvedReceiptConsignor.name}
        initialConsignorType={resolvedReceiptConsignor.type}
        isDemoSandbox={isDemoSandbox}
        onAddMedicine={onAddMedicine}
        onSaved={(savedMed, notice) => {
          addMedicineToReceiptRows(savedMed);
          if (notice) showBanner(notice.type, notice.message);
        }}
      />
    </div>
  );
};
