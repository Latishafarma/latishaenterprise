import React, { useState, useEffect, useRef, useMemo } from 'react';
import { demoGetItem, demoSetItem, isDemoMode } from '../utils/demoSandbox';
import {
  Truck,
  Plus,
  Search,
  Calendar,
  CheckCircle,
  CheckCircle2,
  Clock,
  X,
  Trash2,
  Receipt,
  Building,
  Phone,
  MapPin,
  Tag,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  Edit2,
  Printer,
  Save,
  Lock,
  PackageCheck,
  ClipboardList,
  Eye,
  FileText,
  Package,
  RefreshCw,
  Users,
  Check,
  GripVertical,
  TrendingUp,
  ShieldCheck
} from 'lucide-react';
import { PurchaseInvoice, PurchaseItem, Medicine, Supplier, Mitra, PurchaseOrder, Branch, Staff, isOwnerAdminRole } from '../types';
import { openPrintWindow } from '../utils/printHelper';
import { isOpeningDebtInvoice, isDraftPurchaseInvoice } from '../utils/supabaseClient';
import { PaginationControls } from './PaginationControls';
import { MasterMedicineFormModal } from './MasterMedicineFormModal';
import {
  getMedicineUnitOptions,
  resolveMedicineUnitFactor,
  resolveMedicineUnitHna
} from '../utils/unitConversionHelper';
import { compareTransactionDateTimeDesc } from '../utils/dateSortHelper';
import { PurchasePeriodTab } from './PurchasePeriodTab';

interface PurchaseInvoiceViewProps {
  invoices: PurchaseInvoice[];
  medicines: Medicine[];
  suppliers?: Supplier[];
  mitraList?: Mitra[];
  purchaseOrders?: PurchaseOrder[];
  staffList?: Staff[];
  userName?: string;
  activeRole?: string;
  currentBranch?: Branch;
  isDemoSandbox?: boolean;
  onAddMedicine?: (med: Medicine, options?: { recordInitialStock?: boolean }) => Promise<any> | void;
  onSyncSupabase?: () => Promise<{
    success: boolean;
    count?: number;
    poCount?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }>;
  onAddInvoice: (invoice: PurchaseInvoice, stockIncrements: { medId: string; qty: number }[]) => void;
  onUpdateInvoice?: (
    invoice: PurchaseInvoice,
    stockIncrements: { medId: string; qty: number }[],
    options?: { isApjCorrection?: boolean; correctionReason?: string }
  ) => void;
  onDeleteInvoice?: (id: string) => void;
  onProcessReturn?: (invoiceId: string, returnedItems: { medicineId: string; qty: number; unit: string; batchNo?: string; reason?: string }[]) => void;
  onUpdateInvoiceStatus: (id: string, status: 'Lunas' | 'Belum Lunas' | 'Sebagian') => void;
  onSavePurchaseOrder?: (po: PurchaseOrder, options?: { skipAudit?: boolean }) => Promise<any> | void;
}

