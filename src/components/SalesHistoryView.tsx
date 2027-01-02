import React, { useState, useMemo, useRef, useEffect } from 'react';
import { demoSetItem } from '../utils/demoSandbox';
import {
  Search,
  Calendar,
  Plus,
  Printer,
  Ban,
  RotateCcw,
  FileText,
  DollarSign,
  TrendingUp,
  Receipt,
  Eye,
  CheckCircle,
  XCircle,
  AlertCircle,
  Clock,
  Trash2,
  X,
  Building,
  User,
  Phone,
  MapPin,
  CalendarDays,
  ExternalLink,
  Database,
  RefreshCw,
  Code,
  CheckCircle2,
  Copy,
  Check,
  ArrowRightLeft,
  Package,
  ShoppingBag,
  ShieldCheck,
  Edit2,
  Save,
  CalendarClock,
  MessageCircle,
  Send,
  Download,
  Loader2,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import {
  Transaction,
  Medicine,
  StockMutation,
  CartItem,
  Branch,
  Staff,
  Mitra,
  Patient,
  RMERecord,
  EPrescription,
  SalesDiscount,
  isOwnerAdminRole
} from '../types';
import { SalesPerItemTab } from './SalesPerItemTab';
import { SalesPeriodTab } from './SalesPeriodTab';
import { useFacilityProfiles, formatPharmacyAddress } from '../utils/facilityProfileHelper';
import {
  getInvoicePaymentMethods,
  formatInvoicePaymentLabel,
  PAYMENT_TERM_PRESETS,
  resolvePaymentMethodTerm,
  parsePaymentTermDays,
  isTempoPaymentMethodConfig
} from '../utils/paymentMethodHelper';
import { openPrintWindow } from '../utils/printHelper';
import {
  getMedicineUnitOptions as getMedicineUnitOptionsList,
  resolveMedicineUnitFactor
} from '../utils/unitConversionHelper';
import { resolveMitraPriceForUnit } from '../utils/batchHelper';
import { evaluate24HourEditWindow } from '../utils/apjEditApprovalGuard';
import { ApjOver24hApprovalModal, ApjApprovalResult } from './ApjOver24hApprovalModal';
import { SalesMedicineCorrectionModal } from './SalesMedicineCorrectionModal';
import { PaginationControls } from './PaginationControls';
import {
  summarizeTransactionForDocument,
  getDefaultKwitansiKeterangan,
  isJasaCartItem
} from '../utils/transactionPrintHelper';
import { calculateFacilityShareForCartItem } from '../utils/serviceFeeHelper';
import {
  reconcileTransactionWithMedicineHppGuard,
  resolveGuardedTransactionItemUnitHpp
} from '../utils/hppConversionGuard';
import { validateSalesBelowHpp, SalesHppChannel } from '../utils/salesHppGuard';
import { compareTransactionDateTimeDesc } from '../utils/dateSortHelper';
import {
  SUPABASE_TRANSACTIONS_SQL_SCHEMA,
  DEFAULT_SALES_TABLE,
  getSupabaseConfig,
  setSupabaseConfig,
  isOpeningReceivableTransaction
} from '../utils/supabaseClient';
import { normalizeWhatsappPhone } from '../utils/purchaseOrderWhatsapp';
import {
  SalesInvoicePdfPreviewData,
  createSalesInvoicePdfPreview,
  downloadSalesInvoicePdf,
  sendSalesInvoiceViaWhatsapp
} from '../utils/salesInvoiceWhatsapp';

interface SalesHistoryViewProps {
  transactions: Transaction[];
  onUpdateTransaction: (updated: Transaction) => void;
  onCorrectTransactionItems?: (payload: {
    transactionId: string;
    nextItems: CartItem[];
    reason: string;
    explicitSwaps: { oldMedicineId: string; oldName: string; newItem: CartItem }[];
  }) => { success: boolean; message: string };
  onChangeTransactionDate?: (payload: {
    transactionId: string;
    newDateYmd: string;
    reason?: string;
  }) => {
    success: boolean;
    message: string;
    updatedMutationCount?: number;
    updatedFeeCount?: number;
    updatedConsignmentCount?: number;
  };
  onAddTransaction: (trx: Transaction, mutations: StockMutation[], previousDraftId?: string) => void;
  onSaveDraftInvoice?: (draftTrx: Transaction, previousDraftId?: string) => void;
  onDeleteDraftInvoice?: (
    draftId: string
  ) => Promise<{ success: boolean; message: string }> | { success: boolean; message: string };
  medicines: Medicine[];
  onRestockFromCancelOrReturn: (items: CartItem[], reason: string, refNo: string, type: 'Batal' | 'Retur') => void;
  currentBranch: Branch;
  branches?: Branch[];
  staffList?: Staff[];
  userName: string;
  mitraList?: Mitra[];
  patients?: Patient[];
  rmeRecords?: RMERecord[];
  prescriptions?: EPrescription[];
  activeRole?: string;
  onDeleteTransactions?: (ids: string[], snapshots?: Transaction[]) =>
    | void
    | Promise<{
        success?: boolean;
        needsTableSetup?: boolean;
        isDemo?: boolean;
        restoredMedicineCount?: number;
        restoredUnitsTotal?: number;
        error?: string;
      }>;
  onSyncSupabase?: () => Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }>;
  needsTableSetup?: boolean;
  isDemoSandbox?: boolean;
  inspectTransactionId?: string | null;
  onClearInspectTransaction?: () => void;
  initialSubTab?: 'riwayat' | 'periode' | 'per-item' | 'pesanan-penjualan';
  pesananPenjualanNode?: React.ReactNode;
  pendingPesananCount?: number;
  salesDiscounts?: SalesDiscount[];
}

// Terbilang helper in Indonesian
function terbilangRupiah(n: number): string {
  const rounded = Math.round(Math.abs(n));
  if (rounded === 0) return 'Nol Rupiah';
  
  const bil = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
  
  function convert(x: number): string {
    if (x < 12) return bil[x];
    if (x < 20) return convert(x - 10) + ' Belas';
    if (x < 100) return convert(Math.floor(x / 10)) + ' Puluh ' + convert(x % 10);
    if (x < 200) return 'Seratus ' + convert(x - 100);
    if (x < 1000) return convert(Math.floor(x / 100)) + ' Ratus ' + convert(x % 100);
    if (x < 2000) return 'Seribu ' + convert(x - 1000);
    if (x < 1000000) return convert(Math.floor(x / 1000)) + ' Ribu ' + convert(x % 1000);
    if (x < 1000000000) return convert(Math.floor(x / 1000000)) + ' Juta ' + convert(x % 1000000);
    return convert(Math.floor(x / 1000000000)) + ' Milyar ' + convert(x % 1000000000);
  }

  return convert(rounded).trim().replace(/\s+/g, ' ') + ' Rupiah';
}

interface NewInvoiceItem {
  medicineId: string;
  name: string;
  kekuatan: string;
  batchNo: string;
  expDate: string;
  unit: string;
  unitOptions: string[];
  availableStock: number;
  qty: number;
  price: number;
  discount: number;
  discountType: 'percent' | 'nominal';
  subtotal: number;
  hpp: number;
}