export const PurchaseInvoiceView: React.FC<PurchaseInvoiceViewProps> = ({
  invoices,
  medicines,
  suppliers = [],
  mitraList = [],
  purchaseOrders = [],
  staffList = [],
  userName = '',
  activeRole = 'APJ / Owner',
  currentBranch,
  isDemoSandbox = false,
  onAddMedicine,
  onSyncSupabase,
  onAddInvoice,
  onUpdateInvoice,
  onDeleteInvoice,
  onProcessReturn,
  onUpdateInvoiceStatus,
  onSavePurchaseOrder
}) => {
  const isSuperAdmin = isOwnerAdminRole(activeRole);
  const [activeSubTab, setActiveSubTab] = useState<'faktur' | 'penerimaan' | 'periode'>('faktur');
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null);
  const [editingInvoiceIsProcessed, setEditingInvoiceIsProcessed] = useState(false);
  const [editingCorrectionReason, setEditingCorrectionReason] = useState('');

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => setToastMessage(null), 5000);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  // Custom Termin Pembayaran Options (shared with Hutang Awal via latisha_custom_debt_terms_v1)
  const DEFAULT_INVOICE_TERMS = useMemo(
    () => [
      { label: 'Cash / COD', displayLabel: 'Cash / COD (Tunai Saat Terima)', days: 0 },
      { label: '14 Hari', displayLabel: 'Tempo 14 Hari', days: 14 },
      { label: '30 Hari', displayLabel: 'Tempo 30 Hari', days: 30 },
      { label: '60 Hari', displayLabel: 'Tempo 60 Hari', days: 60 }
    ],
    []
  );
  const [customInvoiceTerms, setCustomInvoiceTerms] = useState<{ label: string; days: number }[]>(() => {
    try {
      const saved = demoGetItem('latisha_custom_debt_terms_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter(
            (t: any) => t && typeof t.label === 'string' && t.label.trim() && Number.isFinite(Number(t.days))
          );
        }
      }
    } catch {}
    return [];
  });
  const [isAddingCustomTerm, setIsAddingCustomTerm] = useState(false);
  const [newCustomTermLabel, setNewCustomTermLabel] = useState('');
  const [newCustomTermDays, setNewCustomTermDays] = useState<number>(45);
  const [customTermError, setCustomTermError] = useState<string | null>(null);

  useEffect(() => {
    try {
      demoSetItem('latisha_custom_debt_terms_v1', JSON.stringify(customInvoiceTerms));
      if (!isDemoSandbox && !isDemoMode()) {
        const savedPharm = demoGetItem('latisha_pharmacy_profile');
        if (savedPharm) {
          const parsedPharm = JSON.parse(savedPharm);
          if (JSON.stringify(parsedPharm.customDebtTerms || []) !== JSON.stringify(customInvoiceTerms)) {
            const nextPharm = { ...parsedPharm, customDebtTerms: customInvoiceTerms };
            demoSetItem('latisha_pharmacy_profile', JSON.stringify(nextPharm));
            if (typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent('latisha_custom_metadata_updated', {
                  detail: { customDebtTerms: customInvoiceTerms }
                })
              );
            }
          }
        }
      }
    } catch {}
  }, [customInvoiceTerms, isDemoSandbox]);

  useEffect(() => {
    const syncTermsFromStorage = () => {
      try {
        const saved = demoGetItem('latisha_custom_debt_terms_v1');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) {
            const cleaned = parsed.filter(
              (t: any) => t && typeof t.label === 'string' && t.label.trim() && Number.isFinite(Number(t.days))
            );
            setCustomInvoiceTerms((prev) =>
              JSON.stringify(prev) === JSON.stringify(cleaned) ? prev : cleaned
            );
          }
        }
      } catch {}
    };
    window.addEventListener('latisha_profile_updated', syncTermsFromStorage);
    window.addEventListener('storage', syncTermsFromStorage);
    return () => {
      window.removeEventListener('latisha_profile_updated', syncTermsFromStorage);
      window.removeEventListener('storage', syncTermsFromStorage);
    };
  }, []);

  const parseTermDays = (termStr: string, customList = customInvoiceTerms): number => {
    const clean = (termStr || '').trim();
    if (!clean) return 0;
    let storedCustom: { label: string; days: number }[] = [];
    try {
      const saved = demoGetItem('latisha_custom_debt_terms_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          storedCustom = parsed.filter(
            (t: any) => t && typeof t.label === 'string' && t.label.trim() && Number.isFinite(Number(t.days))
          );
        }
      }
    } catch {}
    const allKnown = [
      ...DEFAULT_INVOICE_TERMS.map((t) => ({ label: t.label, days: t.days })),
      ...customList,
      ...storedCustom
    ];
    const matched = allKnown.find((t) => t.label.trim().toLowerCase() === clean.toLowerCase());
    if (matched) return Math.max(0, Number(matched.days) || 0);
    if (/cod|cash|tunai/i.test(clean)) return 0;
    const dayMatch = clean.match(/(\d+)\s*hari/i);
    if (dayMatch) return parseInt(dayMatch[1], 10);
    const netMatch = clean.match(/net\s*(\d+)/i);
    if (netMatch) return parseInt(netMatch[1], 10);
    const weekMatch = clean.match(/(\d+)\s*minggu/i);
    if (weekMatch) return parseInt(weekMatch[1], 10) * 7;
    const monthMatch = clean.match(/(\d+)\s*bulan/i);
    if (monthMatch) return parseInt(monthMatch[1], 10) * 30;
    return 30;
  };

  // Calculate Due Date based on term
  const calculateDueDate = (
    dateStr: string,
    term: PurchaseInvoice['term'],
    customList = customInvoiceTerms
  ) => {
    if (!dateStr) return '';
    const [year, month, day] = dateStr.split('-').map(Number);
    const d = new Date(year, month - 1, day);
    const days = parseTermDays(String(term || ''), customList);
    d.setDate(d.getDate() + days);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const dt = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${dt}`;
  };

  const initialDate = new Date().toISOString().split('T')[0];

  // Form State
  const [form, setForm] = useState({
    pbfName: '',
    invoiceNo: '',
    invoiceDate: initialDate,
    date: initialDate,
    term: '30 Hari' as PurchaseInvoice['term'],
    dueDate: calculateDueDate(initialDate, '30 Hari'),
    salesman: '',
    usePpn: true,
    diskonTotalType: 'percent' as 'percent' | 'nominal',
    diskonTotalNominal: 0,
    diskonTotalPersen: 0
  });
  const [manualItemDiscountMode, setManualItemDiscountMode] = useState(false);
  const [manualItemDiscountType, setManualItemDiscountType] = useState<'nominal' | 'percent'>('nominal');
  const [manualItemDiscountValue, setManualItemDiscountValue] = useState<number>(0);

  const allInvoiceTermOptions = useMemo(() => {
    const map = new Map<string, { label: string; displayLabel: string; days: number }>();
    DEFAULT_INVOICE_TERMS.forEach((t) => {
      map.set(t.label.toLowerCase(), t);
    });
    customInvoiceTerms.forEach((t) => {
      const clean = t.label.trim();
      const key = clean.toLowerCase();
      if (key && !map.has(key)) {
        const d = Math.max(0, Number(t.days) || 0);
        map.set(key, {
          label: clean,
          displayLabel: clean.toLowerCase().includes('hari') || d === 0 ? clean : `${clean} (${d} Hari)`,
          days: d
        });
      }
    });
    const curTerm = (form.term || '').trim();
    if (curTerm && !map.has(curTerm.toLowerCase())) {
      const d = parseTermDays(curTerm);
      map.set(curTerm.toLowerCase(), {
        label: curTerm,
        displayLabel: curTerm,
        days: d
      });
    }
    return Array.from(map.values());
  }, [DEFAULT_INVOICE_TERMS, customInvoiceTerms, form.term]);

  const handleSaveCustomTerm = () => {
    setCustomTermError(null);
    const daysVal = Math.round(Number(newCustomTermDays));
    if (!Number.isFinite(daysVal) || daysVal < 0) {
      setCustomTermError('Waktu termin (jumlah hari) harus berupa angka 0 atau lebih.');
      return;
    }
    const labelClean =
      newCustomTermLabel.trim() || (daysVal === 0 ? 'Cash / COD' : `${daysVal} Hari`);

    const nextCustomList = [
      ...customInvoiceTerms.filter((t) => t.label.trim().toLowerCase() !== labelClean.toLowerCase()),
      ...(DEFAULT_INVOICE_TERMS.some((t) => t.label.toLowerCase() === labelClean.toLowerCase())
        ? []
        : [{ label: labelClean, days: daysVal }])
    ];

    setCustomInvoiceTerms(nextCustomList);
    setForm((prev) => ({
      ...prev,
      term: labelClean,
      dueDate: calculateDueDate(prev.invoiceDate || prev.date, labelClean, nextCustomList)
    }));
    setIsAddingCustomTerm(false);
    setNewCustomTermLabel('');
  };

  // Supplier live search in modal
  const [supplierSearch, setSupplierSearch] = useState('');
  const [isSupplierDropdownOpen, setIsSupplierDropdownOpen] = useState(false);
  const [selectedSupplierObj, setSelectedSupplierObj] = useState<Supplier | null>(null);
  const supplierDropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (supplierDropdownRef.current && !supplierDropdownRef.current.contains(event.target as Node)) {
        setIsSupplierDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Items State
  const [items, setItems] = useState<PurchaseItem[]>([]);

  // Add Item Inputs
  const [selectedMedToAdd, setSelectedMedToAdd] = useState('');
  const [medSearchQuery, setMedSearchQuery] = useState('');
  const [isMedDropdownOpen, setIsMedDropdownOpen] = useState(false);
  const [qtyToAdd, setQtyToAdd] = useState(1);
  const [unitToAdd, setUnitToAdd] = useState('Box');
  const [priceToAdd, setPriceToAdd] = useState(0);
  const [discToAdd, setDiscToAdd] = useState(0); // Diskon Item (%)
  const [batchToAdd, setBatchToAdd] = useState('');
  const [expToAdd, setExpToAdd] = useState('');

  // Filtered suppliers based on live search
  const filteredSuppliers = suppliers.filter((s) => {
    if (!supplierSearch.trim()) return true;
    const q = supplierSearch.toLowerCase();
    return (
      s.name.toLowerCase().includes(q) ||
      s.address.toLowerCase().includes(q) ||
      s.phone.toLowerCase().includes(q) ||
      (s.picName || '').toLowerCase().includes(q)
    );
  });

  // Handle supplier selection
  const handleSelectSupplier = (s: Supplier) => {
    setSelectedSupplierObj(s);
    setSupplierSearch(s.name);
    const supplierTerm = (s.paymentTerm || '').trim();
    setForm((prev) => {
      const nextTerm = supplierTerm || prev.term;
      return {
        ...prev,
        pbfName: s.name,
        salesman: s.picName || prev.salesman,
        term: nextTerm,
        dueDate: supplierTerm ? calculateDueDate(prev.invoiceDate || prev.date, nextTerm) : prev.dueDate
      };
    });
    setIsSupplierDropdownOpen(false);
  };

  // Handle invoice date change -> updates invoiceDate & auto updates due date
  const handleInvoiceDateChange = (newInvoiceDate: string) => {
    setForm((prev) => ({
      ...prev,
      invoiceDate: newInvoiceDate,
      dueDate: calculateDueDate(newInvoiceDate || prev.date, prev.term)
    }));
  };

  // Handle receive date change -> updates date (Tanggal Penerimaan) without overwriting invoiceDate
  const handleReceiveDateChange = (newReceiveDate: string) => {
    setForm((prev) => ({
      ...prev,
      date: newReceiveDate,
      dueDate: prev.invoiceDate
        ? prev.dueDate
        : calculateDueDate(newReceiveDate, prev.term)
    }));
  };

  // Handle term change -> auto updates due date based on invoiceDate (fallback date)
  const handleTermChange = (newTerm: PurchaseInvoice['term']) => {
    setForm((prev) => ({
      ...prev,
      term: newTerm,
      dueDate: calculateDueDate(prev.invoiceDate || prev.date, newTerm)
    }));
  };

  // Calculations
  const grossTotal = items.reduce((acc, i) => acc + i.qty * i.price, 0);
  const totalItemDiscount = items.reduce((acc, i) => acc + (i.qty * i.price * (i.disc || 0)) / 100, 0);
  const effectiveItemDiscount = manualItemDiscountMode
    ? manualItemDiscountType === 'percent'
      ? Math.round((grossTotal * Math.max(0, Math.min(100, manualItemDiscountValue))) / 100)
      : Math.max(0, Math.min(grossTotal, Math.round(manualItemDiscountValue)))
    : totalItemDiscount;
  const subtotalAfterItemDisc = Math.max(0, grossTotal - effectiveItemDiscount);
  const diskonTotalFaktur =
    form.diskonTotalType === 'nominal'
      ? Math.min(subtotalAfterItemDisc, Math.max(0, Math.round(form.diskonTotalNominal || 0)))
      : Math.min(
          subtotalAfterItemDisc,
          Math.max(
            0,
            Math.round(
              (subtotalAfterItemDisc * Math.max(0, Math.min(100, form.diskonTotalPersen || 0))) / 100
            )
          )
        );
  const dpp = Math.max(0, subtotalAfterItemDisc - diskonTotalFaktur);
  const ppn = form.usePpn ? Math.round(dpp * 0.11) : 0;
  const totalTagihan = dpp + ppn;
  const totalDiscountAmount = effectiveItemDiscount + diskonTotalFaktur;

  // Handle Diskon Total Persen change (di luar diskon per item)
  const handleDiskonTotalPersenChange = (persen: number) => {
    const validPersen = Number.isFinite(persen) ? Math.max(0, Math.min(100, persen)) : 0;
    setForm((prev) => ({
      ...prev,
      diskonTotalType: 'percent',
      diskonTotalPersen: validPersen,
      diskonTotalNominal: 0
    }));
  };

  // Handle Diskon Total Nominal change (di luar diskon per item)
  const handleDiskonTotalNominalChange = (nominal: number) => {
    const validNominal = Number.isFinite(nominal)
      ? Math.max(0, Math.min(subtotalAfterItemDisc, Math.round(nominal)))
      : 0;
    setForm((prev) => ({
      ...prev,
      diskonTotalType: 'nominal',
      diskonTotalNominal: validNominal,
      diskonTotalPersen: 0
    }));
  };

  const rackLocationOptions = useMemo(() => {
    return Array.from(
      new Set([
        'Rak A-1',
        'Rak A-2',
        'Rak B-1',
        'Rak B-2',
        'Rak C-1',
        'Rak Obat Bebas',
        'Rak Obat Keras',
        'Etalase Depan',
        'Lemari Narkotik & Psikotropik',
        'Kulkas (2-8°C)',
        ...medicines.map((m) => (m.rack || '').trim()).filter((r) => r.length > 0)
      ])
    ).sort();
  }, [medicines]);

  const handleAddItem = () => {
    const med = medicines.find((m) => m.id === selectedMedToAdd);
    if (!med) {
      alert('Pilih obat terlebih dahulu dari hasil pencarian!');
      return;
    }

    const rawSubtotal = qtyToAdd * priceToAdd;
    const itemDiscAmount = (rawSubtotal * Math.max(0, Math.min(100, discToAdd))) / 100;
    const finalSubtotal = rawSubtotal - itemDiscAmount;

    setItems([
      ...items,
      {
        medicineId: med.id,
        name: med.name,
        qty: qtyToAdd,
        unit: unitToAdd || med.satuanBesar || 'Box',
        batchNo: batchToAdd || '-',
        expDate: expToAdd || '2028-12-31',
        price: priceToAdd,
        disc: discToAdd,
        subtotal: finalSubtotal,
        rack: (med.rack || '').trim()
      }
    ]);

    // Reset inputs cleanly as requested
    setSelectedMedToAdd('');
    setMedSearchQuery('');
    setQtyToAdd(1);
    setUnitToAdd('Box');
    setPriceToAdd(0);
    setDiscToAdd(0);
    setBatchToAdd('');
    setExpToAdd('');
  };

  const handleRemoveItem = (idx: number) => {
    setItems(items.filter((_, i) => i !== idx));
  };

  const handleUpdateInvoiceItemRack = (idx: number, rackVal: string) => {
    setItems((prev) =>
      prev.map((it, i) => (i === idx ? { ...it, rack: rackVal } : it))
    );
  };

  const isInvoiceEditable = (inv: PurchaseInvoice): boolean => {
    if (isSuperAdmin) return true; // APJ / Owner dapat mengoreksi faktur draft maupun yang sudah diproses
    return inv.status !== 'Lunas' && isDraftPurchaseInvoice(inv);
  };

  const handleOpenEdit = (inv: PurchaseInvoice) => {
    const isProcessedInv = !isDraftPurchaseInvoice(inv);
    if (!isSuperAdmin) {
      if (inv.status === 'Lunas') {
        setToastMessage({ type: 'error', text: 'Faktur dengan status Lunas hanya dapat dikoreksi oleh akun APJ / Owner.' });
        return;
      }
      if (isProcessedInv) {
        setToastMessage({ type: 'error', text: 'Faktur yang sudah diproses (stok sudah ditambahkan) hanya dapat dikoreksi oleh akun APJ / Owner.' });
        return;
      }
    }
    setEditingInvoiceId(inv.id);
    setEditingInvoiceIsProcessed(isProcessedInv);
    setEditingCorrectionReason(isProcessedInv ? 'Koreksi salah pilih obat / data faktur pembelian oleh APJ/Owner' : '');
    setIsAddingCustomTerm(false);
    setCustomTermError(null);
    const matchedSupplier =
      suppliers.find((s) => s.name.toLowerCase() === (inv.pbfName || '').toLowerCase()) || null;
    setSelectedSupplierObj(matchedSupplier);
    setSupplierSearch(inv.pbfName || '');
    const hydratedItems = (inv.items || []).map((it) => {
      const med = medicines.find((m) => m.id === it.medicineId);
      return {
        ...it,
        rack: (it.rack || '').trim() || (med?.rack || '').trim()
      };
    });
    const hydratedGross = hydratedItems.reduce((acc, it) => acc + it.qty * it.price, 0);
    const hydratedItemDisc = hydratedItems.reduce(
      (acc, it) => acc + (it.qty * it.price * (it.disc || 0)) / 100,
      0
    );
    const savedTotalDisc = Math.max(0, Math.round(Number(inv.totalDiscountAmount || 0)));
    const itemSubAfterDisc = Math.max(0, hydratedGross - hydratedItemDisc);
    const leftoverGlobal = Math.max(0, savedTotalDisc - Math.round(hydratedItemDisc));
    const inferredGlobalPct =
      itemSubAfterDisc > 0 ? parseFloat(((leftoverGlobal / itemSubAfterDisc) * 100).toFixed(2)) : 0;
    const isCleanPct =
      Math.abs(inferredGlobalPct * 10 - Math.round(inferredGlobalPct * 10)) < 0.001 &&
      itemSubAfterDisc > 0 &&
      Math.abs(Math.round((itemSubAfterDisc * inferredGlobalPct) / 100) - leftoverGlobal) <= 1;
    const matchesItemDiscOnly = Math.abs(savedTotalDisc - hydratedItemDisc) <= 1;

    const todayFallback = new Date().toISOString().split('T')[0];
    const resolvedInvoiceDate = (inv.invoiceDate || inv.date || todayFallback).trim();
    const resolvedReceiveDate = (inv.date || inv.invoiceDate || todayFallback).trim();

    if (matchesItemDiscOnly || savedTotalDisc === 0) {
      setManualItemDiscountMode(false);
      setManualItemDiscountType('nominal');
      setManualItemDiscountValue(0);
      setForm({
        pbfName: inv.pbfName,
        invoiceNo: inv.invoiceNo,
        invoiceDate: resolvedInvoiceDate,
        date: resolvedReceiveDate,
        term: inv.term,
        dueDate: inv.dueDate || calculateDueDate(resolvedInvoiceDate, inv.term),
        salesman: inv.salesman,
        usePpn: inv.usePpn,
        diskonTotalType: 'percent',
        diskonTotalNominal: 0,
        diskonTotalPersen: 0
      });
    } else if (savedTotalDisc > hydratedItemDisc) {
      setManualItemDiscountMode(false);
      setManualItemDiscountType('nominal');
      setManualItemDiscountValue(0);
      setForm({
        pbfName: inv.pbfName,
        invoiceNo: inv.invoiceNo,
        invoiceDate: resolvedInvoiceDate,
        date: resolvedReceiveDate,
        term: inv.term,
        dueDate: inv.dueDate || calculateDueDate(resolvedInvoiceDate, inv.term),
        salesman: inv.salesman,
        usePpn: inv.usePpn,
        diskonTotalType: isCleanPct ? 'percent' : 'nominal',
        diskonTotalNominal: isCleanPct ? 0 : leftoverGlobal,
        diskonTotalPersen: isCleanPct ? inferredGlobalPct : 0
      });
    } else {
      setManualItemDiscountMode(true);
      setManualItemDiscountType('nominal');
      setManualItemDiscountValue(Math.min(hydratedGross, savedTotalDisc));
      setForm({
        pbfName: inv.pbfName,
        invoiceNo: inv.invoiceNo,
        invoiceDate: resolvedInvoiceDate,
        date: resolvedReceiveDate,
        term: inv.term,
        dueDate: inv.dueDate || calculateDueDate(resolvedInvoiceDate, inv.term),
        salesman: inv.salesman,
        usePpn: inv.usePpn,
        diskonTotalType: 'percent',
        diskonTotalNominal: 0,
        diskonTotalPersen: 0
      });
    }
    setItems(hydratedItems);
    setIsModalOpen(true);
  };

  const handlePrintRetur = (inv: PurchaseInvoice) => {
    try {
      openPrintWindow('retur-pembelian', { invoiceId: inv.id }, inv);
    } catch (err) {
      console.error('Print retur error:', err);
      alert('Gagal membuka jendela cetak retur.');
    }
  };

  const submitInvoiceWithMode = (mode: 'DRAFT' | 'PROCESSED') => {
    if (!form.pbfName.trim()) {
      alert('Nama Supplier / PBF wajib diisi!');
      return;
    }
    if (!form.invoiceNo.trim()) {
      alert('Nomor Faktur PBF wajib diisi!');
      return;
    }
    if (!form.invoiceDate) {
      alert('Tanggal Faktur wajib diisi!');
      return;
    }
    if (!form.date) {
      alert('Tanggal Penerimaan wajib diisi!');
      return;
    }
    if (items.length === 0) {
      alert('Faktur minimal harus memiliki 1 barang obat!');
      return;
    }

    const isApjProcessedCorrection = Boolean(editingInvoiceId && editingInvoiceIsProcessed && isSuperAdmin);
    if (isApjProcessedCorrection && !editingCorrectionReason.trim()) {
      setToastMessage({ type: 'error', text: 'Alasan koreksi APJ / Owner wajib diisi.' });
      return;
    }

    const effectiveMode: 'DRAFT' | 'PROCESSED' = isApjProcessedCorrection ? 'PROCESSED' : mode;
    const isProcessed = effectiveMode === 'PROCESSED';
    const existingInv = editingInvoiceId ? invoices.find((i) => i.id === editingInvoiceId) : undefined;
    const normalizedInvoiceItems: PurchaseItem[] = items.map((it) => {
      const med = medicines.find((m) => m.id === it.medicineId);
      const resolvedRack = (it.rack || '').trim() || (med?.rack || '').trim();
      return {
        ...it,
        ...(resolvedRack ? { rack: resolvedRack } : {})
      };
    });
    const resolvedInvoiceDate = (form.invoiceDate || form.date).trim();
    const resolvedReceiveDate = (form.date || form.invoiceDate).trim();
    const invoiceData: PurchaseInvoice = {
      ...(existingInv || {}),
      id: editingInvoiceId || `INV-PBF-${Date.now().toString().slice(-6)}`,
      pbfName: form.pbfName,
      invoiceNo: form.invoiceNo,
      invoiceDate: resolvedInvoiceDate,
      date: resolvedReceiveDate,
      dueDate: form.dueDate || calculateDueDate(resolvedInvoiceDate, form.term),
      salesman: form.salesman,
      term: form.term,
      usePpn: form.usePpn,
      items: normalizedInvoiceItems,
      grossDpp: grossTotal,
      totalDiscountAmount,
      dpp,
      ppn,
      totalTagihan,
      status: existingInv?.status || 'Belum Lunas',
      branchId: existingInv?.branchId || 'BR-01',
      processingStatus: effectiveMode,
      ...(isProcessed ? { processedAt: existingInv?.processedAt || new Date().toISOString() } : {})
    };

    const increments = isProcessed
      ? items.map((it) => {
          const med = medicines.find((m) => m.id === it.medicineId);
          const multiplier = resolveMedicineUnitFactor(med, it.unit);
          return {
            medId: it.medicineId || '',
            qty: it.qty * multiplier
          };
        })
      : [];

    if (editingInvoiceId && onUpdateInvoice) {
      onUpdateInvoice(
        invoiceData,
        increments,
        isApjProcessedCorrection
          ? { isApjCorrection: true, correctionReason: editingCorrectionReason.trim() }
          : undefined
      );
    } else {
      onAddInvoice(invoiceData, increments);
    }

    setIsModalOpen(false);
    setEditingInvoiceId(null);
    setEditingInvoiceIsProcessed(false);
    setEditingCorrectionReason('');
    if (isApjProcessedCorrection) {
      setToastMessage({
        type: 'success',
        text: `Koreksi APJ faktur pembelian #${invoiceData.invoiceNo} berhasil! Stok lama, stok pengganti, mutasi Kartu Stok & tagihan otomatis disesuaikan.`
      });
    } else if (isProcessed) {
      setToastMessage({
        type: 'success',
        text: `Faktur pembelian ${invoiceData.invoiceNo} dari ${invoiceData.pbfName} berhasil diproses! Stok bertambah otomatis.`
      });
    } else {
      setToastMessage({
        type: 'success',
        text: `Faktur pembelian ${invoiceData.invoiceNo} dari ${invoiceData.pbfName} disimpan sementara (Draft).`
      });
    }
  };

  const handleSaveInvoice = (e: React.FormEvent) => {
    e.preventDefault();
    submitInvoiceWithMode('PROCESSED');
  };

  const filteredInvoices = useMemo(() => {
    const purchaseOnlyInvoices = invoices.filter((inv) => !isOpeningDebtInvoice(inv));
    const q = searchTerm.trim().toLowerCase();
    const matched = !q
      ? purchaseOnlyInvoices
      : purchaseOnlyInvoices.filter(
          (inv) =>
            inv.invoiceNo.toLowerCase().includes(q) ||
            inv.pbfName.toLowerCase().includes(q) ||
            inv.salesman.toLowerCase().includes(q)
        );
    return [...matched].sort((a, b) =>
      compareTransactionDateTimeDesc(
        { date: a.date || a.invoiceDate, tieBreaker: a.processedAt || a.id },
        { date: b.date || b.invoiceDate, tieBreaker: b.processedAt || b.id }
      )
    );
  }, [invoices, searchTerm]);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(25);

  useEffect(() => {
    setPage(1);
  }, [searchTerm]);

  const totalPages = Math.max(1, Math.ceil(filteredInvoices.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedInvoices = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredInvoices.slice(start, start + pageSize);
  }, [filteredInvoices, safePage, pageSize]);

  // =========================================================================
  // PENERIMAAN BARANG (GOODS RECEIVING) STATE & HELPERS
  // =========================================================================
  const [receiveSearchTerm, setReceiveSearchTerm] = useState('');
  const [receiveStatusFilter, setReceiveStatusFilter] = useState<'all' | 'pending' | 'received'>('all');
  const [receivePage, setReceivePage] = useState(1);
  const [receivePageSize, setReceivePageSize] = useState<number>(25);
  const [expandedPendingRowKey, setExpandedPendingRowKey] = useState<string | null>(null);
  const [expandedReceivedId, setExpandedReceivedId] = useState<string | null>(null);
  const [isSyncingSupabase, setIsSyncingSupabase] = useState(false);

  const [isReceiveModalOpen, setIsReceiveModalOpen] = useState(false);
  const [receivingSourcePoId, setReceivingSourcePoId] = useState<string>('');
  const [receivingDraftInvoiceId, setReceivingDraftInvoiceId] = useState<string | null>(null);
  const [receiveError, setReceiveError] = useState<string | null>(null);
  const [receiveForm, setReceiveForm] = useState({
    transactionNo: `TRM-${Date.now().toString().slice(-6)}`,
    pbfName: '',
    invoiceNo: '',
    invoiceDate: initialDate,
    date: initialDate,
    term: '30 Hari' as PurchaseInvoice['term'],
    dueDate: calculateDueDate(initialDate, '30 Hari'),
    salesman: '',
    receivedBy: userName || 'Petugas Gudang',
    notes: '',
    usePpn: true,
    diskonTotalType: 'percent' as 'percent' | 'nominal',
    diskonTotalNominal: 0,
    diskonTotalPersen: 0
  });
  const [receiveManualItemDiscMode, setReceiveManualItemDiscMode] = useState(false);
  const [receiveManualItemDiscType, setReceiveManualItemDiscType] = useState<'nominal' | 'percent'>('nominal');
  const [receiveManualItemDiscValue, setReceiveManualItemDiscValue] = useState<number>(0);
  const [receiveItems, setReceiveItems] = useState<PurchaseItem[]>([]);

  const receiveTermOptions = useMemo(() => {
    const curTerm = (receiveForm.term || '').trim();
    if (!curTerm || allInvoiceTermOptions.some((opt) => opt.label.toLowerCase() === curTerm.toLowerCase())) {
      return allInvoiceTermOptions;
    }
    return [
      ...allInvoiceTermOptions,
      { label: curTerm, displayLabel: curTerm, days: parseTermDays(curTerm) }
    ];
  }, [allInvoiceTermOptions, receiveForm.term]);

  // Multi-select Petugas Penerima Barang dropdown state
  const [selectedReceiveStaff, setSelectedReceiveStaff] = useState<string[]>(() =>
    userName ? [userName] : []
  );
  const [isReceiveStaffOpen, setIsReceiveStaffOpen] = useState(false);
  const [receiveStaffSearch, setReceiveStaffSearch] = useState('');
  const receiveStaffDropdownRef = useRef<HTMLDivElement>(null);

  // Supplier autocomplete inside Receive Modal
  const [receiveSupplierSearch, setReceiveSupplierSearch] = useState('');
  const [isReceiveSupplierOpen, setIsReceiveSupplierOpen] = useState(false);
  const receiveSupplierRef = useRef<HTMLDivElement>(null);

  // Add extra medicine item inside Receive Modal
  const [receiveMedQuery, setReceiveMedQuery] = useState('');
  const [receiveSelectedMedId, setReceiveSelectedMedId] = useState('');
  const [isReceiveMedDropdownOpen, setIsReceiveMedDropdownOpen] = useState(false);
  const receiveMedDropdownRef = useRef<HTMLDivElement>(null);
  const [receiveAddQty, setReceiveAddQty] = useState(1);
  const [receiveAddUnit, setReceiveAddUnit] = useState('Box');
  const [receiveAddPrice, setReceiveAddPrice] = useState(0);
  const [receiveAddDisc, setReceiveAddDisc] = useState(0);
  const [receiveAddBatch, setReceiveAddBatch] = useState('');
  const [receiveAddExp, setReceiveAddExp] = useState('');

  // Integrated Master Data Obat Add-Medicine Modal opened from Form Penerimaan Barang
  const [isNewMedModalOpen, setIsNewMedModalOpen] = useState(false);

  const availableStaffOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; role: string }>();
    staffList.forEach((s) => {
      const cleanName = (s.name || '').trim();
      if (!cleanName) return;
      const key = cleanName.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          id: s.id,
          name: cleanName,
          role: s.roles && s.roles.length > 0 ? s.roles.join(', ') : s.role || 'Petugas'
        });
      }
    });
    const cleanUser = (userName || '').trim();
    if (cleanUser && !map.has(cleanUser.toLowerCase())) {
      map.set(cleanUser.toLowerCase(), {
        id: 'CURRENT-USER',
        name: cleanUser,
        role: 'Akun Aktif'
      });
    }
    return Array.from(map.values());
  }, [staffList, userName]);

  const filteredStaffOptions = useMemo(() => {
    const q = receiveStaffSearch.trim().toLowerCase();
    if (!q) return availableStaffOptions;
    return availableStaffOptions.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.role.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q)
    );
  }, [availableStaffOptions, receiveStaffSearch]);

  const parseStaffNamesList = (raw?: string): string[] => {
    const clean = (raw || '').trim();
    if (!clean) return [];
    const matchedKnown: string[] = [];
    let remainder = clean;
    availableStaffOptions.forEach((opt) => {
      if (remainder.toLowerCase().includes(opt.name.toLowerCase())) {
        matchedKnown.push(opt.name);
        const escaped = opt.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        remainder = remainder.replace(new RegExp(escaped, 'gi'), ' ');
      }
    });
    const leftoverParts = remainder
      .split(/[;|]+/)
      .map((p) => p.replace(/^[\s,]+|[\s,]+$/g, '').trim())
      .filter((p) => p.length > 1 && p !== 'Petugas Gudang');
    const combined = [...matchedKnown];
    leftoverParts.forEach((p) => {
      if (!combined.some((c) => c.toLowerCase() === p.toLowerCase())) {
        combined.push(p);
      }
    });
    return combined;
  };

  const toggleReceiveStaffMember = (staffName: string) => {
    setSelectedReceiveStaff((prev) => {
      const exists = prev.some((n) => n.toLowerCase() === staffName.toLowerCase());
      const next = exists
        ? prev.filter((n) => n.toLowerCase() !== staffName.toLowerCase())
        : [...prev, staffName];
      setReceiveForm((f) => ({ ...f, receivedBy: next.join('; ') }));
      return next;
    });
  };

  useEffect(() => {
    function handleReceiveOutsideClick(event: MouseEvent) {
      const target = event.target as Node;
      if (receiveSupplierRef.current && !receiveSupplierRef.current.contains(target)) {
        setIsReceiveSupplierOpen(false);
      }
      if (receiveMedDropdownRef.current && !receiveMedDropdownRef.current.contains(target)) {
        setIsReceiveMedDropdownOpen(false);
      }
      if (receiveStaffDropdownRef.current && !receiveStaffDropdownRef.current.contains(target)) {
        setIsReceiveStaffOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsReceiveMedDropdownOpen(false);
        setIsReceiveSupplierOpen(false);
        setIsReceiveStaffOpen(false);
      }
    }
    document.addEventListener('mousedown', handleReceiveOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleReceiveOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  useEffect(() => {
    setReceivePage(1);
  }, [receiveSearchTerm, receiveStatusFilter]);

  const handleTriggerReceivingSync = async (silent = false) => {
    if (!onSyncSupabase || isSyncingSupabase) return;
    if (isDemoSandbox) {
      if (!silent) {
        setToastMessage({
          type: 'error',
          text: 'Mode Demo aktif. Sinkronisasi Supabase dinonaktifkan pada mode demo.'
        });
      }
      return;
    }
    setIsSyncingSupabase(true);
    try {
      const res = await onSyncSupabase();
      if (!silent) {
        if (res.success) {
          setToastMessage({
            type: 'success',
            text: `Sinkronisasi 2-arah Supabase berhasil! Data Penerimaan Barang & Faktur (${res.count ?? receivedInvoices.length}) serta Pesanan Pembelian (${res.poCount ?? purchaseOrders.length}) telah diperbarui.`
          });
        } else {
          setToastMessage({
            type: 'error',
            text: res.error || 'Gagal menyinkronkan Riwayat Penerimaan Barang ke Supabase.'
          });
        }
      }
    } catch (err: any) {
      if (!silent) {
        setToastMessage({
          type: 'error',
          text: err?.message || 'Terjadi kendala jaringan saat sinkronisasi Supabase.'
        });
      }
    } finally {
      setIsSyncingSupabase(false);
    }
  };

  // Auto 2-way sync when opening the Penerimaan Barang tab
  const hasAutoSyncedReceivingRef = useRef(false);
  useEffect(() => {
    if (activeSubTab === 'penerimaan' && onSyncSupabase && !isDemoSandbox) {
      if (!hasAutoSyncedReceivingRef.current) {
        hasAutoSyncedReceivingRef.current = true;
        void handleTriggerReceivingSync(true);
      }
    } else if (activeSubTab !== 'penerimaan') {
      hasAutoSyncedReceivingRef.current = false;
    }
  }, [activeSubTab, isDemoSandbox]);

  const purchaseOnlyInvoices = useMemo(
    () => invoices.filter((inv) => !isOpeningDebtInvoice(inv)),
    [invoices]
  );

  const pendingPurchaseOrders = useMemo(() => {
    return purchaseOrders
      .filter((po) => po.status !== 'Selesai' && po.status !== 'Dibatalkan')
      .sort((a, b) => (b.date || b.createdAt || '').localeCompare(a.date || a.createdAt || ''));
  }, [purchaseOrders]);

  const draftPurchaseInvoices = useMemo(
    () =>
      purchaseOnlyInvoices
        .filter((inv) => isDraftPurchaseInvoice(inv))
        .sort((a, b) =>
          compareTransactionDateTimeDesc(
            { date: a.date || a.invoiceDate, tieBreaker: a.id },
            { date: b.date || b.invoiceDate, tieBreaker: b.id }
          )
        ),
    [purchaseOnlyInvoices]
  );

  const receivedInvoices = useMemo(
    () =>
      purchaseOnlyInvoices
        .filter((inv) => !isDraftPurchaseInvoice(inv))
        .sort((a, b) =>
          compareTransactionDateTimeDesc(
            { date: a.date || a.invoiceDate, tieBreaker: a.processedAt || a.id },
            { date: b.date || b.invoiceDate, tieBreaker: b.processedAt || b.id }
          )
        ),
    [purchaseOnlyInvoices]
  );

  // Drag-and-drop row reordering state for Form Penerimaan Barang table
  const [draggingReceiveIdx, setDraggingReceiveIdx] = useState<number | null>(null);
  const draggingReceiveIdxRef = useRef<number | null>(null);
  const receiveTableBodyRef = useRef<HTMLTableSectionElement | null>(null);
  const receiveFormScrollRef = useRef<HTMLFormElement | null>(null);
  const receiveDragStartYRef = useRef<number>(0);
  const receiveDragActiveRef = useRef<boolean>(false);

  const handleReceiveRowPointerDown = (
    e: React.PointerEvent<HTMLTableRowElement>,
    idx: number
  ) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl && targetEl.closest('input, select, textarea, button, a, label')) {
      return;
    }
    e.preventDefault();
    draggingReceiveIdxRef.current = idx;
    receiveDragStartYRef.current = e.clientY;
    receiveDragActiveRef.current = false;
    setDraggingReceiveIdx(idx);
  };

  useEffect(() => {
    if (draggingReceiveIdx === null) return;

    const handlePointerMove = (e: PointerEvent) => {
      const currentIdx = draggingReceiveIdxRef.current;
      if (currentIdx === null) return;

      if (!receiveDragActiveRef.current && Math.abs(e.clientY - receiveDragStartYRef.current) < 4) {
        return;
      }
      receiveDragActiveRef.current = true;

      const scrollContainer = receiveFormScrollRef.current;
      if (scrollContainer) {
        const containerRect = scrollContainer.getBoundingClientRect();
        const edgeThreshold = 48;
        if (e.clientY < containerRect.top + edgeThreshold) {
          scrollContainer.scrollTop -= 12;
        } else if (e.clientY > containerRect.bottom - edgeThreshold) {
          scrollContainer.scrollTop += 12;
        }
      }

      const tbody = receiveTableBodyRef.current;
      if (!tbody) return;

      const rows = Array.from(
        tbody.querySelectorAll<HTMLTableRowElement>('tr[data-receive-row-idx]')
      );
      if (rows.length <= 1) return;

      let targetIdx = currentIdx;
      for (let i = 0; i < currentIdx; i++) {
        const rect = rows[i].getBoundingClientRect();
        if (e.clientY < rect.top + rect.height / 2) {
          targetIdx = i;
          break;
        }
      }
      if (targetIdx === currentIdx) {
        for (let i = rows.length - 1; i > currentIdx; i--) {
          const rect = rows[i].getBoundingClientRect();
          if (e.clientY > rect.top + rect.height / 2) {
            targetIdx = i;
            break;
          }
        }
      }

      if (targetIdx !== currentIdx) {
        setReceiveItems((prev) => {
          if (
            currentIdx < 0 ||
            currentIdx >= prev.length ||
            targetIdx < 0 ||
            targetIdx >= prev.length
          ) {
            return prev;
          }
          const next = [...prev];
          const [moved] = next.splice(currentIdx, 1);
          next.splice(targetIdx, 0, moved);
          return next;
        });
        draggingReceiveIdxRef.current = targetIdx;
        setDraggingReceiveIdx(targetIdx);
      }
    };

    const handlePointerUp = () => {
      draggingReceiveIdxRef.current = null;
      receiveDragActiveRef.current = false;
      setDraggingReceiveIdx(null);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'grabbing';

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
  }, [draggingReceiveIdx !== null]);

  // Drag-and-drop row reordering state for Form Tambah/Edit Faktur Pembelian table
  const [draggingInvoiceIdx, setDraggingInvoiceIdx] = useState<number | null>(null);
  const draggingInvoiceIdxRef = useRef<number | null>(null);
  const invoiceTableBodyRef = useRef<HTMLTableSectionElement | null>(null);
  const invoiceFormScrollRef = useRef<HTMLFormElement | null>(null);
  const invoiceDragStartYRef = useRef<number>(0);
  const invoiceDragActiveRef = useRef<boolean>(false);

  const handleInvoiceRowPointerDown = (
    e: React.PointerEvent<HTMLTableRowElement>,
    idx: number
  ) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl && targetEl.closest('input, select, textarea, button, a, label')) {
      return;
    }
    e.preventDefault();
    draggingInvoiceIdxRef.current = idx;
    invoiceDragStartYRef.current = e.clientY;
    invoiceDragActiveRef.current = false;
    setDraggingInvoiceIdx(idx);
  };

  useEffect(() => {
    if (draggingInvoiceIdx === null) return;

    const handlePointerMove = (e: PointerEvent) => {
      const currentIdx = draggingInvoiceIdxRef.current;
      if (currentIdx === null) return;

      if (!invoiceDragActiveRef.current && Math.abs(e.clientY - invoiceDragStartYRef.current) < 4) {
        return;
      }
      invoiceDragActiveRef.current = true;

      const scrollContainer = invoiceFormScrollRef.current;
      if (scrollContainer) {
        const containerRect = scrollContainer.getBoundingClientRect();
        const edgeThreshold = 48;
        if (e.clientY < containerRect.top + edgeThreshold) {
          scrollContainer.scrollTop -= 12;
        } else if (e.clientY > containerRect.bottom - edgeThreshold) {
          scrollContainer.scrollTop += 12;
        }
      }

      const tbody = invoiceTableBodyRef.current;
      if (!tbody) return;

      const rows = Array.from(
        tbody.querySelectorAll<HTMLTableRowElement>('tr[data-invoice-row-idx]')
      );
      if (rows.length <= 1) return;

      let targetIdx = currentIdx;
      for (let i = 0; i < currentIdx; i++) {
        const rect = rows[i].getBoundingClientRect();
        if (e.clientY < rect.top + rect.height / 2) {
          targetIdx = i;
          break;
        }
      }
      if (targetIdx === currentIdx) {
        for (let i = rows.length - 1; i > currentIdx; i--) {
          const rect = rows[i].getBoundingClientRect();
          if (e.clientY > rect.top + rect.height / 2) {
            targetIdx = i;
            break;
          }
        }
      }

      if (targetIdx !== currentIdx) {
        setItems((prev) => {
          if (
            currentIdx < 0 ||
            currentIdx >= prev.length ||
            targetIdx < 0 ||
            targetIdx >= prev.length
          ) {
            return prev;
          }
          const next = [...prev];
          const [moved] = next.splice(currentIdx, 1);
          next.splice(targetIdx, 0, moved);
          return next;
        });
        draggingInvoiceIdxRef.current = targetIdx;
        setDraggingInvoiceIdx(targetIdx);
      }
    };

    const handlePointerUp = () => {
      draggingInvoiceIdxRef.current = null;
      invoiceDragActiveRef.current = false;
      setDraggingInvoiceIdx(null);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'grabbing';

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
  }, [draggingInvoiceIdx !== null]);

  // Baseline previous purchase price lookup per medicine for detecting price increases
  const lastReceivedPriceByMed = useMemo(() => {
    const map = new Map<string, { price: number; unit: string }>();
    for (const inv of receivedInvoices) {
      if (receivingDraftInvoiceId && inv.id === receivingDraftInvoiceId) continue;
      if (editingInvoiceId && inv.id === editingInvoiceId) continue;
      for (const item of inv.items || []) {
        if (!item.medicineId || map.has(item.medicineId)) continue;
        const p = Number(item.price) || 0;
        if (p > 0) {
          map.set(item.medicineId, { price: p, unit: (item.unit || '').trim() });
        }
      }
    }
    return map;
  }, [receivedInvoices, receivingDraftInvoiceId, editingInvoiceId]);

  const getReceiveItemReferencePrice = (it: PurchaseItem, med?: Medicine): number => {
    const itemUnitNorm = (it.unit || '').trim().toLowerCase();
    const itemFactor = med ? resolveMedicineUnitFactor(med, it.unit) : 1;

    if (med) {
      const masterUnitHna = resolveMedicineUnitHna(med, it.unit || med.satuanBesar);
      if (masterUnitHna > 0) {
        return masterUnitHna;
      }
    }

    const lastInv = it.medicineId ? lastReceivedPriceByMed.get(it.medicineId) : undefined;
    if (lastInv && lastInv.price > 0) {
      if (!lastInv.unit || lastInv.unit.toLowerCase() === itemUnitNorm) {
        return lastInv.price;
      }
      if (med) {
        const lastFactor = resolveMedicineUnitFactor(med, lastInv.unit);
        if (lastFactor > 0 && itemFactor > 0 && lastFactor !== itemFactor) {
          return Math.round((lastInv.price * itemFactor) / lastFactor);
        }
      }
      return lastInv.price;
    }

    return 0;
  };

  const receivePriceIncreaseCount = useMemo(() => {
    return receiveItems.reduce((count, it) => {
      const med = medicines.find((m) => m.id === it.medicineId);
      const refPrice = getReceiveItemReferencePrice(it, med);
      const currentPrice = Number(it.price) || 0;
      return count + (refPrice > 0 && currentPrice > refPrice ? 1 : 0);
    }, 0);
  }, [receiveItems, medicines, lastReceivedPriceByMed]);

  const invoicePriceIncreaseCount = useMemo(() => {
    return items.reduce((count, it) => {
      const med = medicines.find((m) => m.id === it.medicineId);
      const refPrice = getReceiveItemReferencePrice(it, med);
      const currentPrice = Number(it.price) || 0;
      return count + (refPrice > 0 && currentPrice > refPrice ? 1 : 0);
    }, 0);
  }, [items, medicines, lastReceivedPriceByMed]);

  const filteredPendingQueue = useMemo(() => {
    const q = receiveSearchTerm.trim().toLowerCase();
    const poRows = pendingPurchaseOrders
      .filter((po) => {
        if (!q) return true;
        return (
          (po.poNumber || '').toLowerCase().includes(q) ||
          (po.supplierName || '').toLowerCase().includes(q) ||
          (po.status || '').toLowerCase().includes(q) ||
          (po.notes || '').toLowerCase().includes(q)
        );
      })
      .map((po) => ({
        kind: 'PO' as const,
        id: po.id,
        refNo: po.poNumber,
        pbfName: po.supplierName,
        date: po.date,
        statusLabel: po.status,
        itemCount: po.items.length,
        totalValue: po.totalEstimatedCost || 0,
        po
      }));

    const draftRows = draftPurchaseInvoices
      .filter((inv) => {
        if (!q) return true;
        return (
          (inv.invoiceNo || '').toLowerCase().includes(q) ||
          (inv.pbfName || '').toLowerCase().includes(q) ||
          (inv.salesman || '').toLowerCase().includes(q) ||
          (inv.poNumber || '').toLowerCase().includes(q)
        );
      })
      .map((inv) => ({
        kind: 'DRAFT' as const,
        id: inv.id,
        refNo: inv.invoiceNo,
        pbfName: inv.pbfName,
        date: inv.date,
        statusLabel: 'Draft Penerimaan',
        itemCount: inv.items.length,
        totalValue: inv.totalTagihan || 0,
        invoice: inv
      }));

    return [...poRows, ...draftRows];
  }, [pendingPurchaseOrders, draftPurchaseInvoices, receiveSearchTerm]);

  const filteredReceivedInvoices = useMemo(() => {
    const q = receiveSearchTerm.trim().toLowerCase();
    if (!q) return receivedInvoices;
    return receivedInvoices.filter(
      (inv) =>
        (inv.invoiceNo || '').toLowerCase().includes(q) ||
        (inv.pbfName || '').toLowerCase().includes(q) ||
        (inv.salesman || '').toLowerCase().includes(q) ||
        (inv.poNumber || '').toLowerCase().includes(q) ||
        (inv.receivedBy || '').toLowerCase().includes(q)
    );
  }, [receivedInvoices, receiveSearchTerm]);

  const totalReceivePages = Math.max(1, Math.ceil(filteredReceivedInvoices.length / receivePageSize));
  const safeReceivePage = Math.min(receivePage, totalReceivePages);
  const paginatedReceivedInvoices = useMemo(() => {
    const start = (safeReceivePage - 1) * receivePageSize;
    return filteredReceivedInvoices.slice(start, start + receivePageSize);
  }, [filteredReceivedInvoices, safeReceivePage, receivePageSize]);

  const totalReceivedValue = useMemo(
    () => receivedInvoices.reduce((acc, inv) => acc + (Number(inv.totalTagihan) || 0), 0),
    [receivedInvoices]
  );

  const pendingReceivingCount = pendingPurchaseOrders.length + draftPurchaseInvoices.length;

  const filteredReceiveSuppliers = useMemo(() => {
    if (!receiveSupplierSearch.trim()) return suppliers;
    const q = receiveSupplierSearch.toLowerCase();
    return suppliers.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.address.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        (s.picName || '').toLowerCase().includes(q)
    );
  }, [suppliers, receiveSupplierSearch]);

  const mapPoToReceiveItems = (po: PurchaseOrder): PurchaseItem[] => {
    return (po.items || []).map((item) => {
      const med = medicines.find((m) => m.id === item.medicineId);
      const useBesar = (item.qtyBesar || 0) > 0;
      const qty = useBesar ? item.qtyBesar : Math.max(1, item.qtyKecil || 1);
      const unit = useBesar
        ? item.satuanBesar || med?.satuanBesar || 'Box'
        : item.satuanKecil || med?.satuanKecil || med?.unit || 'Pcs';
      const price =
        item.estimatedHna > 0
          ? item.estimatedHna
          : med?.hnaBesar && useBesar
          ? med.hnaBesar
          : med?.hpp || 0;
      return {
        medicineId: item.medicineId,
        name: item.name,
        orderedQty: qty,
        qty,
        unit,
        batchNo: '',
        expDate: '',
        price,
        disc: 0,
        subtotal: qty * price,
        rack: (med?.rack || '').trim()
      };
    });
  };

  const resetReceiveAddInputs = () => {
    setReceiveMedQuery('');
    setReceiveSelectedMedId('');
    setIsReceiveMedDropdownOpen(false);
    setReceiveAddQty(1);
    setReceiveAddUnit('Box');
    setReceiveAddPrice(0);
    setReceiveAddDisc(0);
    setReceiveAddBatch('');
    setReceiveAddExp('');
  };

  const getDefaultSelectedStaff = (): string[] => {
    const cleanUser = (userName || '').trim();
    if (!cleanUser) return [];
    const matched = availableStaffOptions.find(
      (s) => s.name.toLowerCase() === cleanUser.toLowerCase()
    );
    return matched ? [matched.name] : [cleanUser];
  };

  const openReceiveModalDirect = () => {
    const now = new Date().toISOString().split('T')[0];
    const defaultStaff = getDefaultSelectedStaff();
    setReceivingSourcePoId('');
    setReceivingDraftInvoiceId(null);
    setReceiveError(null);
    setSelectedReceiveStaff(defaultStaff);
    setReceiveStaffSearch('');
    setIsReceiveStaffOpen(false);
    setReceiveForm({
      transactionNo: `TRM-${Date.now().toString().slice(-6)}`,
      pbfName: '',
      invoiceNo: '',
      invoiceDate: now,
      date: now,
      term: '30 Hari',
      dueDate: calculateDueDate(now, '30 Hari'),
      salesman: '',
      receivedBy: defaultStaff.join('; '),
      notes: '',
      usePpn: true,
      diskonTotalType: 'percent',
      diskonTotalNominal: 0,
      diskonTotalPersen: 0
    });
    setReceiveSupplierSearch('');
    setReceiveManualItemDiscMode(false);
    setReceiveManualItemDiscType('nominal');
    setReceiveManualItemDiscValue(0);
    setReceiveItems([]);
    resetReceiveAddInputs();
    setIsReceiveModalOpen(true);
  };

  const openReceiveModalFromPo = (po: PurchaseOrder) => {
    const now = new Date().toISOString().split('T')[0];
    const matchedSup = suppliers.find(
      (s) => s.id === po.supplierId || s.name.toLowerCase() === (po.supplierName || '').toLowerCase()
    );
    const resolvedTerm = (matchedSup?.paymentTerm || '').trim() || '30 Hari';
    const defaultStaff = getDefaultSelectedStaff();
    setReceivingSourcePoId(po.id);
    setReceivingDraftInvoiceId(null);
    setReceiveError(null);
    setSelectedReceiveStaff(defaultStaff);
    setReceiveStaffSearch('');
    setIsReceiveStaffOpen(false);
    setReceiveForm({
      transactionNo: `TRM-${Date.now().toString().slice(-6)}`,
      pbfName: po.supplierName || '',
      invoiceNo: '',
      invoiceDate: now,
      date: now,
      term: resolvedTerm,
      dueDate: calculateDueDate(now, resolvedTerm),
      salesman: matchedSup?.picName || '',
      receivedBy: defaultStaff.join('; '),
      notes: po.notes ? `Penerimaan dari ${po.poNumber} - ${po.notes}` : `Penerimaan dari ${po.poNumber}`,
      usePpn: true,
      diskonTotalType: 'percent',
      diskonTotalNominal: 0,
      diskonTotalPersen: 0
    });
    setReceiveSupplierSearch(po.supplierName || '');
    setReceiveManualItemDiscMode(false);
    setReceiveManualItemDiscType('nominal');
    setReceiveManualItemDiscValue(0);
    setReceiveItems(mapPoToReceiveItems(po));
    resetReceiveAddInputs();
    setIsReceiveModalOpen(true);
  };

  const openReceiveModalFromDraft = (inv: PurchaseInvoice) => {
    const now = new Date().toISOString().split('T')[0];
    const matchedPo = inv.poNumber
      ? purchaseOrders.find((p) => p.poNumber === inv.poNumber)
      : undefined;
    setReceivingSourcePoId(matchedPo?.id || '');
    setReceivingDraftInvoiceId(inv.id);
    setReceiveError(null);
    const parsedStaff = parseStaffNamesList(inv.receivedBy);
    const initialStaff = parsedStaff.length > 0 ? parsedStaff : getDefaultSelectedStaff();
    setSelectedReceiveStaff(initialStaff);
    setReceiveStaffSearch('');
    setIsReceiveStaffOpen(false);
    const itemsCopy: PurchaseItem[] = (inv.items || []).map((it) => {
      const med = medicines.find((m) => m.id === it.medicineId);
      return {
        ...it,
        expDate: it.expDate || '',
        batchNo: it.batchNo === '-' ? '' : it.batchNo || '',
        rack: (it.rack || '').trim() || (med?.rack || '').trim()
      };
    });
    const recGross = itemsCopy.reduce((acc, it) => acc + it.qty * it.price, 0);
    const recItemDisc = itemsCopy.reduce((acc, it) => acc + (it.qty * it.price * (it.disc || 0)) / 100, 0);
    const itemSubAfterDisc = Math.max(0, recGross - recItemDisc);
    const savedTotalDisc = Math.max(0, Math.round(Number(inv.totalDiscountAmount || 0)));
    const globalDiscNominal = Math.max(0, savedTotalDisc - Math.round(recItemDisc));
    const inferredPct =
      itemSubAfterDisc > 0 ? parseFloat(((globalDiscNominal / itemSubAfterDisc) * 100).toFixed(2)) : 0;
    const isCleanPct =
      Math.abs(inferredPct * 10 - Math.round(inferredPct * 10)) < 0.001 &&
      itemSubAfterDisc > 0 &&
      Math.abs(Math.round((itemSubAfterDisc * inferredPct) / 100) - globalDiscNominal) <= 1;
    const matchesItemOnly = Math.abs(savedTotalDisc - recItemDisc) <= 1;

    const resolvedInvoiceDate = inv.invoiceDate || inv.date || now;
    const draftTrxNo = inv.transactionNo || inv.id || `TRM-${Date.now().toString().slice(-6)}`;
    if (matchesItemOnly || savedTotalDisc === 0) {
      setReceiveManualItemDiscMode(false);
      setReceiveManualItemDiscType('nominal');
      setReceiveManualItemDiscValue(0);
      setReceiveForm({
        transactionNo: draftTrxNo,
        pbfName: inv.pbfName || '',
        invoiceNo: inv.invoiceNo || '',
        invoiceDate: resolvedInvoiceDate,
        date: inv.date || now,
        term: inv.term || '30 Hari',
        dueDate: inv.dueDate || calculateDueDate(resolvedInvoiceDate, inv.term || '30 Hari'),
        salesman: inv.salesman || '',
        receivedBy: initialStaff.join('; '),
        notes: inv.notes || '',
        usePpn: inv.usePpn ?? true,
        diskonTotalType: 'percent',
        diskonTotalNominal: 0,
        diskonTotalPersen: 0
      });
    } else if (savedTotalDisc > recItemDisc) {
      setReceiveManualItemDiscMode(false);
      setReceiveManualItemDiscType('nominal');
      setReceiveManualItemDiscValue(0);
      setReceiveForm({
        transactionNo: draftTrxNo,
        pbfName: inv.pbfName || '',
        invoiceNo: inv.invoiceNo || '',
        invoiceDate: resolvedInvoiceDate,
        date: inv.date || now,
        term: inv.term || '30 Hari',
        dueDate: inv.dueDate || calculateDueDate(resolvedInvoiceDate, inv.term || '30 Hari'),
        salesman: inv.salesman || '',
        receivedBy: initialStaff.join('; '),
        notes: inv.notes || '',
        usePpn: inv.usePpn ?? true,
        diskonTotalType: isCleanPct ? 'percent' : 'nominal',
        diskonTotalNominal: isCleanPct ? 0 : globalDiscNominal,
        diskonTotalPersen: isCleanPct ? inferredPct : 0
      });
    } else {
      setReceiveManualItemDiscMode(true);
      setReceiveManualItemDiscType('nominal');
      setReceiveManualItemDiscValue(Math.min(recGross, savedTotalDisc));
      setReceiveForm({
        transactionNo: draftTrxNo,
        pbfName: inv.pbfName || '',
        invoiceNo: inv.invoiceNo || '',
        invoiceDate: resolvedInvoiceDate,
        date: inv.date || now,
        term: inv.term || '30 Hari',
        dueDate: inv.dueDate || calculateDueDate(resolvedInvoiceDate, inv.term || '30 Hari'),
        salesman: inv.salesman || '',
        receivedBy: initialStaff.join('; '),
        notes: inv.notes || '',
        usePpn: inv.usePpn ?? true,
        diskonTotalType: 'percent',
        diskonTotalNominal: 0,
        diskonTotalPersen: 0
      });
    }
    setReceiveSupplierSearch(inv.pbfName || '');
    setReceiveItems(itemsCopy);
    resetReceiveAddInputs();
    setIsReceiveModalOpen(true);
  };

  const handleSelectSourcePoInModal = (poId: string) => {
    setReceivingSourcePoId(poId);
    setReceiveError(null);
    if (!poId) {
      return;
    }
    const foundPo = pendingPurchaseOrders.find((p) => p.id === poId);
    if (!foundPo) return;
    const matchedSup = suppliers.find(
      (s) => s.id === foundPo.supplierId || s.name.toLowerCase() === (foundPo.supplierName || '').toLowerCase()
    );
    const supplierTerm = (matchedSup?.paymentTerm || '').trim();
    setReceiveForm((prev) => {
      const nextTerm = supplierTerm || prev.term;
      const baseDueDate = prev.invoiceDate || prev.date;
      return {
        ...prev,
        pbfName: foundPo.supplierName || prev.pbfName,
        salesman: matchedSup?.picName || prev.salesman,
        term: nextTerm,
        dueDate: supplierTerm ? calculateDueDate(baseDueDate, nextTerm) : prev.dueDate,
        notes: foundPo.notes
          ? `Penerimaan dari ${foundPo.poNumber} - ${foundPo.notes}`
          : `Penerimaan dari ${foundPo.poNumber}`
      };
    });
    setReceiveSupplierSearch(foundPo.supplierName || '');
    setReceiveItems(mapPoToReceiveItems(foundPo));
  };

  const handleUpdateReceiveItem = (
    idx: number,
    field: keyof PurchaseItem,
    value: string | number
  ) => {
    setReceiveItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const updated: PurchaseItem = { ...item, [field]: value } as PurchaseItem;
        const qty = Math.max(0, Number(updated.qty) || 0);
        const price = Math.max(0, Number(updated.price) || 0);
        const disc = Math.max(0, Math.min(100, Number(updated.disc) || 0));
        const gross = qty * price;
        updated.subtotal = Math.round(gross - (gross * disc) / 100);
        return updated;
      })
    );
  };

  const handleAddReceiveItem = () => {
    const med = medicines.find((m) => m.id === receiveSelectedMedId);
    if (!med) {
      setReceiveError('Pilih obat terlebih dahulu dari hasil pencarian sebelum menambahkan item.');
      return;
    }
    setReceiveError(null);
    const qty = Math.max(1, Number(receiveAddQty) || 1);
    const price = Math.max(0, Number(receiveAddPrice) || 0);
    const disc = Math.max(0, Math.min(100, Number(receiveAddDisc) || 0));
    const rawSubtotal = qty * price;
    const finalSubtotal = Math.round(rawSubtotal - (rawSubtotal * disc) / 100);

    setReceiveItems((prev) => [
      ...prev,
      {
        medicineId: med.id,
        name: med.name,
        orderedQty: 0,
        qty,
        unit: receiveAddUnit || med.satuanBesar || 'Box',
        batchNo: receiveAddBatch || '',
        expDate: receiveAddExp || '',
        price,
        disc,
        subtotal: finalSubtotal,
        rack: (med.rack || '').trim()
      }
    ]);
    resetReceiveAddInputs();
  };

  // Integrated Master Data Obat Modal Handlers
  const openNewMedicineModal = () => {
    setIsReceiveMedDropdownOpen(false);
    setIsNewMedModalOpen(true);
  };

  const handleMasterMedicineSaved = (
    payload: Medicine,
    notice?: { type: 'success' | 'warning'; message: string }
  ) => {
    setReceiveSelectedMedId(payload.id);
    setReceiveMedQuery(
      `${payload.name}${payload.kekuatan && payload.kekuatan !== '-' ? ` (${payload.kekuatan})` : ''}`
    );
    setReceiveAddUnit(payload.satuanBesar || payload.satuanKecil || 'Box');
    if (payload.hnaBesar > 0) setReceiveAddPrice(payload.hnaBesar);
    setToastMessage({
      type: 'success',
      text:
        notice?.message ||
        `Obat baru "${payload.name}" (${payload.id}) berhasil disimpan ke Master Data Obat dan siap ditambahkan ke penerimaan.`
    });
  };

  // Receive modal totals
  const receiveGrossTotal = receiveItems.reduce((acc, i) => acc + i.qty * i.price, 0);
  const receiveItemDiscount = receiveItems.reduce(
    (acc, i) => acc + (i.qty * i.price * (i.disc || 0)) / 100,
    0
  );
  const effectiveReceiveItemDiscount = receiveManualItemDiscMode
    ? receiveManualItemDiscType === 'percent'
      ? Math.round((receiveGrossTotal * Math.max(0, Math.min(100, receiveManualItemDiscValue))) / 100)
      : Math.max(0, Math.min(receiveGrossTotal, Math.round(receiveManualItemDiscValue)))
    : receiveItemDiscount;
  const receiveSubAfterItemDisc = Math.max(0, receiveGrossTotal - effectiveReceiveItemDiscount);
  const receiveGlobalDisc =
    receiveForm.diskonTotalType === 'nominal'
      ? Math.min(receiveSubAfterItemDisc, Math.max(0, Math.round(receiveForm.diskonTotalNominal || 0)))
      : Math.min(
          receiveSubAfterItemDisc,
          Math.max(
            0,
            Math.round(
              (receiveSubAfterItemDisc * Math.max(0, Math.min(100, receiveForm.diskonTotalPersen || 0))) /
                100
            )
          )
        );
  const receiveDpp = Math.max(0, receiveSubAfterItemDisc - receiveGlobalDisc);
  const receivePpn = receiveForm.usePpn ? Math.round(receiveDpp * 0.11) : 0;
  const receiveTotalTagihan = receiveDpp + receivePpn;
  const receiveTotalDiscountAmount = effectiveReceiveItemDiscount + receiveGlobalDisc;

  const submitReceiveGoods = (mode: 'DRAFT' | 'PROCESSED') => {
    setReceiveError(null);

    if (!receiveForm.pbfName.trim()) {
      setReceiveError('Nama Supplier / PBF wajib diisi.');
      return;
    }
    if (mode === 'PROCESSED' && !receiveForm.invoiceNo.trim()) {
      setReceiveError('Nomor Faktur / Surat Jalan PBF wajib diisi sebelum Konfirmasi dan Fakturkan.');
      return;
    }
    if (!receiveForm.invoiceDate) {
      setReceiveError('Tanggal faktur wajib diisi.');
      return;
    }
    if (!receiveForm.date) {
      setReceiveError('Tanggal penerimaan wajib diisi.');
      return;
    }
    if (receiveItems.length === 0) {
      setReceiveError('Minimal harus ada 1 item obat yang diterima.');
      return;
    }
    const invalidQty = receiveItems.find((it) => !it.qty || it.qty <= 0);
    if (invalidQty) {
      setReceiveError(`QTY Terima untuk "${invalidQty.name}" harus lebih dari 0.`);
      return;
    }
    if (selectedReceiveStaff.length === 0 && !receiveForm.receivedBy.trim()) {
      setReceiveError('Pilih minimal 1 petugas penerima barang.');
      return;
    }

    const existingDraft = receivingDraftInvoiceId
      ? invoices.find((inv) => inv.id === receivingDraftInvoiceId)
      : undefined;
    const linkedPo = receivingSourcePoId
      ? purchaseOrders.find((p) => p.id === receivingSourcePoId)
      : existingDraft?.poNumber
      ? purchaseOrders.find((p) => p.poNumber === existingDraft.poNumber)
      : undefined;

    const normalizedItems: PurchaseItem[] = receiveItems.map((it) => {
      const med = medicines.find((m) => m.id === it.medicineId);
      const qty = Math.max(1, Number(it.qty) || 1);
      const price = Math.max(0, Number(it.price) || 0);
      const disc = Math.max(0, Math.min(100, Number(it.disc) || 0));
      const gross = qty * price;
      const resolvedRack = (it.rack || '').trim() || (med?.rack || '').trim();
      return {
        ...it,
        ...(it.orderedQty !== undefined ? { orderedQty: Number(it.orderedQty) || 0 } : {}),
        qty,
        price,
        disc,
        batchNo: (it.batchNo || '').trim() || '-',
        expDate: (it.expDate || '').trim(),
        subtotal: Math.round(gross - (gross * disc) / 100),
        ...(resolvedRack ? { rack: resolvedRack } : {})
      };
    });

    const isProcessed = mode === 'PROCESSED';
    const finalTransactionNo =
      receiveForm.transactionNo?.trim() ||
      (receivingDraftInvoiceId
        ? (existingDraft?.transactionNo || existingDraft?.id || `TRM-${Date.now().toString().slice(-6)}`)
        : `TRM-${Date.now().toString().slice(-6)}`);
    const finalInvoiceNo =
      receiveForm.invoiceNo.trim() || (isProcessed ? '' : `DRAFT-TRM-${Date.now().toString().slice(-6)}`);
    const finalReceivedBy =
      selectedReceiveStaff.length > 0
        ? selectedReceiveStaff.join('; ')
        : receiveForm.receivedBy.trim() || userName || 'Petugas Gudang';
    const resolvedInvoiceDate = receiveForm.invoiceDate || receiveForm.date;

    const invoiceData: PurchaseInvoice = {
      id: receivingDraftInvoiceId || `INV-PBF-${Date.now().toString().slice(-6)}`,
      transactionNo: finalTransactionNo,
      pbfName: receiveForm.pbfName.trim(),
      invoiceNo: finalInvoiceNo,
      invoiceDate: resolvedInvoiceDate,
      date: receiveForm.date,
      dueDate: receiveForm.dueDate || calculateDueDate(resolvedInvoiceDate, receiveForm.term),
      salesman: receiveForm.salesman.trim() || '-',
      term: receiveForm.term,
      usePpn: receiveForm.usePpn,
      items: normalizedItems,
      grossDpp: Math.round(receiveGrossTotal),
      totalDiscountAmount: Math.round(receiveTotalDiscountAmount),
      dpp: Math.round(receiveDpp),
      ppn: Math.round(receivePpn),
      totalTagihan: Math.round(receiveTotalTagihan),
      status: 'Belum Lunas',
      branchId: existingDraft?.branchId || currentBranch?.id || 'BR-01',
      processingStatus: mode,
      ...(isProcessed ? { processedAt: new Date().toISOString() } : {}),
      poNumber: linkedPo?.poNumber || existingDraft?.poNumber,
      receivedBy: finalReceivedBy,
      notes: receiveForm.notes.trim() || undefined
    };

    const increments = isProcessed
      ? normalizedItems.map((it) => {
          const med = medicines.find((m) => m.id === it.medicineId);
          const multiplier = resolveMedicineUnitFactor(med, it.unit);
          return {
            medId: it.medicineId || '',
            qty: it.qty * multiplier
          };
        })
      : [];

    if (receivingDraftInvoiceId && onUpdateInvoice) {
      onUpdateInvoice(invoiceData, increments);
    } else {
      onAddInvoice(invoiceData, increments);
    }

    if (isProcessed && linkedPo && onSavePurchaseOrder) {
      onSavePurchaseOrder({
        ...linkedPo,
        status: 'Selesai',
        updatedAt: new Date().toISOString()
      });
    }

    setIsReceiveModalOpen(false);
    setReceivingSourcePoId('');
    setReceivingDraftInvoiceId(null);
    setActiveSubTab('penerimaan');

    if (isProcessed) {
      setToastMessage({
        type: 'success',
        text: `Penerimaan barang (${invoiceData.invoiceNo}) berhasil dikonfirmasi & difakturkan! Data otomatis tersimpan di Faktur Pembelian PBF, stok gudang diperbarui, dan tersinkron ke Supabase${linkedPo ? ` (status ${linkedPo.poNumber}: Selesai)` : ''}.`
      });
    } else {
      setToastMessage({
        type: 'success',
        text: `Draft penerimaan barang (${invoiceData.invoiceNo}) berhasil disimpan & disinkronkan ke Supabase. Stok belum berubah hingga Anda klik Konfirmasi dan Fakturkan.`
      });
    }
  };

  const handleConfirmReceiveGoods = (e: React.FormEvent) => {
    e.preventDefault();
    submitReceiveGoods('PROCESSED');
  };

  const openNewInvoiceModal = () => {
    const now = new Date().toISOString().split('T')[0];
    setEditingInvoiceId(null);
    setEditingInvoiceIsProcessed(false);
    setEditingCorrectionReason('');
    setIsAddingCustomTerm(false);
    setCustomTermError(null);
    setForm({
      pbfName: '',
      invoiceNo: '',
      invoiceDate: now,
      date: now,
      term: '30 Hari',
      dueDate: calculateDueDate(now, '30 Hari'),
      salesman: '',
      usePpn: true,
      diskonTotalType: 'percent',
      diskonTotalNominal: 0,
      diskonTotalPersen: 0
    });
    setManualItemDiscountMode(false);
    setManualItemDiscountType('nominal');
    setManualItemDiscountValue(0);
    setSelectedSupplierObj(null);
    setSupplierSearch('');
    setSelectedMedToAdd('');
    setMedSearchQuery('');
    setItems([]);
    setIsModalOpen(true);
  };

  return (
    <div className="space-y-5">
      {/* In-app Toast Notification */}
      {toastMessage && (
        <div
          className={`rounded-2xl px-4 py-3 border flex items-center justify-between gap-3 shadow-xs ${
            toastMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2.5 text-xs font-bold">
            {toastMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{toastMessage.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top Header Card */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 bg-teal-50 text-teal-600 rounded-xl">
              <Truck className="w-5 h-5" />
            </span>
            <h1 className="text-xl font-black text-slate-800 tracking-tight">
              Pembelian & Faktur PBF (Distributor)
            </h1>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Pengelolaan faktur pembelian PBF, penerimaan barang fisik dari pesanan pembelian (PO), pencatatan batch & ED, serta penambahan stok otomatis.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={openReceiveModalDirect}
            className={`flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs shadow-sm transition-all active:scale-95 shrink-0 cursor-pointer ${
              activeSubTab === 'penerimaan'
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-md'
                : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200'
            }`}
          >
            <PackageCheck className="w-4 h-4" />
            <span>Terima Barang</span>
          </button>

          <button
            type="button"
            onClick={openNewInvoiceModal}
            className={`flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs transition-all active:scale-95 shrink-0 cursor-pointer ${
              activeSubTab === 'faktur'
                ? 'bg-teal-600 hover:bg-teal-700 text-white shadow-md'
                : 'bg-white hover:bg-slate-50 text-slate-700 border border-slate-200'
            }`}
          >
            <Plus className="w-4 h-4" />
            <span>Input Faktur PBF</span>
          </button>
        </div>
      </div>

      {/* Submenu Navigation Tabs */}
      <div className="bg-white rounded-2xl p-1.5 border border-slate-200 shadow-xs flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setActiveSubTab('faktur')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
            activeSubTab === 'faktur'
              ? 'bg-teal-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Receipt className="w-4 h-4" />
          <span>Faktur Pembelian PBF</span>
          <span
            className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono ${
              activeSubTab === 'faktur'
                ? 'bg-white/20 text-white'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {purchaseOnlyInvoices.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('penerimaan')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
            activeSubTab === 'penerimaan'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <PackageCheck className="w-4 h-4" />
          <span>Penerimaan Barang</span>
          {pendingReceivingCount > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-black ${
                activeSubTab === 'penerimaan'
                  ? 'bg-white/25 text-white'
                  : 'bg-amber-100 text-amber-800 border border-amber-200'
              }`}
            >
              {pendingReceivingCount} Menunggu
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('periode')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
            activeSubTab === 'periode'
              ? 'bg-indigo-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Calendar className="w-4 h-4" />
          <span>Periode Pembelian</span>
          <span
            className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
              activeSubTab === 'periode'
                ? 'bg-white/20 text-white'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {purchaseOnlyInvoices.length}
          </span>
        </button>
      </div>

      {activeSubTab === 'faktur' && (
        <>
      {/* Search and Filters */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs flex items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            placeholder="Cari berdasarkan No. Faktur PBF, Nama Distributor/PBF, atau Nama Salesman..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-teal-500 focus:outline-none"
          />
        </div>
        <span className="text-xs text-slate-500 font-medium whitespace-nowrap">
          Total: <strong className="text-slate-800">{filteredInvoices.length}</strong> Faktur
        </span>
      </div>

      {/* Main Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto w-full custom-scrollbar">
          <table className="w-full min-w-[780px] text-left text-xs">
          <thead className="bg-slate-50 text-slate-600 font-black uppercase text-[10px] tracking-wider border-b border-slate-200">
            <tr>
              <th className="p-3">No. Faktur & PBF</th>
              <th className="p-3">Tgl & Jatuh Tempo</th>
              <th className="p-3">Salesman & Termin</th>
              <th className="p-3 text-center">Jml Item</th>
              <th className="p-3 text-right">DPP (Netto)</th>
              <th className="p-3 text-right">Total Tagihan</th>
              <th className="p-3 text-center">Status Bayar</th>
              <th className="p-3 text-center">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
            {paginatedInvoices.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-8 text-center text-slate-400">
                  <Receipt className="w-8 h-8 mx-auto mb-2 opacity-40 text-slate-400" />
                  <p className="font-bold">Belum ada faktur pembelian yang tercatat.</p>
                </td>
              </tr>
            ) : (
              paginatedInvoices.map((inv) => (
                <tr key={inv.id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="p-3 font-mono">
                    <span className="font-extrabold text-teal-700 text-sm block">{inv.invoiceNo}</span>
                    <span className="text-xs text-slate-900 font-bold">{inv.pbfName}</span>
                  </td>

                  <td className="p-3 font-mono">
                    {inv.invoiceDate && inv.invoiceDate !== inv.date ? (
                      <>
                        <div className="text-slate-800 font-bold">Faktur: {inv.invoiceDate}</div>
                        <div className="text-[10px] text-slate-500 font-semibold">Terima: {inv.date}</div>
                      </>
                    ) : (
                      <div className="text-slate-700 font-bold">Tgl: {inv.invoiceDate || inv.date}</div>
                    )}
                    <div className="text-[10px] text-rose-600 font-bold flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      <span>Tempo: {inv.dueDate}</span>
                    </div>
                  </td>

                  <td className="p-3">
                    <div className="font-semibold text-slate-800">{inv.salesman}</div>
                    <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700 font-mono mt-0.5">
                      {inv.term}
                    </span>
                  </td>

                  <td className="p-3 text-center">
                    <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 font-bold text-[11px]">
                      {inv.items.length} Item
                    </span>
                  </td>

                  <td className="p-3 text-right font-mono text-slate-600">
                    Rp {inv.dpp.toLocaleString('id-ID')}
                    {inv.totalDiscountAmount > 0 && (
                      <span className="block text-[9px] text-rose-500 font-normal">
                        Disc: -Rp {inv.totalDiscountAmount.toLocaleString('id-ID')}
                      </span>
                    )}
                  </td>

                  <td className="p-3 text-right font-mono font-bold text-slate-900">
                    <span className="text-sm">Rp {inv.totalTagihan.toLocaleString('id-ID')}</span>
                    <span className="block text-[9px] text-slate-400 font-normal">
                      {inv.usePpn ? '+ PPN 11%' : 'Non-PPN'}
                    </span>
                  </td>

                  <td className="p-3 text-center">
                    {isDraftPurchaseInvoice(inv) ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold text-[10px] bg-sky-100 text-sky-800 border border-sky-200">
                        <Save className="w-3 h-3" />
                        <span>Draft (Sementara)</span>
                      </span>
                    ) : (
                      <>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold text-[10px] ${
                            inv.status === 'Lunas'
                              ? 'bg-emerald-100 text-emerald-800'
                              : inv.status === 'Sebagian'
                              ? 'bg-amber-100 text-amber-800 border border-amber-300'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {inv.status === 'Lunas' ? (
                            <CheckCircle className="w-3 h-3" />
                          ) : (
                            <Clock className="w-3 h-3" />
                          )}
                          <span>{inv.status}</span>
                        </span>
                        <div className="text-[9px] text-teal-700 font-bold flex items-center justify-center gap-0.5 mt-0.5">
                          <Lock className="w-2.5 h-2.5" />
                          <span>Diproses</span>
                        </div>
                        {inv.status === 'Sebagian' && inv.remainingAmount !== undefined && (
                          <div className="text-[9px] text-slate-500 font-mono mt-0.5">
                            Sisa: Rp {inv.remainingAmount.toLocaleString('id-ID')}
                          </div>
                        )}
                      </>
                    )}
                  </td>

                  <td className="p-3 text-center">
                    <div className="flex items-center justify-center gap-1">
                      {/* Edit / Koreksi APJ */}
                      <button
                        onClick={() => handleOpenEdit(inv)}
                        disabled={!isInvoiceEditable(inv)}
                        title={
                          !isDraftPurchaseInvoice(inv) && isSuperAdmin
                            ? 'Koreksi Faktur Pembelian (Khusus APJ/Owner) — Otomatis sesuaikan Stok, Batch, Mutasi & Hutang PBF'
                            : inv.status === 'Lunas'
                            ? 'Faktur Lunas hanya dapat dikoreksi oleh APJ / Owner'
                            : !isDraftPurchaseInvoice(inv)
                            ? 'Faktur sudah diproses dan hanya dapat dikoreksi oleh APJ / Owner'
                            : 'Edit Draft Faktur'
                        }
                        className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 transition ${
                          !isInvoiceEditable(inv)
                            ? 'bg-slate-100 text-slate-400 cursor-not-allowed opacity-60'
                            : !isDraftPurchaseInvoice(inv) && isSuperAdmin
                            ? 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 cursor-pointer'
                            : 'bg-amber-50 text-amber-700 hover:bg-amber-100 border border-amber-200 cursor-pointer'
                        }`}
                      >
                        {!isInvoiceEditable(inv) ? (
                          <Lock className="w-3 h-3" />
                        ) : !isDraftPurchaseInvoice(inv) && isSuperAdmin ? (
                          <ShieldCheck className="w-3 h-3" />
                        ) : (
                          <Edit2 className="w-3 h-3" />
                        )}
                        <span>{!isDraftPurchaseInvoice(inv) && isSuperAdmin ? 'Koreksi' : 'Edit'}</span>
                      </button>

                      {/* Hapus */}
                      <button
                        onClick={() => onDeleteInvoice && onDeleteInvoice(inv.id)}
                        disabled={inv.status === 'Lunas'}
                        title={inv.status === 'Lunas' ? 'Faktur Lunas tidak dapat dihapus' : 'Hapus Faktur'}
                        className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 transition ${
                          inv.status === 'Lunas'
                            ? 'bg-slate-100 text-slate-400 cursor-not-allowed opacity-50'
                            : 'bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200'
                        }`}
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Hapus</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
          </table>
        </div>
        <PaginationControls
          currentPage={safePage}
          totalPages={totalPages}
          totalCount={filteredInvoices.length}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(sz) => {
            setPageSize(sz);
            setPage(1);
          }}
          itemLabel="faktur PBF"
        />
      </div>
        </>
      )}

      {/* =================================================================== */}
      {/* TAB: PENERIMAAN BARANG                                              */}
      {/* =================================================================== */}
      {activeSubTab === 'penerimaan' && (
        <div className="space-y-5">
          {/* Summary KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                  PO Menunggu Terima
                </span>
                <span className="p-1.5 rounded-lg bg-amber-50 text-amber-600">
                  <ClipboardList className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-slate-800 font-mono">
                  {pendingPurchaseOrders.length}
                </span>
                <span className="text-[11px] text-slate-500 font-medium">Pesanan PO</span>
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                  Draft Belum Diterima
                </span>
                <span className="p-1.5 rounded-lg bg-sky-50 text-sky-600">
                  <FileText className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-slate-800 font-mono">
                  {draftPurchaseInvoices.length}
                </span>
                <span className="text-[11px] text-slate-500 font-medium">Draft Faktur</span>
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                  Sudah Masuk Stok
                </span>
                <span className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600">
                  <PackageCheck className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-emerald-700 font-mono">
                  {receivedInvoices.length}
                </span>
                <span className="text-[11px] text-slate-500 font-medium">Penerimaan</span>
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                  Total Nilai Penerimaan
                </span>
                <span className="p-1.5 rounded-lg bg-teal-50 text-teal-600">
                  <Package className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2">
                <span className="text-lg font-black text-slate-900 font-mono">
                  Rp {totalReceivedValue.toLocaleString('id-ID')}
                </span>
              </div>
            </div>
          </div>

          {/* Search, Filter & Terima Barang Action Bar */}
          <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                placeholder="Cari No. PO, No. Faktur/Surat Jalan, Nama PBF/Supplier, atau Penerima..."
                value={receiveSearchTerm}
                onChange={(e) => setReceiveSearchTerm(e.target.value)}
                className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl bg-slate-100 p-1 text-[11px] font-bold">
                {(
                  [
                    { key: 'all', label: 'Semua' },
                    { key: 'pending', label: `Menunggu (${pendingReceivingCount})` },
                    { key: 'received', label: `Sudah Diterima (${receivedInvoices.length})` }
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setReceiveStatusFilter(opt.key)}
                    className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                      receiveStatusFilter === opt.key
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={openReceiveModalDirect}
                className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs shadow-sm transition active:scale-95 cursor-pointer"
              >
                <PackageCheck className="w-4 h-4" />
                <span>Terima Barang</span>
              </button>
            </div>
          </div>

          {/* Section 1: Antrean Penerimaan Barang (PO Aktif & Draft Faktur) */}
          {receiveStatusFilter !== 'received' && (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-5 py-3.5 bg-amber-50/70 border-b border-amber-200/80 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ClipboardList className="w-4 h-4 text-amber-700" />
                  <h2 className="text-xs font-black text-amber-950 uppercase tracking-wide">
                    Antrean Penerimaan Barang (Pesanan Pembelian / PO & Draft Faktur)
                  </h2>
                </div>
                <span className="text-[11px] font-bold text-amber-800">
                  {filteredPendingQueue.length} dokumen menunggu penerimaan fisik
                </span>
              </div>

              <div className="overflow-x-auto w-full custom-scrollbar">
                <table className="w-full min-w-[760px] text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-black uppercase text-[10px] tracking-wider border-b border-slate-200">
                    <tr>
                      <th className="p-3">Sumber & No. Dokumen</th>
                      <th className="p-3">Supplier / PBF</th>
                      <th className="p-3">Tanggal</th>
                      <th className="p-3 text-center">Jml Item</th>
                      <th className="p-3 text-right">Estimasi / Nilai</th>
                      <th className="p-3 text-center">Status</th>
                      <th className="p-3 text-center">Aksi Penerimaan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                    {filteredPendingQueue.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-8 text-center text-slate-400">
                          <PackageCheck className="w-8 h-8 mx-auto mb-2 opacity-40 text-emerald-500" />
                          <p className="font-bold text-slate-600">
                            Tidak ada PO aktif atau Draft Faktur yang menunggu penerimaan barang.
                          </p>
                          <p className="text-[11px] mt-1">
                            Anda tetap dapat mencatat penerimaan barang langsung dari PBF menggunakan tombol di bawah.
                          </p>
                          <button
                            type="button"
                            onClick={openReceiveModalDirect}
                            className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs shadow-xs transition cursor-pointer"
                          >
                            <PackageCheck className="w-4 h-4" />
                            <span>Terima Barang Langsung</span>
                          </button>
                        </td>
                      </tr>
                    ) : (
                      filteredPendingQueue.map((row) => {
                        const rowKey = `${row.kind}-${row.id}`;
                        const isExpanded = expandedPendingRowKey === rowKey;
                        return (
                          <React.Fragment key={rowKey}>
                            <tr
                              className={`transition-colors ${
                                isExpanded ? 'bg-amber-50/50' : 'hover:bg-slate-50/80'
                              }`}
                            >
                              <td className="p-3">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded text-[10px] font-black mb-1 ${
                                    row.kind === 'PO'
                                      ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                      : 'bg-sky-50 text-sky-700 border border-sky-200'
                                  }`}
                                >
                                  {row.kind === 'PO' ? 'Pesanan Pembelian (PO)' : 'Draft Faktur PBF'}
                                </span>
                                <div className="font-mono font-extrabold text-slate-900">{row.refNo}</div>
                              </td>

                              <td className="p-3 font-bold text-slate-800">{row.pbfName}</td>

                              <td className="p-3 font-mono text-slate-600">
                                {row.kind === 'DRAFT' &&
                                row.invoice.invoiceDate &&
                                row.invoice.invoiceDate !== row.invoice.date ? (
                                  <>
                                    <div className="text-slate-800 font-bold">
                                      Faktur: {row.invoice.invoiceDate}
                                    </div>
                                    <div className="text-[10px] text-slate-500 font-semibold">
                                      Terima: {row.invoice.date}
                                    </div>
                                  </>
                                ) : (
                                  <span>
                                    {row.kind === 'DRAFT'
                                      ? row.invoice.invoiceDate || row.date
                                      : row.date}
                                  </span>
                                )}
                              </td>

                              <td className="p-3 text-center">
                                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold text-[11px]">
                                  {row.itemCount} Item
                                </span>
                              </td>

                              <td className="p-3 text-right font-mono font-bold text-slate-900">
                                Rp {row.totalValue.toLocaleString('id-ID')}
                              </td>

                              <td className="p-3 text-center">
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold text-[10px] bg-amber-100 text-amber-800 border border-amber-200">
                                  <Clock className="w-3 h-3" />
                                  <span>{row.statusLabel}</span>
                                </span>
                              </td>

                              <td className="p-3 text-center">
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedPendingRowKey((prev) => (prev === rowKey ? null : rowKey))
                                    }
                                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-bold text-[11px] border transition cursor-pointer ${
                                      isExpanded
                                        ? 'bg-slate-800 text-white border-slate-800'
                                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                                    }`}
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>Detail</span>
                                    {isExpanded ? (
                                      <ChevronUp className="w-3.5 h-3.5" />
                                    ) : (
                                      <ChevronDown className="w-3.5 h-3.5" />
                                    )}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      row.kind === 'PO'
                                        ? openReceiveModalFromPo(row.po)
                                        : openReceiveModalFromDraft(row.invoice)
                                    }
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-[11px] shadow-xs transition active:scale-95 cursor-pointer"
                                  >
                                    <PackageCheck className="w-3.5 h-3.5" />
                                    <span>Terima Barang</span>
                                  </button>
                                </div>
                              </td>
                            </tr>

                            {isExpanded && (
                              <tr className="bg-slate-50/90">
                                <td colSpan={7} className="p-4 border-t border-amber-200/70">
                                  <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                                    {/* Expanded Header Info */}
                                    <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px]">
                                        <div>
                                          <span className="text-slate-400 font-bold uppercase text-[10px]">Dokumen: </span>
                                          <span className="font-mono font-extrabold text-slate-900">{row.refNo}</span>
                                        </div>
                                        <div>
                                          <span className="text-slate-400 font-bold uppercase text-[10px]">Supplier/PBF: </span>
                                          <span className="font-bold text-slate-800">{row.pbfName}</span>
                                        </div>
                                        {row.kind === 'PO' ? (
                                          <>
                                            {row.po.petugas && (
                                              <div>
                                                <span className="text-slate-400 font-bold uppercase text-[10px]">Petugas PO: </span>
                                                <span className="font-semibold text-slate-700">{row.po.petugas}</span>
                                              </div>
                                            )}
                                            {row.po.notes && (
                                              <div>
                                                <span className="text-slate-400 font-bold uppercase text-[10px]">Catatan: </span>
                                                <span className="text-slate-700">{row.po.notes}</span>
                                              </div>
                                            )}
                                          </>
                                        ) : (
                                          <>
                                            <div>
                                              <span className="text-slate-400 font-bold uppercase text-[10px]">Termin / Tempo: </span>
                                              <span className="font-mono font-bold text-rose-600">
                                                {row.invoice.term} ({row.invoice.dueDate})
                                              </span>
                                            </div>
                                            <div>
                                              <span className="text-slate-400 font-bold uppercase text-[10px]">Sales: </span>
                                              <span className="font-semibold text-slate-700">{row.invoice.salesman || '-'}</span>
                                            </div>
                                          </>
                                        )}
                                      </div>

                                      <button
                                        type="button"
                                        onClick={() => setExpandedPendingRowKey(null)}
                                        className="text-[11px] font-bold text-slate-500 hover:text-slate-800 inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                        <span>Tutup</span>
                                      </button>
                                    </div>

                                    {/* Expanded Items Table */}
                                    <div className="overflow-x-auto">
                                      {row.kind === 'PO' ? (
                                        <table className="w-full text-left text-xs">
                                          <thead className="bg-slate-100/80 text-slate-600 font-bold uppercase text-[10px] border-b border-slate-200">
                                            <tr>
                                              <th className="p-2.5 text-center w-10">No</th>
                                              <th className="p-2.5">Nama Obat / Sediaan</th>
                                              <th className="p-2.5 text-center">Golongan / SP</th>
                                              <th className="p-2.5 text-center">Qty Pesan</th>
                                              <th className="p-2.5 text-center">Konversi Unit</th>
                                              <th className="p-2.5 text-right">Estimasi HNA @</th>
                                              <th className="p-2.5 text-right">Subtotal Estimasi</th>
                                              <th className="p-2.5">Rak / Lokasi</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-slate-100">
                                            {(row.po.items || []).map((item, idx) => {
                                              const masterMed = medicines.find((m) => m.id === item.medicineId);
                                              const resolvedRack = (masterMed?.rack || '').trim();
                                              return (
                                                <tr key={item.id || idx} className="hover:bg-slate-50/70">
                                                  <td className="p-2.5 text-center text-slate-400 font-bold">{idx + 1}</td>
                                                  <td className="p-2.5">
                                                    <div className="font-bold text-slate-800">
                                                      {item.name} {item.kekuatan ? `(${item.kekuatan})` : ''}
                                                    </div>
                                                    {item.ket && (
                                                      <div className="text-[10px] text-slate-400">{item.ket}</div>
                                                    )}
                                                  </td>
                                                  <td className="p-2.5 text-center">
                                                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                                                      {item.spType || item.category || '-'}
                                                    </span>
                                                  </td>
                                                  <td className="p-2.5 text-center font-mono font-bold text-slate-800">
                                                    {item.qtyBesar > 0
                                                      ? `${item.qtyBesar} ${item.satuanBesar || 'Box'}`
                                                      : `${item.qtyKecil} ${item.satuanKecil || 'Unit'}`}
                                                  </td>
                                                  <td className="p-2.5 text-center font-mono text-[11px] text-slate-600">
                                                    {item.qtyKecil.toLocaleString('id-ID')} {item.satuanKecil || 'Unit'}
                                                  </td>
                                                  <td className="p-2.5 text-right font-mono text-slate-700">
                                                    Rp {(item.estimatedHna || 0).toLocaleString('id-ID')}
                                                  </td>
                                                  <td className="p-2.5 text-right font-mono font-black text-slate-900">
                                                    Rp {(item.subtotal || 0).toLocaleString('id-ID')}
                                                  </td>
                                                  <td className="p-2.5">
                                                    {resolvedRack ? (
                                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                                        <MapPin className="w-3 h-3 shrink-0 text-amber-600" />
                                                        <span>{resolvedRack}</span>
                                                      </span>
                                                    ) : (
                                                      <span className="text-slate-400 text-[11px]">-</span>
                                                    )}
                                                  </td>
                                                </tr>
                                              );
                                            })}
                                          </tbody>
                                        </table>
                                      ) : (
                                        <table className="w-full text-left text-xs">
                                          <thead className="bg-slate-100/80 text-slate-600 font-bold uppercase text-[10px] border-b border-slate-200">
                                            <tr>
                                              <th className="p-2.5 text-center w-10">No</th>
                                              <th className="p-2.5">Nama Obat / Sediaan</th>
                                              <th className="p-2.5 text-center">Qty</th>
                                              <th className="p-2.5 text-center">No. Batch</th>
                                              <th className="p-2.5 text-center">Expired (ED)</th>
                                              <th className="p-2.5 text-right">Harga @</th>
                                              <th className="p-2.5 text-center">Disc %</th>
                                              <th className="p-2.5 text-right">Subtotal</th>
                                              <th className="p-2.5">Rak / Lokasi</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-slate-100">
                                            {(row.invoice.items || []).map((it, idx) => {
                                              const masterMed = medicines.find((m) => m.id === it.medicineId);
                                              const resolvedRack = (it.rack || '').trim() || (masterMed?.rack || '').trim();
                                              return (
                                                <tr key={idx} className="hover:bg-slate-50/70">
                                                  <td className="p-2.5 text-center text-slate-400 font-bold">{idx + 1}</td>
                                                  <td className="p-2.5 font-bold text-slate-800">{it.name}</td>
                                                  <td className="p-2.5 text-center font-mono font-bold">
                                                    {it.qty} {it.unit}
                                                  </td>
                                                  <td className="p-2.5 text-center font-mono text-slate-700">
                                                    {it.batchNo || '-'}
                                                  </td>
                                                  <td className="p-2.5 text-center font-mono text-slate-600">
                                                    {it.expDate || '-'}
                                                  </td>
                                                  <td className="p-2.5 text-right font-mono">
                                                    Rp {(it.price || 0).toLocaleString('id-ID')}
                                                  </td>
                                                  <td className="p-2.5 text-center font-mono text-teal-700 font-bold">
                                                    {it.disc || 0}%
                                                  </td>
                                                  <td className="p-2.5 text-right font-mono font-black text-slate-900">
                                                    Rp {(it.subtotal || 0).toLocaleString('id-ID')}
                                                  </td>
                                                  <td className="p-2.5">
                                                    {resolvedRack ? (
                                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                                        <MapPin className="w-3 h-3 shrink-0 text-amber-600" />
                                                        <span>{resolvedRack}</span>
                                                      </span>
                                                    ) : (
                                                      <span className="text-slate-400 text-[11px]">-</span>
                                                    )}
                                                  </td>
                                                </tr>
                                              );
                                            })}
                                          </tbody>
                                        </table>
                                      )}
                                    </div>

                                    {/* Expanded Footer Bar */}
                                    <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                                      <div className="text-[11px] font-mono text-slate-600">
                                        Total {row.itemCount} Item •{' '}
                                        <strong className="text-slate-900">
                                          Rp {row.totalValue.toLocaleString('id-ID')}
                                        </strong>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          row.kind === 'PO'
                                            ? openReceiveModalFromPo(row.po)
                                            : openReceiveModalFromDraft(row.invoice)
                                        }
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-[11px] shadow-xs transition cursor-pointer"
                                      >
                                        <PackageCheck className="w-3.5 h-3.5" />
                                        <span>Proses Terima Barang</span>
                                      </button>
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
                </table>
              </div>
            </div>
          )}

          {/* Section 2: Riwayat Penerimaan Barang (Sudah Masuk Stok) */}
          {receiveStatusFilter !== 'pending' && (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-5 py-3.5 bg-emerald-50/70 border-b border-emerald-200/80 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <PackageCheck className="w-4 h-4 text-emerald-700" />
                  <h2 className="text-xs font-black text-emerald-950 uppercase tracking-wide">
                    Riwayat Penerimaan Barang (Sudah Masuk Stok Gudang)
                  </h2>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="text-[11px] font-bold text-emerald-800">
                    Total: {filteredReceivedInvoices.length} penerimaan
                  </span>
                  {onSyncSupabase && (
                    <button
                      type="button"
                      disabled={isSyncingSupabase}
                      onClick={() => void handleTriggerReceivingSync(false)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-emerald-100/80 text-emerald-800 border border-emerald-300 rounded-lg font-bold text-[11px] shadow-2xs transition cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isSyncingSupabase ? 'animate-spin' : ''}`} />
                      <span>{isSyncingSupabase ? 'Menyinkronkan...' : 'Sinkronkan Supabase'}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto w-full custom-scrollbar">
                <table className="w-full min-w-[820px] text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-black uppercase text-[10px] tracking-wider border-b border-slate-200">
                    <tr>
                      <th className="p-3">No. Transaksi & Faktur</th>
                      <th className="p-3">Supplier / PBF</th>
                      <th className="p-3">Tgl Terima & Tempo</th>
                      <th className="p-3">Penerima</th>
                      <th className="p-3 text-center">Item & Qty</th>
                      <th className="p-3 text-right">Nilai Penerimaan</th>
                      <th className="p-3 text-center">Status Stok</th>
                      <th className="p-3 text-center">Aksi Penerimaan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                    {paginatedReceivedInvoices.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="p-8 text-center text-slate-400">
                          <Package className="w-8 h-8 mx-auto mb-2 opacity-40" />
                          <p className="font-bold">Belum ada riwayat penerimaan barang yang tercatat.</p>
                        </td>
                      </tr>
                    ) : (
                      paginatedReceivedInvoices.map((inv) => {
                        const totalQty = (inv.items || []).reduce((acc, it) => acc + (Number(it.qty) || 0), 0);
                        const isExpanded = expandedReceivedId === inv.id;
                        return (
                          <React.Fragment key={inv.id}>
                            <tr
                              className={`transition-colors ${
                                isExpanded ? 'bg-emerald-50/50' : 'hover:bg-slate-50/80'
                              }`}
                            >
                              <td className="p-3 font-mono">
                                <div className="font-extrabold text-teal-900 text-xs flex items-center gap-1.5">
                                  <span>{inv.transactionNo || inv.id}</span>
                                  <span className="text-[9px] px-1 py-0.2 bg-teal-100 text-teal-800 rounded font-bold">Trx</span>
                                </div>
                                <div className="font-bold text-slate-800 text-sm mt-0.5">Faktur: {inv.invoiceNo || '-'}</div>
                                {inv.poNumber && (
                                  <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                                    Ref PO: {inv.poNumber}
                                  </span>
                                )}
                              </td>

                              <td className="p-3">
                                <div className="font-bold text-slate-900">{inv.pbfName}</div>
                                <div className="text-[10px] text-slate-500">
                                  Sales: {inv.salesman || '-'} • {inv.term}
                                </div>
                              </td>

                              <td className="p-3 font-mono">
                                <div className="font-bold text-slate-700">Terima: {inv.date}</div>
                                {inv.invoiceDate && (
                                  <div className="text-[10px] text-teal-700 font-bold">
                                    Faktur: {inv.invoiceDate}
                                  </div>
                                )}
                                <div className="text-[10px] text-rose-600 font-bold">Tempo: {inv.dueDate}</div>
                              </td>

                              <td className="p-3">
                                <div className="font-semibold text-slate-800">
                                  {inv.receivedBy || 'Petugas Gudang'}
                                </div>
                                {inv.processedAt && (
                                  <div className="text-[10px] text-slate-400 font-mono">
                                    {new Date(inv.processedAt).toLocaleString('id-ID', {
                                      day: '2-digit',
                                      month: 'short',
                                      hour: '2-digit',
                                      minute: '2-digit'
                                    })}
                                  </div>
                                )}
                              </td>

                              <td className="p-3 text-center">
                                <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 font-bold text-[11px]">
                                  {inv.items.length} Item ({totalQty} qty)
                                </span>
                              </td>

                              <td className="p-3 text-right font-mono font-bold text-slate-900">
                                <div>Rp {inv.totalTagihan.toLocaleString('id-ID')}</div>
                                <div className="text-[10px] text-slate-400 font-normal">
                                  {inv.usePpn ? '+ PPN 11%' : 'Non-PPN'}
                                </div>
                              </td>

                              <td className="p-3 text-center">
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold text-[10px] bg-emerald-100 text-emerald-800 border border-emerald-200">
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Masuk Stok</span>
                                </span>
                              </td>

                              <td className="p-3 text-center">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedReceivedId((prev) => (prev === inv.id ? null : inv.id))
                                  }
                                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-bold text-[11px] border transition cursor-pointer ${
                                    isExpanded
                                      ? 'bg-emerald-700 text-white border-emerald-700'
                                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                                  }`}
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>Detail</span>
                                  {isExpanded ? (
                                    <ChevronUp className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </td>
                            </tr>

                            {isExpanded && (
                              <tr className="bg-emerald-50/35">
                                <td colSpan={8} className="p-4 border-t border-emerald-200/70">
                                  <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                                    {/* Inline Detail Header */}
                                    <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px]">
                                        <div>
                                          <span className="text-slate-400 font-bold uppercase text-[10px]">No. Faktur: </span>
                                          <span className="font-mono font-extrabold text-teal-700">{inv.invoiceNo}</span>
                                        </div>
                                        {inv.invoiceDate && (
                                          <div>
                                            <span className="text-slate-400 font-bold uppercase text-[10px]">Tgl Faktur: </span>
                                            <span className="font-mono font-bold text-slate-800">{inv.invoiceDate}</span>
                                          </div>
                                        )}
                                        <div>
                                          <span className="text-slate-400 font-bold uppercase text-[10px]">Tgl Terima: </span>
                                          <span className="font-mono font-bold text-slate-800">{inv.date}</span>
                                        </div>
                                        {inv.poNumber && (
                                          <div>
                                            <span className="text-slate-400 font-bold uppercase text-[10px]">Ref PO: </span>
                                            <span className="font-mono font-bold text-indigo-700">{inv.poNumber}</span>
                                          </div>
                                        )}
                                        <div>
                                          <span className="text-slate-400 font-bold uppercase text-[10px]">Penerima: </span>
                                          <span className="font-bold text-slate-800">{inv.receivedBy || 'Petugas Gudang'}</span>
                                        </div>
                                        <div>
                                          <span className="text-slate-400 font-bold uppercase text-[10px]">Sales: </span>
                                          <span className="font-semibold text-slate-700">{inv.salesman || '-'}</span>
                                        </div>
                                        {inv.notes && (
                                          <div>
                                            <span className="text-slate-400 font-bold uppercase text-[10px]">Catatan: </span>
                                            <span className="text-slate-700">{inv.notes}</span>
                                          </div>
                                        )}
                                      </div>

                                      <button
                                        type="button"
                                        onClick={() => setExpandedReceivedId(null)}
                                        className="text-[11px] font-bold text-slate-500 hover:text-slate-800 inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                        <span>Tutup</span>
                                      </button>
                                    </div>

                                    {/* Inline Received Items Table */}
                                    <div className="overflow-x-auto">
                                      <table className="w-full text-left text-xs">
                                        <thead className="bg-slate-100/80 text-slate-600 font-bold uppercase text-[10px] border-b border-slate-200">
                                          <tr>
                                            <th className="p-2.5 text-center w-10">No</th>
                                            <th className="p-2.5">Nama Obat / Sediaan</th>
                                            <th className="p-2.5 text-center">QTY Order</th>
                                            <th className="p-2.5 text-center">QTY Terima</th>
                                            <th className="p-2.5 text-center">No. Batch</th>
                                            <th className="p-2.5 text-center">Expired (ED)</th>
                                            <th className="p-2.5 text-right">Harga @</th>
                                            <th className="p-2.5 text-center">Disc %</th>
                                            <th className="p-2.5 text-right">Subtotal</th>
                                            <th className="p-2.5">Rak / Lokasi</th>
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                          {(inv.items || []).map((it, idx) => {
                                            const masterMed = medicines.find((m) => m.id === it.medicineId);
                                            const resolvedRack = (it.rack || '').trim() || (masterMed?.rack || '').trim();
                                            return (
                                              <tr key={idx} className="hover:bg-slate-50/70">
                                                <td className="p-2.5 text-center text-slate-400 font-bold">{idx + 1}</td>
                                                <td className="p-2.5 font-bold text-slate-800">{it.name}</td>
                                                <td className="p-2.5 text-center font-mono text-slate-500">
                                                  {it.orderedQty && it.orderedQty > 0
                                                    ? `${it.orderedQty} ${it.unit}`
                                                    : '-'}
                                                </td>
                                                <td className="p-2.5 text-center font-mono font-bold text-emerald-700">
                                                  {it.qty} {it.unit}
                                                </td>
                                                <td className="p-2.5 text-center font-mono text-slate-700">
                                                  {it.batchNo || '-'}
                                                </td>
                                                <td className="p-2.5 text-center font-mono text-slate-600">
                                                  {it.expDate || '-'}
                                                </td>
                                                <td className="p-2.5 text-right font-mono">
                                                  Rp {(it.price || 0).toLocaleString('id-ID')}
                                                </td>
                                                <td className="p-2.5 text-center font-mono text-teal-700 font-bold">
                                                  {it.disc || 0}%
                                                </td>
                                                <td className="p-2.5 text-right font-mono font-black text-slate-900">
                                                  Rp {(it.subtotal || 0).toLocaleString('id-ID')}
                                                </td>
                                                <td className="p-2.5">
                                                  {resolvedRack ? (
                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                                      <MapPin className="w-3 h-3 shrink-0 text-amber-600" />
                                                      <span>{resolvedRack}</span>
                                                    </span>
                                                  ) : (
                                                    <span className="text-slate-400 text-[11px]">-</span>
                                                  )}
                                                </td>
                                              </tr>
                                            );
                                          })}
                                        </tbody>
                                      </table>
                                    </div>

                                    {/* Inline Financial Breakdown Footer */}
                                    <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 font-mono text-[11px]">
                                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 font-sans font-bold text-[11px] border border-emerald-200">
                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                        <span>Barang Sudah Diterima & Masuk Stok ({inv.status})</span>
                                      </span>
                                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600">
                                        <span>Bruto: Rp {(inv.grossDpp || 0).toLocaleString('id-ID')}</span>
                                        <span className="text-rose-600">
                                          Disc: -Rp {(inv.totalDiscountAmount || 0).toLocaleString('id-ID')}
                                        </span>
                                        <span>DPP: Rp {(inv.dpp || 0).toLocaleString('id-ID')}</span>
                                        <span>PPN: Rp {(inv.ppn || 0).toLocaleString('id-ID')}</span>
                                        <span className="font-black text-emerald-700 text-xs">
                                          Total: Rp {(inv.totalTagihan || 0).toLocaleString('id-ID')}
                                        </span>
                                      </div>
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
                </table>
              </div>

              <PaginationControls
                currentPage={safeReceivePage}
                totalPages={totalReceivePages}
                totalCount={filteredReceivedInvoices.length}
                pageSize={receivePageSize}
                onPageChange={setReceivePage}
                onPageSizeChange={(sz) => {
                  setReceivePageSize(sz);
                  setReceivePage(1);
                }}
                itemLabel="penerimaan barang"
              />
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB: PERIODE PEMBELIAN                                              */}
      {/* =================================================================== */}
      {activeSubTab === 'periode' && (
        <PurchasePeriodTab
          invoices={purchaseOnlyInvoices}
          suppliers={suppliers}
          currentBranch={currentBranch}
        />
      )}

      {/* Add Invoice Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-start sm:items-center justify-center z-50 p-2 sm:p-3 overflow-y-auto">
          <div className="bg-white rounded-3xl w-fit min-w-[min(97vw,1140px)] max-w-[97vw] shadow-2xl overflow-hidden border border-slate-200 my-auto">
            <div
              className={`px-5 py-3.5 text-white flex justify-between items-center sticky top-0 z-10 ${
                editingInvoiceIsProcessed ? 'bg-gradient-to-r from-indigo-900 to-slate-900' : 'bg-slate-900'
              }`}
            >
              <div className="flex items-center gap-2">
                {editingInvoiceIsProcessed ? (
                  <ShieldCheck className="w-5 h-5 text-amber-400" />
                ) : (
                  <Truck className="w-5 h-5 text-teal-400" />
                )}
                <h3 className="font-extrabold text-sm uppercase">
                  {editingInvoiceId
                    ? editingInvoiceIsProcessed
                      ? 'Koreksi Faktur Pembelian PBF (Khusus APJ / Owner)'
                      : 'Edit Draft Faktur Pembelian PBF'
                    : 'Input Faktur Pembelian PBF Baru'}
                </h3>
              </div>
              <button onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form ref={invoiceFormScrollRef} onSubmit={handleSaveInvoice} className="p-4 sm:p-5 space-y-4 text-xs max-h-[85vh] overflow-y-auto custom-scrollbar">
              {editingInvoiceIsProcessed && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 space-y-2">
                  <div className="flex items-start gap-2 text-amber-900">
                    <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div className="text-xs">
                      <span className="font-extrabold">Mode Koreksi APJ / Owner (Faktur Sudah Diproses):</span> Anda dapat mengganti obat yang salah pilih, mengubah jumlah, satuan, batch/ED, atau harga. Saat disimpan, stok obat salah otomatis dikurangi, stok obat pengganti otomatis ditambahkan, dan <strong>Kartu Stok/Mutasi, HPP, Riwayat Pembelian &amp; Hutang PBF</strong> langsung disesuaikan.
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-amber-900 mb-1">
                      Alasan Koreksi APJ / Owner *
                    </label>
                    <input
                      type="text"
                      required
                      value={editingCorrectionReason}
                      onChange={(e) => setEditingCorrectionReason(e.target.value)}
                      placeholder="Contoh: Petugas salah input nama obat saat terima faktur PBF"
                      className="w-full px-3 py-2 bg-white border border-amber-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                </div>
              )}
              {/* Header Info: Supplier, Term, Dates */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                {/* 1. Supplier Selection with Live Search */}
                <div className="relative md:col-span-2" ref={supplierDropdownRef}>
                  <label className="block font-bold text-slate-700 mb-1 flex items-center justify-between">
                    <span>Nama Supplier PBF *</span>
                    <span className="text-[10px] text-teal-600 font-normal">Dari Submenu Supplier</span>
                  </label>
                  
                  <div className="relative">
                    <input
                      type="text"
                      required
                      placeholder="Ketik cari supplier / PBF..."
                      value={form.pbfName}
                      onChange={(e) => {
                        setForm({ ...form, pbfName: e.target.value });
                        setSupplierSearch(e.target.value);
                        setIsSupplierDropdownOpen(true);
                      }}
                      onFocus={() => {
                        setSupplierSearch(form.pbfName);
                        setIsSupplierDropdownOpen(true);
                      }}
                      className="w-full p-2.5 pr-8 border rounded-xl font-bold bg-white text-xs focus:ring-2 focus:ring-teal-500 focus:outline-none"
                    />
                    <ChevronDown
                      onClick={() => setIsSupplierDropdownOpen(!isSupplierDropdownOpen)}
                      className="w-4 h-4 text-slate-400 absolute right-2.5 top-3 cursor-pointer"
                    />
                  </div>

                  {/* Autocomplete Dropdown */}
                  {isSupplierDropdownOpen && (
                    <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-30 max-h-56 overflow-y-auto divide-y divide-slate-100 custom-scrollbar">
                      {filteredSuppliers.length === 0 ? (
                        <div className="p-3 text-center text-slate-400 text-xs">
                          Tidak ditemukan supplier "{supplierSearch}". Anda dapat tetap menggunakan nama ini atau menambahkannya di menu <strong>7. SETUP &gt; Supplier</strong>.
                        </div>
                      ) : (
                        filteredSuppliers.map((s) => (
                          <div
                            key={s.id}
                            onClick={() => handleSelectSupplier(s)}
                            className="p-2.5 hover:bg-teal-50 cursor-pointer transition text-left"
                          >
                            <div className="font-bold text-slate-800 flex items-center justify-between gap-1.5">
                              <span className="truncate">{s.name}</span>
                              <div className="flex items-center gap-1 shrink-0">
                                {s.paymentTerm && (
                                  <span className="text-[9px] font-bold px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded">
                                    {s.paymentTerm}
                                  </span>
                                )}
                                <span className="text-[9px] font-mono px-1.5 py-0.2 bg-teal-100 text-teal-700 rounded">
                                  {s.id}
                                </span>
                              </div>
                            </div>
                            <div className="text-[10px] text-slate-500 truncate mt-0.5">{s.address}</div>
                            {s.phone && (
                              <div className="text-[10px] text-slate-400 flex items-center gap-1 mt-0.5">
                                <Phone className="w-3 h-3" />
                                <span>{s.phone}</span>
                                {s.picName && <span className="ml-1 text-teal-600 font-medium">({s.picName})</span>}
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {/* Selected Supplier Details Snippet */}
                  {selectedSupplierObj && (
                    <div className="mt-1 text-[10px] text-slate-500 flex items-center gap-1.5 truncate">
                      <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                      <span className="truncate">{selectedSupplierObj.address}</span>
                      {selectedSupplierObj.paymentTerm && (
                        <span className="shrink-0 px-1.5 py-0.2 bg-amber-50 text-amber-700 border border-amber-200 rounded font-bold">
                          Termin: {selectedSupplierObj.paymentTerm}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* 2. Nomor Faktur */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Nomor Faktur PBF *</label>
                  <input
                    type="text"
                    required
                    value={form.invoiceNo}
                    onChange={(e) => setForm({ ...form, invoiceNo: e.target.value })}
                    className="w-full p-2.5 border rounded-xl font-mono font-bold bg-white focus:ring-2 focus:ring-teal-500 focus:outline-none"
                  />
                </div>

                {/* 3. Tanggal Faktur */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal Faktur *</label>
                  <input
                    type="date"
                    required
                    value={form.invoiceDate}
                    onChange={(e) => handleInvoiceDateChange(e.target.value)}
                    className="w-full p-2.5 border rounded-xl font-bold bg-white focus:ring-2 focus:ring-teal-500 focus:outline-none"
                  />
                </div>

                {/* 3b. Tanggal Penerimaan */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal Penerimaan *</label>
                  <input
                    type="date"
                    required
                    value={form.date}
                    onChange={(e) => handleReceiveDateChange(e.target.value)}
                    className="w-full p-2.5 border rounded-xl font-bold bg-white focus:ring-2 focus:ring-teal-500 focus:outline-none"
                  />
                </div>

                {/* 4. Termin Pembayaran */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Termin Pembayaran *</label>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={form.term}
                      onChange={(e) => handleTermChange(e.target.value as PurchaseInvoice['term'])}
                      className="w-full flex-1 p-2.5 border rounded-xl font-bold bg-white focus:ring-2 focus:ring-teal-500 focus:outline-none"
                    >
                      {allInvoiceTermOptions.map((opt) => (
                        <option key={opt.label} value={opt.label}>
                          {opt.displayLabel}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomTermError(null);
                        setNewCustomTermLabel('');
                        setNewCustomTermDays(45);
                        setIsAddingCustomTerm((prev) => !prev);
                      }}
                      title="Tambah jenis atau waktu termin pembayaran baru"
                      aria-label="Tambah jenis atau waktu termin pembayaran baru"
                      className={`p-2.5 rounded-xl border font-bold transition cursor-pointer shrink-0 ${
                        isAddingCustomTerm
                          ? 'bg-teal-600 text-white border-teal-600'
                          : 'bg-teal-50 hover:bg-teal-100 text-teal-700 border-teal-300'
                      }`}
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* 5. Tanggal Jatuh Tempo (Otomatis Terisi Sesuai Termin) */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1 flex items-center justify-between">
                    <span>Tanggal Jatuh Tempo *</span>
                    <span className="text-[10px] text-amber-600 font-bold">Otomatis Sesuai Termin</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={form.dueDate}
                    onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
                    className="w-full p-2.5 border rounded-xl font-bold bg-amber-50 text-amber-900 border-amber-200 focus:ring-2 focus:ring-teal-500 focus:outline-none"
                  />
                  <div className="text-[9px] text-slate-400 mt-1">
                    {parseTermDays(String(form.term || '')) === 0
                      ? 'Hari yang sama (0 hari)'
                      : `Dihitung otomatis +${parseTermDays(String(form.term || ''))} Hari (${form.term}) dari tanggal faktur`}
                  </div>
                </div>

                {/* 6. Salesman / PIC */}
                <div className="md:col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">Nama Salesman / PIC</label>
                  <input
                    type="text"
                    value={form.salesman}
                    onChange={(e) => setForm({ ...form, salesman: e.target.value })}
                    placeholder="Nama Sales PBF"
                    className="w-full p-2.5 border rounded-xl bg-white font-medium focus:ring-2 focus:ring-teal-500 focus:outline-none"
                  />
                </div>

                {isAddingCustomTerm && (
                  <div className="md:col-span-3 bg-teal-50/80 border border-teal-200 rounded-2xl p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-black text-teal-950 text-[11px] uppercase tracking-wide">
                        Tambah Jenis / Waktu Termin Pembayaran Baru
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setIsAddingCustomTerm(false);
                          setCustomTermError(null);
                        }}
                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                      <div className="sm:col-span-6">
                        <label className="block font-bold text-slate-700 mb-1 text-[11px]">
                          Nama / Jenis Termin
                        </label>
                        <input
                          type="text"
                          placeholder="Cth: 45 Hari / 90 Hari / Tempo Khusus"
                          value={newCustomTermLabel}
                          onChange={(e) => setNewCustomTermLabel(e.target.value)}
                          className="w-full p-2 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block font-bold text-slate-700 mb-1 text-[11px]">
                          Waktu (Hari) *
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={newCustomTermDays}
                          onChange={(e) =>
                            setNewCustomTermDays(Math.max(0, Number(e.target.value) || 0))
                          }
                          className="w-full p-2 border border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                        />
                      </div>
                      <div className="sm:col-span-3 flex gap-1.5">
                        <button
                          type="button"
                          onClick={handleSaveCustomTerm}
                          className="flex-1 py-2 px-3 bg-teal-600 hover:bg-teal-700 text-white rounded-xl font-bold text-xs transition cursor-pointer"
                        >
                          Simpan
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIsAddingCustomTerm(false);
                            setCustomTermError(null);
                          }}
                          className="py-2 px-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl font-bold text-xs transition cursor-pointer"
                        >
                          Batal
                        </button>
                      </div>
                    </div>
                    {customTermError && (
                      <p className="text-[11px] font-bold text-rose-700">{customTermError}</p>
                    )}
                  </div>
                )}
              </div>

              {/* Add Item Bar with Diskon Item */}
              <div className="p-4 bg-teal-50/60 border border-teal-200 rounded-2xl space-y-3">
                <span className="font-black text-teal-900 text-[11px] uppercase tracking-wider block flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-teal-600" />
                  Tambah Item Obat & Diskon Baris
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                  <div className="sm:col-span-3 relative">
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">Pilih Obat (Ketik untuk Cari)</label>
                    <div className="relative">
                      <input
                        type="text"
                        placeholder="Ketik nama obat..."
                        value={medSearchQuery}
                        onChange={(e) => {
                          const val = e.target.value;
                          setMedSearchQuery(val);
                          setIsMedDropdownOpen(true);
                          const found = medicines.find(
                            (m) => m.name.toLowerCase() === val.toLowerCase()
                          );
                          if (found) {
                            setSelectedMedToAdd(found.id);
                            const defaultHnaBesar =
                              found.hnaBesar > 0
                                ? found.hnaBesar
                                : found.hpp > 0
                                ? Math.round((found.hpp * Math.max(1, found.rasioKonversi || 1)) / 1.11)
                                : 0;
                            if (defaultHnaBesar > 0) setPriceToAdd(defaultHnaBesar);
                            if (found.satuanBesar) setUnitToAdd(found.satuanBesar);
                          } else {
                            setSelectedMedToAdd('');
                          }
                        }}
                        onFocus={() => setIsMedDropdownOpen(true)}
                        className="w-full pl-3 pr-8 py-2 border rounded-xl font-bold bg-white text-xs outline-none focus:ring-2 focus:ring-teal-500"
                      />
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-3 pointer-events-none" />
                    </div>

                    {isMedDropdownOpen && (
                      <div className="absolute z-30 top-full left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                        {medicines
                          .filter((m) => {
                            if (!medSearchQuery.trim()) return true;
                            const q = medSearchQuery.toLowerCase();
                            return (
                              m.name.toLowerCase().includes(q) ||
                              (m.kekuatan || '').toLowerCase().includes(q)
                            );
                          })
                          .map((m) => (
                            <div
                              key={m.id}
                              onClick={() => {
                                setSelectedMedToAdd(m.id);
                                setMedSearchQuery(`${m.name} ${m.kekuatan ? `(${m.kekuatan})` : ''}`);
                                const defaultHnaBesar =
                                  m.hnaBesar > 0
                                    ? m.hnaBesar
                                    : m.hpp > 0
                                    ? Math.round((m.hpp * Math.max(1, m.rasioKonversi || 1)) / 1.11)
                                    : 0;
                                if (defaultHnaBesar > 0) setPriceToAdd(defaultHnaBesar);
                                if (m.satuanBesar) setUnitToAdd(m.satuanBesar);
                                setIsMedDropdownOpen(false);
                              }}
                              className="p-2.5 hover:bg-slate-50 cursor-pointer text-xs font-semibold text-slate-800 border-b border-slate-100 last:border-0 flex items-center justify-between"
                            >
                              <span>{m.name} {m.kekuatan ? `(${m.kekuatan})` : ''}</span>
                              <span className="text-[10px] text-slate-400 font-mono">Stk: {m.stock} {m.unit}</span>
                            </div>
                          ))}
                        {medicines.filter((m) => {
                          const q = medSearchQuery.toLowerCase();
                          return (
                            m.name.toLowerCase().includes(q) ||
                            (m.kekuatan || '').toLowerCase().includes(q)
                          );
                        }).length === 0 && (
                          <div className="p-3 text-slate-400 text-xs italic">
                            Tidak ditemukan obat "{medSearchQuery}"
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Qty */}
                  <div className="sm:col-span-1">
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">Qty</label>
                    <input
                      type="number"
                      min={1}
                      value={qtyToAdd}
                      onChange={(e) => setQtyToAdd(parseInt(e.target.value) || 1)}
                      className="w-full p-2 border rounded-xl font-bold bg-white font-mono text-center text-xs"
                    />
                  </div>

                  {/* Satuan Tersendiri */}
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">Satuan</label>
                    {(() => {
                      const selMed = medicines.find((m) => m.id === selectedMedToAdd);
                      const unitOpts = selMed ? getMedicineUnitOptions(selMed, { order: 'largest-first' }) : [];
                      if (unitOpts.length > 1) {
                        return (
                          <select
                            value={unitToAdd}
                            onChange={(e) => {
                              const nextUnit = e.target.value;
                              setUnitToAdd(nextUnit);
                              const nextHna = resolveMedicineUnitHna(selMed, nextUnit);
                              if (nextHna > 0) setPriceToAdd(nextHna);
                            }}
                            className="w-full p-2 border rounded-xl font-bold bg-white text-xs cursor-pointer"
                          >
                            {unitOpts.map((opt) => (
                              <option key={opt.unit} value={opt.unit}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        );
                      }
                      return (
                        <input
                          type="text"
                          placeholder="Box / Strip"
                          value={unitToAdd}
                          onChange={(e) => setUnitToAdd(e.target.value)}
                          className="w-full p-2 border rounded-xl font-bold bg-white text-xs"
                        />
                      );
                    })()}
                  </div>

                  {/* Harga Beli */}
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">Harga @ (Rp)</label>
                    <input
                      type="number"
                      min={0}
                      value={priceToAdd}
                      onChange={(e) => setPriceToAdd(parseInt(e.target.value) || 0)}
                      className="w-full p-2 border rounded-xl font-bold bg-white font-mono text-right text-xs"
                    />
                  </div>

                  {/* Diskon Item (%) */}
                  <div className="sm:col-span-1">
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">Disc (%)</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={discToAdd}
                      onChange={(e) => setDiscToAdd(parseFloat(e.target.value) || 0)}
                      className="w-full p-2 border rounded-xl font-bold bg-white font-mono text-center text-xs"
                    />
                  </div>

                  {/* No. Batch */}
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">No. Batch</label>
                    <input
                      type="text"
                      placeholder="Batch"
                      value={batchToAdd}
                      onChange={(e) => setBatchToAdd(e.target.value)}
                      className="w-full p-2 border rounded-xl font-bold bg-white font-mono text-xs"
                    />
                  </div>

                  {/* ED Terpisah */}
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">ED (Expired)</label>
                    <input
                      type="date"
                      value={expToAdd}
                      onChange={(e) => setExpToAdd(e.target.value)}
                      className="w-full p-2 border rounded-xl font-bold bg-white font-mono text-xs"
                    />
                  </div>

                  {/* Tombol Tambah */}
                  <div className="sm:col-span-2">
                    <button
                      type="button"
                      onClick={handleAddItem}
                      className="w-full py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl font-bold shadow-xs transition text-xs flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Tambah</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Items List with Diskon Item & Rak/Lokasi Column */}
              <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                {items.length > 0 && (
                  <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                    <span className="inline-flex items-center gap-1.5 text-slate-500 font-semibold">
                      <GripVertical className="w-3.5 h-3.5 text-slate-400" />
                      <span>Tahan kursor pada baris obat lalu geser ke atas/bawah untuk mengubah urutan</span>
                    </span>
                    {invoicePriceIncreaseCount > 0 && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 border border-rose-300 text-rose-800 font-extrabold">
                        <TrendingUp className="w-3 h-3 text-rose-600" />
                        <span>{invoicePriceIncreaseCount} obat mengalami kenaikan harga</span>
                      </span>
                    )}
                  </div>
                )}
                <div className="w-full overflow-x-auto lg:overflow-x-visible custom-scrollbar">
                  <table className="w-full text-left text-[11px] border-collapse">
                    <thead className="bg-slate-100 text-slate-700 font-bold uppercase text-[10px]">
                      <tr>
                        <th className="px-2 py-2.5 text-center w-10">No</th>
                        <th className="px-2 py-2.5 min-w-[150px]">Obat / Sediaan</th>
                        <th className="px-2 py-2.5 text-center whitespace-nowrap">Qty</th>
                        <th className="px-2 py-2.5 text-center whitespace-nowrap">Batch &amp; ED</th>
                        <th className="px-2 py-2.5 text-right whitespace-nowrap">Harga Satuan</th>
                        <th className="px-2 py-2.5 text-center bg-teal-50 text-teal-800 whitespace-nowrap">Diskon (%)</th>
                        <th className="px-2 py-2.5 text-right bg-teal-50 text-teal-800 whitespace-nowrap">Nilai Diskon</th>
                        <th className="px-2 py-2.5 text-right whitespace-nowrap">Subtotal Netto</th>
                        <th className="px-2 py-2.5 w-28 bg-amber-50/80 text-amber-900 whitespace-nowrap">Rak / Lokasi</th>
                        <th className="px-2 py-2.5 text-center w-10">Aksi</th>
                      </tr>
                    </thead>
                    <tbody ref={invoiceTableBodyRef} className="divide-y divide-slate-100 font-medium">
                      {items.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="p-6 text-center text-slate-400">
                            Belum ada item obat di faktur ini. Tambahkan obat menggunakan form di atas.
                          </td>
                        </tr>
                      ) : (
                        items.map((it, idx) => {
                          const med = medicines.find((m) => m.id === it.medicineId);
                          const itemGross = it.qty * it.price;
                          const discVal = (itemGross * (it.disc || 0)) / 100;
                          const rackValue = it.rack !== undefined ? it.rack : (med?.rack || '');
                          const refPrice = getReceiveItemReferencePrice(it, med);
                          const currentPrice = Number(it.price) || 0;
                          const hasPriceIncrease = refPrice > 0 && currentPrice > refPrice;
                          const priceDiff = hasPriceIncrease ? currentPrice - refPrice : 0;
                          const priceDiffPct =
                            hasPriceIncrease && refPrice > 0
                              ? Math.round((priceDiff / refPrice) * 1000) / 10
                              : 0;
                          const isDragging = draggingInvoiceIdx === idx;

                          return (
                            <tr
                              key={idx}
                              data-invoice-row-idx={idx}
                              onPointerDown={(e) => handleInvoiceRowPointerDown(e, idx)}
                              title={
                                hasPriceIncrease
                                  ? `Harga naik +Rp ${priceDiff.toLocaleString('id-ID')} (+${priceDiffPct}%) dari Rp ${refPrice.toLocaleString('id-ID')} • Tahan & geser untuk ubah urutan`
                                  : 'Tahan kursor pada baris ini lalu geser ke atas/bawah untuk mengubah urutan'
                              }
                              className={`transition-colors ${
                                isDragging
                                  ? hasPriceIncrease
                                    ? 'bg-rose-200/95 ring-2 ring-inset ring-rose-500 shadow-md cursor-grabbing relative z-10'
                                    : 'bg-teal-50 ring-2 ring-inset ring-teal-500 shadow-md cursor-grabbing relative z-10'
                                  : hasPriceIncrease
                                  ? 'bg-rose-100/90 hover:bg-rose-100 cursor-grab'
                                  : 'hover:bg-slate-50 cursor-grab'
                              }`}
                            >
                              <td
                                className={`px-2 py-2 text-center font-bold touch-none select-none ${
                                  hasPriceIncrease
                                    ? 'text-rose-700 border-l-4 border-l-rose-500'
                                    : 'text-slate-400'
                                }`}
                              >
                                <div className="inline-flex items-center justify-center gap-0.5">
                                  <GripVertical
                                    className={`w-3.5 h-3.5 shrink-0 ${
                                      isDragging
                                        ? hasPriceIncrease
                                          ? 'text-rose-700'
                                          : 'text-teal-700'
                                        : hasPriceIncrease
                                        ? 'text-rose-500'
                                        : 'text-slate-300'
                                    }`}
                                  />
                                  <span>{idx + 1}</span>
                                </div>
                              </td>
                              <td className="px-2 py-2">
                                <div
                                  className={`font-bold leading-snug ${
                                    hasPriceIncrease ? 'text-rose-950' : 'text-slate-800'
                                  }`}
                                >
                                  {it.name}
                                </div>
                                {hasPriceIncrease && (
                                  <div className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.5 rounded bg-rose-200/80 text-rose-900 font-extrabold text-[9px] font-mono">
                                    <TrendingUp className="w-2.5 h-2.5 shrink-0 text-rose-700" />
                                    <span>
                                      Naik +Rp {priceDiff.toLocaleString('id-ID')} (+{priceDiffPct}%)
                                    </span>
                                  </div>
                                )}
                              </td>
                              <td
                                className={`px-2 py-2 text-center font-mono font-bold whitespace-nowrap ${
                                  hasPriceIncrease ? 'text-rose-950' : ''
                                }`}
                              >
                                {it.qty} {it.unit}
                              </td>
                              <td className="px-2 py-2 text-center font-mono text-[11px] whitespace-nowrap">
                                <div className={hasPriceIncrease ? 'text-rose-950 font-semibold' : ''}>
                                  {it.batchNo}
                                </div>
                                <div className={`text-[10px] ${hasPriceIncrease ? 'text-rose-700' : 'text-slate-400'}`}>
                                  ED: {it.expDate}
                                </div>
                              </td>
                              <td className="px-2 py-2 text-right font-mono whitespace-nowrap">
                                <div
                                  className={
                                    hasPriceIncrease
                                      ? 'font-black text-rose-900'
                                      : 'text-slate-700'
                                  }
                                >
                                  Rp {it.price.toLocaleString('id-ID')}
                                </div>
                                {hasPriceIncrease && (
                                  <div className="text-[9px] font-mono text-rose-700 text-right mt-0.5 leading-tight">
                                    Lama: Rp {refPrice.toLocaleString('id-ID')}
                                  </div>
                                )}
                              </td>
                              <td
                                className={`px-2 py-2 text-center font-mono font-bold whitespace-nowrap ${
                                  hasPriceIncrease
                                    ? 'text-rose-800 bg-rose-100/70'
                                    : 'text-teal-700 bg-teal-50/40'
                                }`}
                              >
                                {it.disc || 0}%
                              </td>
                              <td
                                className={`px-2 py-2 text-right font-mono whitespace-nowrap ${
                                  hasPriceIncrease
                                    ? 'text-rose-800 bg-rose-100/70'
                                    : 'text-rose-600 bg-teal-50/40'
                                }`}
                              >
                                {discVal > 0 ? `-Rp ${discVal.toLocaleString('id-ID')}` : 'Rp 0'}
                              </td>
                              <td
                                className={`px-2 py-2 text-right font-mono font-black whitespace-nowrap ${
                                  hasPriceIncrease ? 'text-rose-950' : 'text-slate-900'
                                }`}
                              >
                                Rp {it.subtotal.toLocaleString('id-ID')}
                              </td>
                              <td className={`px-1.5 py-2 ${hasPriceIncrease ? 'bg-rose-100/50' : 'bg-amber-50/25'}`}>
                                <input
                                  type="text"
                                  list="purchaseInvoiceRackList"
                                  placeholder="Rak / Lokasi"
                                  value={rackValue}
                                  onChange={(e) => handleUpdateInvoiceItemRack(idx, e.target.value)}
                                  className={`w-full min-w-0 px-1.5 py-1 border rounded-lg font-bold text-[11px] bg-white focus:ring-1 outline-none ${
                                    hasPriceIncrease
                                      ? 'border-rose-300 text-rose-950 focus:ring-rose-400'
                                      : 'border-amber-200 text-amber-900 focus:ring-amber-400'
                                  }`}
                                />
                              </td>
                              <td className="px-2 py-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveItem(idx)}
                                  className={`p-1 cursor-pointer ${
                                    hasPriceIncrease
                                      ? 'text-rose-600 hover:text-rose-800'
                                      : 'text-slate-400 hover:text-rose-600'
                                  }`}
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
              </div>

              {/* Summary Calculations with Diskon Total (Diskon Faktur) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                {/* Left Side: Diskon Total / Diskon Faktur Controls */}
                <div className="space-y-3">
                  <div className="flex items-center gap-1.5 font-bold text-slate-800">
                    <Tag className="w-4 h-4 text-teal-600" />
                    <span>Diskon Total (Diskon Faktur Global)</span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Diskon tambahan pada keseluruhan faktur (di luar diskon per item).
                  </p>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-1">
                      Diskon Total (Di Luar Diskon Item)
                    </label>
                    <div className="inline-flex w-full items-center border border-slate-300 rounded-xl overflow-hidden bg-white focus-within:ring-2 focus-within:ring-teal-500">
                      <select
                        value={form.diskonTotalType}
                        onChange={(e) => {
                          const nextType = e.target.value as 'percent' | 'nominal';
                          setForm((prev) => ({
                            ...prev,
                            diskonTotalType: nextType,
                            diskonTotalPersen: 0,
                            diskonTotalNominal: 0
                          }));
                        }}
                        className="px-2.5 py-2 bg-slate-100 text-xs font-black text-slate-700 border-r border-slate-300 focus:outline-none cursor-pointer shrink-0"
                        title="Pilih satuan diskon total (% atau Rp)"
                      >
                        <option value="percent">%</option>
                        <option value="nominal">Rp</option>
                      </select>
                      {form.diskonTotalType === 'percent' ? (
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={0.1}
                          value={form.diskonTotalPersen || ''}
                          placeholder="0"
                          onChange={(e) => handleDiskonTotalPersenChange(parseFloat(e.target.value) || 0)}
                          className="w-full p-2 font-mono font-bold bg-white text-right text-xs text-slate-900 focus:outline-none"
                        />
                      ) : (
                        <input
                          type="text"
                          inputMode="numeric"
                          value={
                            form.diskonTotalNominal > 0
                              ? Math.round(form.diskonTotalNominal).toLocaleString('id-ID')
                              : ''
                          }
                          placeholder="0"
                          onChange={(e) => {
                            const rawVal = parseInt(e.target.value.replace(/\D/g, ''), 10) || 0;
                            handleDiskonTotalNominalChange(rawVal);
                          }}
                          className="w-full p-2 font-mono font-bold bg-white text-right text-xs text-slate-900 focus:outline-none"
                        />
                      )}
                    </div>
                  </div>

                  <div className="pt-2">
                    <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-700 select-none">
                      <input
                        type="checkbox"
                        checked={form.usePpn}
                        onChange={(e) => setForm({ ...form, usePpn: e.target.checked })}
                        className="w-4 h-4 rounded text-teal-600 focus:ring-teal-500"
                      />
                      <span>Hitung PPN 11% Faktur (Faktur Pajak PBF)</span>
                    </label>
                  </div>
                </div>

                {/* Right Side: Total Calculation Breakdown */}
                <div className="space-y-1.5 font-mono text-xs bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
                  <div className="flex justify-between text-slate-600">
                    <span>Total Bruto (Gross):</span>
                    <span>Rp {grossTotal.toLocaleString('id-ID')}</span>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-rose-600 font-semibold">
                    <div className="flex flex-col min-w-0 font-sans">
                      <span>Total Diskon Item:</span>
                      {manualItemDiscountMode && manualItemDiscountType === 'percent' && grossTotal > 0 && (
                        <span className="text-[10px] font-bold text-rose-600 font-mono">
                          (- Rp {effectiveItemDiscount.toLocaleString('id-ID')})
                        </span>
                      )}
                      {manualItemDiscountMode && totalItemDiscount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setManualItemDiscountMode(false);
                            setManualItemDiscountType('nominal');
                            setManualItemDiscountValue(0);
                          }}
                          className="text-[9px] text-indigo-600 hover:underline text-left font-bold cursor-pointer"
                        >
                          Reset ke diskon item
                        </button>
                      )}
                    </div>
                    <div className="inline-flex items-center border border-slate-300 rounded-lg overflow-hidden bg-white shrink-0 font-sans">
                      <select
                        value={manualItemDiscountType}
                        onChange={(e) => {
                          const nextType = e.target.value as 'nominal' | 'percent';
                          setManualItemDiscountType(nextType);
                          setManualItemDiscountMode(true);
                          setManualItemDiscountValue(0);
                        }}
                        className="px-1.5 py-1 bg-slate-100 text-[10px] font-black text-slate-700 border-r border-slate-300 focus:outline-none cursor-pointer"
                        title="Pilih jenis diskon item (Rp atau %)"
                      >
                        <option value="nominal">Rp</option>
                        <option value="percent">%</option>
                      </select>
                      {manualItemDiscountType === 'nominal' ? (
                        <input
                          type="text"
                          inputMode="numeric"
                          value={
                            (manualItemDiscountMode ? manualItemDiscountValue : totalItemDiscount) > 0
                              ? Math.round(manualItemDiscountMode ? manualItemDiscountValue : totalItemDiscount).toLocaleString('id-ID')
                              : ''
                          }
                          placeholder="0"
                          onChange={(e) => {
                            const rawVal = parseInt(e.target.value.replace(/\D/g, ''), 10) || 0;
                            setManualItemDiscountMode(true);
                            setManualItemDiscountValue(Math.max(0, Math.min(grossTotal, rawVal)));
                          }}
                          className="w-24 px-2 py-1 text-right font-mono font-bold text-xs text-rose-600 focus:outline-none"
                        />
                      ) : (
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step="0.1"
                          value={manualItemDiscountMode ? (manualItemDiscountValue || '') : ''}
                          placeholder="0"
                          onChange={(e) => {
                            const rawVal = parseFloat(e.target.value);
                            setManualItemDiscountMode(true);
                            setManualItemDiscountValue(Number.isFinite(rawVal) ? Math.max(0, Math.min(100, rawVal)) : 0);
                          }}
                          className="w-20 px-2 py-1 text-right font-mono font-bold text-xs text-rose-600 focus:outline-none"
                        />
                      )}
                    </div>
                  </div>

                  {diskonTotalFaktur > 0 && (
                    <div className="flex justify-between text-rose-600 font-semibold">
                      <span>
                        Diskon Total Faktur (
                        {form.diskonTotalType === 'nominal' ? 'Rp' : `${form.diskonTotalPersen}%`}):
                      </span>
                      <span>- Rp {diskonTotalFaktur.toLocaleString('id-ID')}</span>
                    </div>
                  )}

                  <div className="flex justify-between text-slate-700 font-bold border-t pt-1">
                    <span>DPP (Dasar Pengenaan Pajak):</span>
                    <span>Rp {dpp.toLocaleString('id-ID')}</span>
                  </div>

                  <div className="flex justify-between text-slate-600">
                    <span>PPN 11%:</span>
                    <span>{form.usePpn ? `Rp ${ppn.toLocaleString('id-ID')}` : 'Rp 0 (Non-PPN)'}</span>
                  </div>

                  <div className="flex justify-between text-sm font-black border-t-2 border-slate-800 pt-2 text-slate-900">
                    <span>TOTAL TAGIHAN FAKTUR:</span>
                    <span className="text-teal-700">Rp {totalTagihan.toLocaleString('id-ID')}</span>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="pt-3 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 rounded-xl font-bold text-slate-700 transition cursor-pointer"
                >
                  Batal
                </button>
                {!editingInvoiceIsProcessed && (
                  <button
                    type="button"
                    onClick={() => submitInvoiceWithMode('DRAFT')}
                    title="Simpan sementara sebagai draft (stok belum bertambah dan faktur masih bisa diedit)"
                    className="px-5 py-2.5 bg-sky-600 hover:bg-sky-700 text-white rounded-xl font-black shadow-md uppercase tracking-wider transition active:scale-95 flex items-center gap-2 cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    <span>Simpan</span>
                  </button>
                )}
                <button
                  type="submit"
                  title={
                    editingInvoiceIsProcessed
                      ? 'Simpan koreksi APJ/Owner dan sesuaikan stok, mutasi Kartu Stok, HPP & tagihan secara otomatis'
                      : 'Proses faktur (stok otomatis bertambah dan faktur tidak dapat lagi diedit oleh non-APJ)'
                  }
                  className={`px-6 py-2.5 text-white rounded-xl font-black shadow-md uppercase tracking-wider transition active:scale-95 flex items-center gap-2 cursor-pointer ${
                    editingInvoiceIsProcessed
                      ? 'bg-indigo-600 hover:bg-indigo-700'
                      : 'bg-teal-600 hover:bg-teal-700'
                  }`}
                >
                  {editingInvoiceIsProcessed ? (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      <span>Simpan Koreksi APJ</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle className="w-4 h-4" />
                      <span>Proses</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: TERIMA BARANG (GOODS RECEIVING)                              */}
      {/* =================================================================== */}
      {isReceiveModalOpen && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-start sm:items-center justify-center z-50 p-2 sm:p-3 overflow-y-auto">
          <div className="bg-white rounded-3xl w-fit min-w-[min(97vw,1200px)] max-w-[97vw] shadow-2xl overflow-hidden border border-slate-200 my-auto">
            <div className="px-5 py-3.5 bg-emerald-900 text-white flex justify-between items-center sticky top-0 z-10">
              <div className="flex items-center gap-2.5">
                <PackageCheck className="w-5 h-5 text-emerald-300" />
                <div>
                  <h3 className="font-extrabold text-sm uppercase tracking-wide">
                    Form Penerimaan Barang (Terima Barang ke Stok)
                  </h3>
                  <p className="text-[11px] text-emerald-200">
                    Verifikasi qty fisik, nomor batch, dan tanggal kedaluwarsa sebelum menambahkan stok gudang.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsReceiveModalOpen(false)}
                className="text-emerald-200 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              ref={receiveFormScrollRef}
              onSubmit={handleConfirmReceiveGoods}
              className="p-4 sm:p-5 space-y-4 text-xs max-h-[86vh] overflow-y-auto custom-scrollbar"
            >
              {receiveError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{receiveError}</span>
                </div>
              )}

              {/* Source PO or Draft Indicator */}
              {receivingDraftInvoiceId ? (
                <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sky-900 font-bold">
                    <FileText className="w-4 h-4 text-sky-600 shrink-0" />
                    <span>
                      Menerima barang dari <strong>Draft Faktur PBF ({receiveForm.invoiceNo})</strong>. Setelah dikonfirmasi, stok gudang otomatis bertambah dan status faktur menjadi Diproses.
                    </span>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200">
                  <label className="block font-black text-emerald-950 text-[11px] uppercase tracking-wide mb-1.5">
                    Ambil Data dari Pesanan Pembelian / PO (Opsional)
                  </label>
                  <select
                    value={receivingSourcePoId}
                    onChange={(e) => handleSelectSourcePoInModal(e.target.value)}
                    className="w-full p-2.5 border border-emerald-300 rounded-xl bg-white font-bold text-xs text-slate-800 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  >
                    <option value="">-- Penerimaan Langsung (Tanpa Referensi PO) --</option>
                    {pendingPurchaseOrders.map((po) => (
                      <option key={po.id} value={po.id}>
                        {po.poNumber} — {po.supplierName} ({po.items.length} Item • Status: {po.status})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Receiving Header Fields */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                {/* Supplier / PBF */}
                <div className="relative" ref={receiveSupplierRef}>
                  <label className="block font-bold text-slate-700 mb-1">Nama Supplier / PBF *</label>
                  <div className="relative">
                    <input
                      type="text"
                      required
                      placeholder="Ketik cari supplier / PBF..."
                      value={receiveForm.pbfName}
                      onChange={(e) => {
                        setReceiveForm((prev) => ({ ...prev, pbfName: e.target.value }));
                        setReceiveSupplierSearch(e.target.value);
                        setIsReceiveSupplierOpen(true);
                      }}
                      onFocus={() => {
                        setReceiveSupplierSearch(receiveForm.pbfName);
                        setIsReceiveSupplierOpen(true);
                      }}
                      className="w-full p-2.5 pr-8 border rounded-xl font-bold bg-white text-xs focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    />
                    <ChevronDown
                      onClick={() => setIsReceiveSupplierOpen((prev) => !prev)}
                      className="w-4 h-4 text-slate-400 absolute right-2.5 top-3 cursor-pointer"
                    />
                  </div>
                  {isReceiveSupplierOpen && (
                    <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-30 max-h-52 overflow-y-auto divide-y divide-slate-100 custom-scrollbar">
                      {filteredReceiveSuppliers.length === 0 ? (
                        <div className="p-3 text-center text-slate-400 text-xs">
                          Supplier tidak ditemukan. Tetap dapat menggunakan nama yang diketik.
                        </div>
                      ) : (
                        filteredReceiveSuppliers.map((s) => (
                          <div
                            key={s.id}
                            onClick={() => {
                              const supplierTerm = (s.paymentTerm || '').trim();
                              setReceiveForm((prev) => {
                                const nextTerm = supplierTerm || prev.term;
                                const baseDueDate = prev.invoiceDate || prev.date;
                                return {
                                  ...prev,
                                  pbfName: s.name,
                                  salesman: s.picName || prev.salesman,
                                  term: nextTerm,
                                  dueDate: supplierTerm ? calculateDueDate(baseDueDate, nextTerm) : prev.dueDate
                                };
                              });
                              setReceiveSupplierSearch(s.name);
                              setIsReceiveSupplierOpen(false);
                            }}
                            className="p-2.5 hover:bg-emerald-50 cursor-pointer transition"
                          >
                            <div className="font-bold text-slate-800 flex items-center justify-between gap-1.5">
                              <span className="truncate">{s.name}</span>
                              {s.paymentTerm && (
                                <span className="text-[9px] font-bold px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded shrink-0">
                                  {s.paymentTerm}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate">{s.address}</div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* No. Transaksi (Otomatis) & No. Faktur PBF (Manual) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      No. Transaksi <span className="text-teal-700 text-[10px] font-mono">(Otomatis Sistem)</span>
                    </label>
                    <div className="w-full p-2.5 bg-slate-100 border border-slate-300 rounded-xl font-mono font-extrabold text-teal-900 flex items-center justify-between">
                      <span className="truncate">{receiveForm.transactionNo || `TRM-${Date.now().toString().slice(-6)}`}</span>
                      <span className="text-[9px] bg-teal-200 text-teal-900 px-1.5 py-0.5 rounded font-bold shrink-0">Auto</span>
                    </div>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      No. Faktur / Surat Jalan PBF *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Cth: FK-PBF-2026-001 (Diisi manual)"
                      value={receiveForm.invoiceNo}
                      onChange={(e) => setReceiveForm((prev) => ({ ...prev, invoiceNo: e.target.value }))}
                      className="w-full p-2.5 border rounded-xl font-mono font-bold bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Tanggal Faktur */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal Faktur *</label>
                  <input
                    type="date"
                    required
                    value={receiveForm.invoiceDate}
                    onChange={(e) => {
                      const newInvoiceDate = e.target.value;
                      setReceiveForm((prev) => ({
                        ...prev,
                        invoiceDate: newInvoiceDate,
                        dueDate: calculateDueDate(newInvoiceDate || prev.date, prev.term)
                      }));
                    }}
                    className="w-full p-2.5 border rounded-xl font-bold bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>

                {/* Tanggal Terima */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal Penerimaan *</label>
                  <input
                    type="date"
                    required
                    value={receiveForm.date}
                    onChange={(e) => {
                      const newDate = e.target.value;
                      setReceiveForm((prev) => ({
                        ...prev,
                        date: newDate,
                        dueDate: prev.invoiceDate
                          ? prev.dueDate
                          : calculateDueDate(newDate, prev.term)
                      }));
                    }}
                    className="w-full p-2.5 border rounded-xl font-bold bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>

                {/* Termin Pembayaran */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Termin Pembayaran *</label>
                  <select
                    value={receiveForm.term}
                    onChange={(e) => {
                      const newTerm = e.target.value as PurchaseInvoice['term'];
                      setReceiveForm((prev) => ({
                        ...prev,
                        term: newTerm,
                        dueDate: calculateDueDate(prev.invoiceDate || prev.date, newTerm)
                      }));
                    }}
                    className="w-full p-2.5 border rounded-xl font-bold bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  >
                    {receiveTermOptions.map((opt) => (
                      <option key={opt.label} value={opt.label}>
                        {opt.displayLabel}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Jatuh Tempo */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal Jatuh Tempo *</label>
                  <input
                    type="date"
                    required
                    value={receiveForm.dueDate}
                    onChange={(e) => setReceiveForm((prev) => ({ ...prev, dueDate: e.target.value }))}
                    className="w-full p-2.5 border rounded-xl font-bold bg-amber-50 text-amber-900 border-amber-200 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>

                {/* Salesman / Pengirim */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Salesman / Pengirim PBF</label>
                  <input
                    type="text"
                    placeholder="Nama Sales / Kurir PBF"
                    value={receiveForm.salesman}
                    onChange={(e) => setReceiveForm((prev) => ({ ...prev, salesman: e.target.value }))}
                    className="w-full p-2.5 border rounded-xl bg-white font-medium focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>

                {/* Petugas Penerima (Multi-Select Dropdown dari Sistem) */}
                <div className="relative" ref={receiveStaffDropdownRef}>
                  <label className="block font-bold text-slate-700 mb-1 flex items-center justify-between">
                    <span>Petugas Penerima Barang *</span>
                    <span className="text-[10px] text-emerald-700 font-normal">Bisa pilih &gt; 1 petugas</span>
                  </label>
                  <div
                    onClick={() => setIsReceiveStaffOpen((prev) => !prev)}
                    className="w-full min-h-[40px] p-1.5 pr-8 border rounded-xl bg-white cursor-pointer flex flex-wrap items-center gap-1 focus-within:ring-2 focus-within:ring-emerald-500 relative"
                  >
                    {selectedReceiveStaff.length === 0 ? (
                      <span className="text-slate-400 text-xs px-1.5 py-0.5">
                        Pilih petugas penerima dari sistem...
                      </span>
                    ) : (
                      selectedReceiveStaff.map((staffName) => (
                        <span
                          key={staffName}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold"
                        >
                          <span className="truncate max-w-[140px]">{staffName}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleReceiveStaffMember(staffName);
                            }}
                            className="text-emerald-600 hover:text-rose-600 cursor-pointer"
                            aria-label={`Hapus ${staffName}`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))
                    )}
                    <ChevronDown className="w-4 h-4 text-slate-400 absolute right-2.5 top-3 pointer-events-none" />
                  </div>

                  {isReceiveStaffOpen && (
                    <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-40 overflow-hidden">
                      <div className="p-2 border-b border-slate-100 bg-slate-50">
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                          <input
                            type="text"
                            value={receiveStaffSearch}
                            onChange={(e) => setReceiveStaffSearch(e.target.value)}
                            placeholder="Cari nama petugas..."
                            className="w-full pl-8 pr-3 py-1.5 border border-slate-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                          />
                        </div>
                      </div>
                      <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 custom-scrollbar">
                        {filteredStaffOptions.length === 0 ? (
                          <div className="p-3 text-center text-slate-400 text-xs">
                            Tidak ditemukan petugas yang cocok.
                          </div>
                        ) : (
                          filteredStaffOptions.map((st) => {
                            const isChecked = selectedReceiveStaff.some(
                              (n) => n.toLowerCase() === st.name.toLowerCase()
                            );
                            return (
                              <label
                                key={`${st.id}-${st.name}`}
                                className={`flex items-center justify-between gap-2 px-3 py-2 cursor-pointer transition ${
                                  isChecked ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleReceiveStaffMember(st.name)}
                                    className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 shrink-0"
                                  />
                                  <div className="min-w-0">
                                    <div className="font-bold text-slate-800 truncate">{st.name}</div>
                                    <div className="text-[10px] text-slate-500 truncate">{st.role}</div>
                                  </div>
                                </div>
                                {isChecked && <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                              </label>
                            );
                          })
                        )}
                      </div>
                      <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-500">
                        <span className="inline-flex items-center gap-1 font-semibold">
                          <Users className="w-3 h-3" />
                          {selectedReceiveStaff.length} petugas dipilih
                        </span>
                        <button
                          type="button"
                          onClick={() => setIsReceiveStaffOpen(false)}
                          className="font-bold text-emerald-700 hover:underline cursor-pointer"
                        >
                          Selesai
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Catatan Penerimaan */}
                <div className="md:col-span-4">
                  <label className="block font-bold text-slate-700 mb-1">Catatan Penerimaan (Opsional)</label>
                  <input
                    type="text"
                    value={receiveForm.notes}
                    onChange={(e) => setReceiveForm((prev) => ({ ...prev, notes: e.target.value }))}
                    placeholder="Cth: Kondisi kemasan baik, segel utuh, suhu cold chain sesuai..."
                    className="w-full p-2.5 border rounded-xl bg-white font-medium focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Quick Add Item Bar inside Receive Modal */}
              <div className="p-4 bg-teal-50/50 border border-teal-200 rounded-2xl space-y-3">
                <span className="font-black text-teal-900 text-[11px] uppercase tracking-wider flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-teal-600" />
                  Tambah Item Obat Diterima
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                  <div className="sm:col-span-4">
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                      Cari & Pilih Obat
                    </label>
                    <div className="flex items-stretch gap-1.5">
                      <div
                        ref={receiveMedDropdownRef}
                        onMouseLeave={() => setIsReceiveMedDropdownOpen(false)}
                        className="relative flex-1"
                      >
                        <div className="relative">
                          <input
                            type="text"
                            placeholder="Ketik nama obat..."
                            value={receiveMedQuery}
                            onChange={(e) => {
                              const val = e.target.value;
                              setReceiveMedQuery(val);
                              setIsReceiveMedDropdownOpen(true);
                              const found = medicines.find(
                                (m) => m.name.toLowerCase() === val.toLowerCase()
                              );
                              if (found) {
                                setReceiveSelectedMedId(found.id);
                                const defaultHnaBesar =
                                  found.hnaBesar > 0
                                    ? found.hnaBesar
                                    : found.hpp > 0
                                    ? Math.round((found.hpp * Math.max(1, found.rasioKonversi || 1)) / 1.11)
                                    : 0;
                                if (defaultHnaBesar > 0) setReceiveAddPrice(defaultHnaBesar);
                                if (found.satuanBesar) setReceiveAddUnit(found.satuanBesar);
                              } else {
                                setReceiveSelectedMedId('');
                              }
                            }}
                            onFocus={() => setIsReceiveMedDropdownOpen(true)}
                            onClick={() => setIsReceiveMedDropdownOpen(true)}
                            className="w-full pl-3 pr-8 py-2 border rounded-xl font-bold bg-white text-xs outline-none focus:ring-2 focus:ring-emerald-500"
                          />
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-2.5 pointer-events-none" />
                        </div>
                        {isReceiveMedDropdownOpen && (
                          <div className="absolute z-30 top-full left-0 right-0 pt-1">
                            <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-h-52 overflow-y-auto custom-scrollbar">
                              {(() => {
                                const filteredMeds = medicines.filter((m) => {
                                  if (!receiveMedQuery.trim()) return true;
                                  const q = receiveMedQuery.toLowerCase();
                                  return (
                                    m.name.toLowerCase().includes(q) ||
                                    (m.kekuatan || '').toLowerCase().includes(q) ||
                                    (m.barcode || '').toLowerCase().includes(q)
                                  );
                                });
                                if (filteredMeds.length === 0) {
                                  return (
                                    <div className="p-3 text-center space-y-2">
                                      <p className="text-slate-400 text-xs italic">
                                        Obat &ldquo;{receiveMedQuery}&rdquo; belum ada di Master Data.
                                      </p>
                                      {onAddMedicine && (
                                        <button
                                          type="button"
                                          onClick={openNewMedicineModal}
                                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold cursor-pointer"
                                        >
                                          <Plus className="w-3.5 h-3.5" />
                                          <span>Tambah &ldquo;{receiveMedQuery}&rdquo; ke Master Obat</span>
                                        </button>
                                      )}
                                    </div>
                                  );
                                }
                                return filteredMeds.slice(0, 40).map((m) => (
                                  <div
                                    key={m.id}
                                    onClick={() => {
                                      setReceiveSelectedMedId(m.id);
                                      setReceiveMedQuery(
                                        `${m.name} ${m.kekuatan && m.kekuatan !== '-' ? `(${m.kekuatan})` : ''}`.trim()
                                      );
                                      const defaultHnaBesar =
                                        m.hnaBesar > 0
                                          ? m.hnaBesar
                                          : m.hpp > 0
                                          ? Math.round((m.hpp * Math.max(1, m.rasioKonversi || 1)) / 1.11)
                                          : 0;
                                      if (defaultHnaBesar > 0) setReceiveAddPrice(defaultHnaBesar);
                                      if (m.satuanBesar) setReceiveAddUnit(m.satuanBesar);
                                      setIsReceiveMedDropdownOpen(false);
                                    }}
                                    className="p-2.5 hover:bg-emerald-50 cursor-pointer text-xs font-semibold text-slate-800 border-b border-slate-100 last:border-0 flex items-center justify-between gap-2"
                                  >
                                    <span className="truncate">
                                      {m.name} {m.kekuatan && m.kekuatan !== '-' ? `(${m.kekuatan})` : ''}
                                    </span>
                                    <span className="text-[10px] text-slate-400 font-mono shrink-0">
                                      Stk: {m.stock} {m.unit}
                                    </span>
                                  </div>
                                ));
                              })()}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Tombol + Tambah Produk Baru ke Master Data Obat */}
                      {onAddMedicine && (
                        <button
                          type="button"
                          onClick={openNewMedicineModal}
                          title="Tambah Produk / Obat Baru ke Master Data Obat"
                          aria-label="Tambah Produk Baru ke Master Data Obat"
                          className="px-2.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-black shadow-xs transition active:scale-95 flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="sm:col-span-1">
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">Qty</label>
                    <input
                      type="number"
                      min={1}
                      value={receiveAddQty}
                      onChange={(e) => setReceiveAddQty(parseInt(e.target.value, 10) || 1)}
                      className="w-full p-2 border rounded-xl font-bold bg-white font-mono text-center text-xs"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">Satuan</label>
                    {(() => {
                      const selMed = medicines.find((m) => m.id === receiveSelectedMedId);
                      const unitOpts = selMed ? getMedicineUnitOptions(selMed, { order: 'largest-first' }) : [];
                      if (unitOpts.length > 1) {
                        return (
                          <select
                            value={receiveAddUnit}
                            onChange={(e) => {
                              const nextUnit = e.target.value;
                              setReceiveAddUnit(nextUnit);
                              const nextHna = resolveMedicineUnitHna(selMed, nextUnit);
                              if (nextHna > 0) setReceiveAddPrice(nextHna);
                            }}
                            className="w-full p-2 border rounded-xl font-bold bg-white text-xs cursor-pointer"
                          >
                            {unitOpts.map((opt) => (
                              <option key={opt.unit} value={opt.unit}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        );
                      }
                      return (
                        <input
                          type="text"
                          value={receiveAddUnit}
                          onChange={(e) => setReceiveAddUnit(e.target.value)}
                          placeholder="Box / Strip"
                          className="w-full p-2 border rounded-xl font-bold bg-white text-xs"
                        />
                      );
                    })()}
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">Harga @ (Rp)</label>
                    <input
                      type="number"
                      min={0}
                      value={receiveAddPrice}
                      onChange={(e) => setReceiveAddPrice(parseInt(e.target.value, 10) || 0)}
                      className="w-full p-2 border rounded-xl font-bold bg-white font-mono text-right text-xs"
                    />
                  </div>

                  <div className="sm:col-span-1">
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">Disc %</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={receiveAddDisc}
                      onChange={(e) => setReceiveAddDisc(parseFloat(e.target.value) || 0)}
                      className="w-full p-2 border rounded-xl font-bold bg-white font-mono text-center text-xs"
                    />
                  </div>

                  <div className="sm:col-span-2 flex gap-1.5">
                    <button
                      type="button"
                      onClick={handleAddReceiveItem}
                      className="w-full py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl font-bold shadow-xs transition text-xs flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Tambah</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Editable Received Items Checklist Table */}
              <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                {receiveItems.length > 0 && (
                  <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                    <span className="inline-flex items-center gap-1.5 text-slate-500 font-semibold">
                      <GripVertical className="w-3.5 h-3.5 text-slate-400" />
                      <span>Tahan kursor pada baris obat lalu geser ke atas/bawah untuk mengubah urutan</span>
                    </span>
                    {receivePriceIncreaseCount > 0 && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 border border-rose-300 text-rose-800 font-extrabold">
                        <TrendingUp className="w-3 h-3 text-rose-600" />
                        <span>{receivePriceIncreaseCount} obat mengalami kenaikan harga</span>
                      </span>
                    )}
                  </div>
                )}
                <div className="w-full overflow-x-auto lg:overflow-x-visible custom-scrollbar">
                  <table className="w-full text-left text-[11px] border-collapse">
                    <thead className="bg-slate-100 text-slate-700 font-bold uppercase text-[10px]">
                      <tr>
                        <th className="px-1.5 py-2.5 text-center w-10">No</th>
                        <th className="px-2 py-2.5 min-w-[140px]">Nama Obat / Sediaan</th>
                        <th className="px-1.5 py-2.5 text-center w-14 bg-indigo-50/70 text-indigo-800 whitespace-nowrap">QTY Order</th>
                        <th className="px-1.5 py-2.5 text-center w-16 bg-emerald-50/70 text-emerald-900 whitespace-nowrap">QTY Terima</th>
                        <th className="px-1.5 py-2.5 w-[74px] whitespace-nowrap">Satuan</th>
                        <th className="px-1.5 py-2.5 text-right w-[98px] whitespace-nowrap">Harga @ (Rp)</th>
                        <th className="px-1.5 py-2.5 text-center w-14 whitespace-nowrap">Disc %</th>
                        <th className="px-1.5 py-2.5 w-[92px] whitespace-nowrap">No. Batch</th>
                        <th className="px-1.5 py-2.5 w-[120px] whitespace-nowrap">Expired (ED)</th>
                        <th className="px-2 py-2.5 text-right w-[94px] whitespace-nowrap">Subtotal</th>
                        <th className="px-1.5 py-2.5 w-[100px] bg-amber-50/80 text-amber-900 whitespace-nowrap">Rak / Lokasi</th>
                        <th className="px-1.5 py-2.5 text-center w-9">Hapus</th>
                      </tr>
                    </thead>
                    <tbody ref={receiveTableBodyRef} className="divide-y divide-slate-100 font-medium">
                      {receiveItems.length === 0 ? (
                        <tr>
                          <td colSpan={12} className="p-6 text-center text-slate-400">
                            Belum ada daftar barang diterima. Pilih referensi PO di atas atau tambahkan item obat secara manual.
                          </td>
                        </tr>
                      ) : (
                        receiveItems.map((it, idx) => {
                          const med = medicines.find((m) => m.id === it.medicineId);
                          const unitMultiplier = med ? resolveMedicineUnitFactor(med, it.unit) : 1;
                          const baseQtyToAdd = (Number(it.qty) || 0) * unitMultiplier;
                          const unitLabelSmall = med?.satuanKecil || med?.unit || 'Unit';
                          const hasOrderedQty = (Number(it.orderedQty) || 0) > 0;
                          const isQtyDiff = hasOrderedQty && Number(it.qty) !== Number(it.orderedQty);
                          const rackValue = it.rack !== undefined ? it.rack : (med?.rack || '');
                          const refPrice = getReceiveItemReferencePrice(it, med);
                          const currentPrice = Number(it.price) || 0;
                          const hasPriceIncrease = refPrice > 0 && currentPrice > refPrice;
                          const priceDiff = hasPriceIncrease ? currentPrice - refPrice : 0;
                          const priceDiffPct =
                            hasPriceIncrease && refPrice > 0
                              ? Math.round((priceDiff / refPrice) * 1000) / 10
                              : 0;
                          const isDragging = draggingReceiveIdx === idx;

                          return (
                            <tr
                              key={idx}
                              data-receive-row-idx={idx}
                              onPointerDown={(e) => handleReceiveRowPointerDown(e, idx)}
                              title={
                                hasPriceIncrease
                                  ? `Harga naik +Rp ${priceDiff.toLocaleString('id-ID')} (+${priceDiffPct}%) dari Rp ${refPrice.toLocaleString('id-ID')} • Tahan & geser untuk ubah urutan`
                                  : 'Tahan kursor pada baris ini lalu geser ke atas/bawah untuk mengubah urutan'
                              }
                              className={`transition-colors ${
                                isDragging
                                  ? hasPriceIncrease
                                    ? 'bg-rose-200/95 ring-2 ring-inset ring-rose-500 shadow-md cursor-grabbing relative z-10'
                                    : 'bg-emerald-50 ring-2 ring-inset ring-emerald-500 shadow-md cursor-grabbing relative z-10'
                                  : hasPriceIncrease
                                  ? 'bg-rose-100/90 hover:bg-rose-100 cursor-grab'
                                  : 'hover:bg-slate-50/70 cursor-grab'
                              }`}
                            >
                              <td
                                className={`px-1.5 py-2 text-center font-bold touch-none select-none ${
                                  hasPriceIncrease
                                    ? 'text-rose-700 border-l-4 border-l-rose-500'
                                    : 'text-slate-400'
                                }`}
                              >
                                <div className="inline-flex items-center justify-center gap-0.5">
                                  <GripVertical
                                    className={`w-3.5 h-3.5 shrink-0 ${
                                      isDragging
                                        ? hasPriceIncrease
                                          ? 'text-rose-700'
                                          : 'text-emerald-700'
                                        : hasPriceIncrease
                                        ? 'text-rose-500'
                                        : 'text-slate-300'
                                    }`}
                                  />
                                  <span>{idx + 1}</span>
                                </div>
                              </td>
                              <td className="px-2 py-2">
                                <div
                                  className={`font-bold leading-snug ${
                                    hasPriceIncrease ? 'text-rose-950' : 'text-slate-800'
                                  }`}
                                >
                                  {it.name}
                                </div>
                                {med && (
                                  <div
                                    className={`text-[10px] font-mono ${
                                      hasPriceIncrease ? 'text-rose-700' : 'text-emerald-700'
                                    }`}
                                  >
                                    +{baseQtyToAdd.toLocaleString('id-ID')} {unitLabelSmall}
                                  </div>
                                )}
                                {hasPriceIncrease && (
                                  <div className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.5 rounded bg-rose-200/80 text-rose-900 font-extrabold text-[9px] font-mono">
                                    <TrendingUp className="w-2.5 h-2.5 shrink-0 text-rose-700" />
                                    <span>
                                      Naik +Rp {priceDiff.toLocaleString('id-ID')} (+{priceDiffPct}%)
                                    </span>
                                  </div>
                                )}
                              </td>
                              <td
                                className={`px-1.5 py-2 text-center ${
                                  hasPriceIncrease ? 'bg-rose-100/60' : 'bg-indigo-50/30'
                                }`}
                              >
                                <span
                                  className={`inline-block px-1.5 py-1 rounded-lg border font-mono font-extrabold text-[11px] ${
                                    hasPriceIncrease
                                      ? 'bg-rose-50 border-rose-300 text-rose-900'
                                      : 'bg-indigo-50 border-indigo-200 text-indigo-800'
                                  }`}
                                >
                                  {hasOrderedQty ? it.orderedQty : '-'}
                                </span>
                              </td>
                              <td
                                className={`px-1.5 py-2 ${
                                  hasPriceIncrease ? 'bg-rose-100/60' : 'bg-emerald-50/25'
                                }`}
                              >
                                <input
                                  type="number"
                                  min={1}
                                  value={it.qty}
                                  onChange={(e) =>
                                    handleUpdateReceiveItem(idx, 'qty', Math.max(1, parseInt(e.target.value, 10) || 0))
                                  }
                                  className={`w-full min-w-0 px-1.5 py-1 border rounded-lg font-mono font-bold text-center text-[11px] bg-white ${
                                    hasPriceIncrease
                                      ? 'border-rose-300 text-rose-950'
                                      : isQtyDiff
                                      ? 'border-amber-400 text-amber-900 bg-amber-50'
                                      : 'border-emerald-300 text-emerald-900'
                                  }`}
                                />
                              </td>
                              <td className="px-1.5 py-2">
                                {(() => {
                                  const unitOpts = med ? getMedicineUnitOptions(med, { order: 'largest-first' }) : [];
                                  const hasCurrentInOpts = unitOpts.some(
                                    (o) => o.unit.toLowerCase() === (it.unit || '').trim().toLowerCase()
                                  );
                                  if (unitOpts.length > 1 && (hasCurrentInOpts || !it.unit)) {
                                    return (
                                      <select
                                        value={it.unit}
                                        onChange={(e) => handleUpdateReceiveItem(idx, 'unit', e.target.value)}
                                        className={`w-full min-w-[74px] px-1.5 py-1 border rounded-lg font-bold text-[11px] bg-white cursor-pointer ${
                                          hasPriceIncrease ? 'border-rose-300 text-rose-950' : 'border-slate-300'
                                        }`}
                                      >
                                        {unitOpts.map((opt) => (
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
                                      value={it.unit}
                                      onChange={(e) => handleUpdateReceiveItem(idx, 'unit', e.target.value)}
                                      className={`w-full min-w-0 px-1.5 py-1 border rounded-lg font-bold text-[11px] bg-white ${
                                        hasPriceIncrease ? 'border-rose-300 text-rose-950' : 'border-slate-300'
                                      }`}
                                    />
                                  );
                                })()}
                              </td>
                              <td className="px-1.5 py-2">
                                <input
                                  type="number"
                                  min={0}
                                  value={it.price}
                                  onChange={(e) =>
                                    handleUpdateReceiveItem(idx, 'price', Math.max(0, parseInt(e.target.value, 10) || 0))
                                  }
                                  className={`w-full min-w-0 px-1.5 py-1 border rounded-lg font-mono font-bold text-right text-[11px] ${
                                    hasPriceIncrease
                                      ? 'border-rose-500 bg-rose-50 text-rose-900 ring-1 ring-rose-300 font-black'
                                      : 'border-slate-300 bg-white'
                                  }`}
                                />
                                {hasPriceIncrease && (
                                  <div className="text-[9px] font-mono text-rose-700 text-right mt-0.5 leading-tight">
                                    Lama: Rp {refPrice.toLocaleString('id-ID')}
                                  </div>
                                )}
                              </td>
                              <td className="px-1.5 py-2">
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  step={0.5}
                                  value={it.disc || 0}
                                  onChange={(e) =>
                                    handleUpdateReceiveItem(idx, 'disc', parseFloat(e.target.value) || 0)
                                  }
                                  className={`w-full min-w-0 px-1 py-1 border rounded-lg font-mono font-bold text-center text-[11px] bg-white ${
                                    hasPriceIncrease ? 'border-rose-300 text-rose-950' : 'border-slate-300'
                                  }`}
                                />
                              </td>
                              <td className="px-1.5 py-2">
                                <input
                                  type="text"
                                  placeholder="No. Batch"
                                  value={it.batchNo}
                                  onChange={(e) => handleUpdateReceiveItem(idx, 'batchNo', e.target.value)}
                                  className={`w-full min-w-0 px-1.5 py-1 border rounded-lg font-mono text-[11px] bg-white ${
                                    hasPriceIncrease ? 'border-rose-300 text-rose-950' : 'border-slate-300'
                                  }`}
                                />
                              </td>
                              <td className="px-1.5 py-2">
                                <input
                                  type="date"
                                  value={it.expDate || ''}
                                  onChange={(e) => handleUpdateReceiveItem(idx, 'expDate', e.target.value)}
                                  className={`w-full min-w-0 px-1 py-1 border rounded-lg font-mono text-[11px] bg-white ${
                                    hasPriceIncrease ? 'border-rose-300 text-rose-950' : 'border-slate-300'
                                  }`}
                                />
                              </td>
                              <td
                                className={`px-2 py-2 text-right font-mono font-black whitespace-nowrap ${
                                  hasPriceIncrease ? 'text-rose-900' : 'text-slate-900'
                                }`}
                              >
                                Rp {Math.round(it.subtotal).toLocaleString('id-ID')}
                              </td>
                              <td
                                className={`px-1.5 py-2 ${
                                  hasPriceIncrease ? 'bg-rose-100/60' : 'bg-amber-50/25'
                                }`}
                              >
                                <input
                                  type="text"
                                  list="purchaseInvoiceRackList"
                                  placeholder="Rak / Lokasi"
                                  value={rackValue}
                                  onChange={(e) => handleUpdateReceiveItem(idx, 'rack', e.target.value)}
                                  className={`w-full min-w-0 px-1.5 py-1 border rounded-lg font-bold text-[11px] bg-white focus:ring-1 outline-none ${
                                    hasPriceIncrease
                                      ? 'border-rose-300 text-rose-950 focus:ring-rose-400'
                                      : 'border-amber-200 text-amber-900 focus:ring-amber-400'
                                  }`}
                                />
                              </td>
                              <td className="px-1.5 py-2 text-center">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReceiveItems((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className={`p-1 cursor-pointer ${
                                    hasPriceIncrease
                                      ? 'text-rose-600 hover:text-rose-800'
                                      : 'text-slate-400 hover:text-rose-600'
                                  }`}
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
              </div>

              {/* Financial Summary inside Receive Modal */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <div className="space-y-3">
                  <div className="flex items-center gap-1.5 font-bold text-slate-800">
                    <Tag className="w-4 h-4 text-emerald-600" />
                    <span>Diskon Faktur & PPN</span>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-1">
                      Diskon Total (Di Luar Diskon Item)
                    </label>
                    <div className="inline-flex w-full items-center border border-slate-300 rounded-xl overflow-hidden bg-white focus-within:ring-2 focus-within:ring-emerald-500">
                      <select
                        value={receiveForm.diskonTotalType}
                        onChange={(e) => {
                          const nextType = e.target.value as 'percent' | 'nominal';
                          setReceiveForm((prev) => ({
                            ...prev,
                            diskonTotalType: nextType,
                            diskonTotalPersen: 0,
                            diskonTotalNominal: 0
                          }));
                        }}
                        className="px-2.5 py-2 bg-slate-100 text-xs font-black text-slate-700 border-r border-slate-300 focus:outline-none cursor-pointer shrink-0"
                        title="Pilih satuan diskon total (% atau Rp)"
                      >
                        <option value="percent">%</option>
                        <option value="nominal">Rp</option>
                      </select>
                      {receiveForm.diskonTotalType === 'percent' ? (
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={0.1}
                          value={receiveForm.diskonTotalPersen || ''}
                          placeholder="0"
                          onChange={(e) => {
                            const p = Math.max(0, Math.min(100, parseFloat(e.target.value) || 0));
                            setReceiveForm((prev) => ({
                              ...prev,
                              diskonTotalType: 'percent',
                              diskonTotalPersen: p,
                              diskonTotalNominal: 0
                            }));
                          }}
                          className="w-full p-2 font-mono font-bold bg-white text-right text-xs text-slate-900 focus:outline-none"
                        />
                      ) : (
                        <input
                          type="text"
                          inputMode="numeric"
                          value={
                            receiveForm.diskonTotalNominal > 0
                              ? Math.round(receiveForm.diskonTotalNominal).toLocaleString('id-ID')
                              : ''
                          }
                          placeholder="0"
                          onChange={(e) => {
                            const nom = Math.max(
                              0,
                              Math.min(
                                receiveSubAfterItemDisc,
                                parseInt(e.target.value.replace(/\D/g, ''), 10) || 0
                              )
                            );
                            setReceiveForm((prev) => ({
                              ...prev,
                              diskonTotalType: 'nominal',
                              diskonTotalNominal: nom,
                              diskonTotalPersen: 0
                            }));
                          }}
                          className="w-full p-2 font-mono font-bold bg-white text-right text-xs text-slate-900 focus:outline-none"
                        />
                      )}
                    </div>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-700 select-none pt-1">
                    <input
                      type="checkbox"
                      checked={receiveForm.usePpn}
                      onChange={(e) =>
                        setReceiveForm((prev) => ({ ...prev, usePpn: e.target.checked }))
                      }
                      className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>Hitung PPN 11% (Faktur Pajak PBF)</span>
                  </label>
                </div>

                <div className="space-y-1.5 font-mono text-xs bg-white p-4 rounded-xl border border-slate-200">
                  <div className="flex justify-between text-slate-600">
                    <span>Total Bruto:</span>
                    <span>Rp {Math.round(receiveGrossTotal).toLocaleString('id-ID')}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-rose-600 font-semibold">
                    <div className="flex flex-col min-w-0 font-sans">
                      <span>Total Diskon Item:</span>
                      {receiveManualItemDiscMode && receiveManualItemDiscType === 'percent' && receiveGrossTotal > 0 && (
                        <span className="text-[10px] font-bold text-rose-600 font-mono">
                          (- Rp {effectiveReceiveItemDiscount.toLocaleString('id-ID')})
                        </span>
                      )}
                      {receiveManualItemDiscMode && receiveItemDiscount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setReceiveManualItemDiscMode(false);
                            setReceiveManualItemDiscType('nominal');
                            setReceiveManualItemDiscValue(0);
                          }}
                          className="text-[9px] text-indigo-600 hover:underline text-left font-bold cursor-pointer"
                        >
                          Reset ke diskon item
                        </button>
                      )}
                    </div>
                    <div className="inline-flex items-center border border-slate-300 rounded-lg overflow-hidden bg-white shrink-0 font-sans">
                      <select
                        value={receiveManualItemDiscType}
                        onChange={(e) => {
                          const nextType = e.target.value as 'nominal' | 'percent';
                          setReceiveManualItemDiscType(nextType);
                          setReceiveManualItemDiscMode(true);
                          setReceiveManualItemDiscValue(0);
                        }}
                        className="px-1.5 py-1 bg-slate-100 text-[10px] font-black text-slate-700 border-r border-slate-300 focus:outline-none cursor-pointer"
                        title="Pilih jenis diskon item (Rp atau %)"
                      >
                        <option value="nominal">Rp</option>
                        <option value="percent">%</option>
                      </select>
                      {receiveManualItemDiscType === 'nominal' ? (
                        <input
                          type="text"
                          inputMode="numeric"
                          value={
                            (receiveManualItemDiscMode ? receiveManualItemDiscValue : receiveItemDiscount) > 0
                              ? Math.round(receiveManualItemDiscMode ? receiveManualItemDiscValue : receiveItemDiscount).toLocaleString('id-ID')
                              : ''
                          }
                          placeholder="0"
                          onChange={(e) => {
                            const rawVal = parseInt(e.target.value.replace(/\D/g, ''), 10) || 0;
                            setReceiveManualItemDiscMode(true);
                            setReceiveManualItemDiscValue(Math.max(0, Math.min(receiveGrossTotal, rawVal)));
                          }}
                          className="w-24 px-2 py-1 text-right font-mono font-bold text-xs text-rose-600 focus:outline-none"
                        />
                      ) : (
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step="0.1"
                          value={receiveManualItemDiscMode ? (receiveManualItemDiscValue || '') : ''}
                          placeholder="0"
                          onChange={(e) => {
                            const rawVal = parseFloat(e.target.value);
                            setReceiveManualItemDiscMode(true);
                            setReceiveManualItemDiscValue(Number.isFinite(rawVal) ? Math.max(0, Math.min(100, rawVal)) : 0);
                          }}
                          className="w-20 px-2 py-1 text-right font-mono font-bold text-xs text-rose-600 focus:outline-none"
                        />
                      )}
                    </div>
                  </div>
                  {receiveGlobalDisc > 0 && (
                    <div className="flex justify-between text-rose-600 font-semibold">
                      <span>
                        Diskon Total Faktur (
                        {receiveForm.diskonTotalType === 'nominal'
                          ? 'Rp'
                          : `${receiveForm.diskonTotalPersen}%`}
                        ):
                      </span>
                      <span>- Rp {Math.round(receiveGlobalDisc).toLocaleString('id-ID')}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-700 font-bold border-t pt-1">
                    <span>DPP (Netto):</span>
                    <span>Rp {Math.round(receiveDpp).toLocaleString('id-ID')}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>PPN 11%:</span>
                    <span>
                      {receiveForm.usePpn
                        ? `Rp ${Math.round(receivePpn).toLocaleString('id-ID')}`
                        : 'Rp 0 (Non-PPN)'}
                    </span>
                  </div>
                  <div className="flex justify-between text-sm font-black border-t-2 border-slate-800 pt-2 text-slate-900">
                    <span>TOTAL PENERIMAAN:</span>
                    <span className="text-emerald-700">
                      Rp {Math.round(receiveTotalTagihan).toLocaleString('id-ID')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Footer Buttons: Batal -> Simpan -> Konfirmasi dan Fakturkan */}
              <div className="pt-3 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsReceiveModalOpen(false)}
                  className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 rounded-xl font-bold text-slate-700 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => submitReceiveGoods('DRAFT')}
                  title="Simpan sementara sebagai draft penerimaan (stok belum berubah dan dapat dilanjutkan nanti)"
                  className="px-5 py-2.5 bg-sky-600 hover:bg-sky-700 text-white rounded-xl font-black shadow-md uppercase tracking-wider transition active:scale-95 flex items-center gap-2 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>Simpan</span>
                </button>
                <button
                  type="submit"
                  title="Konfirmasi penerimaan barang, simpan otomatis ke halaman Faktur Pembelian PBF, dan perbarui stok gudang"
                  className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-black shadow-md uppercase tracking-wider transition active:scale-95 flex items-center gap-2 cursor-pointer"
                >
                  <PackageCheck className="w-4 h-4" />
                  <span>Konfirmasi dan Fakturkan</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: TAMBAH OBAT BARU KE MASTER LIST (IDENTIK MASTER DATA OBAT)   */}
      {/* =================================================================== */}
      {onAddMedicine && (
        <MasterMedicineFormModal
          isOpen={isNewMedModalOpen}
          onClose={() => setIsNewMedModalOpen(false)}
          medicines={medicines}
          suppliers={suppliers}
          mitraList={mitraList}
          activeRole={activeRole}
          branchId={currentBranch?.id || 'cabang-pusat'}
          initialName={receiveMedQuery.trim()}
          initialSupplier={receiveForm.pbfName || ''}
          isDemoSandbox={isDemoSandbox}
          onAddMedicine={onAddMedicine}
          onSaved={handleMasterMedicineSaved}
        />
      )}

      <datalist id="purchaseInvoiceRackList">
        {rackLocationOptions.map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>

    </div>
  );
};