export const SalesHistoryView: React.FC<SalesHistoryViewProps> = ({
  transactions,
  onUpdateTransaction,
  onCorrectTransactionItems,
  onChangeTransactionDate,
  onAddTransaction,
  onSaveDraftInvoice,
  onDeleteDraftInvoice,
  medicines,
  onRestockFromCancelOrReturn,
  currentBranch,
  branches = [],
  staffList = [],
  userName,
  mitraList = [],
  patients = [],
  rmeRecords = [],
  prescriptions = [],
  activeRole = 'APJ / Owner',
  onDeleteTransactions,
  onSyncSupabase,
  needsTableSetup = false,
  isDemoSandbox = false,
  inspectTransactionId = null,
  onClearInspectTransaction,
  initialSubTab = 'riwayat',
  pesananPenjualanNode,
  pendingPesananCount = 0,
  salesDiscounts = []
}) => {
  const { pharmacyProfile, apjProfile } = useFacilityProfiles();
  const pharmacyFullAddress = formatPharmacyAddress(pharmacyProfile);
  const invoicePaymentMethods = useMemo(
    () => getInvoicePaymentMethods(pharmacyProfile),
    [pharmacyProfile]
  );
  const invoicePaymentOptions = useMemo(() => {
    const seen = new Set<string>();
    return invoicePaymentMethods
      .map((m) => {
        const value = formatInvoicePaymentLabel(m);
        return {
          method: m,
          value
        };
      })
      .filter((entry) => {
        if (!entry.value || seen.has(entry.value)) return false;
        seen.add(entry.value);
        return true;
      });
  }, [invoicePaymentMethods]);
  const preferredInvoiceOption = useMemo(() => {
    return (
      invoicePaymentOptions.find((o) => o.method.category === 'TRANSFER') ||
      invoicePaymentOptions[0]
    );
  }, [invoicePaymentOptions]);
  const preferredInvoicePaymentValue = preferredInvoiceOption?.value || '';
  const preferredInvoiceTerm = useMemo(
    () => resolvePaymentMethodTerm(preferredInvoiceOption?.method, preferredInvoicePaymentValue),
    [preferredInvoiceOption, preferredInvoicePaymentValue]
  );
  const isSuperAdmin = isOwnerAdminRole(activeRole);
  const [activeSubTab, setActiveSubTab] = useState<'riwayat' | 'periode' | 'per-item' | 'pesanan-penjualan'>(
    initialSubTab
  );
  useEffect(() => {
    setActiveSubTab(initialSubTab);
  }, [initialSubTab]);
  const [selectedTrxIds, setSelectedTrxIds] = useState<string[]>([]);
  const [expandedRincianTrxIds, setExpandedRincianTrxIds] = useState<Record<string, boolean>>({});
  const [expandedFixJalurTrxIds, setExpandedFixJalurTrxIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteModalOpen, setConfirmDeleteModalOpen] = useState(false);
  const [isDeletingTrx, setIsDeletingTrx] = useState(false);

  // Supabase sync & inline notification states
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncToast, setSyncToast] = useState<{
    type: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);
  const [showSchemaModal, setShowSchemaModal] = useState(false);
  const [copiedSchema, setCopiedSchema] = useState(false);
  const [salesTableInput, setSalesTableInput] = useState(
    () => getSupabaseConfig().salesTable || DEFAULT_SALES_TABLE
  );
  const [invoiceErrorMsg, setInvoiceErrorMsg] = useState<string | null>(null);
  const [cancelErrorMsg, setCancelErrorMsg] = useState<string | null>(null);

  // WhatsApp PDF Faktur Penjualan Preview & Delivery States
  const [sendingWaTrxId, setSendingWaTrxId] = useState<string | null>(null);
  const [waInvoiceModal, setWaInvoiceModal] = useState<SalesInvoicePdfPreviewData | null>(null);
  const [waInvoicePhoneInput, setWaInvoicePhoneInput] = useState('');
  const [waInvoiceMessageInput, setWaInvoiceMessageInput] = useState('');
  const [waInvoiceMessageEdited, setWaInvoiceMessageEdited] = useState(false);
  const [waInvoiceTab, setWaInvoiceTab] = useState<'pdf' | 'summary'>('pdf');
  const [isSendingWaInvoice, setIsSendingWaInvoice] = useState(false);
  const [isRefreshingWaPdf, setIsRefreshingWaPdf] = useState(false);

  useEffect(() => {
    const activeUrl = waInvoiceModal?.previewUrl;
    return () => {
      if (activeUrl) {
        URL.revokeObjectURL(activeUrl);
      }
    };
  }, [waInvoiceModal?.previewUrl]);

  const handleOpenWaInvoicePreview = async (trx: Transaction) => {
    if (sendingWaTrxId === trx.id) return;
    setSendingWaTrxId(trx.id);
    try {
      // Selalu ambil snapshot transaksi terbaru dari state transactions agar PDF sesuai update terakhir
      const latestTrx = transactions.find((item) => item.id === trx.id) || trx;
      const preview = await createSalesInvoicePdfPreview(latestTrx, {
        pharmacyProfile,
        apjProfile,
        fallbackCashierName: userName,
        mitraList,
        patients
      });
      setWaInvoiceModal(preview);
      setWaInvoicePhoneInput(preview.rawPhone);
      setWaInvoiceMessageInput(preview.defaultMessage);
      setWaInvoiceMessageEdited(false);
      setWaInvoiceTab('pdf');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal membuat pratinjau PDF faktur penjualan.';
      setSyncToast({
        type: 'error',
        message: `Gagal menyiapkan PDF Faktur Penjualan: ${msg}`
      });
    } finally {
      setSendingWaTrxId(null);
    }
  };

  const handleRefreshWaInvoicePdf = async () => {
    if (!waInvoiceModal || isRefreshingWaPdf) return;
    setIsRefreshingWaPdf(true);
    try {
      const latestTrx =
        transactions.find((item) => item.id === waInvoiceModal.trx.id) || waInvoiceModal.trx;
      const refreshed = await createSalesInvoicePdfPreview(latestTrx, {
        pharmacyProfile,
        apjProfile,
        fallbackCashierName: userName,
        mitraList,
        patients
      });
      setWaInvoiceModal(refreshed);
      if (!waInvoiceMessageEdited) {
        setWaInvoiceMessageInput(refreshed.defaultMessage);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal memperbarui pratinjau PDF faktur penjualan.';
      setSyncToast({
        type: 'error',
        message: msg
      });
    } finally {
      setIsRefreshingWaPdf(false);
    }
  };

  const handleCloseWaInvoiceModal = () => {
    if (isSendingWaInvoice) return;
    setWaInvoiceModal(null);
    setWaInvoicePhoneInput('');
    setWaInvoiceMessageInput('');
    setWaInvoiceMessageEdited(false);
  };

  const handleConfirmSendWaInvoice = async () => {
    if (!waInvoiceModal || isSendingWaInvoice) return;
    setIsSendingWaInvoice(true);
    try {
      // Regenerasi PDF segar dari data transaksi & profil apotek/rekening terbaru tepat sebelum dikirim
      const latestTrx =
        transactions.find((item) => item.id === waInvoiceModal.trx.id) || waInvoiceModal.trx;
      const result = await sendSalesInvoiceViaWhatsapp(latestTrx, {
        pharmacyProfile,
        apjProfile,
        fallbackCashierName: userName,
        mitraList,
        patients,
        customPhone: waInvoicePhoneInput,
        customMessage: waInvoiceMessageInput
      });

      if (result.mode === 'cancelled') {
        return;
      }

      const custLabel = waInvoiceModal.resolvedCustomerName;
      setWaInvoiceModal(null);
      setWaInvoicePhoneInput('');
      setWaInvoiceMessageInput('');
      setWaInvoiceMessageEdited(false);

      if (result.mode === 'web-share') {
        setSyncToast({
          type: 'success',
          message: `PDF ${result.fileName} siap dibagikan ke ${custLabel} melalui WhatsApp.`
        });
      } else if (result.phone) {
        setSyncToast({
          type: 'success',
          message: `PDF ${result.fileName} otomatis diunduh & WhatsApp ke ${custLabel} (${result.displayPhone || result.phone}) dibuka. Lampirkan/seret file PDF ke chat pelanggan.`
        });
      } else {
        setSyncToast({
          type: 'warning',
          message: `PDF ${result.fileName} diunduh & WhatsApp dibuka, namun nomor WA pelanggan "${custLabel}" belum diisi. Pilih kontak pelanggan di WhatsApp lalu lampirkan PDF.`
        });
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal mengirim faktur penjualan ke WhatsApp.';
      setSyncToast({
        type: 'error',
        message: `Gagal mengirim ke WhatsApp: ${msg}`
      });
    } finally {
      setIsSendingWaInvoice(false);
    }
  };

  const handleRunSupabaseSync = async () => {
    if (!onSyncSupabase) return;
    setIsSyncing(true);
    setSyncToast(null);
    try {
      const res = await onSyncSupabase();
      if (res.isDemo) {
        setSyncToast({
          type: 'warning',
          message: 'Mode Demo / Sandbox aktif. Sinkronisasi ke Supabase produksi dinonaktifkan otomatis.'
        });
      } else if (res.success) {
        setSyncToast({
          type: 'success',
          message: `Sinkronisasi 2-arah berhasil! Total ${res.count ?? transactions.length} riwayat & faktur penjualan tersinkron dengan Supabase.`
        });
      } else if (res.needsTableSetup) {
        setSyncToast({
          type: 'warning',
          message: `Tabel "${salesTableInput || DEFAULT_SALES_TABLE}" belum dibuat di Supabase. Salin skrip SQL pada modal Skema SQL.`
        });
        setShowSchemaModal(true);
      } else {
        setSyncToast({
          type: 'error',
          message: res.error || 'Gagal menyinkronkan data riwayat & faktur penjualan ke Supabase.'
        });
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSaveTableName = (e: React.FormEvent) => {
    e.preventDefault();
    if (isDemoSandbox) return;
    const cleaned = salesTableInput.trim() || DEFAULT_SALES_TABLE;
    setSalesTableInput(cleaned);
    setSupabaseConfig({ salesTable: cleaned });
    handleRunSupabaseSync();
  };

  const handleCopySchema = () => {
    navigator.clipboard
      ?.writeText(SUPABASE_TRANSACTIONS_SQL_SCHEMA)
      .then(() => {
        setCopiedSchema(true);
        setTimeout(() => setCopiedSchema(false), 2500);
      })
      .catch(() => {});
  };
  // Helper to format Date object to local YYYY-MM-DD
  const toLocalYMD = (d: Date): string => {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  // Helper to normalize any transaction date string (ISO YYYY-MM-DD or Indonesian DD/MM/YYYY) into YYYY-MM-DD
  const normalizeDateToYMD = (rawDate?: string): string => {
    if (!rawDate) return '';
    const trimmed = rawDate.trim();
    // 1. Check YYYY-MM-DD
    const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;

    // 2. Check DD/MM/YYYY or DD-MM-YYYY (e.g. from toLocaleString('id-ID') -> "11/11/2026, 00.19.32")
    const dmyMatch = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
    if (dmyMatch) {
      const day = dmyMatch[1].padStart(2, '0');
      const month = dmyMatch[2].padStart(2, '0');
      const year = dmyMatch[3];
      return `${year}-${month}-${day}`;
    }

    // 3. Fallback Date parse
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) {
      return toLocalYMD(parsed);
    }
    return trimmed.split(' ')[0].split('T')[0];
  };

  // Search & Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [dateFilterPreset, setDateFilterPreset] = useState<'all' | 'today' | '7days' | 'month' | 'custom'>('all');
  const [startDate, setStartDate] = useState(() => toLocalYMD(new Date()));
  const [endDate, setEndDate] = useState(() => toLocalYMD(new Date()));
  const [statusFilter, setStatusFilter] = useState<'all' | 'Draft' | 'Selesai' | 'Dibatalkan' | 'Diretur'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'REGULER' | 'KLINIK' | 'MITRA' | 'FAKTUR'>('all');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<string>('all');
  const [staffFilter, setStaffFilter] = useState<string>('all');

  // Smart Jalur Correction (Hari Ini / Tanggal Pilihan)
  const [showFixJalurModal, setShowFixJalurModal] = useState(false);
  const [fixJalurDate, setFixJalurDate] = useState(() => toLocalYMD(new Date()));
  const [fixJalurDrafts, setFixJalurDrafts] = useState<Record<string, 'REGULER' | 'KLINIK' | 'MITRA'>>({});

  const normalizePersonName = (raw?: string): string =>
    String(raw || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();

  const isGenericWalkInName = (raw?: string): boolean => {
    const clean = normalizePersonName(raw);
    return !clean || clean === 'pelanggan umum' || clean === 'reguler' || clean === 'umum' || clean === '-';
  };

  const mitraNameSet = useMemo(
    () => new Set(mitraList.map((m) => normalizePersonName(m.name)).filter(Boolean)),
    [mitraList]
  );

  const detectSuggestedJalur = (
    trx: Transaction
  ): { suggestedType: 'REGULER' | 'KLINIK' | 'MITRA'; reason: string } => {
    const custNorm = normalizePersonName(trx.customerName);
    const trxYmd = normalizeDateToYMD(trx.date);
    const desc = String(trx.description || '');

    // 1. Cek apakah pelanggan terdaftar di Master Mitra
    if (custNorm && mitraNameSet.has(custNorm)) {
      return {
        suggestedType: 'MITRA',
        reason: 'Nama pelanggan terdaftar di daftar Mitra'
      };
    }

    // 2. Cek referensi E-Resep di catatan transaksi
    const rxMatch = desc.match(/E-Resep\s*#([A-Za-z0-9\-]+)/i);
    if (rxMatch) {
      const rxId = rxMatch[1].trim();
      const matchedRx = prescriptions.find(
        (rx) => String(rx.id || '').trim().toLowerCase() === rxId.toLowerCase()
      );
      if (matchedRx?.isExternalRx || rxId.toUpperCase().startsWith('RXL-')) {
        return {
          suggestedType: 'REGULER',
          reason: `Resep luar (${rxId}) masuk jalur Reguler`
        };
      }
      return {
        suggestedType: 'KLINIK',
        reason: `Terhubung langsung dengan E-Resep internal #${rxId}`
      };
    }

    // 3. Cek item Jasa Layanan / Medis / Lab di dalam keranjang
    const hasJasaOrLab = (trx.items || []).some(
      (it) => isJasaCartItem(it) || String(it.id || '').startsWith('LAB-FEE-')
    );
    if (hasJasaOrLab) {
      return {
        suggestedType: 'KLINIK',
        reason: 'Terdapat item Jasa Layanan / Tindakan Medis'
      };
    }

    // 4. Cek kesesuaian nama pasien dengan Rekam Medis (RME) atau E-Resep internal di tanggal yang sama
    if (!isGenericWalkInName(trx.customerName)) {
      const matchedRmeSameDay = rmeRecords.some(
        (r) =>
          normalizePersonName(r.patientName) === custNorm &&
          (!trxYmd || normalizeDateToYMD(r.date) === trxYmd)
      );
      if (matchedRmeSameDay) {
        return {
          suggestedType: 'KLINIK',
          reason: 'Nama pasien tercatat di Rekam Medis (RME) pada tanggal yang sama'
        };
      }

      const matchedInternalRxSameDay = prescriptions.some(
        (rx) =>
          !rx.isExternalRx &&
          !String(rx.id || '').toUpperCase().startsWith('RXL-') &&
          normalizePersonName(rx.patientName) === custNorm &&
          (!trxYmd || normalizeDateToYMD(rx.timestamp) === trxYmd)
      );
      if (matchedInternalRxSameDay) {
        return {
          suggestedType: 'KLINIK',
          reason: 'Nama pasien memiliki E-Resep Klinik pada tanggal yang sama'
        };
      }
    }

    // 5. Selain itu: transaksi penjualan apotek Reguler (OTC / Umum)
    return {
      suggestedType: 'REGULER',
      reason: 'Tidak ditemukan RME, E-Resep internal, item jasa medis, maupun Mitra pada tanggal ini'
    };
  };

  const todayYmdStr = toLocalYMD(new Date());

  const todayMismatchCount = useMemo(() => {
    return transactions.filter((t) => {
      if (isOpeningReceivableTransaction(t)) return false;
      if (t.type === 'FAKTUR_PENJUALAN' || t.type === 'PIUTANG_AWAL') return false;
      if (normalizeDateToYMD(t.date) !== todayYmdStr) return false;
      const currentType = (t.type || 'REGULER').toUpperCase();
      const { suggestedType } = detectSuggestedJalur(t);
      return currentType !== suggestedType;
    }).length;
  }, [transactions, rmeRecords, prescriptions, mitraNameSet, todayYmdStr]);

  const fixJalurCandidates = useMemo(() => {
    return transactions
      .filter((t) => {
        if (isOpeningReceivableTransaction(t)) return false;
        if (t.type === 'FAKTUR_PENJUALAN' || t.type === 'PIUTANG_AWAL') return false;
        return normalizeDateToYMD(t.date) === fixJalurDate;
      })
      .map((t) => {
        const currentType: 'REGULER' | 'KLINIK' | 'MITRA' =
          t.type === 'KLINIK' ? 'KLINIK' : t.type === 'MITRA' ? 'MITRA' : 'REGULER';
        const { suggestedType, reason } = detectSuggestedJalur(t);
        return {
          trx: t,
          currentType,
          suggestedType,
          reason
        };
      });
  }, [transactions, fixJalurDate, rmeRecords, prescriptions, mitraNameSet]);

  const handleOpenFixJalurModal = (targetDate?: string) => {
    const resolvedDate = targetDate || toLocalYMD(new Date());
    setFixJalurDate(resolvedDate);
    const nextDrafts: Record<string, 'REGULER' | 'KLINIK' | 'MITRA'> = {};
    transactions.forEach((t) => {
      if (isOpeningReceivableTransaction(t)) return;
      if (t.type === 'FAKTUR_PENJUALAN' || t.type === 'PIUTANG_AWAL') return;
      if (normalizeDateToYMD(t.date) !== resolvedDate) return;
      nextDrafts[t.id] = detectSuggestedJalur(t).suggestedType;
    });
    setFixJalurDrafts(nextDrafts);
    setShowFixJalurModal(true);
  };

  const handleChangeFixJalurDate = (newDate: string) => {
    setFixJalurDate(newDate);
    const nextDrafts: Record<string, 'REGULER' | 'KLINIK' | 'MITRA'> = {};
    transactions.forEach((t) => {
      if (isOpeningReceivableTransaction(t)) return;
      if (t.type === 'FAKTUR_PENJUALAN' || t.type === 'PIUTANG_AWAL') return;
      if (normalizeDateToYMD(t.date) !== newDate) return;
      nextDrafts[t.id] = detectSuggestedJalur(t).suggestedType;
    });
    setFixJalurDrafts(nextDrafts);
  };

  const handleApplyInlineJalurChange = (
    trx: Transaction,
    nextType: 'REGULER' | 'KLINIK' | 'MITRA'
  ) => {
    if (trx.type === nextType) return;
    const windowCheck = evaluate24HourEditWindow({ date: trx.date, id: trx.id });
    const labelMap = { REGULER: 'Reguler', KLINIK: 'Klinik / Resep', MITRA: 'Mitra' };
    const executeJalurChange = (approval?: ApjApprovalResult) => {
      const updated: Transaction = {
        ...trx,
        type: nextType,
        doctorName:
          nextType === 'KLINIK'
            ? trx.doctorName
            : trx.doctorName === 'Internal'
            ? undefined
            : trx.doctorName
      };
      onUpdateTransaction(updated);
      const apjNote = approval
        ? ` (Disetujui APJ/Owner: ${approval.approverName})`
        : '';
      setSyncToast({
        type: 'success',
        message: `Jalur transaksi #${trx.id} berhasil diubah ke ${labelMap[nextType]}${apjNote} dan disinkronkan ke Supabase.`
      });
    };

    if (windowCheck.isOlderThan24h && !isSuperAdmin) {
      setPendingApjSalesAction({
        moduleTitle: 'Edit Jalur Transaksi Penjualan / POS',
        recordTitle: `Transaksi #${trx.id} (${trx.customerName || 'Reguler'})`,
        initialInputLabel: windowCheck.initialInputLabel,
        elapsedLabel: windowCheck.elapsedLabel,
        defaultReason: `Perubahan jalur transaksi ke ${labelMap[nextType]}`,
        onExecute: executeJalurChange
      });
      return;
    }

    executeJalurChange();
  };

  const pendingFixChangesCount = useMemo(() => {
    return fixJalurCandidates.filter((row) => {
      const target = fixJalurDrafts[row.trx.id] ?? row.suggestedType;
      return target !== row.currentType;
    }).length;
  }, [fixJalurCandidates, fixJalurDrafts]);

  const handleSaveFixJalurBatch = () => {
    let changedCount = 0;
    fixJalurCandidates.forEach((row) => {
      const targetType = fixJalurDrafts[row.trx.id] ?? row.suggestedType;
      if (targetType !== row.currentType) {
        const updated: Transaction = {
          ...row.trx,
          type: targetType,
          doctorName:
            targetType === 'KLINIK'
              ? row.trx.doctorName
              : row.trx.doctorName === 'Internal'
              ? undefined
              : row.trx.doctorName
        };
        onUpdateTransaction(updated);
        changedCount += 1;
      }
    });
    setShowFixJalurModal(false);
    if (changedCount > 0) {
      setSyncToast({
        type: 'success',
        message: `${changedCount} transaksi pada tanggal ${fixJalurDate} berhasil dikoreksi jalurnya dan otomatis disinkronkan ke Supabase.`
      });
    } else {
      setSyncToast({
        type: 'warning',
        message: `Tidak ada perubahan jalur yang perlu disimpan pada tanggal ${fixJalurDate}.`
      });
    }
  };

  const handleSelectDatePreset = (preset: 'all' | 'today' | '7days' | 'month' | 'custom') => {
    setDateFilterPreset(preset);
    const now = new Date();
    const todayStr = toLocalYMD(now);
    if (preset === 'today') {
      setStartDate(todayStr);
      setEndDate(todayStr);
    } else if (preset === '7days') {
      const d7 = new Date(now);
      d7.setDate(d7.getDate() - 6); // 7 days inclusive of today
      setStartDate(toLocalYMD(d7));
      setEndDate(todayStr);
    } else if (preset === 'month') {
      const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
      setStartDate(toLocalYMD(firstDay));
      setEndDate(todayStr);
    } else if (preset === 'custom') {
      if (!startDate) setStartDate(todayStr);
      if (!endDate) setEndDate(todayStr);
    }
  };

  // Modals
  const [showNewInvoiceModal, setShowNewInvoiceModal] = useState(false);
  const [selectedTrxForPrint, setSelectedTrxForPrint] = useState<Transaction | null>(null);
  const [printDocType, setPrintDocType] = useState<'faktur' | 'kwitansi'>('faktur');
  const [kwitansiKeterangan, setKwitansiKeterangan] = useState('');
  const [keteranganSavedToast, setKeteranganSavedToast] = useState(false);
  const [trxToCancel, setTrxToCancel] = useState<Transaction | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [trxToReturn, setTrxToReturn] = useState<Transaction | null>(null);
  const [trxToCorrectItems, setTrxToCorrectItems] = useState<Transaction | null>(null);
  const [correctionToast, setCorrectionToast] = useState<string | null>(null);
  const [editingDraftInvoiceId, setEditingDraftInvoiceId] = useState<string | null>(null);
  const [draftToDelete, setDraftToDelete] = useState<Transaction | null>(null);
  const [trxToChangeDate, setTrxToChangeDate] = useState<Transaction | null>(null);
  const [newTrxDateInput, setNewTrxDateInput] = useState<string>('');
  const [changeDateReason, setChangeDateReason] = useState<string>('');
  const [changeDateError, setChangeDateError] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState('Barang Rusak / Cacat Kemasan');
  const [returnNotes, setReturnNotes] = useState('');
  const [pendingApjSalesAction, setPendingApjSalesAction] = useState<{
    moduleTitle: string;
    recordTitle: string;
    initialInputLabel: string;
    elapsedLabel: string;
    defaultReason: string;
    onExecute: (approval: ApjApprovalResult) => void;
  } | null>(null);

  const returnTrxWindow = useMemo(
    () =>
      trxToReturn
        ? evaluate24HourEditWindow({ date: trxToReturn.date, id: trxToReturn.id })
        : null,
    [trxToReturn]
  );

  const cancelTrxWindow = useMemo(
    () =>
      trxToCancel
        ? evaluate24HourEditWindow({ date: trxToCancel.date, id: trxToCancel.id })
        : null,
    [trxToCancel]
  );

  useEffect(() => {
    if (selectedTrxForPrint) {
      setKwitansiKeterangan(getDefaultKwitansiKeterangan(selectedTrxForPrint));
      setKeteranganSavedToast(false);
    }
  }, [selectedTrxForPrint?.id]);

  useEffect(() => {
    if (!inspectTransactionId) return;
    const cleanTargetId = inspectTransactionId.trim();
    setActiveSubTab('riwayat');
    setDateFilterPreset('all');
    setStatusFilter('all');
    setTypeFilter('all');
    setPaymentMethodFilter('all');
    setStaffFilter('all');
    setSearchTerm(cleanTargetId);
    const target = transactions.find(
      (t) => String(t.id || '').trim().toLowerCase() === cleanTargetId.toLowerCase()
    );
    if (target) {
      setPrintDocType(target.type === 'FAKTUR_PENJUALAN' ? 'faktur' : 'kwitansi');
      setSelectedTrxForPrint(target);
    }
    onClearInspectTransaction?.();
  }, [inspectTransactionId, transactions, onClearInspectTransaction]);

  // Helper to calculate dueDate automatically based on invoice date and payment term
  const calculateDueDateFromTerm = (baseDateStr: string, termStr: string): string => {
    const base = baseDateStr ? new Date(`${baseDateStr}T00:00:00`) : new Date();
    const d = isNaN(base.getTime()) ? new Date() : new Date(base);
    const matchDays = termStr.match(/(\d+)/);
    const days = matchDays ? parseInt(matchDays[1], 10) : 0;
    d.setDate(d.getDate() + days);
    return toLocalYMD(d);
  };

  // New Invoice State
  const [invoiceForm, setInvoiceForm] = useState({
    invoiceNo: `FPJ-${new Date().getFullYear()}${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(Date.now()).slice(-4)}`,
    date: toLocalYMD(new Date()),
    dueDate: calculateDueDateFromTerm(toLocalYMD(new Date()), preferredInvoiceTerm.termLabel),
    term: preferredInvoiceTerm.termLabel,
    customerName: '',
    customerAddress: '',
    customerPhone: '',
    customerLicense: '',
    rmId: '',
    paymentMethod: preferredInvoicePaymentValue,
    paymentStatus: (preferredInvoiceTerm.isTempo ? 'Belum Lunas' : 'Lunas') as 'Lunas' | 'Belum Lunas',
    usePpn: false,
    shippingFee: 0,
    description: ''
  });

  useEffect(() => {
    if (invoicePaymentOptions.length === 0) {
      if (invoiceForm.paymentMethod) {
        setInvoiceForm((prev) => (prev.paymentMethod ? { ...prev, paymentMethod: '' } : prev));
      }
      return;
    }
    const exists = invoicePaymentOptions.some((o) => o.value === invoiceForm.paymentMethod);
    if (!exists && preferredInvoicePaymentValue) {
      setInvoiceForm((prev) => {
        const nextDueDate = calculateDueDateFromTerm(prev.date, preferredInvoiceTerm.termLabel);
        if (
          prev.paymentMethod === preferredInvoicePaymentValue &&
          prev.term === preferredInvoiceTerm.termLabel &&
          prev.dueDate === nextDueDate
        ) {
          return prev;
        }
        return {
          ...prev,
          paymentMethod: preferredInvoicePaymentValue,
          term: preferredInvoiceTerm.termLabel,
          dueDate: nextDueDate
        };
      });
    }
  }, [invoicePaymentOptions, invoiceForm.paymentMethod, preferredInvoicePaymentValue, preferredInvoiceTerm]);

  const [manualTotalDiscountMode, setManualTotalDiscountMode] = useState(false);
  const [manualDiscountType, setManualDiscountType] = useState<'nominal' | 'percent'>('nominal');
  const [manualDiscountValue, setManualDiscountValue] = useState<number>(0);

  const [invoiceItems, setInvoiceItems] = useState<NewInvoiceItem[]>([]);
  const [selectedMedId, setSelectedMedId] = useState('');

  // Autocomplete states for Pilih Mitra & Pilih Obat dari Inventori
  const [mitraSearchQuery, setMitraSearchQuery] = useState('');
  const [showMitraDropdown, setShowMitraDropdown] = useState(false);
  const mitraDropdownRef = useRef<HTMLDivElement>(null);

  const [medSearchQuery, setMedSearchQuery] = useState('');
  const [showMedDropdown, setShowMedDropdown] = useState(false);
  const medDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (mitraDropdownRef.current && !mitraDropdownRef.current.contains(e.target as Node)) {
        setShowMitraDropdown(false);
      }
      if (medDropdownRef.current && !medDropdownRef.current.contains(e.target as Node)) {
        setShowMedDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filteredMitraOptions = useMemo(() => {
    const q = mitraSearchQuery.trim().toLowerCase();
    const matched = !q
      ? mitraList
      : mitraList.filter(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            (m.category || '').toLowerCase().includes(q) ||
            (m.address || '').toLowerCase().includes(q) ||
            (m.phone || '').toLowerCase().includes(q) ||
            (m.licenseNo || '').toLowerCase().includes(q)
        );
    return matched.slice(0, 30);
  }, [mitraList, mitraSearchQuery]);

  const filteredPatientInvoiceOptions = useMemo(() => {
    const q = mitraSearchQuery.trim().toLowerCase();
    if (!q && mitraList.length > 0) return patients.slice(0, 10);
    const matched = !q
      ? patients
      : patients.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            (p.noRm || '').toLowerCase().includes(q) ||
            p.id.toLowerCase().includes(q) ||
            (p.phone || '').toLowerCase().includes(q) ||
            (p.nik || '').toLowerCase().includes(q)
        );
    return matched.slice(0, 20);
  }, [patients, mitraList.length, mitraSearchQuery]);

  const filteredMedicineOptions = useMemo(() => {
    const q = medSearchQuery.trim().toLowerCase();
    const matched = !q
      ? medicines
      : medicines.filter(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            (m.kekuatan || '').toLowerCase().includes(q) ||
            m.id.toLowerCase().includes(q) ||
            (m.batchNo || '').toLowerCase().includes(q) ||
            (m.category || '').toLowerCase().includes(q)
        );
    return matched.slice(0, 50);
  }, [medicines, medSearchQuery]);

  const { medicineById, medicineByName } = useMemo(() => {
    const byId = new Map<string, Medicine>();
    const byName = new Map<string, Medicine>();
    medicines.forEach((m) => {
      if (m?.id) byId.set(m.id, m);
      const key = String(m?.name || '').trim().toLowerCase();
      if (key && !byName.has(key)) byName.set(key, m);
    });
    return { medicineById: byId, medicineByName: byName };
  }, [medicines]);

  const staffByNormalizedName = useMemo(() => {
    const map = new Map<string, Staff>();
    staffList.forEach((s) => {
      const clean = String(s?.name || '').trim().toLowerCase();
      if (clean && !map.has(clean)) {
        map.set(clean, s);
      }
    });
    return map;
  }, [staffList]);

  // Petugas Transaksi: hanya petugas yang melakukan transaksi penjualan baik melalui POS Kasir maupun Faktur Penjualan (t.kasir)
  const getTransactionStaffInfo = (t: Transaction) => {
    const rawKasir = String(t.kasir || '').trim();
    const rawLow = rawKasir.toLowerCase();
    const matchedStaff = rawLow ? staffByNormalizedName.get(rawLow) : undefined;
    const resolvedKasir =
      matchedStaff?.name || (rawKasir && rawKasir !== '-' ? rawKasir : '-');
    const normalizedKasir =
      resolvedKasir && resolvedKasir !== '-' ? resolvedKasir.toLowerCase() : '';
    const isFaktur = String(t.type || '').trim().toUpperCase() === 'FAKTUR_PENJUALAN';

    return {
      kasir: resolvedKasir,
      normalizedKasir,
      role: matchedStaff?.role || '',
      sourceLabel: isFaktur ? 'Faktur Penjualan' : 'POS Kasir'
    };
  };

  // Opsi Filter Petugas: daftar petugas yang melakukan transaksi penjualan (POS maupun Faktur Penjualan)
  const staffOptions = useMemo(() => {
    const map = new Map<
      string,
      { name: string; posCount: number; fakturCount: number; totalCount: number }
    >();

    transactions.forEach((t) => {
      if (isOpeningReceivableTransaction(t)) return;
      const info = getTransactionStaffInfo(t);
      if (!info.normalizedKasir || info.kasir === '-') return;

      const isFaktur = String(t.type || '').trim().toUpperCase() === 'FAKTUR_PENJUALAN';
      const existing = map.get(info.normalizedKasir);
      if (existing) {
        if (isFaktur) existing.fakturCount += 1;
        else existing.posCount += 1;
        existing.totalCount += 1;
      } else {
        map.set(info.normalizedKasir, {
          name: info.kasir,
          posCount: isFaktur ? 0 : 1,
          fakturCount: isFaktur ? 1 : 0,
          totalCount: 1
        });
      }
    });

    return Array.from(map.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'id-ID')
    );
  }, [transactions, staffByNormalizedName]);

  // Opsi Filter Metode Pembayaran: seluruh metode pembayaran dari riwayat transaksi + opsi aktif fasilitas
  const paymentMethodOptions = useMemo(() => {
    const map = new Map<string, { label: string; totalCount: number }>();

    invoicePaymentOptions.forEach((opt) => {
      const clean = String(opt.value || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { label: clean, totalCount: 0 });
      }
    });

    transactions.forEach((t) => {
      if (isOpeningReceivableTransaction(t)) return;
      const clean = String(t.paymentMethod || 'Tunai').trim() || 'Tunai';
      const key = clean.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.totalCount += 1;
      } else {
        map.set(key, { label: clean, totalCount: 1 });
      }
    });

    return Array.from(map.values())
      .filter((item) => item.totalCount > 0 || invoicePaymentOptions.some((o) => o.value === item.label))
      .sort((a, b) => a.label.localeCompare(b.label, 'id-ID'));
  }, [transactions, invoicePaymentOptions]);

  const computeTransactionFinancials = (t: Transaction) => {
    const guarded = reconcileTransactionWithMedicineHppGuard(
      t,
      medicineById,
      medicineByName
    ).transaction;

    const guardedItemHppSum = (guarded.items || []).reduce((sum, it) => {
      const cleanId = String(it.id || '').trim();
      const med =
        (cleanId ? medicineById.get(cleanId) : undefined) ||
        medicineByName.get(String(it.name || '').trim().toLowerCase());
      const unitHpp = resolveGuardedTransactionItemUnitHpp(it, med, it.unit);
      return sum + unitHpp * Math.max(0, Number(it.qty) || 0);
    }, 0);

    const hpp =
      Number(guarded.hppTotal) > 0
        ? Math.round(Number(guarded.hppTotal))
        : Math.round(guardedItemHppSum);

    const normalizedType = String(t.type || '').trim().toUpperCase();
    const revenueBase =
      normalizedType === 'FAKTUR_PENJUALAN'
        ? Number(t.dpp ?? t.subtotal ?? t.total) || 0
        : Number(t.total) || 0;

    const profitNominal = Math.round(revenueBase - hpp);
    const markupNominal = profitNominal;
    const markupPercent = hpp > 0 ? (markupNominal / hpp) * 100 : null;
    const profitPercent = revenueBase > 0 ? (profitNominal / revenueBase) * 100 : 0;

    return {
      revenueBase,
      hpp,
      markupNominal,
      markupPercent,
      profitNominal,
      profitPercent
    };
  };

  // Filter Transactions logic
  const filteredTransactions = useMemo(() => {
    const now = new Date();
    const today = toLocalYMD(now);
    const d7 = new Date(now);
    d7.setDate(d7.getDate() - 6);
    const d7Str = toLocalYMD(d7);
    const curMonth = today.slice(0, 7);

    return transactions.filter((t) => {
      if (isOpeningReceivableTransaction(t)) return false;
      // Search term
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const staffInfo = getTransactionStaffInfo(t);
        const matchesId = t.id.toLowerCase().includes(q);
        const matchesCustomer = (t.customerName || '').toLowerCase().includes(q);
        const matchesKasir = staffInfo.kasir.toLowerCase().includes(q);
        const matchesItem = t.items.some((item) => item.name.toLowerCase().includes(q));
        if (!matchesId && !matchesCustomer && !matchesKasir && !matchesItem) {
          return false;
        }
      }

      // Status
      const trxStatus = t.status || 'Selesai';
      if (statusFilter !== 'all' && trxStatus !== statusFilter) {
        return false;
      }

      // Filter Metode Pembayaran
      if (paymentMethodFilter !== 'all') {
        const trxPayment = String(t.paymentMethod || 'Tunai').trim().toLowerCase();
        if (trxPayment !== paymentMethodFilter.trim().toLowerCase()) {
          return false;
        }
      }

      // Filter Petugas Transaksi (petugas yang melakukan transaksi POS maupun Faktur Penjualan)
      if (staffFilter !== 'all') {
        const targetStaff = staffFilter.trim().toLowerCase();
        const trxOperator = getTransactionStaffInfo(t).normalizedKasir;
        if (!trxOperator || trxOperator !== targetStaff) {
          return false;
        }
      }

      // Type / Jalur
      const normalizedType = String(t.type || 'REGULER').trim().toUpperCase();
      if (typeFilter === 'REGULER') {
        if (
          normalizedType === 'KLINIK' ||
          normalizedType === 'DPM INTERNAL' ||
          normalizedType === 'DPM_INTERNAL' ||
          normalizedType === 'MITRA' ||
          normalizedType === 'FAKTUR_PENJUALAN'
        ) {
          return false;
        }
      } else if (typeFilter === 'KLINIK') {
        if (
          normalizedType !== 'KLINIK' &&
          normalizedType !== 'DPM INTERNAL' &&
          normalizedType !== 'DPM_INTERNAL'
        ) {
          return false;
        }
      } else if (typeFilter === 'MITRA') {
        if (normalizedType !== 'MITRA') return false;
      } else if (typeFilter === 'FAKTUR') {
        if (normalizedType !== 'FAKTUR_PENJUALAN') return false;
      }

      // Date filtering (normalized to YYYY-MM-DD)
      const trxDate = normalizeDateToYMD(t.date);

      if (dateFilterPreset === 'today') {
        if (trxDate !== today) return false;
      } else if (dateFilterPreset === '7days') {
        if (!trxDate || trxDate < d7Str || trxDate > today) return false;
      } else if (dateFilterPreset === 'month') {
        if (!trxDate.startsWith(curMonth)) return false;
      } else if (dateFilterPreset === 'custom') {
        if (startDate && trxDate < startDate) return false;
        if (endDate && trxDate > endDate) return false;
      }

      return true;
    }).sort((a, b) =>
      compareTransactionDateTimeDesc(
        { date: a.date, tieBreaker: a.id },
        { date: b.date, tieBreaker: b.id }
      )
    );
  }, [transactions, searchTerm, statusFilter, typeFilter, paymentMethodFilter, staffFilter, dateFilterPreset, startDate, endDate]);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(25);

  useEffect(() => {
    setPage(1);
  }, [searchTerm, statusFilter, typeFilter, paymentMethodFilter, staffFilter, dateFilterPreset, startDate, endDate]);

  const totalPages = Math.max(1, Math.ceil(filteredTransactions.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedTransactions = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredTransactions.slice(start, start + pageSize);
  }, [filteredTransactions, safePage, pageSize]);

  // KPI Calculations
  const stats = useMemo(() => {
    let totalOmzet = 0;
    let totalRevenueBase = 0;
    let totalHpp = 0;
    let countSelesai = 0;
    let countBatal = 0;
    let countRetur = 0;
    let countFaktur = 0;

    filteredTransactions.forEach((t) => {
      const st = t.status || 'Selesai';
      if (st === 'Selesai') {
        const fin = computeTransactionFinancials(t);
        totalOmzet += t.total;
        totalRevenueBase += fin.revenueBase;
        totalHpp += fin.hpp;
        countSelesai++;
        if (t.type === 'FAKTUR_PENJUALAN') countFaktur++;
      } else if (st === 'Dibatalkan') {
        countBatal++;
      } else if (st === 'Diretur') {
        countRetur++;
      }
    });

    const totalProfit = Math.round(totalRevenueBase - totalHpp);
    const totalMarkup = totalProfit;
    const totalMarkupPct = totalHpp > 0 ? (totalMarkup / totalHpp) * 100 : null;
    const totalProfitPct = totalRevenueBase > 0 ? (totalProfit / totalRevenueBase) * 100 : 0;

    return {
      totalOmzet,
      totalRevenueBase,
      totalHpp,
      totalMarkup,
      totalMarkupPct,
      totalProfit,
      totalProfitPct,
      countSelesai,
      countBatal,
      countRetur,
      countFaktur
    };
  }, [filteredTransactions, medicineById, medicineByName]);

  // Selection & Bulk Delete Logic (APJ / Owner only)
  const allFilteredIds = useMemo(() => filteredTransactions.map((t) => t.id), [filteredTransactions]);
  const isAllSelected = allFilteredIds.length > 0 && allFilteredIds.every((id) => selectedTrxIds.includes(id));

  const handleToggleSelectAll = () => {
    if (isAllSelected) {
      setSelectedTrxIds((prev) => prev.filter((id) => !allFilteredIds.includes(id)));
    } else {
      const combined = new Set([...selectedTrxIds, ...allFilteredIds]);
      setSelectedTrxIds(Array.from(combined));
    }
  };

  const handleToggleSelectOne = (id: string) => {
    setSelectedTrxIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  };

  const handleConfirmDeleteSelected = async () => {
    if (selectedTrxIds.length === 0 || isDeletingTrx) return;
    const ids = [...selectedTrxIds];
    const idSet = new Set(ids);
    const snapshots = transactions.filter((t) => idSet.has(t.id));
    setIsDeletingTrx(true);
    try {
      const res = onDeleteTransactions ? await onDeleteTransactions(ids, snapshots) : undefined;
      setSelectedTrxIds([]);
      setConfirmDeleteModalOpen(false);
      const restoredCount = Number(res?.restoredMedicineCount) || 0;
      const restoredUnits = Number(res?.restoredUnitsTotal) || 0;
      const stockInfo =
        restoredCount > 0
          ? ` Stok ${restoredCount} obat (+${restoredUnits} unit) & Kartu Stok Digital otomatis dikembalikan.`
          : '';
      if (res && res.needsTableSetup) {
        setSyncToast({
          type: 'warning',
          message:
            (res.error ||
              'Data dihapus secara lokal, tetapi kebijakan DELETE Supabase belum aktif. Jalankan ulang Skema SQL.') +
            stockInfo
        });
      } else if (res && res.success === false && !res.isDemo) {
        setSyncToast({
          type: 'warning',
          message:
            (res.error
              ? `${ids.length} transaksi dihapus lokal. Sinkronisasi hapus Supabase tertunda (${res.error}) dan akan diulang otomatis.`
              : `${ids.length} transaksi dihapus lokal. Sinkronisasi hapus ke Supabase akan diulang otomatis saat koneksi tersedia.`) +
            stockInfo
        });
      } else {
        setSyncToast({
          type: 'success',
          message: `${ids.length} transaksi penjualan berhasil dihapus secara permanen${
            res?.isDemo ? ' (Mode Demo).' : ' dan disinkronkan dengan Supabase.'
          }${stockInfo}`
        });
      }
    } finally {
      setIsDeletingTrx(false);
    }
  };

  // Helper to get unit options from master Medicine record (Largest -> intermediate levels -> Smallest)
  const getMedicineUnitOptions = (med?: Medicine, fallbackUnit?: string): string[] => {
    return getMedicineUnitOptionsList(med, {
      order: 'largest-first',
      fallbackUnit
    }).map((o) => o.unit);
  };

  // Helper to compute row discount in Rupiah from percent or nominal
  const computeItemDiscountNominal = (price: number, qty: number, discount: number, discountType: 'percent' | 'nominal'): number => {
    const gross = Math.max(0, price * qty);
    if (discountType === 'nominal') {
      return Math.max(0, Math.min(gross, discount));
    }
    const pct = Math.max(0, Math.min(100, discount));
    return Math.round((gross * pct) / 100);
  };

  // Handle Add Item to New Invoice
  const addMedicineObjectToInvoice = (med: Medicine) => {
    setInvoiceErrorMsg(null);
    if (invoiceItems.some((it) => it.medicineId === med.id)) {
      setInvoiceErrorMsg(`Obat "${med.name}" sudah ada di tabel faktur! Ubah jumlah Qty pada baris terkait.`);
      return;
    }

    const unitOptions = getMedicineUnitOptions(med);
    const defaultUnit = (med.satuanBesar || unitOptions[0] || med.satuanKecil || med.unit || 'Pcs').trim();
    const unitFactor = resolveMedicineUnitFactor(med, defaultUnit);
    const basePriceKecil = med.sellPriceMitra || med.sellPrice || 0;
    const price = resolveMitraPriceForUnit(med, defaultUnit, unitFactor);
    const baseHppKecil = med.hpp || Math.round(basePriceKecil * 0.8);
    const hpp = unitFactor > 1 ? Math.round(baseHppKecil * unitFactor) : baseHppKecil;

    const newItem: NewInvoiceItem = {
      medicineId: med.id,
      name: med.name,
      kekuatan: med.kekuatan || '-',
      batchNo: med.batchNo || '-',
      expDate: med.expDate || '',
      unit: defaultUnit,
      unitOptions,
      availableStock: med.stock,
      qty: 1,
      price,
      discount: 0,
      discountType: 'percent',
      subtotal: price,
      hpp
    };

    setInvoiceItems((prev) => [...prev, newItem]);
    setSelectedMedId('');
    setMedSearchQuery('');
    setShowMedDropdown(false);
  };

  // Keep open invoice item stock & metadata synchronized with live `medicines` prop (POS / Opname / Purchase / Realtime)
  useEffect(() => {
    if (invoiceItems.length === 0 || medicines.length === 0) return;
    const medById = new Map(medicines.map((m) => [m.id, m]));
    setInvoiceItems((prev) => {
      let anyChanged = false;
      const next = prev.map((it) => {
        const live = medById.get(it.medicineId);
        if (!live) return it;
        const liveStock = live.stock;
        const liveName = live.name;
        const liveKekuatan = live.kekuatan || '-';
        const liveBatch = live.batchNo || '-';
        const liveExp = live.expDate || '';
        if (
          it.availableStock !== liveStock ||
          it.name !== liveName ||
          it.kekuatan !== liveKekuatan ||
          it.batchNo !== liveBatch ||
          it.expDate !== liveExp
        ) {
          anyChanged = true;
          return {
            ...it,
            availableStock: liveStock,
            name: liveName,
            kekuatan: liveKekuatan,
            batchNo: liveBatch,
            expDate: liveExp
          };
        }
        return it;
      });
      return anyChanged ? next : prev;
    });
  }, [medicines, invoiceItems.length]);

  const handleAddItemToInvoice = () => {
    let med = medicines.find((m) => m.id === selectedMedId);
    if (!med && medSearchQuery.trim()) {
      med = filteredMedicineOptions[0];
    }
    if (!med) return;
    addMedicineObjectToInvoice(med);
  };

  const handleUpdateItemUnit = (idx: number, newUnit: string) => {
    setInvoiceItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const med = medicines.find((m) => m.id === item.medicineId);
        let newPrice = item.price;
        let newHpp = item.hpp;
        if (med) {
          const unitFactor = resolveMedicineUnitFactor(med, newUnit);
          const basePriceKecil = med.sellPriceMitra || med.sellPrice || 0;
          newPrice = resolveMitraPriceForUnit(med, newUnit, unitFactor);
          const baseHppKecil = med.hpp || Math.round(basePriceKecil * 0.8);
          newHpp = unitFactor > 1 ? Math.round(baseHppKecil * unitFactor) : baseHppKecil;
        }
        const discVal = computeItemDiscountNominal(newPrice, item.qty, item.discount, item.discountType);
        return {
          ...item,
          unit: newUnit,
          price: newPrice,
          hpp: newHpp,
          subtotal: Math.max(0, newPrice * item.qty - discVal)
        };
      })
    );
  };

  const handleUpdateItemQty = (idx: number, qty: number) => {
    setInvoiceItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const med = medicines.find((m) => m.id === item.medicineId);
        const unitFactor = med ? resolveMedicineUnitFactor(med, item.unit) : 1;
        const maxInUnit =
          item.availableStock > 0
            ? Math.max(1, Math.floor(item.availableStock / Math.max(1, unitFactor)))
            : 9999;
        const validQty = Math.max(1, Math.min(qty, maxInUnit));
        const discVal = computeItemDiscountNominal(item.price, validQty, item.discount, item.discountType);
        return {
          ...item,
          qty: validQty,
          subtotal: Math.max(0, item.price * validQty - discVal)
        };
      })
    );
  };

  const handleUpdateItemPrice = (idx: number, price: number) => {
    setInvoiceItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const discVal = computeItemDiscountNominal(price, item.qty, item.discount, item.discountType);
        return {
          ...item,
          price,
          subtotal: Math.max(0, price * item.qty - discVal)
        };
      })
    );
  };

  const handleUpdateItemDiscount = (idx: number, discount: number) => {
    setManualTotalDiscountMode(false);
    setInvoiceItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const sanitizedDiscount =
          item.discountType === 'percent'
            ? Math.max(0, Math.min(100, discount))
            : Math.max(0, Math.min(item.price * item.qty, discount));
        const discVal = computeItemDiscountNominal(item.price, item.qty, sanitizedDiscount, item.discountType);
        return {
          ...item,
          discount: sanitizedDiscount,
          subtotal: Math.max(0, item.price * item.qty - discVal)
        };
      })
    );
  };

  const handleUpdateItemDiscountType = (idx: number, newType: 'percent' | 'nominal') => {
    setManualTotalDiscountMode(false);
    setInvoiceItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        return {
          ...item,
          discountType: newType,
          discount: 0,
          subtotal: item.price * item.qty
        };
      })
    );
  };

  const handleRemoveInvoiceItem = (idx: number) => {
    setInvoiceItems((prev) => prev.filter((_, i) => i !== idx));
  };

  // Invoice calculations
  const invoiceSubtotalGross = invoiceItems.reduce((acc, it) => acc + it.price * it.qty, 0);
  const computedItemDiscountsTotal = invoiceItems.reduce(
    (acc, it) => acc + computeItemDiscountNominal(it.price, it.qty, it.discount, it.discountType),
    0
  );
  const invoiceTotalDiscount = manualTotalDiscountMode
    ? manualDiscountType === 'percent'
      ? Math.round((invoiceSubtotalGross * Math.max(0, Math.min(100, manualDiscountValue))) / 100)
      : Math.max(0, Math.min(invoiceSubtotalGross, manualDiscountValue))
    : computedItemDiscountsTotal;
  const invoiceDpp = Math.max(0, invoiceSubtotalGross - invoiceTotalDiscount);
  const invoicePpn = invoiceForm.usePpn ? Math.round(invoiceDpp * 0.11) : 0;
  const invoiceShippingFee = Math.max(0, Number(invoiceForm.shippingFee) || 0);
  const invoiceBeforeRounding = invoiceDpp + invoicePpn + invoiceShippingFee;
  // Pembulatan otomatis ke atas ke ribuan terdekat (selaras dengan POS Kasir)
  const invoicePembulatan =
    invoiceBeforeRounding > 0 && invoiceBeforeRounding % 1000 !== 0
      ? Math.ceil(invoiceBeforeRounding / 1000) * 1000 - invoiceBeforeRounding
      : 0;
  const invoiceGrandTotal = invoiceBeforeRounding + invoicePembulatan;
  const invoiceTotalHpp = invoiceItems.reduce((acc, it) => acc + it.hpp * it.qty, 0);

  const invoiceHppValidation = useMemo(() => {
    const cleanCustomer = invoiceForm.customerName.trim();
    const isMitraCustomer = cleanCustomer ? mitraNameSet.has(normalizePersonName(cleanCustomer)) : false;
    const isPatientOnly =
      !isMitraCustomer &&
      Boolean(
        invoiceForm.rmId ||
          (cleanCustomer &&
            patients.some((p) => normalizePersonName(p.name) === normalizePersonName(cleanCustomer)))
      );
    const activeChannel: SalesHppChannel = isPatientOnly ? 'REGULER' : 'MITRA';

    return validateSalesBelowHpp({
      items: invoiceItems.map((it, idx) => ({
        rowKey: idx,
        medicineId: it.medicineId,
        name: it.name,
        unit: it.unit,
        qty: it.qty,
        unitPrice: it.price,
        lineNetBeforeHeaderDiscount: manualTotalDiscountMode ? it.price * it.qty : it.subtotal,
        fallbackUnitHpp: it.hpp
      })),
      medicines,
      salesDiscounts,
      activeChannel,
      headerDiscount: manualTotalDiscountMode ? invoiceTotalDiscount : 0,
      refDate: invoiceForm.date || undefined,
      contextLabel: 'Faktur Penjualan'
    });
  }, [
    invoiceItems,
    medicines,
    salesDiscounts,
    invoiceForm.customerName,
    invoiceForm.rmId,
    invoiceForm.date,
    mitraNameSet,
    patients,
    manualTotalDiscountMode,
    invoiceTotalDiscount
  ]);

  const invoiceBelowHppRowMap = useMemo(() => {
    const map = new Map<number, (typeof invoiceHppValidation.violations)[number]>();
    invoiceHppValidation.violations.forEach((v) => {
      if (typeof v.rowKey === 'number') map.set(v.rowKey, v);
    });
    return map;
  }, [invoiceHppValidation]);

  const invoiceExemptRowMap = useMemo(() => {
    const map = new Map<number, (typeof invoiceHppValidation.exemptItems)[number]>();
    invoiceHppValidation.exemptItems.forEach((ex) => {
      if (typeof ex.rowKey === 'number') map.set(ex.rowKey, ex);
    });
    return map;
  }, [invoiceHppValidation]);

  const resetInvoiceFormState = () => {
    const todayStr = toLocalYMD(new Date());
    setEditingDraftInvoiceId(null);
    setInvoiceErrorMsg(null);
    setInvoiceForm({
      invoiceNo: `FPJ-${new Date().getFullYear()}${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(Date.now()).slice(-4)}`,
      date: todayStr,
      dueDate: calculateDueDateFromTerm(todayStr, preferredInvoiceTerm.termLabel),
      term: preferredInvoiceTerm.termLabel,
      customerName: '',
      customerAddress: '',
      customerPhone: '',
      customerLicense: '',
      rmId: '',
      paymentMethod: preferredInvoicePaymentValue,
      paymentStatus: preferredInvoiceTerm.isTempo ? 'Belum Lunas' : 'Lunas',
      usePpn: false,
      shippingFee: 0,
      description: ''
    });
    setManualTotalDiscountMode(false);
    setManualDiscountType('nominal');
    setManualDiscountValue(0);
    setInvoiceItems([]);
    setMitraSearchQuery('');
    setMedSearchQuery('');
  };

  const handleOpenEditDraftInvoice = (draftTrx: Transaction) => {
    const normalizedDate = normalizeDateToYMD(draftTrx.date) || toLocalYMD(new Date());
    const resolvedTerm = draftTrx.term || preferredInvoiceTerm.termLabel;
    const resolvedDueDate =
      draftTrx.dueDate || calculateDueDateFromTerm(normalizedDate, resolvedTerm);
    const matchedMitra = mitraList.find(
      (m) => normalizePersonName(m.name) === normalizePersonName(draftTrx.customerName)
    );
    const hydratedItems: NewInvoiceItem[] = (draftTrx.items || []).map((it) => {
      const med = medicines.find((m) => m.id === it.id);
      const unitOptions: string[] = med
        ? getMedicineUnitOptionsList(med).map((opt) => opt.unit)
        : [it.unit || 'Pcs'];
      const unit = it.unit || unitOptions[0] || 'Pcs';
      if (!unitOptions.includes(unit)) unitOptions.push(unit);
      const gross = (Number(it.price) || 0) * (Number(it.qty) || 0);
      const rawDisc = Number(it.discount) || 0;
      const savedSub = Number(it.subtotal) || Math.max(0, gross - rawDisc);
      let inferredDiscType: 'percent' | 'nominal' =
        it.discountType === 'nominal'
          ? 'nominal'
          : it.discountType === 'persen'
          ? 'percent'
          : 'nominal';
      if (!it.discountType && rawDisc > 0 && rawDisc <= 100 && gross > 0) {
        const subIfPercent = Math.max(0, gross - Math.round((gross * rawDisc) / 100));
        const subIfNominal = Math.max(0, gross - rawDisc);
        if (Math.abs(subIfPercent - savedSub) < Math.abs(subIfNominal - savedSub)) {
          inferredDiscType = 'percent';
        }
      }
      return {
        medicineId: it.id,
        name: it.name,
        kekuatan: it.kekuatan || med?.kekuatan || '-',
        batchNo: it.batchNo || med?.batchNo || '-',
        expDate: it.expDate || med?.expDate || '',
        unit,
        unitOptions,
        availableStock: med ? med.stock : 0,
        qty: Math.max(1, Number(it.qty) || 1),
        price: Number(it.price) || 0,
        discount: rawDisc,
        discountType: inferredDiscType,
        subtotal: savedSub,
        hpp: Number(it.hpp) || 0
      };
    });

    const itemDiscSum = hydratedItems.reduce(
      (acc, it) => acc + computeItemDiscountNominal(it.price, it.qty, it.discount, it.discountType),
      0
    );
    const savedTotalDisc = Number(draftTrx.discount) || 0;
    const isManualDisc = Math.abs(savedTotalDisc - itemDiscSum) > 1;

    setEditingDraftInvoiceId(draftTrx.id);
    setInvoiceErrorMsg(null);
    setInvoiceForm({
      invoiceNo: draftTrx.id,
      date: normalizedDate,
      dueDate: resolvedDueDate,
      term: resolvedTerm,
      customerName: draftTrx.customerName || '',
      customerAddress: draftTrx.customerAddress || '',
      customerPhone: draftTrx.customerPhone || '',
      customerLicense: matchedMitra?.licenseNo || '',
      rmId: draftTrx.rmId || '',
      paymentMethod: draftTrx.paymentMethod || preferredInvoicePaymentValue,
      paymentStatus:
        draftTrx.paymentStatus && draftTrx.paymentStatus !== 'Lunas'
          ? 'Belum Lunas'
          : parsePaymentTermDays(resolvedTerm) > 0
          ? 'Belum Lunas'
          : 'Lunas',
      usePpn: Boolean(draftTrx.usePpn),
      shippingFee: Number(draftTrx.shippingFee) || 0,
      description: draftTrx.description || ''
    });
    setInvoiceItems(hydratedItems);
    setManualTotalDiscountMode(isManualDisc);
    setManualDiscountType('nominal');
    setManualDiscountValue(isManualDisc ? savedTotalDisc : 0);
    setMitraSearchQuery(draftTrx.customerName || '');
    setMedSearchQuery('');
    setShowNewInvoiceModal(true);
  };

  // Submit New / Edit Invoice (DRAFT = Simpan Sementara, PUBLISH = Terbitkan & Potong Stok)
  const submitSalesInvoice = (mode: 'DRAFT' | 'PUBLISH') => {
    setInvoiceErrorMsg(null);
    const cleanInvoiceNo = invoiceForm.invoiceNo.trim();
    if (!cleanInvoiceNo) {
      setInvoiceErrorMsg('Nomor Faktur Penjualan wajib diisi!');
      return;
    }

    // Cegah tabrakan nomor faktur dengan transaksi lain yang sudah ada
    const collidingTrx = transactions.find(
      (t) =>
        t.id.trim().toLowerCase() === cleanInvoiceNo.toLowerCase() &&
        (!editingDraftInvoiceId || t.id !== editingDraftInvoiceId)
    );
    if (collidingTrx) {
      setInvoiceErrorMsg(
        `Nomor faktur "${cleanInvoiceNo}" sudah digunakan oleh transaksi lain (${collidingTrx.status || 'Selesai'}). Gunakan nomor faktur yang berbeda.`
      );
      return;
    }

    if (mode === 'DRAFT') {
      if (!invoiceForm.customerName.trim() && invoiceItems.length === 0) {
        setInvoiceErrorMsg(
          'Isi minimal nama pelanggan atau tambahkan 1 item obat sebelum menyimpan draft faktur.'
        );
        return;
      }
    } else {
      if (!invoiceForm.customerName.trim()) {
        setInvoiceErrorMsg('Nama Faskes / Apotek / Pembeli wajib diisi sebelum menerbitkan faktur!');
        return;
      }
      if (invoiceItems.length === 0) {
        setInvoiceErrorMsg('Daftar obat dalam faktur tidak boleh kosong!');
        return;
      }

      // Check stock (in base satuan terkecil)
      for (const item of invoiceItems) {
        const med = medicines.find((m) => m.id === item.medicineId);
        const liveStock = med ? med.stock : item.availableStock;
        const unitFactor = med ? resolveMedicineUnitFactor(med, item.unit) : 1;
        const neededBaseQty = item.qty * unitFactor;
        if (liveStock < neededBaseQty) {
          setInvoiceErrorMsg(
            `Stok obat "${item.name}" tidak mencukupi (Tersedia: ${liveStock} ${med?.satuanKecil || 'Unit'}, Diminta: ${neededBaseQty} ${med?.satuanKecil || 'Unit'} / ${item.qty} ${item.unit})!`
          );
          return;
        }
      }
    }

    if (invoiceItems.length > 0 && !invoiceHppValidation.isValid) {
      setInvoiceErrorMsg(
        invoiceHppValidation.errorMessage ||
          'Faktur Penjualan ditolak! Ada produk yang dijual di bawah nilai HPP dan tidak terdaftar pada Manajemen Diskon & Promo.'
      );
      return;
    }

    const resolvedCustomerName = invoiceForm.customerName.trim() || 'Reguler';
    const isMitraMatch = mitraNameSet.has(normalizePersonName(resolvedCustomerName));
    const matchedPatientForInvoice =
      !isMitraMatch && !invoiceForm.rmId
        ? patients.find(
            (p) => normalizePersonName(p.name) === normalizePersonName(resolvedCustomerName)
          )
        : undefined;
    const resolvedInvoiceRmId =
      (invoiceForm.rmId || '').trim() ||
      (matchedPatientForInvoice ? matchedPatientForInvoice.noRm || matchedPatientForInvoice.id : '') ||
      undefined;

    const cartItems: CartItem[] = invoiceItems.map((it) => ({
      id: it.medicineId,
      name: it.name,
      kekuatan: it.kekuatan,
      batchNo: it.batchNo,
      expDate: it.expDate,
      qty: it.qty,
      unit: it.unit,
      tuslah: 0,
      price: it.price,
      discount: it.discount,
      discountType: it.discountType === 'nominal' ? 'nominal' : 'persen',
      discountValue: it.discount,
      subtotal: it.subtotal,
      hpp: it.hpp
    }));

    const resolvedPaymentMethod = invoiceForm.paymentMethod || preferredInvoicePaymentValue || 'Transfer';
    const matchedInvoicePaymentOpt = invoicePaymentOptions.find(
      (o) => o.value === invoiceForm.paymentMethod
    );
    if (mode === 'PUBLISH' && (!invoiceForm.paymentMethod || !matchedInvoicePaymentOpt)) {
      setInvoiceErrorMsg(
        'Belum ada metode pembayaran aktif untuk Faktur Penjualan. Daftarkan terlebih dahulu di menu Setup & Pengaturan -> Metode Pembayaran.'
      );
      return;
    }
    const isTempoInvoice =
      parsePaymentTermDays(invoiceForm.term) > 0 ||
      isTempoPaymentMethodConfig(matchedInvoicePaymentOpt?.method, resolvedPaymentMethod);
    const isUnpaidInvoice = isTempoInvoice || invoiceForm.paymentStatus === 'Belum Lunas';

    const payloadTrx: Transaction = {
      id: cleanInvoiceNo,
      date: invoiceForm.date || toLocalYMD(new Date()),
      type: 'FAKTUR_PENJUALAN',
      kasir: userName,
      customerName: resolvedCustomerName,
      customerAddress: invoiceForm.customerAddress,
      customerPhone: invoiceForm.customerPhone,
      rmId: resolvedInvoiceRmId,
      dueDate: invoiceForm.dueDate,
      term: invoiceForm.term,
      paymentStatus: isUnpaidInvoice ? (isTempoInvoice ? 'Tempo' : 'Belum Lunas') : 'Lunas',
      paidAmount: isUnpaidInvoice ? 0 : invoiceGrandTotal,
      remainingAmount: isUnpaidInvoice ? invoiceGrandTotal : 0,
      usePpn: invoiceForm.usePpn,
      dpp: invoiceDpp,
      ppn: invoicePpn,
      status: mode === 'DRAFT' ? 'Draft' : 'Selesai',
      subtotal: invoiceDpp,
      discount: invoiceTotalDiscount,
      shippingFee: invoiceShippingFee,
      pembulatan: invoicePembulatan,
      chargeCC: 0,
      total: invoiceGrandTotal,
      payAmount: isUnpaidInvoice ? 0 : invoiceGrandTotal,
      change: 0,
      hppTotal: invoiceTotalHpp,
      profit: invoiceDpp - invoiceTotalHpp,
      paymentMethod: resolvedPaymentMethod,
      description: invoiceForm.description || `Faktur Penjualan B2B/Mitra: ${resolvedCustomerName}`,
      items: cartItems,
      branchId: currentBranch.id
    };

    if (mode === 'DRAFT') {
      if (onSaveDraftInvoice) {
        onSaveDraftInvoice(payloadTrx, editingDraftInvoiceId || undefined);
      } else {
        onUpdateTransaction(payloadTrx);
      }
      setShowNewInvoiceModal(false);
      resetInvoiceFormState();
      setSyncToast({
        type: 'success',
        message: `Draft Faktur Penjualan #${payloadTrx.id} disimpan sementara & masih dapat diedit kembali (stok belum berkurang hingga diterbitkan).`
      });
      return;
    }

    // Stock mutations (dikonversi ke satuan terkecil sesuai faktor level satuan)
    const mutations: StockMutation[] = invoiceItems.map((it) => {
      const med = medicines.find((m) => m.id === it.medicineId);
      const liveStock = med ? med.stock : it.availableStock;
      const unitFactor = med ? resolveMedicineUnitFactor(med, it.unit) : 1;
      const deductBaseQty = it.qty * unitFactor;
      return {
        id: `MUT-${Date.now()}-${Math.random().toString().slice(2, 6)}`,
        date: invoiceForm.date,
        time: new Date().toLocaleTimeString('id-ID'),
        medicineId: it.medicineId,
        medicineName: it.name,
        refNo: cleanInvoiceNo,
        type: 'PENJUALAN',
        inQty: 0,
        outQty: deductBaseQty,
        balance: Math.max(0, liveStock - deductBaseQty),
        ket: `Penjualan Faktur PBF/Mitra: ${resolvedCustomerName} [${it.qty} ${it.unit}]`,
        petugas: userName,
        branchId: currentBranch.id,
        batchNo: it.batchNo || '-',
        expDate: it.expDate || '',
        batchDetails: [
          {
            batchNo: it.batchNo || '-',
            expDate: it.expDate || '',
            qty: deductBaseQty
          }
        ]
      };
    });

    const prevDraftId = editingDraftInvoiceId || undefined;
    onAddTransaction(payloadTrx, mutations, prevDraftId);
    setShowNewInvoiceModal(false);
    setSelectedTrxForPrint(payloadTrx); // Offer to print immediately!
    resetInvoiceFormState();
  };

  const handleSaveInvoice = (e: React.FormEvent) => {
    e.preventDefault();
    submitSalesInvoice('PUBLISH');
  };

  // Confirm Cancel Transaction
  const handleConfirmCancel = () => {
    if (!trxToCancel) return;
    if (!cancelReason.trim()) {
      setCancelErrorMsg('Harap isi alasan pembatalan terlebih dahulu!');
      return;
    }
    setCancelErrorMsg(null);
    const targetTrx = trxToCancel;
    const reasonText = cancelReason.trim();

    const executeCancel = (approval?: ApjApprovalResult) => {
      const effectiveReason = approval
        ? `${reasonText} [Otorisasi APJ/Owner: ${approval.approverName}]`
        : reasonText;
      const updated: Transaction = {
        ...targetTrx,
        status: 'Dibatalkan',
        cancelReason: effectiveReason
      };

      onRestockFromCancelOrReturn(targetTrx.items, effectiveReason, targetTrx.id, 'Batal');
      onUpdateTransaction(updated);

      setTrxToCancel(null);
      setCancelReason('');
      setSyncToast({
        type: 'success',
        message: `Transaksi #${updated.id} dibatalkan${
          approval ? ` (Disetujui APJ/Owner: ${approval.approverName})` : ''
        }, stok dikembalikan & disinkronkan ke Supabase.`
      });
    };

    if (cancelTrxWindow?.isOlderThan24h && !isSuperAdmin) {
      setPendingApjSalesAction({
        moduleTitle: 'Pembatalan Transaksi Penjualan / POS',
        recordTitle: `Transaksi #${targetTrx.id} (${targetTrx.customerName || 'Reguler'})`,
        initialInputLabel: cancelTrxWindow.initialInputLabel,
        elapsedLabel: cancelTrxWindow.elapsedLabel,
        defaultReason: reasonText,
        onExecute: executeCancel
      });
      return;
    }

    executeCancel();
  };

  // Confirm Return Transaction
  const handleConfirmReturn = () => {
    if (!trxToReturn) return;
    const targetTrx = trxToReturn;
    const finalReason = returnNotes.trim() ? `${returnReason} (${returnNotes.trim()})` : returnReason;

    const executeReturn = (approval?: ApjApprovalResult) => {
      const effectiveReason = approval
        ? `${finalReason} [Otorisasi APJ/Owner: ${approval.approverName} — ${approval.reason}]`
        : finalReason;
      const updated: Transaction = {
        ...targetTrx,
        status: 'Diretur',
        returnReason: effectiveReason,
        returnDate: new Date().toISOString().split('T')[0]
      };

      onRestockFromCancelOrReturn(targetTrx.items, effectiveReason, targetTrx.id, 'Retur');
      onUpdateTransaction(updated);

      setTrxToReturn(null);
      setReturnReason('Barang Rusak / Cacat Kemasan');
      setReturnNotes('');
      setSyncToast({
        type: 'success',
        message: `Retur Penjualan / POS #${updated.id} berhasil diproses${
          approval ? ` (Disetujui APJ/Owner: ${approval.approverName})` : ''
        } & stok dikembalikan.`
      });
    };

    if (returnTrxWindow?.isOlderThan24h && !isSuperAdmin) {
      setPendingApjSalesAction({
        moduleTitle: 'Retur Penjualan / POS',
        recordTitle: `Transaksi #${targetTrx.id} (${targetTrx.customerName || 'Reguler'})`,
        initialInputLabel: returnTrxWindow.initialInputLabel,
        elapsedLabel: returnTrxWindow.elapsedLabel,
        defaultReason: finalReason,
        onExecute: executeReturn
      });
      return;
    }

    executeReturn();
  };

  const handleSaveKwitansiKeterangan = () => {
    if (!selectedTrxForPrint) return;
    const targetTrx = selectedTrxForPrint;
    const trimmed = kwitansiKeterangan.trim();
    const windowCheck = evaluate24HourEditWindow({ date: targetTrx.date, id: targetTrx.id });

    const executeSaveKet = () => {
      const updatedTrx: Transaction = {
        ...targetTrx,
        description: trimmed
      };
      onUpdateTransaction(updatedTrx);
      setSelectedTrxForPrint(updatedTrx);
      setKeteranganSavedToast(true);
      setTimeout(() => setKeteranganSavedToast(false), 2500);
    };

    if (windowCheck.isOlderThan24h && !isSuperAdmin) {
      setPendingApjSalesAction({
        moduleTitle: 'Edit Keterangan Faktur / Kwitansi Penjualan',
        recordTitle: `Transaksi #${targetTrx.id} (${targetTrx.customerName || 'Reguler'})`,
        initialInputLabel: windowCheck.initialInputLabel,
        elapsedLabel: windowCheck.elapsedLabel,
        defaultReason: `Perubahan keterangan kwitansi transaksi #${targetTrx.id}`,
        onExecute: () => executeSaveKet()
      });
      return;
    }

    executeSaveKet();
  };

  // Execute Print with fallback and bypass iframe sandbox
  const handlePrintDocument = (docMode?: 'faktur-penjualan' | 'kwitansi-penjualan') => {
    if (!selectedTrxForPrint) return;

    const targetMode =
      docMode || (printDocType === 'kwitansi' ? 'kwitansi-penjualan' : 'faktur-penjualan');

    if (docMode === 'kwitansi-penjualan') setPrintDocType('kwitansi');
    if (docMode === 'faktur-penjualan') setPrintDocType('faktur');

    const trimmedKeterangan = kwitansiKeterangan.trim();
    const trxForPrint: Transaction =
      trimmedKeterangan !== (selectedTrxForPrint.description || '').trim()
        ? { ...selectedTrxForPrint, description: trimmedKeterangan }
        : selectedTrxForPrint;

    if (trxForPrint !== selectedTrxForPrint) {
      onUpdateTransaction(trxForPrint);
      setSelectedTrxForPrint(trxForPrint);
    }

    openPrintWindow(
      targetMode,
      {
        trxId: trxForPrint.id,
        petugas: userName,
        keterangan: trimmedKeterangan
      },
      trxForPrint
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Header Card */}
      <div className="bg-white rounded-2xl p-4 sm:p-6 border border-slate-200 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="p-2 bg-indigo-50 text-indigo-600 rounded-xl">
              <FileText className="w-5 h-5" />
            </span>
            <h1 className="text-lg sm:text-xl font-black text-slate-800 tracking-tight">
              Penjualan
            </h1>
            {isDemoSandbox ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-bold">
                <Database className="w-3 h-3" />
                Mode Demo Sandbox
              </span>
            ) : needsTableSetup ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[10px] font-bold">
                <AlertCircle className="w-3 h-3" />
                Tabel Supabase Perlu Setup
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                <CheckCircle2 className="w-3 h-3" />
                Supabase Live: {salesTableInput}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Monitoring rekapitulasi transaksi kasir POS, penerbitan Faktur Penjualan resmi standar PBF/Apotek, pembatalan, retur penjualan &amp; sinkronisasi 2-arah ke Supabase.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onSyncSupabase && (
            <button
              type="button"
              onClick={handleRunSupabaseSync}
              disabled={isSyncing}
              className="flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white rounded-xl font-bold text-xs shadow-xs transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Menyinkronkan...' : 'Sinkronkan Supabase'}</span>
            </button>
          )}

          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => setShowSchemaModal(true)}
              className="flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold text-xs transition cursor-pointer"
            >
              <Code className="w-3.5 h-3.5" />
              <span>Skema SQL</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => handleOpenFixJalurModal(toLocalYMD(new Date()))}
            className="flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-xl font-bold text-xs transition cursor-pointer"
            title="Deteksi & perbaiki transaksi yang salah jalur (Reguler / Klinik / Mitra)"
          >
            <ArrowRightLeft className="w-3.5 h-3.5" />
            <span>Perbaiki Jalur Hari Ini</span>
            {todayMismatchCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-600 text-white text-[10px] font-black leading-none">
                {todayMismatchCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              if (editingDraftInvoiceId) {
                resetInvoiceFormState();
              } else {
                setInvoiceErrorMsg(null);
                if (invoiceItems.length === 0) {
                  const matchedOpt =
                    invoicePaymentOptions.find((o) => o.value === invoiceForm.paymentMethod) ||
                    preferredInvoiceOption;
                  const syncedTerm = resolvePaymentMethodTerm(
                    matchedOpt?.method,
                    matchedOpt?.value || invoiceForm.paymentMethod
                  );
                  setInvoiceForm((prev) => ({
                    ...prev,
                    paymentMethod: matchedOpt?.value || prev.paymentMethod,
                    term: syncedTerm.termLabel,
                    dueDate: calculateDueDateFromTerm(prev.date, syncedTerm.termLabel)
                  }));
                }
              }
              setShowNewInvoiceModal(true);
            }}
            className="flex items-center justify-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-xs shadow-md transition-all active:scale-95 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Faktur Penjualan</span>
          </button>
        </div>
      </div>

      {/* Warning banner when Supabase table needs setup (APJ / Owner Only) */}
      {isSuperAdmin && needsTableSetup && !isDemoSandbox && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Tabel Supabase &ldquo;{salesTableInput}&rdquo; belum dibuat:</p>
              <p className="text-[11px] text-amber-800 mt-0.5">
                Salin dan jalankan skrip SQL di Dashboard Supabase agar seluruh transaksi POS &amp; Faktur Penjualan tersinkronisasi 2-arah tanpa error 404.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowSchemaModal(true)}
            className="px-3 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-bold text-xs shrink-0 cursor-pointer"
          >
            Buka Skema SQL Setup
          </button>
        </div>
      )}

      {/* Dismissible Inline Toast */}
      {syncToast && (
        <div
          className={`p-3 rounded-2xl border text-xs font-semibold flex items-center justify-between gap-3 ${
            syncToast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : syncToast.type === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {syncToast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{syncToast.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setSyncToast(null)}
            className="p-1 rounded-lg hover:bg-black/5 shrink-0 cursor-pointer"
            aria-label="Tutup notifikasi"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Sub-Tabs Navigation: Riwayat & Faktur Penjualan vs Periode Penjualan vs Penjualan Per Item vs Pesanan Penjualan */}
      <div className="bg-white p-1.5 rounded-2xl border border-slate-200 shadow-xs flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setActiveSubTab('riwayat')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            activeSubTab === 'riwayat'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          <span>Riwayat &amp; Faktur Penjualan</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('periode')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            activeSubTab === 'periode'
              ? 'bg-teal-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <CalendarDays className="w-3.5 h-3.5" />
          <span>Periode Penjualan</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('per-item')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            activeSubTab === 'per-item'
              ? 'bg-indigo-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <Package className="w-3.5 h-3.5" />
          <span>Penjualan Per Item</span>
        </button>
        {pesananPenjualanNode && (
          <button
            type="button"
            onClick={() => setActiveSubTab('pesanan-penjualan')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeSubTab === 'pesanan-penjualan'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>Pesanan Penjualan</span>
            {pendingPesananCount > 0 && (
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-black font-mono tabular-nums ${
                  activeSubTab === 'pesanan-penjualan'
                    ? 'bg-white text-emerald-700'
                    : 'bg-emerald-500 text-slate-950'
                }`}
              >
                {pendingPesananCount}
              </span>
            )}
          </button>
        )}
      </div>

      {activeSubTab === 'pesanan-penjualan' && pesananPenjualanNode ? (
        pesananPenjualanNode
      ) : activeSubTab === 'periode' ? (
        <SalesPeriodTab
          transactions={transactions}
          medicines={medicines}
          staffList={staffList}
          isSuperAdmin={isSuperAdmin}
          onInspectMonth={({ startDate: mStart, endDate: mEnd, kasir }) => {
            setSearchTerm('');
            setStatusFilter('all');
            setTypeFilter('all');
            setPaymentMethodFilter('all');
            setStaffFilter(kasir === 'ALL' ? 'all' : kasir);
            setDateFilterPreset('custom');
            setStartDate(mStart);
            setEndDate(mEnd);
            setActiveSubTab('riwayat');
          }}
        />
      ) : activeSubTab === 'per-item' ? (
        <SalesPerItemTab
          transactions={transactions}
          medicines={medicines}
          branches={branches}
          currentBranch={currentBranch}
          staffList={staffList}
          isSuperAdmin={isSuperAdmin}
        />
      ) : (
        <>
      {/* KPI Stats Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Omzet</p>
            <DollarSign className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-lg font-black text-slate-800 mt-1">
            Rp {stats.totalOmzet.toLocaleString('id-ID')}
          </p>
          <p className="text-[10px] text-slate-400 mt-0.5">{stats.countSelesai} transaksi selesai</p>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Faktur B2B/Mitra</p>
            <TrendingUp className="w-4 h-4 text-indigo-600" />
          </div>
          <p className="text-lg font-black text-slate-800 mt-1">
            {stats.countFaktur} Faktur
          </p>
          <p className="text-[10px] text-slate-400 mt-0.5">Penjualan tempo & grosir</p>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Transaksi Selesai</p>
            <CheckCircle className="w-4 h-4 text-emerald-500" />
          </div>
          <p className="text-lg font-black text-slate-800 mt-1">
            {stats.countSelesai}
          </p>
          <p className="text-[10px] text-emerald-600 font-medium mt-0.5">Stok terpotong otomatis</p>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Batal / Retur</p>
            <AlertCircle className="w-4 h-4 text-rose-500" />
          </div>
          <p className="text-lg font-black text-slate-800 mt-1">
            {stats.countBatal + stats.countRetur}
          </p>
          <p className="text-[10px] text-rose-500 font-medium mt-0.5">{stats.countBatal} Batal, {stats.countRetur} Retur</p>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          {/* Live Search Input */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              type="text"
              placeholder="Pencarian otomatis: No. Faktur / Transaksi, Nama Pelanggan, Kasir, atau Nama Obat..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500 focus:outline-none"
            />
          </div>

          {/* Quick Date Presets */}
          <div className="flex items-center gap-1 overflow-x-auto pb-1 md:pb-0">
            <button
              type="button"
              onClick={() => handleSelectDatePreset('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                dateFilterPreset === 'all'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Semua Waktu
            </button>
            <button
              type="button"
              onClick={() => handleSelectDatePreset('today')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                dateFilterPreset === 'today'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Hari Ini
            </button>
            <button
              type="button"
              onClick={() => handleSelectDatePreset('7days')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                dateFilterPreset === '7days'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              7 Hari Terakhir
            </button>
            <button
              type="button"
              onClick={() => handleSelectDatePreset('month')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                dateFilterPreset === 'month'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Bulan Ini
            </button>
            <button
              type="button"
              onClick={() => handleSelectDatePreset('custom')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                dateFilterPreset === 'custom'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Rentang Tanggal
            </button>
          </div>
        </div>

        {/* Custom Date Range & Dropdown Filters */}
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
          {dateFilterPreset !== 'all' && (
            <div className="flex items-center gap-2 bg-indigo-50/70 px-3 py-1.5 rounded-xl border border-indigo-100">
              <span className="text-[11px] font-bold text-indigo-700">Periode Filter:</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setDateFilterPreset('custom');
                }}
                className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-800 focus:ring-1 focus:ring-indigo-500"
              />
              <span className="text-slate-400 text-xs font-bold">s/d</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setDateFilterPreset('custom');
                }}
                className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-800 focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          )}

          {/* Type Filter */}
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-slate-500 font-bold">Jalur:</span>
            <select
              value={typeFilter}
              onChange={(e) =>
                setTypeFilter(e.target.value as 'all' | 'REGULER' | 'KLINIK' | 'MITRA' | 'FAKTUR')
              }
              className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-medium bg-slate-50 focus:outline-none"
            >
              <option value="all">Semua Jenis Transaksi</option>
              <option value="REGULER">Reguler</option>
              <option value="KLINIK">Klinik / Resep</option>
              <option value="MITRA">Mitra</option>
              <option value="FAKTUR">Faktur Penjualan</option>
            </select>
          </div>

          {/* Status Filter */}
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-slate-500 font-bold">Status:</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-medium bg-slate-50 focus:outline-none"
            >
              <option value="all">Semua Status</option>
              <option value="Selesai">Selesai (Aktif)</option>
              <option value="Draft">Draft (Sementara)</option>
              <option value="Dibatalkan">Dibatalkan</option>
              <option value="Diretur">Diretur</option>
            </select>
          </div>

          {/* Metode Pembayaran Filter */}
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-slate-500 font-bold">Metode Bayar:</span>
            <select
              aria-label="Filter Metode Pembayaran"
              value={paymentMethodFilter}
              onChange={(e) => setPaymentMethodFilter(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-medium bg-slate-50 focus:outline-none max-w-[230px]"
            >
              <option value="all">Semua Metode Pembayaran</option>
              {paymentMethodOptions.map((opt) => (
                <option key={opt.label} value={opt.label}>
                  {opt.label} ({opt.totalCount} Trx)
                </option>
              ))}
            </select>
          </div>

          {/* Petugas Transaksi Filter (POS & Faktur Penjualan) */}
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-slate-500 font-bold">Petugas Transaksi:</span>
            <select
              aria-label="Filter Petugas Transaksi"
              value={staffFilter}
              onChange={(e) => setStaffFilter(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-medium bg-slate-50 focus:outline-none max-w-[230px]"
            >
              <option value="all">Semua Petugas (POS &amp; Faktur)</option>
              {staffOptions.map((opt) => (
                <option key={opt.name} value={opt.name}>
                  {opt.name} ({opt.totalCount} Trx)
                </option>
              ))}
            </select>
          </div>

          {isSuperAdmin && (
            <button
              type="button"
              disabled={selectedTrxIds.length === 0}
              onClick={() => {
                if (selectedTrxIds.length > 0) {
                  setConfirmDeleteModalOpen(true);
                }
              }}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-xl flex items-center gap-1.5 transition ${
                selectedTrxIds.length > 0
                  ? 'bg-rose-600 hover:bg-rose-700 text-white cursor-pointer shadow-xs active:scale-95'
                  : 'bg-slate-100 text-slate-400 cursor-not-allowed border border-slate-200'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Hapus Terpilih {selectedTrxIds.length > 0 ? `(${selectedTrxIds.length})` : ''}</span>
            </button>
          )}

          <span className="ml-auto text-xs text-slate-500 font-medium">
            Menampilkan <strong className="text-slate-800">{filteredTransactions.length}</strong> transaksi
          </span>
        </div>
      </div>

      {/* Main Transactions Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-black uppercase text-[10px] tracking-wider border-b border-slate-200">
              <tr>
                {isSuperAdmin && (
                  <th className="p-3 text-center w-10">
                    <input
                      type="checkbox"
                      checked={isAllSelected}
                      onChange={handleToggleSelectAll}
                      className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    />
                  </th>
                )}
                <th className="p-3">No. Transaksi / Faktur</th>
                <th className="p-3">Tanggal & Waktu</th>
                <th className="p-3">Jenis & Jalur</th>
                <th className="p-3">Pelanggan / Faskes</th>
                <th className="p-3 min-w-[175px]">
                  <div className="flex flex-col gap-1">
                    <span>Petugas (POS / Faktur)</span>
                    <select
                      aria-label="Filter Kolom Petugas Transaksi"
                      value={staffFilter}
                      onChange={(e) => setStaffFilter(e.target.value)}
                      className={`w-full px-2 py-1 rounded-lg border text-[10px] font-bold normal-case tracking-normal cursor-pointer focus:outline-none focus:ring-1 focus:ring-indigo-500 ${
                        staffFilter !== 'all'
                          ? 'bg-indigo-50 border-indigo-300 text-indigo-800'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      <option value="all">Semua Petugas</option>
                      {staffOptions.map((opt) => (
                        <option key={opt.name} value={opt.name}>
                          {opt.name} ({opt.totalCount})
                        </option>
                      ))}
                    </select>
                  </div>
                </th>
                <th className="p-3">Rincian Obat (Item)</th>
                <th className="p-3 text-right whitespace-nowrap">Total Netto</th>
                <th className="p-3 text-right whitespace-nowrap">HPP</th>
                <th className="p-3 text-right whitespace-nowrap">Markup (Rp &amp; %)</th>
                <th className="p-3 text-right whitespace-nowrap">Profit (Rp &amp; %)</th>
                <th className="p-3 text-center">Status</th>
                <th className="p-3 text-center">Aksi Dokumen</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paginatedTransactions.length === 0 ? (
                <tr>
                  <td colSpan={isSuperAdmin ? 13 : 12} className="p-8 text-center text-slate-400">
                    <Receipt className="w-8 h-8 mx-auto mb-2 opacity-40 text-slate-400" />
                    <p className="font-bold">Tidak ada riwayat transaksi penjualan yang sesuai filter.</p>
                    <p className="text-[11px] mt-0.5">Ubah kata kunci pencarian, petugas, atau rentang tanggal di atas.</p>
                  </td>
                </tr>
              ) : (
                paginatedTransactions.map((t) => {
                  const status = t.status || 'Selesai';
                  const isFaktur = t.type === 'FAKTUR_PENJUALAN';
                  const isInactiveTrx = status === 'Dibatalkan' || status === 'Diretur';
                  const staffInfo = getTransactionStaffInfo(t);
                  const fin = computeTransactionFinancials(t);
                  const formatPct = (val: number) =>
                    val.toLocaleString('id-ID', {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 1
                    });
                  const isRincianExpanded = Boolean(expandedRincianTrxIds[t.id]);
                  const hiddenItemCount = Math.max(0, t.items.length - 2);

                  return (
                    <React.Fragment key={t.id}>
                    <tr className={`hover:bg-slate-50/80 transition-colors ${isRincianExpanded ? 'bg-indigo-50/30' : ''}`}>
                      {isSuperAdmin && (
                        <td className="p-3 text-center">
                          <input
                            type="checkbox"
                            checked={selectedTrxIds.includes(t.id)}
                            onChange={() => handleToggleSelectOne(t.id)}
                            className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                          />
                        </td>
                      )}
                      <td className="p-3 font-mono font-bold text-slate-800">
                        <div className="flex items-center gap-1.5">
                          {isFaktur ? (
                            <FileText className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                          ) : (
                            <Receipt className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          )}
                          <span>{t.id}</span>
                        </div>
                        <div className="text-[10px] text-slate-400 font-sans mt-0.5">
                          Kasir: {staffInfo.kasir}
                        </div>
                      </td>

                      <td className="p-3 text-slate-600 whitespace-nowrap">
                        <div className="font-bold text-slate-700">{t.date}</div>
                        {t.dueDate && (
                          <div className="text-[10px] text-amber-600 font-medium">
                            Jatuh tempo: {t.dueDate}
                          </div>
                        )}
                      </td>

                      <td className="p-3">
                        {isFaktur ? (
                          <span className="inline-block px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-indigo-100 text-indigo-700">
                            Faktur PBF/B2B
                          </span>
                        ) : (
                          <select
                            aria-label={`Ubah jalur transaksi ${t.id}`}
                            title="Klik untuk mengubah jalur transaksi ini"
                            value={
                              t.type === 'KLINIK'
                                ? 'KLINIK'
                                : t.type === 'MITRA'
                                ? 'MITRA'
                                : 'REGULER'
                            }
                            onChange={(e) =>
                              handleApplyInlineJalurChange(
                                t,
                                e.target.value as 'REGULER' | 'KLINIK' | 'MITRA'
                              )
                            }
                            className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider border cursor-pointer focus:outline-none focus:ring-1 focus:ring-indigo-400 ${
                              t.type === 'KLINIK'
                                ? 'bg-sky-100 text-sky-700 border-sky-200'
                                : t.type === 'MITRA'
                                ? 'bg-purple-100 text-purple-700 border-purple-200'
                                : 'bg-emerald-100 text-emerald-700 border-emerald-200'
                            }`}
                          >
                            <option value="REGULER" className="bg-white text-slate-800">
                              REGULER
                            </option>
                            <option value="KLINIK" className="bg-white text-slate-800">
                              KLINIK
                            </option>
                            <option value="MITRA" className="bg-white text-slate-800">
                              MITRA
                            </option>
                          </select>
                        )}
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          {t.paymentMethod || 'Tunai'}
                        </div>
                      </td>

                      <td className="p-3">
                        <div className="font-bold text-slate-800">
                          {!t.customerName || t.customerName === 'Pelanggan Umum' ? 'Reguler' : t.customerName}
                        </div>
                        {t.customerAddress && (
                          <div className="text-[10px] text-slate-400 truncate max-w-[180px]">
                            {t.customerAddress}
                          </div>
                        )}
                      </td>

                      <td className="p-3 min-w-[155px]">
                        <div className="flex items-center gap-1.5 font-bold text-slate-800">
                          <User className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                          <span className="truncate max-w-[150px]" title={staffInfo.kasir}>
                            {staffInfo.kasir}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-1 flex-wrap">
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold ${
                              isFaktur
                                ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            }`}
                          >
                            {staffInfo.sourceLabel}
                          </span>
                          {staffInfo.role && (
                            <span className="text-[9px] text-slate-500 font-medium truncate max-w-[110px]">
                              · {staffInfo.role}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="p-3 max-w-[240px]">
                        <div className="space-y-0.5">
                          {t.items.slice(0, 2).map((it, idx) => (
                            <div key={idx} className="text-[11px] text-slate-700">
                              <div className="truncate" title={`${it.name} (${it.qty} ${it.unit})`}>
                                • <span className="font-semibold">{it.name}</span>{' '}
                                <span className="text-slate-400">({it.qty} {it.unit})</span>
                              </div>
                              {it.nama_petugas && (
                                <div className="text-[9px] text-indigo-700 font-semibold truncate pl-2">
                                  Petugas: {it.nama_petugas}
                                  {it.total_fee_item && it.total_fee_item > 0
                                    ? ` · Fee Rp ${it.total_fee_item.toLocaleString('id-ID')}`
                                    : ''}
                                  {isJasaCartItem(it) && (it.total_fee_item || 0) > 0
                                    ? ` · Faskes Rp ${calculateFacilityShareForCartItem(it).facilityShare.toLocaleString('id-ID')}`
                                    : ''}
                                </div>
                              )}
                            </div>
                          ))}
                          {t.items.length > 0 && (
                            <div className="pt-1 flex items-center gap-1.5 flex-wrap">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedRincianTrxIds((prev) => ({
                                    ...prev,
                                    [t.id]: !prev[t.id]
                                  }))
                                }
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold border transition-colors cursor-pointer ${
                                  isRincianExpanded
                                    ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700'
                                    : hiddenItemCount > 0
                                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                                    : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                                }`}
                                title={
                                  isRincianExpanded
                                    ? 'Sembunyikan detail produk'
                                    : `Lihat semua ${t.items.length} item pada transaksi ini`
                                }
                              >
                                {isRincianExpanded ? (
                                  <>
                                    <span>Tutup Detail ({t.items.length} item)</span>
                                    <ChevronUp className="w-3 h-3" />
                                  </>
                                ) : hiddenItemCount > 0 ? (
                                  <>
                                    <span>+{hiddenItemCount} produk lainnya · Detail</span>
                                    <ChevronDown className="w-3 h-3" />
                                  </>
                                ) : (
                                  <>
                                    <span>Detail ({t.items.length})</span>
                                    <ChevronDown className="w-3 h-3" />
                                  </>
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      </td>

                      <td className={`p-3 text-right whitespace-nowrap ${isInactiveTrx ? 'opacity-60 line-through' : ''}`}>
                        <div className="font-black text-slate-900 text-sm">
                          Rp {t.total.toLocaleString('id-ID')}
                        </div>
                        {t.ppn ? (
                          <div className="text-[9px] text-slate-400">
                            (Termasuk PPN 11% Rp {t.ppn.toLocaleString('id-ID')})
                          </div>
                        ) : null}
                      </td>

                      <td className={`p-3 text-right whitespace-nowrap ${isInactiveTrx ? 'opacity-60 line-through' : ''}`}>
                        <div className="font-bold text-slate-700">
                          Rp {fin.hpp.toLocaleString('id-ID')}
                        </div>
                      </td>

                      <td className={`p-3 text-right whitespace-nowrap ${isInactiveTrx ? 'opacity-60 line-through' : ''}`}>
                        <div
                          className={`font-bold ${
                            fin.markupNominal >= 0 ? 'text-indigo-700' : 'text-rose-600'
                          }`}
                        >
                          {fin.markupNominal < 0 ? '-' : ''}Rp {Math.abs(fin.markupNominal).toLocaleString('id-ID')}
                        </div>
                        <div
                          className={`text-[10px] font-bold ${
                            fin.markupPercent === null
                              ? 'text-slate-400'
                              : fin.markupPercent >= 0
                              ? 'text-indigo-500'
                              : 'text-rose-500'
                          }`}
                        >
                          {fin.markupPercent === null ? 'Non-HPP' : `${formatPct(fin.markupPercent)}%`}
                        </div>
                      </td>

                      <td className={`p-3 text-right whitespace-nowrap ${isInactiveTrx ? 'opacity-60 line-through' : ''}`}>
                        <div
                          className={`font-black ${
                            fin.profitNominal >= 0 ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          {fin.profitNominal < 0 ? '-' : ''}Rp {Math.abs(fin.profitNominal).toLocaleString('id-ID')}
                        </div>
                        <div
                          className={`text-[10px] font-bold ${
                            fin.profitPercent >= 0 ? 'text-emerald-600' : 'text-rose-500'
                          }`}
                        >
                          {formatPct(fin.profitPercent)}%
                        </div>
                      </td>

                      <td className="p-3 text-center">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            status === 'Selesai'
                              ? 'bg-emerald-100 text-emerald-700'
                              : status === 'Draft'
                              ? 'bg-sky-100 text-sky-800 border border-sky-200'
                              : status === 'Dibatalkan'
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-amber-100 text-amber-700'
                          }`}
                        >
                          {status === 'Selesai' && <CheckCircle className="w-3 h-3" />}
                          {status === 'Draft' && <Save className="w-3 h-3" />}
                          {status === 'Dibatalkan' && <XCircle className="w-3 h-3" />}
                          {status === 'Diretur' && <RotateCcw className="w-3 h-3" />}
                          <span>{status === 'Draft' ? 'Draft' : status}</span>
                        </span>
                        {status === 'Draft' && (
                          <div className="text-[9px] text-sky-700 font-semibold mt-0.5">
                            Belum potong stok
                          </div>
                        )}
                        {status !== 'Draft' && t.paymentStatus && t.paymentStatus !== 'Lunas' && (
                          <div className="mt-1">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                                t.paymentStatus === 'Sebagian'
                                  ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                  : 'bg-teal-100 text-teal-800 border border-teal-300'
                              }`}
                            >
                              Piutang: {t.paymentStatus}
                            </span>
                            {t.remainingAmount !== undefined && t.remainingAmount > 0 && (
                              <div className="text-[9px] text-teal-700 font-mono font-bold mt-0.5">
                                Sisa: Rp {t.remainingAmount.toLocaleString('id-ID')}
                              </div>
                            )}
                          </div>
                        )}
                        {status === 'Dibatalkan' && t.cancelReason && (
                          <div className="text-[9px] text-rose-600 truncate max-w-[120px] mt-0.5" title={t.cancelReason}>
                            {t.cancelReason}
                          </div>
                        )}
                        {status === 'Diretur' && t.returnReason && (
                          <div className="text-[9px] text-amber-600 truncate max-w-[120px] mt-0.5" title={t.returnReason}>
                            {t.returnReason}
                          </div>
                        )}
                      </td>

                      <td className="p-3 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          {status === 'Draft' ? (
                            <>
                              {/* Edit Draft Faktur Penjualan */}
                              <button
                                type="button"
                                onClick={() => handleOpenEditDraftInvoice(t)}
                                title="Edit Draft Faktur Penjualan & Terbitkan"
                                className="px-2 py-1.5 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 rounded-lg text-[10px] font-bold transition inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                                <span>Edit</span>
                              </button>

                              {/* Hapus Draft */}
                              {onDeleteDraftInvoice && (
                                <button
                                  type="button"
                                  onClick={() => setDraftToDelete(t)}
                                  title="Hapus Draft Faktur Sementara (tidak memotong/mengubah stok)"
                                  className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded-lg transition cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          ) : (
                            <>
                              {/* Cetak Faktur Button */}
                              <button
                                type="button"
                                onClick={() => setSelectedTrxForPrint(t)}
                                title="Cetak Dokumen Faktur / Struk Resmi"
                                className="p-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg transition cursor-pointer"
                              >
                                <Printer className="w-3.5 h-3.5" />
                              </button>

                              {/* Kirim WA (PDF Faktur Penjualan Terbaru) */}
                              <button
                                type="button"
                                onClick={() => handleOpenWaInvoicePreview(t)}
                                disabled={sendingWaTrxId === t.id}
                                title="Kirim Faktur Penjualan (PDF) via WhatsApp"
                                className="px-2 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-[10px] font-bold transition inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                              >
                                {sendingWaTrxId === t.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <MessageCircle className="w-3.5 h-3.5" />
                                )}
                                <span>WA</span>
                              </button>

                              {/* Ubah Tanggal Transaksi (Khusus APJ / Owner) */}
                              {isSuperAdmin && onChangeTransactionDate && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTrxToChangeDate(t);
                                    setNewTrxDateInput(normalizeDateToYMD(t.date) || toLocalYMD(new Date()));
                                    setChangeDateReason('');
                                    setChangeDateError(null);
                                  }}
                                  title="Ubah Tanggal Transaksi (Khusus APJ/Owner) — Otomatis sinkron ke Riwayat Mutasi & Kartu Stok"
                                  className="p-1.5 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 rounded-lg transition cursor-pointer"
                                >
                                  <CalendarClock className="w-3.5 h-3.5" />
                                </button>
                              )}

                              {/* Koreksi Obat (Khusus APJ / Owner) */}
                              {isSuperAdmin && status === 'Selesai' && onCorrectTransactionItems && (
                                <button
                                  type="button"
                                  onClick={() => setTrxToCorrectItems(t)}
                                  title="Koreksi Obat Salah Pilih (Khusus APJ/Owner) — Otomatis sesuaikan Stok, Mutasi, Penjualan per Item & RME terkait"
                                  className="p-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg transition cursor-pointer"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                              )}

                              {/* Batal Button */}
                              {status === 'Selesai' && (
                                <button
                                  type="button"
                                  onClick={() => setTrxToCancel(t)}
                                  title="Batalkan Transaksi & Kembalikan Stok"
                                  className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-lg transition cursor-pointer"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                </button>
                              )}

                              {/* Retur Button */}
                              {status === 'Selesai' && (
                                <button
                                  type="button"
                                  onClick={() => setTrxToReturn(t)}
                                  title="Retur Obat & Kembalikan Stok"
                                  className="p-1.5 bg-amber-50 hover:bg-amber-100 text-amber-700 rounded-lg transition cursor-pointer"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                    {isRincianExpanded && (
                      <tr className="bg-indigo-50/40">
                        <td
                          colSpan={isSuperAdmin ? 13 : 12}
                          className="p-3 sm:p-4 border-t border-indigo-100"
                        >
                          <div className="bg-white rounded-xl border border-indigo-200/80 shadow-xs overflow-hidden">
                            <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 text-xs">
                                <Package className="w-4 h-4 text-indigo-600 shrink-0" />
                                <strong className="text-slate-800">
                                  Rincian Lengkap Obat &amp; Item —{' '}
                                  <span className="font-mono text-indigo-700">{t.id}</span>
                                </strong>
                                <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-700 text-[10px] font-bold">
                                  {t.items.length} Item
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedRincianTrxIds((prev) => ({
                                    ...prev,
                                    [t.id]: false
                                  }))
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold transition-colors cursor-pointer"
                              >
                                <span>Tutup</span>
                                <ChevronUp className="w-3 h-3" />
                              </button>
                            </div>
                            <div className="overflow-x-auto">
                              <table className="w-full text-left text-[11px] border-collapse">
                                <thead className="bg-slate-50/80 text-slate-600 uppercase text-[10px] font-bold border-b border-slate-200">
                                  <tr>
                                    <th className="py-2 px-3 w-10 text-center">No</th>
                                    <th className="py-2 px-3">Nama Obat / Produk</th>
                                    <th className="py-2 px-3 text-center whitespace-nowrap">Qty &amp; Satuan</th>
                                    <th className="py-2 px-3 text-right whitespace-nowrap">Harga Satuan</th>
                                    <th className="py-2 px-3 text-right whitespace-nowrap">Diskon</th>
                                    <th className="py-2 px-3 text-right whitespace-nowrap">Tuslah / Emb.</th>
                                    <th className="py-2 px-3 text-right whitespace-nowrap">Subtotal</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {t.items.map((it, idx) => {
                                    const tuslahEmb =
                                      (Number(it.tuslah) || 0) + (Number(it.embalase) || 0);
                                    const consumedList = [
                                      ...(it.racikanConsumedProducts || []),
                                      ...(it.labConsumedProducts || []),
                                      ...(it.prescriptionConsumedProducts || [])
                                    ];
                                    return (
                                      <tr
                                        key={`${t.id}-detail-${idx}`}
                                        className="hover:bg-slate-50/70"
                                      >
                                        <td className="py-2 px-3 text-center font-mono text-slate-400 align-top">
                                          {idx + 1}
                                        </td>
                                        <td className="py-2 px-3 align-top">
                                          <div className="font-bold text-slate-800">
                                            {it.name}
                                            {it.kekuatan ? (
                                              <span className="ml-1.5 text-[10px] font-normal text-slate-500">
                                                ({it.kekuatan})
                                              </span>
                                            ) : null}
                                          </div>
                                          {(it.batchNo || it.expDate) && (
                                            <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                                              {it.batchNo ? `Batch: ${it.batchNo}` : ''}
                                              {it.batchNo && it.expDate ? ' · ' : ''}
                                              {it.expDate ? `ED: ${it.expDate}` : ''}
                                            </div>
                                          )}
                                          {it.nama_petugas && (
                                            <div className="text-[10px] text-indigo-700 font-semibold mt-0.5">
                                              Petugas: {it.nama_petugas}
                                              {it.total_fee_item && it.total_fee_item > 0
                                                ? ` · Fee Rp ${it.total_fee_item.toLocaleString('id-ID')}`
                                                : ''}
                                              {isJasaCartItem(it) && (it.total_fee_item || 0) > 0
                                                ? ` · Faskes Rp ${calculateFacilityShareForCartItem(it).facilityShare.toLocaleString('id-ID')}`
                                                : ''}
                                            </div>
                                          )}
                                          {consumedList.length > 0 && (
                                            <div className="mt-1 pl-2 border-l-2 border-indigo-200 space-y-0.5">
                                              {consumedList.map((cp, cIdx) => (
                                                <div
                                                  key={cIdx}
                                                  className="text-[10px] text-slate-500"
                                                >
                                                  ↳ {cp.medicineName} ({cp.qty}{' '}
                                                  {cp.unit || 'Pcs'})
                                                </div>
                                              ))}
                                            </div>
                                          )}
                                        </td>
                                        <td className="py-2 px-3 text-center font-mono font-bold text-slate-700 whitespace-nowrap align-top">
                                          {it.qty} {it.unit}
                                        </td>
                                        <td className="py-2 px-3 text-right font-mono text-slate-700 whitespace-nowrap align-top">
                                          Rp {(Number(it.price) || 0).toLocaleString('id-ID')}
                                        </td>
                                        <td className="py-2 px-3 text-right font-mono text-rose-600 whitespace-nowrap align-top">
                                          {(Number(it.discount) || 0) > 0
                                            ? `-Rp ${(Number(it.discount) || 0).toLocaleString('id-ID')}`
                                            : '-'}
                                        </td>
                                        <td className="py-2 px-3 text-right font-mono text-slate-600 whitespace-nowrap align-top">
                                          {tuslahEmb > 0
                                            ? `Rp ${tuslahEmb.toLocaleString('id-ID')}`
                                            : '-'}
                                        </td>
                                        <td className="py-2 px-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap align-top">
                                          Rp {(Number(it.subtotal) || 0).toLocaleString('id-ID')}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
            {filteredTransactions.length > 0 && (
              <tfoot className="bg-slate-50 border-t-2 border-slate-200 text-xs font-bold">
                <tr>
                  <td
                    colSpan={isSuperAdmin ? 7 : 6}
                    className="p-3 text-right text-slate-600 uppercase text-[10px] tracking-wider"
                  >
                    Total Transaksi Aktif ({stats.countSelesai} Selesai)
                  </td>
                  <td className="p-3 text-right whitespace-nowrap font-black text-slate-900">
                    Rp {stats.totalOmzet.toLocaleString('id-ID')}
                  </td>
                  <td className="p-3 text-right whitespace-nowrap text-slate-700">
                    Rp {stats.totalHpp.toLocaleString('id-ID')}
                  </td>
                  <td className="p-3 text-right whitespace-nowrap">
                    <div className={stats.totalMarkup >= 0 ? 'text-indigo-700' : 'text-rose-600'}>
                      {stats.totalMarkup < 0 ? '-' : ''}Rp {Math.abs(stats.totalMarkup).toLocaleString('id-ID')}
                    </div>
                    <div className="text-[10px] text-indigo-500">
                      {stats.totalMarkupPct === null
                        ? 'Non-HPP'
                        : `${stats.totalMarkupPct.toLocaleString('id-ID', {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 1
                          })}%`}
                    </div>
                  </td>
                  <td className="p-3 text-right whitespace-nowrap">
                    <div className={`font-black ${stats.totalProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                      {stats.totalProfit < 0 ? '-' : ''}Rp {Math.abs(stats.totalProfit).toLocaleString('id-ID')}
                    </div>
                    <div className="text-[10px] text-emerald-600">
                      {stats.totalProfitPct.toLocaleString('id-ID', {
                        minimumFractionDigits: 1,
                        maximumFractionDigits: 1
                      })}
                      %
                    </div>
                  </td>
                  <td colSpan={2} className="p-3" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <PaginationControls
          currentPage={safePage}
          totalPages={totalPages}
          totalCount={filteredTransactions.length}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(sz) => {
            setPageSize(sz);
            setPage(1);
          }}
          itemLabel="transaksi"
        />
      </div>
        </>
      )}

      {/* MODAL 1: + Faktur Penjualan (PBF / Mitra) */}
      {showNewInvoiceModal && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-50 flex items-start sm:items-center justify-center p-2 sm:p-3 overflow-y-auto">
          <div className="bg-white rounded-2xl w-fit min-w-[min(97vw,1180px)] max-w-[97vw] shadow-2xl border border-slate-200 overflow-hidden my-auto">
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <FileText className="w-5 h-5 text-indigo-400" />
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-sm tracking-wide">
                      {editingDraftInvoiceId ? 'Edit Draft Faktur Penjualan' : 'Form Faktur Penjualan'}
                    </h3>
                    {editingDraftInvoiceId && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/20 text-sky-200 border border-sky-400/40">
                        Draft Sementara · Stok Belum Berkurang
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400">Apotek Latisha Farma - Format Dokumen Niaga Farmasi Resmi</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowNewInvoiceModal(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveInvoice} className="p-4 sm:p-5 space-y-5 text-xs max-h-[86vh] overflow-y-auto custom-scrollbar">
              {(invoiceErrorMsg || !invoiceHppValidation.isValid) && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{invoiceErrorMsg || invoiceHppValidation.errorMessage}</span>
                  </div>
                  {invoiceErrorMsg && (
                    <button
                      type="button"
                      onClick={() => setInvoiceErrorMsg(null)}
                      className="p-1 hover:bg-rose-100 rounded-lg cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
              {/* Header Info Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Nomor Faktur Penjualan</label>
                  <input
                    type="text"
                    required
                    value={invoiceForm.invoiceNo}
                    onChange={(e) => setInvoiceForm({ ...invoiceForm, invoiceNo: e.target.value })}
                    className="w-full p-2 border rounded-lg font-mono font-bold bg-white focus:ring-1 focus:ring-indigo-500"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal Faktur</label>
                  <input
                    type="date"
                    required
                    value={invoiceForm.date}
                    onChange={(e) => {
                      const newDate = e.target.value;
                      setInvoiceForm((prev) => ({
                        ...prev,
                        date: newDate,
                        dueDate: calculateDueDateFromTerm(newDate, prev.term)
                      }));
                    }}
                    className="w-full p-2 border rounded-lg font-medium bg-white focus:ring-1 focus:ring-indigo-500"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Tanggal Jatuh Tempo <span className="text-[10px] text-indigo-600 font-semibold">(Otomatis sesuai Term)</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={invoiceForm.dueDate}
                    onChange={(e) => setInvoiceForm({ ...invoiceForm, dueDate: e.target.value })}
                    className="w-full p-2 border rounded-lg font-bold text-indigo-950 bg-indigo-50/50 focus:ring-1 focus:ring-indigo-500"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Syarat Pembayaran (Term)</label>
                  <select
                    value={invoiceForm.term}
                    onChange={(e) => {
                      const newTerm = e.target.value;
                      const isNewTermTempo = parsePaymentTermDays(newTerm) > 0;
                      setInvoiceForm((prev) => ({
                        ...prev,
                        term: newTerm,
                        dueDate: calculateDueDateFromTerm(prev.date, newTerm),
                        paymentStatus: isNewTermTempo ? 'Belum Lunas' : prev.paymentStatus
                      }));
                    }}
                    className="w-full p-2 border rounded-lg font-medium bg-white focus:ring-1 focus:ring-indigo-500"
                  >
                    {PAYMENT_TERM_PRESETS.map((preset) => (
                      <option key={preset.label} value={preset.label}>
                        {preset.description}
                      </option>
                    ))}
                    {!PAYMENT_TERM_PRESETS.some((p) => p.label === invoiceForm.term) && (
                      <option value={invoiceForm.term}>{invoiceForm.term}</option>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Metode Pembayaran</label>
                  <select
                    value={invoiceForm.paymentMethod}
                    onChange={(e) => {
                      const nextMethodValue = e.target.value;
                      const matchedOpt = invoicePaymentOptions.find(
                        (o) => o.value === nextMethodValue
                      );
                      const nextTermInfo = resolvePaymentMethodTerm(
                        matchedOpt?.method,
                        nextMethodValue
                      );
                      setInvoiceForm((prev) => {
                        const prevIsTempo = parsePaymentTermDays(prev.term) > 0;
                        const shouldAdoptMethodTerm = nextTermInfo.isTempo || !prevIsTempo;
                        const resolvedNextTerm = shouldAdoptMethodTerm
                          ? nextTermInfo.termLabel
                          : prev.term;
                        return {
                          ...prev,
                          paymentMethod: nextMethodValue,
                          term: resolvedNextTerm,
                          dueDate: shouldAdoptMethodTerm
                            ? calculateDueDateFromTerm(prev.date, resolvedNextTerm)
                            : prev.dueDate,
                          paymentStatus:
                            nextTermInfo.isTempo || prevIsTempo ? 'Belum Lunas' : prev.paymentStatus
                        };
                      });
                    }}
                    className="w-full p-2 border rounded-lg font-bold bg-white focus:ring-1 focus:ring-indigo-500"
                  >
                    {invoicePaymentOptions.length === 0 ? (
                      <option value="">-- Belum ada metode di Menu Metode Pembayaran --</option>
                    ) : (
                      invoicePaymentOptions.map((opt) => {
                        const optTerm = resolvePaymentMethodTerm(opt.method, opt.value);
                        return (
                          <option key={opt.method.id} value={opt.value}>
                            {opt.value}
                            {opt.method.subLabel &&
                            opt.method.subLabel.toLowerCase() !== opt.value.toLowerCase()
                              ? ` (${opt.method.subLabel})`
                              : ''}
                            {optTerm.days > 0 ? ` · ${optTerm.termLabel}` : ''}
                          </option>
                        );
                      })
                    )}
                  </select>
                  {invoicePaymentOptions.length === 0 && (
                    <p className="text-[10px] font-semibold text-amber-700 mt-1">
                      Tambahkan/aktifkan metode pembayaran Faktur Penjualan di menu Setup &rarr; Metode Pembayaran.
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Status Pembayaran</label>
                    <select
                      value={
                        parsePaymentTermDays(invoiceForm.term) > 0
                          ? 'Belum Lunas'
                          : invoiceForm.paymentStatus
                      }
                      disabled={parsePaymentTermDays(invoiceForm.term) > 0}
                      onChange={(e) =>
                        setInvoiceForm((prev) => ({
                          ...prev,
                          paymentStatus: e.target.value as 'Lunas' | 'Belum Lunas'
                        }))
                      }
                      className={`w-full p-2 border rounded-lg font-bold focus:ring-1 focus:ring-indigo-500 ${
                        parsePaymentTermDays(invoiceForm.term) > 0 ||
                        invoiceForm.paymentStatus === 'Belum Lunas'
                          ? 'bg-amber-50 border-amber-300 text-amber-900'
                          : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      }`}
                    >
                      <option value="Belum Lunas">Belum Lunas (Masuk Piutang)</option>
                      <option value="Lunas">Lunas (Sudah Dibayar)</option>
                    </select>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-700 select-none">
                    <input
                      type="checkbox"
                      checked={invoiceForm.usePpn}
                      onChange={(e) => setInvoiceForm({ ...invoiceForm, usePpn: e.target.checked })}
                      className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>Kenakan PPN 11% (Faktur Pajak)</span>
                  </label>
                </div>

                {(() => {
                  const selectedOpt = invoicePaymentOptions.find(
                    (o) => o.value === invoiceForm.paymentMethod
                  );
                  const selectedAccountParts = selectedOpt
                    ? [
                        selectedOpt.method.bankName,
                        selectedOpt.method.accountNumber,
                        selectedOpt.method.accountHolder
                          ? `a/n ${selectedOpt.method.accountHolder}`
                          : ''
                      ]
                        .filter(Boolean)
                        .join(' ')
                    : '';
                  const transferAccounts = invoicePaymentMethods
                    .filter((m) => m.bankName || m.accountNumber)
                    .map((m) =>
                      [
                        m.bankName || m.name,
                        m.accountNumber,
                        m.accountHolder ? `a/n ${m.accountHolder}` : ''
                      ]
                        .filter(Boolean)
                        .join(' ')
                    )
                    .filter(Boolean);
                  const accountDisplay =
                    selectedAccountParts ||
                    (transferAccounts.length > 0
                      ? transferAccounts.join(', ')
                      : 'SEABANK 9015-5031-5849 a/n Mardin, BRI 7704-0101-3765-531 a/n Mardin');

                  return (
                    <div className="md:col-span-3 p-2.5 bg-white rounded-xl border border-slate-300 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-slate-600 font-bold uppercase text-[10px] tracking-wider">
                        {selectedAccountParts ? 'Info Pembayaran Dipilih:' : 'Rekening Resmi:'}
                      </span>
                      <div className="font-mono font-bold text-slate-900 text-xs">
                        {accountDisplay}
                        {selectedOpt?.method.notes ? ` · ${selectedOpt.method.notes}` : ''}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Customer / Ordering Party Information */}
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <h4 className="font-black text-slate-800 flex items-center gap-1.5 uppercase text-[11px] tracking-wider">
                    <Building className="w-4 h-4 text-indigo-500" />
                    Identitas Pelanggan / Fasilitas Kesehatan Pemesan
                  </h4>
                  <div className="relative w-full sm:w-80" ref={mitraDropdownRef}>
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 font-bold shrink-0 text-xs">Mitra / Pasien:</span>
                      <div className="relative flex-1">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                        <input
                          type="text"
                          value={mitraSearchQuery}
                          onChange={(e) => {
                            setMitraSearchQuery(e.target.value);
                            setShowMitraDropdown(true);
                          }}
                          onFocus={() => setShowMitraDropdown(true)}
                          placeholder="Cari Mitra / Nama Pasien / RM..."
                          className="w-full pl-8 pr-6 py-1.5 border border-slate-300 rounded-lg text-xs font-medium bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                        />
                        {mitraSearchQuery && (
                          <button
                            type="button"
                            onClick={() => {
                              setMitraSearchQuery('');
                              setShowMitraDropdown(true);
                            }}
                            className="absolute right-2 top-2 text-slate-400 hover:text-slate-600"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {showMitraDropdown && (
                      <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-60 overflow-y-auto divide-y divide-slate-100 custom-scrollbar">
                        {filteredMitraOptions.length === 0 && filteredPatientInvoiceOptions.length === 0 ? (
                          <div className="p-3 text-center text-slate-400 italic text-[11px]">
                            Mitra / Pasien tidak ditemukan. Silakan ketik manual pada kolom di bawah.
                          </div>
                        ) : (
                          <>
                            {filteredMitraOptions.map((m) => (
                              <div
                                key={m.id}
                                onClick={() => {
                                  setInvoiceForm((prev) => ({
                                    ...prev,
                                    customerName: m.name,
                                    customerPhone: m.phone || '',
                                    customerLicense: m.licenseNo || '',
                                    customerAddress: m.address || '',
                                    rmId: ''
                                  }));
                                  setMitraSearchQuery(m.name);
                                  setShowMitraDropdown(false);
                                }}
                                className="p-2.5 hover:bg-indigo-50 cursor-pointer transition-colors"
                              >
                                <div className="font-bold text-slate-800 flex items-center justify-between gap-2">
                                  <span>{m.name}</span>
                                  <span className="text-[9px] font-mono px-1.5 py-0.5 bg-indigo-100 text-indigo-700 rounded font-bold shrink-0">
                                    {m.category || 'Mitra'}
                                  </span>
                                </div>
                                <div className="text-[10px] text-slate-500 mt-0.5 truncate">
                                  {m.address || '-'} · {m.phone || '-'}
                                </div>
                              </div>
                            ))}
                            {filteredPatientInvoiceOptions.map((p) => (
                              <div
                                key={`PAT-${p.id}`}
                                onClick={() => {
                                  const resolvedRm = p.noRm || p.id;
                                  setInvoiceForm((prev) => ({
                                    ...prev,
                                    customerName: p.name,
                                    customerPhone: p.phone || '',
                                    customerLicense: '',
                                    customerAddress: p.address || '',
                                    rmId: resolvedRm
                                  }));
                                  setMitraSearchQuery(`${p.name} (${resolvedRm})`);
                                  setShowMitraDropdown(false);
                                }}
                                className="p-2.5 hover:bg-sky-50 cursor-pointer transition-colors"
                              >
                                <div className="font-bold text-slate-800 flex items-center justify-between gap-2">
                                  <span>{p.name}</span>
                                  <span className="text-[9px] font-mono px-1.5 py-0.5 bg-sky-100 text-sky-700 rounded font-bold shrink-0">
                                    Pasien · {p.noRm || p.id}
                                  </span>
                                </div>
                                <div className="text-[10px] text-slate-500 mt-0.5 truncate">
                                  {p.address || '-'} · {p.phone || '-'}
                                </div>
                              </div>
                            ))}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Nama Faskes / Apotek / Pembeli *
                      {invoiceForm.rmId && (
                        <span className="ml-1.5 text-[9px] font-mono text-sky-700 bg-sky-100 px-1.5 py-0.5 rounded">
                          {invoiceForm.rmId}
                        </span>
                      )}
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Klinik Harapan Sehat / dr. Ahmad"
                      value={invoiceForm.customerName}
                      onChange={(e) =>
                        setInvoiceForm({ ...invoiceForm, customerName: e.target.value, rmId: '' })
                      }
                      className="w-full p-2 border rounded-lg font-bold bg-white focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">No. Kontak / Telepon</label>
                    <input
                      type="text"
                      placeholder="0812-xxxx-xxxx"
                      value={invoiceForm.customerPhone}
                      onChange={(e) => setInvoiceForm({ ...invoiceForm, customerPhone: e.target.value })}
                      className="w-full p-2 border rounded-lg bg-white focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">No. Izin Faskes / SIPA (Opsional)</label>
                    <input
                      type="text"
                      placeholder="503/xxx/SIA/2024"
                      value={invoiceForm.customerLicense}
                      onChange={(e) => setInvoiceForm({ ...invoiceForm, customerLicense: e.target.value })}
                      className="w-full p-2 border rounded-lg bg-white focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Alamat Lengkap Pengiriman</label>
                  <input
                    type="text"
                    placeholder="Jl. Merdeka No. 12, Kel. Bone, Kec. Masamba"
                    value={invoiceForm.customerAddress}
                    onChange={(e) => setInvoiceForm({ ...invoiceForm, customerAddress: e.target.value })}
                    className="w-full p-2 border rounded-lg bg-white focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {/* Items Table and Picker */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <h4 className="font-black text-slate-800 uppercase text-[11px] tracking-wider">
                    Daftar Obat & Barang Pesanan
                  </h4>
                  <div className="flex items-center gap-2 w-full sm:w-auto">
                    <div className="relative flex-1 sm:w-80" ref={medDropdownRef}>
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                      <input
                        type="text"
                        value={medSearchQuery}
                        onChange={(e) => {
                          setMedSearchQuery(e.target.value);
                          setSelectedMedId('');
                          setShowMedDropdown(true);
                        }}
                        onFocus={() => setShowMedDropdown(true)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddItemToInvoice();
                          }
                        }}
                        placeholder="Ketik nama obat dari inventori..."
                        className="w-full pl-8 pr-7 py-1.5 border border-slate-300 rounded-lg text-xs font-medium bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                      />
                      {medSearchQuery && (
                        <button
                          type="button"
                          onClick={() => {
                            setMedSearchQuery('');
                            setSelectedMedId('');
                            setShowMedDropdown(true);
                          }}
                          className="absolute right-2 top-2 text-slate-400 hover:text-slate-600"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {showMedDropdown && (
                        <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-2xl max-h-60 overflow-y-auto divide-y divide-slate-100 custom-scrollbar">
                          {filteredMedicineOptions.length === 0 ? (
                            <div className="p-3 text-center text-slate-400 italic text-xs">
                              Obat "{medSearchQuery}" tidak ditemukan di inventori.
                            </div>
                          ) : (
                            filteredMedicineOptions.map((m) => (
                              <div
                                key={m.id}
                                onClick={() => {
                                  addMedicineObjectToInvoice(m);
                                }}
                                className="p-2.5 hover:bg-indigo-50 cursor-pointer transition-colors flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="font-bold text-slate-800 truncate">
                                    {m.name} {m.kekuatan ? <span className="text-slate-500 font-normal">({m.kekuatan})</span> : null}
                                  </div>
                                  <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                                    Stok: <strong className={m.stock > 0 ? 'text-emerald-700' : 'text-rose-600'}>{m.stock} {m.unit}</strong>
                                    {m.satuanBesar ? ` (${m.satuanBesar})` : ''} · Rp {(m.sellPriceMitra || m.sellPrice || 0).toLocaleString('id-ID')}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    addMedicineObjectToInvoice(m);
                                  }}
                                  className="px-2 py-1 bg-indigo-50 hover:bg-indigo-600 text-indigo-700 hover:text-white rounded-md font-bold text-[10px] transition shrink-0 cursor-pointer"
                                >
                                  + Pilih
                                </button>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={handleAddItemToInvoice}
                      disabled={!selectedMedId && !medSearchQuery.trim()}
                      className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg font-bold transition flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Tambah Item</span>
                    </button>
                  </div>
                </div>

                <div className="border border-slate-200 rounded-xl overflow-x-auto lg:overflow-x-visible">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-100 text-slate-600 font-bold uppercase text-[10px] whitespace-nowrap">
                      <tr>
                        <th className="px-1.5 py-2.5 text-center w-8">No</th>
                        <th className="px-2 py-2.5 min-w-[140px]">Nama Obat / Sediaan</th>
                        <th className="px-2 py-2.5 whitespace-nowrap">Zat Aktif &amp; Kekuatan</th>
                        <th className="px-2 py-2.5 whitespace-nowrap">No. Batch &amp; ED</th>
                        <th className="px-1.5 py-2.5 text-center whitespace-nowrap">Qty</th>
                        <th className="px-1.5 py-2.5 whitespace-nowrap">Satuan</th>
                        <th className="px-1.5 py-2.5 text-right whitespace-nowrap">Harga</th>
                        <th className="px-1.5 py-2.5 text-center whitespace-nowrap">Diskon</th>
                        <th className="px-2 py-2.5 text-right whitespace-nowrap">Subtotal</th>
                        <th className="px-1.5 py-2.5 text-center whitespace-nowrap w-10">Hapus</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {invoiceItems.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="p-6 text-center text-slate-400">
                            Belum ada item obat yang ditambahkan ke faktur. Pilih obat di menu pencarian di atas.
                          </td>
                        </tr>
                      ) : (
                        invoiceItems.map((it, idx) => {
                          const med = medicines.find((m) => m.id === it.medicineId);
                          const unitOptions = it.unitOptions && it.unitOptions.length > 0
                            ? it.unitOptions
                            : getMedicineUnitOptions(med, it.unit);

                          return (
                            <tr key={it.medicineId} className="hover:bg-slate-50">
                              <td className="px-1.5 py-2 text-center font-bold text-slate-500">{idx + 1}</td>
                              <td className="px-2 py-2 font-bold text-slate-800">{it.name}</td>
                              <td className="px-2 py-2 text-slate-600">{it.kekuatan}</td>
                              <td className="px-2 py-2 text-slate-600 font-mono text-[11px] whitespace-nowrap">
                                <div>{it.batchNo}</div>
                                <div className="text-[10px] text-slate-400">ED: {it.expDate}</div>
                              </td>
                              <td className="px-1.5 py-2 text-center">
                                {(() => {
                                  const unitFactor = med ? resolveMedicineUnitFactor(med, it.unit) : 1;
                                  const maxQtyInUnit =
                                    it.availableStock > 0
                                      ? Math.max(1, Math.floor(it.availableStock / Math.max(1, unitFactor)))
                                      : 9999;
                                  return (
                                    <>
                                      <input
                                        type="number"
                                        min={1}
                                        max={maxQtyInUnit}
                                        value={it.qty}
                                        onChange={(e) => handleUpdateItemQty(idx, parseInt(e.target.value) || 1)}
                                        className="w-14 min-w-0 p-1 border rounded text-center font-bold"
                                      />
                                      <div className="text-[9px] text-slate-400 mt-0.5 whitespace-nowrap">
                                        Maks {maxQtyInUnit} {it.unit}
                                      </div>
                                    </>
                                  );
                                })()}
                              </td>
                              <td className="px-1.5 py-2 text-slate-700 font-semibold">
                                {unitOptions.length > 1 ? (
                                  <select
                                    value={it.unit}
                                    onChange={(e) => handleUpdateItemUnit(idx, e.target.value)}
                                    className="w-full min-w-[78px] p-1 border border-slate-300 rounded-lg bg-white text-[11px] font-bold text-slate-800 focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                                  >
                                    {unitOptions.map((u) => (
                                      <option key={u} value={u}>
                                        {u}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <span className="inline-block px-2 py-1 bg-slate-100 border border-slate-200 rounded-lg text-[11px] font-bold text-slate-800 whitespace-nowrap">
                                    {unitOptions[0] || it.unit}
                                  </span>
                                )}
                              </td>
                              <td className="px-1.5 py-2 text-right">
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  value={it.price > 0 ? Math.round(it.price).toLocaleString('id-ID') : ''}
                                  onChange={(e) =>
                                    handleUpdateItemPrice(
                                      idx,
                                      parseInt(e.target.value.replace(/\D/g, ''), 10) || 0
                                    )
                                  }
                                  placeholder="0"
                                  className="w-20 min-w-0 p-1 border rounded text-right font-mono font-bold"
                                />
                              </td>
                              <td className="px-1.5 py-2 text-center">
                                <div className="inline-flex items-center border border-slate-300 rounded-lg overflow-hidden bg-white">
                                  <select
                                    value={it.discountType}
                                    onChange={(e) =>
                                      handleUpdateItemDiscountType(idx, e.target.value as 'percent' | 'nominal')
                                    }
                                    className="px-1.5 py-1 bg-slate-100 text-[10px] font-black text-slate-700 border-r border-slate-300 focus:outline-none cursor-pointer"
                                    title="Pilih jenis diskon (% atau Nominal Rp)"
                                  >
                                    <option value="percent">%</option>
                                    <option value="nominal">Rp</option>
                                  </select>
                                  {it.discountType === 'percent' ? (
                                    <input
                                      type="number"
                                      min={0}
                                      max={100}
                                      value={it.discount || ''}
                                      placeholder="0"
                                      onChange={(e) =>
                                        handleUpdateItemDiscount(idx, parseFloat(e.target.value) || 0)
                                      }
                                      className="w-14 p-1 text-center font-mono font-bold text-xs focus:outline-none"
                                    />
                                  ) : (
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      value={
                                        it.discount > 0
                                          ? Math.round(it.discount).toLocaleString('id-ID')
                                          : ''
                                      }
                                      placeholder="0"
                                      onChange={(e) =>
                                        handleUpdateItemDiscount(
                                          idx,
                                          parseInt(e.target.value.replace(/\D/g, ''), 10) || 0
                                        )
                                      }
                                      className="w-20 p-1 text-right font-mono font-bold text-xs focus:outline-none"
                                    />
                                  )}
                                </div>
                              </td>
                              <td className="p-2.5 text-right font-black text-slate-800">
                                <div>Rp {it.subtotal.toLocaleString('id-ID')}</div>
                                {invoiceBelowHppRowMap.has(idx) && (
                                  <div
                                    className="mt-0.5 text-[9px] font-bold text-rose-700 bg-rose-100 border border-rose-200 px-1.5 py-0.5 rounded inline-block"
                                    title={`Harga efektif Rp ${invoiceBelowHppRowMap.get(idx)!.effectiveUnitPrice.toLocaleString('id-ID')} < HPP Rp ${invoiceBelowHppRowMap.get(idx)!.unitHpp.toLocaleString('id-ID')}/${invoiceBelowHppRowMap.get(idx)!.unit}`}
                                  >
                                    &lt; HPP (Rp {invoiceBelowHppRowMap.get(idx)!.unitHpp.toLocaleString('id-ID')})
                                  </div>
                                )}
                                {!invoiceBelowHppRowMap.has(idx) && invoiceExemptRowMap.has(idx) && (
                                  <div
                                    className="mt-0.5 text-[9px] font-bold text-sky-700 bg-sky-100 border border-sky-200 px-1.5 py-0.5 rounded inline-block"
                                    title={`Diizinkan di bawah HPP karena terdaftar di Manajemen Diskon & Promo: ${invoiceExemptRowMap.get(idx)!.matchedDiscountName}`}
                                  >
                                    Promo: {invoiceExemptRowMap.get(idx)!.matchedDiscountName}
                                  </div>
                                )}
                              </td>
                              <td className="p-2.5 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveInvoiceItem(idx)}
                                  className="text-rose-500 hover:text-rose-700 p-1"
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
              </div>

              {/* Total & Summary Section */}
              <div className="flex flex-col md:flex-row justify-between gap-6 pt-3 border-t border-slate-200">
                <div className="flex-1 space-y-2">
                  <label className="block font-bold text-slate-700">Catatan Faktur / Syarat Pengiriman</label>
                  <textarea
                    rows={3}
                    value={invoiceForm.description}
                    onChange={(e) => setInvoiceForm({ ...invoiceForm, description: e.target.value })}
                    placeholder="Barang diterima dalam kondisi baik. Pembayaran jatuh tempo wajib tepat waktu."
                    className="w-full p-2.5 border rounded-xl text-xs font-medium focus:ring-1 focus:ring-indigo-500"
                  />
                  <p className="text-[11px] text-slate-500 italic">
                    * Menyimpan faktur ini akan secara otomatis mengurangi stok inventori dan mencatat mutasi keluar.
                  </p>
                </div>

                <div className="w-full md:w-80 bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-2">
                  <div className="flex justify-between text-slate-600">
                    <span>Subtotal Bruto:</span>
                    <span>Rp {invoiceSubtotalGross.toLocaleString('id-ID')}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-slate-600">
                    <div className="flex flex-col min-w-0">
                      <span>Total Diskon Item:</span>
                      {manualTotalDiscountMode && manualDiscountType === 'percent' && invoiceSubtotalGross > 0 && (
                        <span className="text-[10px] font-bold text-rose-600">
                          (- Rp {invoiceTotalDiscount.toLocaleString('id-ID')})
                        </span>
                      )}
                      {manualTotalDiscountMode && computedItemDiscountsTotal > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setManualTotalDiscountMode(false);
                            setManualDiscountType('nominal');
                            setManualDiscountValue(0);
                          }}
                          className="text-[9px] text-indigo-600 hover:underline text-left font-bold cursor-pointer"
                        >
                          Reset ke diskon item
                        </button>
                      )}
                    </div>
                    <div className="inline-flex items-center border border-slate-300 rounded-lg overflow-hidden bg-white shrink-0">
                      <select
                        value={manualDiscountType}
                        onChange={(e) => {
                          const nextType = e.target.value as 'nominal' | 'percent';
                          setManualDiscountType(nextType);
                          setManualTotalDiscountMode(true);
                          setManualDiscountValue(0);
                        }}
                        className="px-1.5 py-1 bg-slate-100 text-[10px] font-black text-slate-700 border-r border-slate-300 focus:outline-none cursor-pointer"
                        title="Pilih jenis diskon manual (Rp atau %)"
                      >
                        <option value="nominal">Rp</option>
                        <option value="percent">%</option>
                      </select>
                      {manualDiscountType === 'nominal' ? (
                        <input
                          type="text"
                          inputMode="numeric"
                          value={
                            (manualTotalDiscountMode ? manualDiscountValue : computedItemDiscountsTotal) > 0
                              ? Math.round(manualTotalDiscountMode ? manualDiscountValue : computedItemDiscountsTotal).toLocaleString('id-ID')
                              : ''
                          }
                          placeholder="0"
                          onChange={(e) => {
                            const rawVal = parseInt(e.target.value.replace(/\D/g, ''), 10) || 0;
                            setManualTotalDiscountMode(true);
                            setManualDiscountValue(Math.max(0, Math.min(invoiceSubtotalGross, rawVal)));
                          }}
                          className="w-24 px-2 py-1 text-right font-mono font-bold text-xs text-rose-600 focus:outline-none"
                        />
                      ) : (
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step="0.1"
                          value={manualTotalDiscountMode ? (manualDiscountValue || '') : ''}
                          placeholder="0"
                          onChange={(e) => {
                            const rawVal = parseFloat(e.target.value);
                            setManualTotalDiscountMode(true);
                            setManualDiscountValue(Number.isFinite(rawVal) ? Math.max(0, Math.min(100, rawVal)) : 0);
                          }}
                          className="w-20 px-2 py-1 text-right font-mono font-bold text-xs text-rose-600 focus:outline-none"
                        />
                      )}
                    </div>
                  </div>
                  <div className="flex justify-between text-slate-700 font-bold border-t border-slate-200 pt-1">
                    <span>Dasar Pengenaan Pajak (DPP):</span>
                    <span>Rp {invoiceDpp.toLocaleString('id-ID')}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>PPN 11%:</span>
                    <span>{invoiceForm.usePpn ? `Rp ${invoicePpn.toLocaleString('id-ID')}` : 'Rp 0 (Non-PPN)'}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-slate-600">
                    <span>Est. Ongkir:</span>
                    <div className="inline-flex items-center border border-slate-300 rounded-lg overflow-hidden bg-white shrink-0">
                      <span className="px-2 py-1 bg-slate-100 text-[10px] font-black text-slate-700 border-r border-slate-300">
                        Rp
                      </span>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={invoiceShippingFee > 0 ? Math.round(invoiceShippingFee).toLocaleString('id-ID') : ''}
                        placeholder="0"
                        onChange={(e) => {
                          const rawVal = parseInt(e.target.value.replace(/\D/g, ''), 10) || 0;
                          setInvoiceForm((prev) => ({ ...prev, shippingFee: rawVal }));
                        }}
                        className="w-24 px-2 py-1 text-right font-mono font-bold text-xs text-slate-900 focus:outline-none"
                      />
                    </div>
                  </div>
                  {invoicePembulatan > 0 && (
                    <div className="flex justify-between text-amber-700 font-semibold">
                      <span>Pembulatan:</span>
                      <span className="font-mono">+ Rp {invoicePembulatan.toLocaleString('id-ID')}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-900 font-black text-sm border-t border-slate-300 pt-2">
                    <span>Total Netto (Faktur):</span>
                    <span className="text-indigo-700">Rp {invoiceGrandTotal.toLocaleString('id-ID')}</span>
                  </div>
                  <div className="text-[10px] text-slate-500 italic pt-1 border-t border-slate-200">
                    Terbilang: {terbilangRupiah(invoiceGrandTotal)}
                  </div>
                </div>
              </div>

              {/* Actions Footer */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200">
                <p className="text-[11px] text-slate-500">
                  Gunakan <span className="font-bold text-sky-700">Simpan</span> untuk menyimpan sementara (Draft yang masih bisa diedit tanpa memotong stok), atau{' '}
                  <span className="font-bold text-indigo-700">Terbitkan &amp; Simpan</span> untuk memproses faktur resmi.
                </p>
                <div className="flex flex-wrap items-center justify-end gap-2.5 ml-auto">
                  <button
                    type="button"
                    onClick={() => setShowNewInvoiceModal(false)}
                    className="px-4 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl font-bold text-xs transition cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={() => submitSalesInvoice('DRAFT')}
                    title="Simpan sementara sebagai Draft (masih dapat diedit kembali, stok belum berkurang)"
                    className="px-5 py-2.5 bg-sky-600 hover:bg-sky-700 text-white rounded-xl font-bold text-xs shadow-sm transition flex items-center gap-2 cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    <span>Simpan</span>
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-xs shadow-md transition flex items-center gap-2 cursor-pointer"
                  >
                    <CheckCircle className="w-4 h-4" />
                    <span>Terbitkan &amp; Simpan Faktur Penjualan</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Cetak Faktur Penjualan & Kwitansi Resmi Standar PBF / Apotek */}
      {selectedTrxForPrint && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl w-full max-w-4xl shadow-2xl border border-slate-200 overflow-hidden my-6">
            <div className="p-4 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 no-print">
              <div className="flex items-center gap-3">
                <Printer className="w-5 h-5 text-indigo-400" />
                <div>
                  <h3 className="font-bold text-sm">
                    Pratinjau Cetak {printDocType === 'kwitansi' ? 'Kwitansi Pembayaran' : 'Faktur Penjualan Resmi'}
                  </h3>
                  <div className="flex items-center gap-1.5 mt-1">
                    <button
                      type="button"
                      onClick={() => setPrintDocType('faktur')}
                      className={`px-2.5 py-0.5 rounded text-[10px] font-bold transition cursor-pointer ${
                        printDocType === 'faktur'
                          ? 'bg-indigo-500 text-white'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      Lihat Faktur
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrintDocType('kwitansi')}
                      className={`px-2.5 py-0.5 rounded text-[10px] font-bold transition cursor-pointer ${
                        printDocType === 'kwitansi'
                          ? 'bg-emerald-500 text-white'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      Lihat Kwitansi
                    </button>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handlePrintDocument('faktur-penjualan')}
                  className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-bold text-xs flex items-center gap-1.5 shadow transition cursor-pointer"
                  title="Cetak Faktur Penjualan Resmi"
                >
                  <Printer className="w-4 h-4" />
                  <span>Cetak Faktur</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetTrx = selectedTrxForPrint;
                    setSelectedTrxForPrint(null);
                    void handleOpenWaInvoicePreview(targetTrx);
                  }}
                  className="px-4 py-1.5 bg-teal-600 hover:bg-teal-700 text-white rounded-lg font-bold text-xs flex items-center gap-1.5 shadow transition cursor-pointer"
                  title="Kirim Faktur Penjualan (PDF) via WhatsApp"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Kirim WA (PDF)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handlePrintDocument('kwitansi-penjualan')}
                  className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-xs flex items-center gap-1.5 shadow transition cursor-pointer"
                  title="Cetak Kwitansi Pembayaran"
                >
                  <Printer className="w-4 h-4" />
                  <span>Cetak Kwitansi</span>
                </button>
                <button
                  onClick={() => setSelectedTrxForPrint(null)}
                  className="p-1.5 text-slate-400 hover:text-white rounded-lg cursor-pointer"
                  title="Tutup Pratinjau"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Printable Document Body */}
            <div className="p-8 max-h-[82vh] overflow-y-auto bg-slate-50 flex justify-center custom-scrollbar">
              {printDocType === 'kwitansi' ? (
                <div
                  id="printable-section"
                  className="bg-white p-8 rounded-lg shadow-sm border-2 border-slate-800 w-full max-w-2xl text-slate-900 text-xs leading-relaxed"
                >
                  {(() => {
                    const resolvedCust =
                      !selectedTrxForPrint.customerName || selectedTrxForPrint.customerName === 'Pelanggan Umum'
                        ? 'Reguler'
                        : selectedTrxForPrint.customerName;
                    const docSummary = summarizeTransactionForDocument(selectedTrxForPrint);
                    return (
                      <>
                        {/* KOP KWITANSI */}
                        <div className="border-b-2 border-slate-900 pb-4 mb-5 flex justify-between items-center gap-4">
                          <div className="flex items-center gap-3.5">
                            {pharmacyProfile.logoUrl && (
                              <div className="w-14 h-14 shrink-0 flex items-center justify-center">
                                <img
                                  src={pharmacyProfile.logoUrl}
                                  alt="Logo Faskes"
                                  className="w-14 h-14 object-contain"
                                />
                              </div>
                            )}
                            <div>
                              <h2 className="text-lg font-black tracking-wider text-slate-900 uppercase">
                                {pharmacyProfile.name}
                              </h2>
                              <p className="text-[11px] text-slate-700 font-medium">
                                {pharmacyFullAddress}
                              </p>
                              <p className="text-[11px] text-slate-600">
                                Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
                              </p>
                              <div className="text-[10px] text-slate-600 font-mono font-medium mt-0.5 flex flex-wrap gap-x-2">
                                {pharmacyProfile.sia && <span>SIA: <strong>{pharmacyProfile.sia}</strong></span>}
                                {pharmacyProfile.nib && <span>· NIB: <strong>{pharmacyProfile.nib}</strong></span>}
                                {pharmacyProfile.npwp && <span>· NPWP: <strong>{pharmacyProfile.npwp}</strong></span>}
                              </div>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="inline-block px-3.5 py-1.5 bg-slate-900 text-white font-mono font-black text-sm rounded tracking-widest uppercase">
                              KWITANSI
                            </div>
                          </div>
                        </div>

                        {/* ISI KWITANSI */}
                        <div className="space-y-4 text-xs my-4">
                          <div className="grid grid-cols-12 items-center border-b border-dashed border-slate-300 pb-2.5">
                            <div className="col-span-4 font-bold text-slate-600 uppercase tracking-wider">
                              No. Transaksi
                            </div>
                            <div className="col-span-8 font-mono font-black text-slate-900 text-sm">
                              : {selectedTrxForPrint.id}
                            </div>
                          </div>

                          <div className="grid grid-cols-12 items-center border-b border-dashed border-slate-300 pb-2.5">
                            <div className="col-span-4 font-bold text-slate-600 uppercase tracking-wider">
                              DITERIMA Dari
                            </div>
                            <div className="col-span-8 font-extrabold text-slate-900 text-sm">
                              : {resolvedCust}
                            </div>
                          </div>

                          {docSummary.totalJasaPelayanan > 0 && (
                            <div className="grid grid-cols-12 items-start border-b border-dashed border-slate-300 pb-2.5">
                              <div className="col-span-4 font-bold text-slate-600 uppercase tracking-wider">
                                Jasa Pelayanan
                              </div>
                              <div className="col-span-8">
                                <div className="font-mono font-black text-slate-900 text-sm">
                                  : Rp {docSummary.totalJasaPelayanan.toLocaleString('id-ID')}
                                </div>
                                {docSummary.jasaItems.length > 0 && (
                                  <div className="text-[10px] text-slate-600 mt-0.5 space-y-0.5 pl-2">
                                    {docSummary.jasaItems.map((ji, jIdx) => (
                                      <div key={jIdx}>
                                        • {ji.name} ({ji.qty} {ji.unit || 'Layanan'} · Rp {ji.subtotal.toLocaleString('id-ID')})
                                        {ji.nama_petugas ? ` — Petugas: ${ji.nama_petugas}` : ''}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}

                          <div className="grid grid-cols-12 items-start border-b border-dashed border-slate-300 pb-3">
                            <div className="col-span-4 font-bold text-slate-600 uppercase tracking-wider pt-1">
                              Keterangan
                            </div>
                            <div className="col-span-8">
                              <div className="no-print space-y-1.5">
                                <div className="flex items-start gap-1.5">
                                  <span className="font-bold text-slate-900 pt-1.5">:</span>
                                  <textarea
                                    rows={2}
                                    value={kwitansiKeterangan}
                                    onChange={(e) => {
                                      setKwitansiKeterangan(e.target.value);
                                      if (keteranganSavedToast) setKeteranganSavedToast(false);
                                    }}
                                    placeholder="Ketik keterangan pembayaran sesuai kebutuhan..."
                                    className="w-full p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none resize-y"
                                  />
                                </div>
                                <div className="flex items-center justify-between gap-2 pl-3">
                                  <span className="text-[10px] text-slate-400 italic">
                                    Keterangan dinamis dapat diedit sebelum mencetak kwitansi.
                                  </span>
                                  <button
                                    type="button"
                                    onClick={handleSaveKwitansiKeterangan}
                                    className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[10px] font-bold transition shrink-0 cursor-pointer"
                                  >
                                    {keteranganSavedToast ? 'Tersimpan ✓' : 'Simpan Keterangan'}
                                  </button>
                                </div>
                              </div>
                              <div className="hidden print:block font-semibold text-slate-900 whitespace-pre-wrap leading-relaxed">
                                : {kwitansiKeterangan.trim() || '-'}
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-12 items-center border-b border-dashed border-slate-300 pb-2.5">
                            <div className="col-span-4 font-bold text-slate-600 uppercase tracking-wider">
                              Nilai Tagihan
                            </div>
                            <div className="col-span-8">
                              <span className="inline-block px-4 py-1.5 bg-slate-100 border-2 border-slate-800 rounded font-mono font-black text-base text-slate-900">
                                Rp {selectedTrxForPrint.total.toLocaleString('id-ID')}
                              </span>
                            </div>
                          </div>

                          <div className="grid grid-cols-12 items-start border-b border-dashed border-slate-300 pb-3">
                            <div className="col-span-4 font-bold text-slate-600 uppercase tracking-wider pt-1">
                              Terbilang
                            </div>
                            <div className="col-span-8 p-2.5 bg-slate-50 border border-slate-300 rounded italic font-bold text-slate-900">
                              # {terbilangRupiah(selectedTrxForPrint.total)} #
                            </div>
                          </div>
                        </div>

                        {/* TANGGAL & TANDA TANGAN PETUGAS SESUAI AKUN */}
                        <div className="mt-10 pt-4 flex justify-end">
                          <div className="w-72 text-center">
                            <p className="text-[11px] font-semibold text-slate-700">
                              {pharmacyProfile.city || 'Tangerang'}, {selectedTrxForPrint.date}
                            </p>
                            <p className="text-[11px] font-bold text-slate-800 mt-1">
                              Petugas Penerima,
                            </p>
                            <div
                              className="min-h-[130px] pt-24 pb-2 flex items-end justify-center"
                              style={{ minHeight: '130px', paddingTop: '96px' }}
                            >
                              <span className="text-[9px] text-slate-400 italic">(Tanda Tangan & Stempel)</span>
                            </div>
                            <p className="font-black text-slate-900 border-t border-slate-800 pt-1.5 text-xs">
                              {userName || selectedTrxForPrint.kasir}
                            </p>
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </div>
              ) : (
                <div
                  id="printable-section"
                  className="bg-white p-8 rounded-lg shadow-sm border border-slate-200 w-full max-w-3xl text-slate-900 text-xs leading-relaxed"
                  style={{ minHeight: '800px' }}
                >
                  {(() => {
                    const docSummary = summarizeTransactionForDocument(selectedTrxForPrint);
                    return (
                      <>
                        {/* KOP APOTEK RESMI TERINTEGRASI PROFIL APOTEK */}
                        <div className="border-b-2 border-slate-900 pb-4 mb-4 flex justify-between items-center gap-4">
                          <div className="flex items-center gap-3.5">
                            {pharmacyProfile.logoUrl && (
                              <div className="w-14 h-14 shrink-0 flex items-center justify-center">
                                <img
                                  src={pharmacyProfile.logoUrl}
                                  alt="Logo Faskes"
                                  className="w-14 h-14 object-contain"
                                />
                              </div>
                            )}
                            <div>
                              <h2 className="text-lg font-black tracking-wider text-slate-900 uppercase">
                                {pharmacyProfile.name}
                              </h2>
                              <p className="text-[11px] text-slate-700 font-medium">
                                {pharmacyFullAddress}
                              </p>
                              <p className="text-[11px] text-slate-600">
                                Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
                              </p>
                              <div className="text-[10px] text-slate-600 font-mono font-medium mt-1 flex flex-wrap gap-x-2">
                                {pharmacyProfile.sia && <span>SIA: <strong>{pharmacyProfile.sia}</strong></span>}
                                {pharmacyProfile.nib && <span>· NIB: <strong>{pharmacyProfile.nib}</strong></span>}
                                {pharmacyProfile.npwp && <span>· NPWP: <strong>{pharmacyProfile.npwp}</strong></span>}
                              </div>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="inline-block px-3 py-1 bg-slate-900 text-white font-mono font-black text-xs rounded">
                              FAKTUR PENJUALAN
                            </div>
                            <div className="text-[10px] font-mono text-slate-600 mt-1">
                              No: <strong>{selectedTrxForPrint.id}</strong>
                            </div>
                          </div>
                        </div>

                        {/* Info Header: Pemesan & Transaksi */}
                        <div className="grid grid-cols-2 gap-4 mb-6 bg-slate-50 p-3 rounded-lg border border-slate-200 text-[11px]">
                          <div>
                            <p className="text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">
                              KEPADA YTH. (PEMESAN / FASKES):
                            </p>
                            <p className="font-bold text-slate-900 text-sm">
                              {!selectedTrxForPrint.customerName || selectedTrxForPrint.customerName === 'Pelanggan Umum'
                                ? 'Reguler'
                                : selectedTrxForPrint.customerName}
                            </p>
                            {selectedTrxForPrint.customerAddress && (
                              <p className="text-slate-600 mt-0.5">{selectedTrxForPrint.customerAddress}</p>
                            )}
                            {selectedTrxForPrint.customerPhone && (
                              <p className="text-slate-600">Telp: {selectedTrxForPrint.customerPhone}</p>
                            )}
                          </div>

                          <div className="space-y-1 text-right">
                            <div className="flex justify-between">
                              <span className="text-slate-500">Tanggal Faktur:</span>
                              <strong className="text-slate-800">{selectedTrxForPrint.date}</strong>
                            </div>
                            {selectedTrxForPrint.dueDate && (
                              <div className="flex justify-between">
                                <span className="text-slate-500">Jatuh Tempo:</span>
                                <strong className="text-amber-700">{selectedTrxForPrint.dueDate}</strong>
                              </div>
                            )}
                            <div className="flex justify-between">
                              <span className="text-slate-500">Syarat Pembayaran:</span>
                              <strong>{selectedTrxForPrint.term || 'Tunai / COD'}</strong>
                            </div>
                            {selectedTrxForPrint.paymentMethod && (
                              <div className="flex justify-between">
                                <span className="text-slate-500">Metode Bayar:</span>
                                <strong>{selectedTrxForPrint.paymentMethod}</strong>
                              </div>
                            )}
                            <div className="flex justify-between">
                              <span className="text-slate-500">Petugas / Kasir:</span>
                              <strong>{selectedTrxForPrint.kasir}</strong>
                            </div>
                          </div>
                        </div>

                        {/* Tabel Rincian Obat */}
                        <table className="w-full border-collapse border border-slate-300 text-[11px] mb-4">
                          <thead>
                            <tr className="bg-slate-100 text-slate-800 font-bold">
                              <th className="border border-slate-300 p-2 text-center w-8">No</th>
                              <th className="border border-slate-300 p-2 text-left">Nama Obat / Alat Kesehatan</th>
                              <th className="border border-slate-300 p-2 text-left">No. Batch</th>
                              <th className="border border-slate-300 p-2 text-center">Exp Date</th>
                              <th className="border border-slate-300 p-2 text-center">Qty</th>
                              <th className="border border-slate-300 p-2 text-center">Satuan</th>
                              <th className="border border-slate-300 p-2 text-right">Harga</th>
                              <th className="border border-slate-300 p-2 text-center">Diskon</th>
                              <th className="border border-slate-300 p-2 text-right">Total (Rp)</th>
                            </tr>
                          </thead>
                          <tbody>
                            {docSummary.productItems.map((it, idx) => (
                              <tr key={idx} className="hover:bg-slate-50">
                                <td className="border border-slate-300 p-1.5 text-center">{idx + 1}</td>
                                <td className="border border-slate-300 p-1.5 font-bold text-slate-800">{it.name}</td>
                                <td className="border border-slate-300 p-1.5 font-mono">{it.batchNo || '-'}</td>
                                <td className="border border-slate-300 p-1.5 text-center font-mono">{it.expDate || '-'}</td>
                                <td className="border border-slate-300 p-1.5 text-center font-bold">{it.qty}</td>
                                <td className="border border-slate-300 p-1.5 text-center">{it.unit}</td>
                                <td className="border border-slate-300 p-1.5 text-right">{it.price.toLocaleString('id-ID')}</td>
                                <td className="border border-slate-300 p-1.5 text-center">
                                  {it.discount && (it.discountType === 'nominal' || (!it.discountType && it.discount > 100))
                                    ? `Rp ${it.discount.toLocaleString('id-ID')}`
                                    : `${it.discount || 0}%`}
                                </td>
                                <td className="border border-slate-300 p-1.5 text-right font-bold">
                                  {it.subtotal.toLocaleString('id-ID')}
                                </td>
                              </tr>
                            ))}
                            {docSummary.jasaItems.length > 0 ? (
                              <>
                                {docSummary.jasaItems.map((it, jIdx) => (
                                  <tr key={`jasa-${jIdx}`} className="hover:bg-slate-50">
                                    <td className="border border-slate-300 p-1.5 text-center">
                                      {docSummary.productItems.length + jIdx + 1}
                                    </td>
                                    <td className="border border-slate-300 p-1.5 font-bold text-slate-800">
                                      <div>{it.name}</div>
                                      {it.nama_petugas && (
                                        <div className="text-[10px] font-medium text-indigo-700">
                                          Petugas: {it.nama_petugas}
                                          {it.role_petugas ? ` (${it.role_petugas})` : ''}
                                        </div>
                                      )}
                                    </td>
                                    <td className="border border-slate-300 p-1.5 font-mono">-</td>
                                    <td className="border border-slate-300 p-1.5 text-center font-mono">-</td>
                                    <td className="border border-slate-300 p-1.5 text-center font-bold">{it.qty || 1}</td>
                                    <td className="border border-slate-300 p-1.5 text-center">{it.unit || 'Layanan'}</td>
                                    <td className="border border-slate-300 p-1.5 text-right">
                                      {it.price.toLocaleString('id-ID')}
                                    </td>
                                    <td className="border border-slate-300 p-1.5 text-center">
                                      {it.discount && it.discount > 100
                                        ? `Rp ${it.discount.toLocaleString('id-ID')}`
                                        : `${it.discount || 0}%`}
                                    </td>
                                    <td className="border border-slate-300 p-1.5 text-right font-bold">
                                      {it.subtotal.toLocaleString('id-ID')}
                                    </td>
                                  </tr>
                                ))}
                                {docSummary.serviceChargeAmount > 0 && (
                                  <tr className="hover:bg-slate-50">
                                    <td className="border border-slate-300 p-1.5 text-center">
                                      {docSummary.productItems.length + docSummary.jasaItems.length + 1}
                                    </td>
                                    <td className="border border-slate-300 p-1.5 font-bold text-slate-800">
                                      Biaya Layanan / Service Charge
                                    </td>
                                    <td className="border border-slate-300 p-1.5 font-mono">-</td>
                                    <td className="border border-slate-300 p-1.5 text-center font-mono">-</td>
                                    <td className="border border-slate-300 p-1.5 text-center font-bold">1</td>
                                    <td className="border border-slate-300 p-1.5 text-center">Layanan</td>
                                    <td className="border border-slate-300 p-1.5 text-right">
                                      {docSummary.serviceChargeAmount.toLocaleString('id-ID')}
                                    </td>
                                    <td className="border border-slate-300 p-1.5 text-center">0%</td>
                                    <td className="border border-slate-300 p-1.5 text-right font-bold">
                                      {docSummary.serviceChargeAmount.toLocaleString('id-ID')}
                                    </td>
                                  </tr>
                                )}
                              </>
                            ) : (
                              docSummary.totalJasaPelayanan > 0 && (
                                <tr className="hover:bg-slate-50">
                                  <td className="border border-slate-300 p-1.5 text-center">
                                    {docSummary.productItems.length + 1}
                                  </td>
                                  <td className="border border-slate-300 p-1.5 font-bold text-slate-800">
                                    Jasa Pelayanan
                                  </td>
                                  <td className="border border-slate-300 p-1.5 font-mono">-</td>
                                  <td className="border border-slate-300 p-1.5 text-center font-mono">-</td>
                                  <td className="border border-slate-300 p-1.5 text-center font-bold">1</td>
                                  <td className="border border-slate-300 p-1.5 text-center">Layanan</td>
                                  <td className="border border-slate-300 p-1.5 text-right">
                                    {docSummary.totalJasaPelayanan.toLocaleString('id-ID')}
                                  </td>
                                  <td className="border border-slate-300 p-1.5 text-center">0%</td>
                                  <td className="border border-slate-300 p-1.5 text-right font-bold">
                                    {docSummary.totalJasaPelayanan.toLocaleString('id-ID')}
                                  </td>
                                </tr>
                              )
                            )}
                          </tbody>
                        </table>

                        {/* Ringkasan Perhitungan */}
                        <div className="flex justify-between items-start gap-6 mb-8 text-[11px]">
                          <div className="flex-1 space-y-2">
                            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                              <p className="font-bold text-slate-700">Terbilang:</p>
                              <p className="italic font-semibold text-slate-900 mt-0.5">
                                # {terbilangRupiah(selectedTrxForPrint.total)} #
                              </p>
                            </div>

                            <div className="text-[10px] text-slate-500 space-y-0.5">
                              <p><strong>Ketentuan Faktur:</strong></p>
                              <p>1. Barang yang sudah diterima dalam kondisi baik tidak dapat dikembalikan tanpa persetujuan.</p>
                              <p>
                                2. Pembayaran via transfer harap ke Rekening Resmi:{' '}
                                <strong>
                                  {(() => {
                                    const accounts = invoicePaymentMethods
                                      .filter((m) => m.bankName || m.accountNumber)
                                      .map((m) =>
                                        [
                                          m.bankName || m.name,
                                          m.accountNumber,
                                          m.accountHolder ? `a/n ${m.accountHolder}` : ''
                                        ]
                                          .filter(Boolean)
                                          .join(' ')
                                      )
                                      .filter(Boolean);
                                    return accounts.length > 0
                                      ? accounts.join(', ')
                                      : 'SEABANK 9015-5031-5849 a/n Mardin, BRI 7704-0101-3765-531 a/n Mardin';
                                  })()}
                                </strong>
                                .
                              </p>
                            </div>
                          </div>

                          <div className="w-64 space-y-1 text-slate-700 border border-slate-300 p-3 rounded bg-slate-50">
                            {(() => {
                              const resolvedDpp =
                                selectedTrxForPrint.dpp ||
                                selectedTrxForPrint.total -
                                  (selectedTrxForPrint.ppn || 0) -
                                  (selectedTrxForPrint.shippingFee || 0) -
                                  (selectedTrxForPrint.pembulatan || 0);
                              const totalDisc = Number(selectedTrxForPrint.discount) || 0;
                              return (
                                <>
                                  {totalDisc > 0 && (
                                    <>
                                      <div className="flex justify-between">
                                        <span>Subtotal:</span>
                                        <span className="font-mono">
                                          Rp {(resolvedDpp + totalDisc).toLocaleString('id-ID')}
                                        </span>
                                      </div>
                                      <div className="flex justify-between text-rose-700">
                                        <span>Total Diskon:</span>
                                        <span className="font-mono">
                                          - Rp {totalDisc.toLocaleString('id-ID')}
                                        </span>
                                      </div>
                                    </>
                                  )}
                                  <div className="flex justify-between">
                                    <span>Dasar Pengenaan Pajak (DPP):</span>
                                    <span className="font-mono">Rp {resolvedDpp.toLocaleString('id-ID')}</span>
                                  </div>
                                </>
                              );
                            })()}
                            {selectedTrxForPrint.ppn ? (
                              <div className="flex justify-between">
                                <span>PPN 11%:</span>
                                <span className="font-mono">Rp {selectedTrxForPrint.ppn.toLocaleString('id-ID')}</span>
                              </div>
                            ) : null}
                            {selectedTrxForPrint.shippingFee ? (
                              <div className="flex justify-between">
                                <span>Est. Ongkir:</span>
                                <span className="font-mono">Rp {selectedTrxForPrint.shippingFee.toLocaleString('id-ID')}</span>
                              </div>
                            ) : null}
                            {selectedTrxForPrint.pembulatan ? (
                              <div className="flex justify-between text-slate-600">
                                <span>Pembulatan:</span>
                                <span className="font-mono">+ Rp {selectedTrxForPrint.pembulatan.toLocaleString('id-ID')}</span>
                              </div>
                            ) : null}
                            <div className="flex justify-between font-black text-slate-900 border-t border-slate-300 pt-1 text-xs">
                              <span>TOTAL FAKTUR:</span>
                              <span className="font-mono">Rp {selectedTrxForPrint.total.toLocaleString('id-ID')}</span>
                            </div>
                          </div>
                        </div>

                        {/* 3 KOLOM TANDA TANGAN RESMI */}
                        <div className="grid grid-cols-3 gap-4 text-center text-[10px] pt-4 border-t border-slate-300">
                          <div>
                            <p className="font-bold text-slate-700">Yang Menerima / Faskes Pemesan,</p>
                            <div className="h-20 flex items-end justify-center">
                              <p className="text-slate-400 italic text-[9px]">(Stempel & Tanda Tangan)</p>
                            </div>
                            <p className="font-bold text-slate-900 border-t border-slate-400 pt-1">
                              {!selectedTrxForPrint.customerName || selectedTrxForPrint.customerName === 'Pelanggan Umum'
                                ? 'Reguler'
                                : selectedTrxForPrint.customerName}
                            </p>
                          </div>

                          <div>
                            <p className="font-bold text-slate-700">Petugas Gudang / Kasir,</p>
                            <div className="h-20 flex items-end justify-center">
                              <p className="text-slate-400 italic text-[9px]">(Tanda Tangan)</p>
                            </div>
                            <p className="font-bold text-slate-900 border-t border-slate-400 pt-1">
                              {selectedTrxForPrint.kasir || userName}
                            </p>
                          </div>

                          <div>
                            <p className="font-bold text-slate-700">Apoteker Pengelola Apotek (APJ),</p>
                            <div className="h-20 flex items-end justify-center">
                              <p className="text-indigo-600 font-mono font-bold text-[9px]">Latisha Farma APJ Seal</p>
                            </div>
                            <p className="font-bold text-slate-900 border-t border-slate-400 pt-1">
                              {apjProfile.name}
                            </p>
                            <p className="text-[9px] text-slate-600 font-mono">SIPA: {apjProfile.sipa}</p>
                            <p className="text-[9px] text-slate-500 font-mono">STRA: {apjProfile.stra}</p>
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: Konfirmasi Batal Transaksi */}
      {trxToCancel && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-center gap-3 text-rose-600">
              <span className="p-2.5 bg-rose-50 rounded-xl">
                <Ban className="w-6 h-6" />
              </span>
              <div>
                <h3 className="font-black text-base text-slate-800">Batalkan Transaksi Penjualan?</h3>
                <p className="text-xs text-slate-500">Transaksi #{trxToCancel.id}</p>
              </div>
            </div>

            <p className="text-xs text-slate-600">
              Pembatalan transaksi akan mengembalikan seluruh stok obat yang terjual ({trxToCancel.items.reduce((a, b) => a + b.qty, 0)} item) kembali ke inventori farmasi serta mencatat mutasi stok pembatalan.
            </p>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Alasan Pembatalan *
              </label>
              <textarea
                rows={3}
                required
                value={cancelReason}
                onChange={(e) => {
                  setCancelReason(e.target.value);
                  if (cancelErrorMsg) setCancelErrorMsg(null);
                }}
                placeholder="Contoh: Salah input pesanan kasir, transaksi dibatalkan oleh pembeli..."
                className="w-full p-2.5 border rounded-xl text-xs font-medium focus:ring-2 focus:ring-rose-500 focus:outline-none"
              />
              {cancelErrorMsg && (
                <p className="text-[11px] font-bold text-rose-600 mt-1 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{cancelErrorMsg}</span>
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setTrxToCancel(null);
                  setCancelReason('');
                  setCancelErrorMsg(null);
                }}
                className="px-4 py-2 border rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={handleConfirmCancel}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition shadow-sm"
              >
                Ya, Batalkan & Kembalikan Stok
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: Form Retur Penjualan */}
      {trxToReturn && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-center gap-3 text-amber-600">
              <span className="p-2.5 bg-amber-50 rounded-xl">
                <RotateCcw className="w-6 h-6" />
              </span>
              <div>
                <h3 className="font-black text-base text-slate-800">Proses Retur Penjualan</h3>
                <p className="text-xs text-slate-500">Transaksi #{trxToReturn.id}</p>
              </div>
            </div>

            <p className="text-xs text-slate-600">
              Retur penjualan akan memulihkan kuantitas stok barang di gudang inventori farmasi dan memperbarui status faktur menjadi <strong>Diretur</strong>.
            </p>

            {returnTrxWindow?.isOlderThan24h && (
              <div
                className={`p-3 rounded-xl border text-[11px] flex items-start gap-2 ${
                  isSuperAdmin
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : 'bg-amber-50 border-amber-300 text-amber-950'
                }`}
              >
                <AlertCircle
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    isSuperAdmin ? 'text-emerald-600' : 'text-amber-600'
                  }`}
                />
                <div>
                  <strong className="block font-black uppercase text-[10px]">
                    {isSuperAdmin
                      ? 'Transaksi > 24 Jam (Akses Langsung APJ / Owner Aktif)'
                      : 'Proteksi Retur > 24 Jam — Wajib Persetujuan APJ / Owner'}
                  </strong>
                  <span>
                    Transaksi ini diinput pada{' '}
                    <strong className="font-mono">{returnTrxWindow.initialInputLabel}</strong> (
                    <strong>{returnTrxWindow.elapsedLabel} yang lalu</strong>).{' '}
                    {isSuperAdmin
                      ? 'Sebagai APJ / Owner, retur akan langsung diproses.'
                      : 'Menekan tombol konfirmasi akan meminta otorisasi kredensial APJ / Owner.'}
                  </span>
                </div>
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Kategori Alasan Retur
                </label>
                <select
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  className="w-full p-2.5 border rounded-xl text-xs font-bold bg-slate-50"
                >
                  <option value="Barang Rusak / Cacat Kemasan">Barang Rusak / Cacat Kemasan</option>
                  <option value="Mendekati Tanggal Kedaluwarsa (ED)">Mendekati Tanggal Kedaluwarsa (ED)</option>
                  <option value="Salah Kirim Sediaan / Dosis Obat">Salah Kirim Sediaan / Dosis Obat</option>
                  <option value="Permintaan Retur dari Faskes / Pembeli">Permintaan Retur dari Faskes / Pembeli</option>
                  <option value="Lainnya">Lainnya</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Catatan Tambahan Retur (Opsional)
                </label>
                <input
                  type="text"
                  value={returnNotes}
                  onChange={(e) => setReturnNotes(e.target.value)}
                  placeholder="Keterangan kondisi fisik obat yang diretur..."
                  className="w-full p-2.5 border rounded-xl text-xs font-medium"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setTrxToReturn(null);
                  setReturnReason('Barang Rusak / Cacat Kemasan');
                  setReturnNotes('');
                }}
                className="px-4 py-2 border rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmReturn}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition shadow-sm"
              >
                Konfirmasi Retur & Masukkan Stok
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Terpilih */}
      {confirmDeleteModalOpen && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl border border-slate-200 p-6 space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-rose-100 text-rose-600 rounded-2xl">
                <Trash2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="font-extrabold text-base text-slate-800">Hapus Transaksi Terpilih</h3>
                <p className="text-xs text-slate-500">Konfirmasi penghapusan data transaksi</p>
              </div>
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              Apakah Anda yakin ingin menghapus <strong className="text-rose-700 font-bold">{selectedTrxIds.length}</strong> transaksi yang dipilih secara permanen?
              Stok obat pada transaksi aktif (berstatus <strong>Selesai</strong>) akan <strong>otomatis dikembalikan</strong> ke Master Obat &amp; Kartu Stok Digital.
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={isDeletingTrx}
                onClick={() => setConfirmDeleteModalOpen(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isDeletingTrx}
                onClick={handleConfirmDeleteSelected}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-extrabold rounded-xl text-xs shadow-md transition cursor-pointer disabled:opacity-50"
              >
                {isDeletingTrx ? 'Menghapus...' : `Hapus ${selectedTrxIds.length} Transaksi`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: Skema SQL Supabase Riwayat & Faktur Penjualan (APJ / Owner Only) */}
      {isSuperAdmin && showSchemaModal && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            <div className="p-5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-black text-base text-slate-900 flex items-center gap-2">
                  <Database className="w-4 h-4 text-indigo-600" />
                  Skema SQL Supabase — Riwayat &amp; Faktur Penjualan
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tabel <strong className="font-mono">{salesTableInput}</strong> untuk sinkronisasi transaksi kasir POS, Faktur PBF/Mitra, piutang, batal, dan retur secara 2-arah &amp; real-time.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSchemaModal(false)}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <form
                onSubmit={handleSaveTableName}
                className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end bg-slate-50 p-3 rounded-2xl border border-slate-200"
              >
                <div className="flex-1">
                  <label className="block font-bold text-slate-700 mb-1">
                    Nama Tabel Penjualan di Supabase
                  </label>
                  <input
                    type="text"
                    value={salesTableInput}
                    onChange={(e) => setSalesTableInput(e.target.value)}
                    disabled={isDemoSandbox}
                    className="w-full p-2 border rounded-xl font-mono font-bold bg-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isDemoSandbox || isSyncing}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl font-bold cursor-pointer"
                >
                  Simpan &amp; Tes Koneksi
                </button>
              </form>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-700">
                    Salin &amp; jalankan pada Supabase Dashboard &rarr; SQL Editor:
                  </span>
                  <button
                    type="button"
                    onClick={handleCopySchema}
                    className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedSchema ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedSchema ? 'SQL Tersalin!' : 'Salin SQL'}</span>
                  </button>
                </div>
                <pre className="p-4 rounded-2xl bg-slate-950 text-emerald-300 font-mono text-[11px] overflow-x-auto max-h-80 leading-relaxed">
                  {SUPABASE_TRANSACTIONS_SQL_SCHEMA}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL KOREKSI JALUR TRANSAKSI HARI INI / PER TANGGAL */}
      {showFixJalurModal && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            <div className="p-5 border-b border-slate-200 flex items-start justify-between gap-3">
              <div>
                <h3 className="font-black text-base text-slate-900 flex items-center gap-2">
                  <ArrowRightLeft className="w-4 h-4 text-amber-600" />
                  Koreksi Jalur Transaksi POS
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Sistem otomatis mencocokkan transaksi dengan Rekam Medis (RME), E-Resep, item Jasa Layanan, dan daftar Mitra. Anda tetap dapat menyesuaikan pilihan jalur sebelum menyimpan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowFixJalurModal(false)}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-indigo-600" />
                <span className="font-bold text-slate-700">Tanggal Transaksi:</span>
                <input
                  type="date"
                  value={fixJalurDate}
                  onChange={(e) => handleChangeFixJalurDate(e.target.value)}
                  className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono font-bold text-slate-800"
                />
                <button
                  type="button"
                  onClick={() => handleChangeFixJalurDate(toLocalYMD(new Date()))}
                  className="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold cursor-pointer"
                >
                  Hari Ini
                </button>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-slate-500">
                  Total POS: <strong className="text-slate-800">{fixJalurCandidates.length}</strong>
                </span>
                <span className="text-slate-300">|</span>
                <span className="text-amber-700 font-bold">
                  Perlu Dikoreksi: <strong>{pendingFixChangesCount}</strong>
                </span>
              </div>
            </div>

            <div className="p-5 overflow-y-auto flex-1">
              {fixJalurCandidates.length === 0 ? (
                <div className="py-12 text-center text-slate-400 text-xs">
                  <Receipt className="w-8 h-8 mx-auto mb-2 opacity-40" />
                  <p className="font-bold text-slate-600">
                    Tidak ada transaksi POS pada tanggal {fixJalurDate}.
                  </p>
                  <p className="mt-1">Pilih tanggal lain di atas untuk memeriksa transaksi sebelumnya.</p>
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-black uppercase text-[10px] tracking-wider border-b border-slate-200">
                      <tr>
                        <th className="p-3">Transaksi &amp; Pelanggan</th>
                        <th className="p-3">Rincian Item</th>
                        <th className="p-3 text-right">Total</th>
                        <th className="p-3 text-center">Jalur Saat Ini</th>
                        <th className="p-3 text-center">Jalur Seharusnya</th>
                        <th className="p-3">Dasar Deteksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {fixJalurCandidates.map(({ trx, currentType, suggestedType, reason }) => {
                        const selectedType = fixJalurDrafts[trx.id] ?? suggestedType;
                        const isChanged = selectedType !== currentType;

                        return (
                          <tr
                            key={trx.id}
                            className={isChanged ? 'bg-amber-50/60' : 'bg-white'}
                          >
                            <td className="p-3 align-top">
                              <div className="font-mono font-bold text-slate-800">{trx.id}</div>
                              <div className="font-bold text-slate-700 mt-0.5">
                                {!trx.customerName || trx.customerName === 'Pelanggan Umum'
                                  ? 'Reguler'
                                  : trx.customerName}
                              </div>
                              <div className="text-[10px] text-slate-400 mt-0.5">{trx.date}</div>
                            </td>
                            <td className="p-3 align-top max-w-[230px]">
                              {(expandedFixJalurTrxIds[trx.id] ? trx.items : trx.items.slice(0, 2)).map((it, i) => (
                                <div
                                  key={i}
                                  className={`${
                                    expandedFixJalurTrxIds[trx.id] ? 'whitespace-normal break-words' : 'truncate'
                                  } text-[11px] text-slate-700`}
                                  title={`${it.name} (${it.qty} ${it.unit})`}
                                >
                                  • {it.name} ({it.qty} {it.unit})
                                </div>
                              ))}
                              {trx.items.length > 2 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedFixJalurTrxIds((prev) => ({
                                      ...prev,
                                      [trx.id]: !prev[trx.id]
                                    }))
                                  }
                                  className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[10px] font-bold cursor-pointer"
                                >
                                  {expandedFixJalurTrxIds[trx.id] ? (
                                    <>
                                      <span>Tutup</span>
                                      <ChevronUp className="w-3 h-3" />
                                    </>
                                  ) : (
                                    <>
                                      <span>+{trx.items.length - 2} produk lainnya · Detail</span>
                                      <ChevronDown className="w-3 h-3" />
                                    </>
                                  )}
                                </button>
                              )}
                            </td>
                            <td className="p-3 align-top text-right font-black text-slate-800 whitespace-nowrap">
                              Rp {trx.total.toLocaleString('id-ID')}
                            </td>
                            <td className="p-3 align-top text-center">
                              <span
                                className={`inline-block px-2 py-0.5 rounded text-[10px] font-black uppercase ${
                                  currentType === 'KLINIK'
                                    ? 'bg-sky-100 text-sky-700'
                                    : currentType === 'MITRA'
                                    ? 'bg-purple-100 text-purple-700'
                                    : 'bg-emerald-100 text-emerald-700'
                                }`}
                              >
                                {currentType}
                              </span>
                            </td>
                            <td className="p-3 align-top text-center">
                              <select
                                value={selectedType}
                                onChange={(e) =>
                                  setFixJalurDrafts((prev) => ({
                                    ...prev,
                                    [trx.id]: e.target.value as 'REGULER' | 'KLINIK' | 'MITRA'
                                  }))
                                }
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-black border cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-400 ${
                                  isChanged
                                    ? 'bg-amber-100 border-amber-400 text-amber-900'
                                    : 'bg-white border-slate-200 text-slate-700'
                                }`}
                              >
                                <option value="REGULER">REGULER</option>
                                <option value="KLINIK">KLINIK / RESEP</option>
                                <option value="MITRA">MITRA</option>
                              </select>
                            </td>
                            <td className="p-3 align-top text-[11px] text-slate-600 max-w-[220px]">
                              <div>{reason}</div>
                              {isChanged && (
                                <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-amber-200/80 text-amber-900 text-[10px] font-bold">
                                  Akan diubah: {currentType} &rarr; {selectedType}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <p className="text-[11px] text-slate-500">
                Perubahan akan langsung memperbarui laporan penjualan, buku fee jasa, dan tersinkron otomatis ke Supabase.
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowFixJalurModal(false)}
                  className="px-4 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold text-xs cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={pendingFixChangesCount === 0}
                  onClick={handleSaveFixJalurBatch}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs shadow-sm cursor-pointer"
                >
                  Simpan Perbaikan ({pendingFixChangesCount} Transaksi)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Toast Konfirmasi Koreksi APJ / Owner */}
      {correctionToast && (
        <div className="fixed bottom-5 right-5 z-[80] max-w-md bg-emerald-900 text-white px-4 py-3 rounded-2xl shadow-2xl border border-emerald-700 flex items-start gap-2.5 text-xs">
          <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
          <div className="flex-1 font-medium leading-relaxed">{correctionToast}</div>
          <button
            type="button"
            onClick={() => setCorrectionToast(null)}
            className="text-emerald-200 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Modal Koreksi Obat Transaksi Penjualan (Khusus APJ / Owner) */}
      {isSuperAdmin && trxToCorrectItems && onCorrectTransactionItems && (
        <SalesMedicineCorrectionModal
          transaction={trxToCorrectItems}
          medicines={medicines}
          salesDiscounts={salesDiscounts}
          onClose={() => setTrxToCorrectItems(null)}
          onConfirm={(payload) => {
            const res = onCorrectTransactionItems(payload);
            setTrxToCorrectItems(null);
            if (res?.message) {
              setCorrectionToast(res.message);
              window.setTimeout(() => setCorrectionToast(null), 6500);
            }
          }}
        />
      )}

      {/* Modal Ubah Tanggal Transaksi (Khusus APJ / Owner) — Sinkron Riwayat Mutasi & Kartu Stok */}
      {isSuperAdmin && trxToChangeDate && onChangeTransactionDate && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-[70] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <CalendarClock className="w-5 h-5 text-sky-400" />
                <div>
                  <h3 className="font-bold text-sm">Ubah Tanggal Transaksi</h3>
                  <p className="text-[11px] text-slate-400">
                    Khusus APJ / Owner · Sinkron otomatis ke Mutasi &amp; Kartu Stok
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setTrxToChangeDate(null);
                  setChangeDateError(null);
                }}
                className="text-slate-400 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {changeDateError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{changeDateError}</span>
                </div>
              )}

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Nomor Transaksi:</span>
                  <span className="font-mono font-bold text-slate-900">{trxToChangeDate.id}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Pelanggan / Pasien:</span>
                  <span className="font-bold text-slate-800 truncate max-w-[210px]">
                    {trxToChangeDate.customerName || 'Reguler'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Tanggal Saat Ini:</span>
                  <span className="font-mono font-bold text-amber-700">{trxToChangeDate.date}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Total Transaksi:</span>
                  <span className="font-bold text-slate-900">
                    Rp {(Number(trxToChangeDate.total) || 0).toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Tanggal Transaksi Baru *
                </label>
                <input
                  type="date"
                  value={newTrxDateInput}
                  onChange={(e) => {
                    setNewTrxDateInput(e.target.value);
                    setChangeDateError(null);
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono font-bold text-slate-900 bg-white focus:ring-2 focus:ring-sky-500 focus:outline-none"
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  Jam transaksi POS asli tetap dipertahankan; hanya tanggal yang diperbarui.
                </p>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Alasan Perubahan (Opsional · Tercatat di Audit Log)
                </label>
                <input
                  type="text"
                  value={changeDateReason}
                  onChange={(e) => setChangeDateReason(e.target.value)}
                  placeholder="Contoh: Penyesuaian tanggal tutup buku / input susulan"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-slate-800 bg-white focus:ring-2 focus:ring-sky-500 focus:outline-none"
                />
              </div>

              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-[11px] leading-relaxed">
                <span className="font-bold">Sinkronisasi Otomatis:</span> Perubahan tanggal ini akan
                otomatis memperbarui tanggal pada <span className="font-bold">Riwayat Penjualan</span>,{' '}
                <span className="font-bold">Riwayat Mutasi</span>,{' '}
                <span className="font-bold">Kartu Stok</span>, serta{' '}
                <span className="font-bold">Log Fee &amp; Konsinyasi</span> terkait di perangkat ini &amp;
                Supabase.
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setTrxToChangeDate(null);
                    setChangeDateError(null);
                  }}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!newTrxDateInput || !/^\d{4}-\d{2}-\d{2}$/.test(newTrxDateInput)) {
                      setChangeDateError('Pilih tanggal transaksi baru yang valid terlebih dahulu.');
                      return;
                    }
                    const currentYmd = normalizeDateToYMD(trxToChangeDate.date);
                    if (currentYmd === newTrxDateInput) {
                      setChangeDateError('Tanggal baru sama dengan tanggal transaksi saat ini.');
                      return;
                    }
                    const res = onChangeTransactionDate({
                      transactionId: trxToChangeDate.id,
                      newDateYmd: newTrxDateInput,
                      reason: changeDateReason.trim() || undefined
                    });
                    if (!res.success) {
                      setChangeDateError(res.message);
                      return;
                    }
                    setTrxToChangeDate(null);
                    setChangeDateReason('');
                    setChangeDateError(null);
                    setCorrectionToast(res.message);
                    window.setTimeout(() => setCorrectionToast(null), 6500);
                  }}
                  className="px-5 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-xl font-bold shadow-sm transition inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <CalendarClock className="w-4 h-4" />
                  <span>Simpan Perubahan Tanggal</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Draft Faktur Sementara */}
      {draftToDelete && onDeleteDraftInvoice && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-[70] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 bg-rose-700 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Trash2 className="w-4 h-4" />
                <h3 className="font-bold text-sm">Hapus Draft Faktur?</h3>
              </div>
              <button
                type="button"
                onClick={() => setDraftToDelete(null)}
                className="text-rose-100 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <p className="text-slate-700 leading-relaxed">
                Draft faktur <span className="font-mono font-bold text-slate-900">{draftToDelete.id}</span>{' '}
                untuk <span className="font-bold">{draftToDelete.customerName || 'Reguler'}</span> akan
                dihapus permanen. Stok gudang <span className="font-bold">tidak berubah</span> karena draft
                belum diterbitkan.
              </p>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setDraftToDelete(null)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const targetId = draftToDelete.id;
                    setDraftToDelete(null);
                    const res = await onDeleteDraftInvoice(targetId);
                    setSyncToast({
                      type: res?.success ? 'success' : 'error',
                      message: res?.message || `Draft faktur #${targetId} dihapus.`
                    });
                  }}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold shadow-sm transition cursor-pointer"
                >
                  Ya, Hapus Draft
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Pratinjau PDF Faktur Penjualan & Kirim via WhatsApp */}
      {waInvoiceModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-50 p-3 sm:p-4 no-print">
          <div className="bg-white rounded-3xl w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            {/* Header Modal */}
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2 rounded-2xl bg-emerald-500/20 text-emerald-400 shrink-0">
                  <MessageCircle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-extrabold text-sm sm:text-base tracking-wide truncate">
                    Kirim PDF Faktur Penjualan via WhatsApp — {waInvoiceModal.trx.id}
                  </h3>
                  <p className="text-[11px] text-slate-300 truncate">
                    Dokumen PDF disusun otomatis dari data faktur penjualan, profil apotek &amp; rekening resmi terbaru.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseWaInvoiceModal}
                disabled={isSendingWaInvoice}
                className="p-1.5 text-slate-400 hover:text-white rounded-xl transition cursor-pointer disabled:opacity-50"
                title="Tutup Pratinjau"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-slate-50 grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Panel Kiri: Pratinjau PDF / Ringkasan */}
              <div className="lg:col-span-7 flex flex-col bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
                <div className="px-3.5 py-2.5 bg-slate-100/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setWaInvoiceTab('pdf')}
                      className={`px-3 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                        waInvoiceTab === 'pdf'
                          ? 'bg-slate-900 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Pratinjau PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => setWaInvoiceTab('summary')}
                      className={`px-3 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                        waInvoiceTab === 'summary'
                          ? 'bg-slate-900 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Ringkasan ({waInvoiceModal.trx.items.length} Item)
                    </button>
                  </div>

                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={handleRefreshWaInvoicePdf}
                      disabled={isRefreshingWaPdf}
                      className="px-2 py-1 rounded-lg text-[10px] font-bold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      title="Muat ulang PDF dengan data faktur terbaru"
                    >
                      <RefreshCw className={`w-3 h-3 ${isRefreshingWaPdf ? 'animate-spin' : ''}`} />
                      <span>Muat Ulang</span>
                    </button>
                    <span className="text-[10px] font-mono text-slate-500 truncate max-w-[190px]">
                      {waInvoiceModal.fileName}
                    </span>
                  </div>
                </div>

                {waInvoiceTab === 'pdf' ? (
                  <div className="flex-1 min-h-[420px] sm:min-h-[520px] bg-slate-200/70">
                    <iframe
                      src={waInvoiceModal.previewUrl}
                      title={`Pratinjau PDF Faktur ${waInvoiceModal.trx.id}`}
                      className="w-full h-[460px] sm:h-[540px] border-0 bg-white"
                    />
                  </div>
                ) : (
                  <div className="p-4 space-y-3 max-h-[540px] overflow-y-auto text-xs">
                    <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">
                          No. Faktur &amp; Tanggal
                        </span>
                        <strong className="font-mono text-slate-900 block">
                          {waInvoiceModal.trx.id}
                        </strong>
                        <span className="text-[11px] text-slate-600">
                          {waInvoiceModal.trx.date}
                          {waInvoiceModal.trx.dueDate ? ` · Tempo ${waInvoiceModal.trx.dueDate}` : ''}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">
                          Pemesan / Faskes
                        </span>
                        <strong className="text-slate-900 block">
                          {waInvoiceModal.resolvedCustomerName}
                        </strong>
                        <span className="text-[11px] text-slate-600 line-clamp-2">
                          {waInvoiceModal.trx.customerAddress || 'Alamat belum diisi'}
                        </span>
                      </div>
                    </div>

                    <div className="overflow-x-auto border border-slate-200 rounded-xl">
                      <table className="w-full text-left text-[11px] border-collapse">
                        <thead className="bg-slate-100 font-bold uppercase text-[10px] text-slate-600">
                          <tr>
                            <th className="p-2 border-b text-center w-8">No</th>
                            <th className="p-2 border-b">Nama Obat / Layanan</th>
                            <th className="p-2 border-b text-center">Batch / ED</th>
                            <th className="p-2 border-b text-center">Qty</th>
                            <th className="p-2 border-b text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {waInvoiceModal.trx.items.map((item, idx) => (
                            <tr key={`${item.id}-${idx}`} className="hover:bg-slate-50">
                              <td className="p-2 text-center font-mono text-slate-400">{idx + 1}</td>
                              <td className="p-2">
                                <span className="font-bold text-slate-900 block">{item.name}</span>
                                <span className="text-[10px] text-slate-500">
                                  Rp {(item.price || 0).toLocaleString('id-ID')} / {item.unit}
                                </span>
                              </td>
                              <td className="p-2 text-center font-mono text-[10px] text-slate-600">
                                {item.batchNo || '-'}
                                {item.expDate ? ` · ${item.expDate}` : ''}
                              </td>
                              <td className="p-2 text-center font-mono font-bold text-slate-800">
                                {item.qty} {item.unit}
                              </td>
                              <td className="p-2 text-right font-mono font-bold text-slate-900">
                                Rp {(item.subtotal || 0).toLocaleString('id-ID')}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950 space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span>DPP:</span>
                        <span className="font-mono font-bold">
                          Rp {waInvoiceModal.resolvedDpp.toLocaleString('id-ID')}
                        </span>
                      </div>
                      {waInvoiceModal.trx.ppn ? (
                        <div className="flex items-center justify-between text-[11px]">
                          <span>PPN 11%:</span>
                          <span className="font-mono font-bold">
                            Rp {waInvoiceModal.trx.ppn.toLocaleString('id-ID')}
                          </span>
                        </div>
                      ) : null}
                      {waInvoiceModal.trx.shippingFee ? (
                        <div className="flex items-center justify-between text-[11px]">
                          <span>Est. Ongkir:</span>
                          <span className="font-mono font-bold">
                            Rp {waInvoiceModal.trx.shippingFee.toLocaleString('id-ID')}
                          </span>
                        </div>
                      ) : null}
                      <div className="flex items-center justify-between font-black text-sm pt-1 border-t border-emerald-200">
                        <span>TOTAL FAKTUR:</span>
                        <span className="font-mono">
                          Rp {waInvoiceModal.trx.total.toLocaleString('id-ID')}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Panel Kanan: Detail Tujuan & Pesan WhatsApp */}
              <div className="lg:col-span-5 flex flex-col gap-3 text-xs">
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3">
                  <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                        Pelanggan / Faskes Tujuan
                      </span>
                      <h4 className="font-extrabold text-sm text-slate-900">
                        {waInvoiceModal.resolvedCustomerName}
                      </h4>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {waInvoiceModal.trx.customerAddress || 'Alamat pelanggan belum diisi'}
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold text-[10px] shrink-0">
                      Rp {waInvoiceModal.trx.total.toLocaleString('id-ID')}
                    </span>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1 flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Nomor WhatsApp Pelanggan / Faskes</span>
                    </label>
                    <input
                      type="text"
                      value={waInvoicePhoneInput}
                      onChange={(e) => setWaInvoicePhoneInput(e.target.value)}
                      placeholder="Contoh: 081234567890 atau 6281234567890"
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono font-bold text-slate-900 bg-white outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                    {(() => {
                      const normalized = normalizeWhatsappPhone(waInvoicePhoneInput);
                      return normalized ? (
                        <p className="text-[10px] text-emerald-700 font-semibold mt-1">
                          Siap dikirim ke WhatsApp: <span className="font-mono">+{normalized}</span>
                        </p>
                      ) : (
                        <p className="text-[10px] text-amber-700 font-semibold mt-1">
                          Nomor belum diisi/valid. Anda tetap bisa mengirim dan memilih kontak pelanggan secara manual di WhatsApp.
                        </p>
                      );
                    })()}
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block font-bold text-slate-700">
                        Pesan Pengantar WhatsApp
                      </label>
                      {waInvoiceMessageEdited && (
                        <button
                          type="button"
                          onClick={() => {
                            setWaInvoiceMessageInput(waInvoiceModal.defaultMessage);
                            setWaInvoiceMessageEdited(false);
                          }}
                          className="text-[10px] font-bold text-sky-700 hover:underline cursor-pointer"
                        >
                          Sesuaikan Pesan Otomatis
                        </button>
                      )}
                    </div>
                    <textarea
                      rows={8}
                      value={waInvoiceMessageInput}
                      onChange={(e) => {
                        setWaInvoiceMessageInput(e.target.value);
                        setWaInvoiceMessageEdited(true);
                      }}
                      className="w-full p-2.5 border border-slate-300 rounded-xl bg-white text-[11px] font-sans text-slate-800 leading-relaxed outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-emerald-50/80 border border-emerald-200 text-[11px] text-emerald-950 space-y-1">
                  <p className="font-bold">Info Pengiriman PDF via WhatsApp:</p>
                  <p className="leading-relaxed text-emerald-900">
                    Saat menekan <strong>Kirim via WhatsApp</strong>, file PDF disusun ulang dari versi faktur terbaru. Pada perangkat mobile file PDF langsung dilampirkan ke WhatsApp, sedangkan pada komputer file PDF otomatis terunduh dan chat WhatsApp langsung terbuka agar tinggal dilampirkan.
                  </p>
                </div>
              </div>
            </div>

            {/* Footer Modal */}
            <div className="px-5 py-3.5 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  downloadSalesInvoicePdf(waInvoiceModal.blob, waInvoiceModal.fileName)
                }
                className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl font-bold text-xs flex items-center gap-1.5 transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Unduh PDF</span>
              </button>

              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={handleCloseWaInvoiceModal}
                  disabled={isSendingWaInvoice}
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-xl text-xs transition cursor-pointer disabled:opacity-60"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleConfirmSendWaInvoice}
                  disabled={isSendingWaInvoice}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-extrabold rounded-xl text-xs shadow-md transition flex items-center gap-1.5 cursor-pointer"
                >
                  {isSendingWaInvoice ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>{isSendingWaInvoice ? 'Menyiapkan...' : 'Kirim via WhatsApp'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Persetujuan APJ / Owner untuk Retur / Edit Penjualan > 24 Jam */}
      <ApjOver24hApprovalModal
        isOpen={Boolean(pendingApjSalesAction)}
        onClose={() => setPendingApjSalesAction(null)}
        moduleTitle={pendingApjSalesAction?.moduleTitle || 'Retur Penjualan / POS'}
        recordTitle={pendingApjSalesAction?.recordTitle || '-'}
        initialInputLabel={pendingApjSalesAction?.initialInputLabel || '-'}
        elapsedLabel={pendingApjSalesAction?.elapsedLabel || '> 24 jam'}
        requestedByName={userName}
        defaultReason={pendingApjSalesAction?.defaultReason || ''}
        staffList={staffList}
        onApproved={(approval) => {
          const action = pendingApjSalesAction;
          setPendingApjSalesAction(null);
          if (action) {
            action.onExecute(approval);
          }
        }}
      />
    </div>
  );
};
