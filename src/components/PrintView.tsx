import React, { useEffect, useState } from 'react';
import { Printer, X, CheckCircle, FileText } from 'lucide-react';
import { INITIAL_MEDICINES, INITIAL_STOCK_MUTATIONS, INITIAL_TRANSACTIONS, INITIAL_RME_RECORDS, INITIAL_PATIENTS, INITIAL_STAFF, INITIAL_PURCHASE_INVOICES } from '../data/initialData';
import {
  Medicine,
  PurchaseInvoice,
  StockMutation,
  StockOpnameRecord,
  ProductDisposalRecord,
  Transaction,
  RMERecord,
  Patient,
  PatientQueue,
  PrescriptionItem,
  ICD10Item,
  Staff,
  DutySchedule,
  StaffFeeItem,
  FeeConfig,
  ConsignmentSaleLedgerEntry,
  isConsignmentMedicine,
  isOwnerAdminRole
} from '../types';
import { resolveConsignmentSetorPerUnit } from '../utils/consignmentService';
import {
  buildUnifiedDisposalLossRecords,
  computeDisposalRecordTotalLoss,
  summarizeDisposalLosses
} from '../utils/disposalLossHelper';
import { buildUnifiedActiveOpnameRecords } from '../utils/opnameReportHelper';
import { isOpeningDebtInvoice, isOpeningReceivableTransaction } from '../utils/supabaseClient';
import {
  getSavedPharmacyProfile,
  getSavedAPJProfile,
  getSavedDPJProfile,
  useFacilityProfiles,
  formatPharmacyAddress,
  formatPharmacyLegalInfo
} from '../utils/facilityProfileHelper';
import { demoGetItem, demoSetItem, isDemoMode } from '../utils/demoSandbox';
import {
  isJasaCartItem,
  summarizeTransactionForDocument,
  getDefaultKwitansiKeterangan
} from '../utils/transactionPrintHelper';
import {
  isOvertimeMealLedgerEntry,
  loadLocalFeeLedger,
  normalizeTransactionDateToYMD,
  reconcileFeeLedgerWithTransactions,
  resolveStaffMatch,
  resolveTransactionStaffFees,
  summarizeLedgerRevenueSplit
} from '../utils/serviceFeeHelper';
import { getDeletedIdsSet } from '../utils/deletionRegistry';
import {
  computeAutoNonModalRevenues,
  loadLocalAccountingEntries
} from '../utils/accountingEntryService';
import { loadLocalAttendanceRecords, formatMinutesDuration } from '../utils/attendanceService';
import { buildStaffPayrollSummary, loadLocalPayrollConfig } from '../utils/payrollService';
import {
  resolveMutationBatchDetails,
  getTransactionTypeShortLabel
} from '../utils/stockCardBatchHelper';
import {
  MEDICATION_LABEL_PRINT_KEY,
  MedicationLabelLayout,
  MedicationLabelPrintPayload,
  formatCopyResepSigna,
  formatPrescriptionSignaAndWaktu,
  getRacikanIngredientBulletLines,
  isRacikanPrescriptionItem,
  loadMedicationLabelPrintPayload,
  normalizeMedicationLabelLayout,
  toRomanNumeral
} from '../utils/medicationLabelHelper';
import { formatDateDDMMYYYY } from '../utils/racikanBudHelper';
import { hasLocalServerBackend, safeBackendFetch } from '../utils/serverBridgeHelper';
import { resolveExaminerCredentials } from '../utils/examinerHelper';
import {
  PRINT_PAYLOAD_KEY_MAP,
  readActivePrintPayload,
  setPrintDocumentTitle
} from '../utils/printHelper';
import { resolveCombinedAllSpNumber } from '../utils/poNumberingHelper';

interface PrintViewProps {
  mode: string;
  searchParams: URLSearchParams;
}

export const PrintView: React.FC<PrintViewProps> = ({ mode, searchParams }) => {
  // Hydrate URL payload strictly into tab-isolated sessionStorage (never overwrite shared localStorage across tabs)
  try {
    const rawPayload = searchParams.get('_payload');
    if (rawPayload) {
      const storageKey = PRINT_PAYLOAD_KEY_MAP[mode];
      const printToken = searchParams.get('_pt') || '';
      if (storageKey && typeof sessionStorage !== 'undefined') {
        try {
          if (printToken) {
            sessionStorage.setItem(`${storageKey}__${printToken}`, rawPayload);
          }
          sessionStorage.setItem(storageKey, rawPayload);
        } catch {}
      }
    }
  } catch {}

  const {
    pharmacyProfile: reactivePharm,
    apjProfile: reactiveApj,
    dpjProfile: reactiveDpj
  } = useFacilityProfiles();

  const [serverSyncedPharm, setServerSyncedPharm] = useState(() => getSavedPharmacyProfile());
  const [serverSyncedApj, setServerSyncedApj] = useState(() => getSavedAPJProfile());
  const [serverSyncedDpj, setServerSyncedDpj] = useState(() => getSavedDPJProfile());
  const [activeInvoicePrintType, setActiveInvoicePrintType] = useState<'faktur' | 'kwitansi'>(
    mode === 'kwitansi-penjualan' ? 'kwitansi' : 'faktur'
  );
  const [printKwitansiKeterangan, setPrintKwitansiKeterangan] = useState<string | null>(null);
  const [etiketLayoutOverride, setEtiketLayoutOverride] = useState<MedicationLabelLayout | null>(
    null
  );

  const targetDocTitleRef = React.useRef<string>('');
  const applyPrintTitle = (rawTitle: string) => {
    const sanitized = setPrintDocumentTitle(rawTitle);
    targetDocTitleRef.current = sanitized;
  };

  const safePrint = () => {
    if (typeof window !== 'undefined' && window.self === window.top) {
      try {
        if (targetDocTitleRef.current) {
          setPrintDocumentTitle(targetDocTitleRef.current);
        }
        window.focus();
        window.print();
      } catch (err) {
        console.warn('Print error:', err);
      }
    }
  };

  const [remotePayloadFetched, setRemotePayloadFetched] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const storageKey = PRINT_PAYLOAD_KEY_MAP[mode];
    const printToken = searchParams.get('_pt') || '';
    const scopedRemoteKey = storageKey
      ? printToken
        ? `${storageKey}__${printToken}`
        : storageKey
      : '';
    const demoActive = isDemoMode();
    const backendAvailable = hasLocalServerBackend();
    const hasInlineUrlPayload = Boolean(searchParams.get('_payload'));
    const fetchRemotePayload = (): Promise<any> =>
      safeBackendFetch(`/api/print-payload/${scopedRemoteKey}`)
        .then((r) => (r && r.ok ? r.json() : null))
        .catch(() => null);

    const remotePayloadPromise =
      storageKey && !demoActive && backendAvailable && !hasInlineUrlPayload
        ? fetchRemotePayload()
            .then((data) => {
              if (data?.payload || cancelled) return data;
              return new Promise((resolve) => setTimeout(resolve, 250)).then(() =>
                cancelled ? null : fetchRemotePayload()
              );
            })
            .then((data) => {
              if (data?.payload && !cancelled) {
                const rawStr =
                  typeof data.payload === 'string'
                    ? data.payload
                    : JSON.stringify(data.payload);
                try {
                  if (typeof sessionStorage !== 'undefined') {
                    if (printToken) {
                      sessionStorage.setItem(`${storageKey}__${printToken}`, rawStr);
                    }
                    sessionStorage.setItem(storageKey, rawStr);
                  }
                } catch {}
                setRemotePayloadFetched(true);
              }
            })
            .catch(() => {})
        : Promise.resolve();

    let hasTriggeredPrint = false;

    const triggerPrintWhenImagesReady = () => {
      if (cancelled || hasTriggeredPrint) return;

      const doPrint = () => {
        if (cancelled || hasTriggeredPrint) return;
        hasTriggeredPrint = true;

        const executePrint = () => {
          requestAnimationFrame(() => {
            setTimeout(() => {
              if (!cancelled) {
                safePrint();
              }
            }, 200);
          });
        };

        if (document.fonts && document.fonts.ready) {
          document.fonts.ready.then(executePrint).catch(executePrint);
        } else {
          executePrint();
        }
      };

      const images = Array.from(document.querySelectorAll('#printable-section img')) as HTMLImageElement[];
      const pending = images.filter((img) => !img.complete);

      if (pending.length === 0) {
        doPrint();
      } else {
        let resolvedCount = 0;
        const onDone = () => {
          resolvedCount += 1;
          if (resolvedCount >= pending.length) {
            doPrint();
          }
        };
        pending.forEach((img) => {
          img.addEventListener('load', onDone, { once: true });
          img.addEventListener('error', onDone, { once: true });
        });
        // Fallback timeout in case image loading stalls
        setTimeout(() => {
          if (!hasTriggeredPrint) doPrint();
        }, 1500);
      }
    };

    if (demoActive || !backendAvailable) {
      setTimeout(triggerPrintWhenImagesReady, 200);
    } else {
      const facilityPromise = safeBackendFetch('/api/facility-profile')
        .then((r) => (r && r.ok ? r.json() : null))
        .then((data) => {
          if (cancelled) return;
          if (data?.pharmacy) {
            const currentLocal = getSavedPharmacyProfile();
            const mergedPharm = {
              ...currentLocal,
              ...data.pharmacy,
              logoUrl: data.pharmacy.logoUrl || currentLocal.logoUrl || ''
            };
            if (mergedPharm.logoUrl) {
              try {
                demoSetItem('latisha_facility_logo', mergedPharm.logoUrl);
              } catch {}
            }
            try {
              demoSetItem('latisha_pharmacy_profile', JSON.stringify(mergedPharm));
            } catch {}
            setServerSyncedPharm(mergedPharm);
          }
          if (data?.apj) {
            const mergedApj = { ...getSavedAPJProfile(), ...data.apj };
            try {
              demoSetItem('latisha_apj_profile', JSON.stringify(mergedApj));
            } catch {}
            setServerSyncedApj(mergedApj);
          }
          if (data?.dpj) {
            const mergedDpj = { ...getSavedDPJProfile(), ...data.dpj };
            try {
              demoSetItem('latisha_dpj_profile', JSON.stringify(mergedDpj));
            } catch {}
            setServerSyncedDpj(mergedDpj);
          }
          if (data?.pharmacy || data?.apj || data?.dpj) {
            window.dispatchEvent(new Event('latisha_profile_updated'));
          }
        })
        .catch(() => {});

      Promise.all([remotePayloadPromise, facilityPromise]).then(() => {
        if (!cancelled) {
          setTimeout(triggerPrintWhenImagesReady, 180);
        }
      });
    }

    return () => {
      cancelled = true;
    };
  }, []);

  const pharmacyProfile = {
    ...serverSyncedPharm,
    ...reactivePharm,
    logoUrl: reactivePharm.logoUrl || serverSyncedPharm.logoUrl || ''
  };
  const pharmacyFullAddress = formatPharmacyAddress(pharmacyProfile);
  const apjProfile = { ...serverSyncedApj, ...reactiveApj };
  const dpjProfile = { ...serverSyncedDpj, ...reactiveDpj };

  // Shared Floating Top Action Bar
  const renderFloatingTopBar = (title: string) => (
    <div className="no-print bg-slate-900 text-white p-3.5 rounded-2xl mb-6 flex justify-between items-center shadow-lg">
      <div className="flex items-center gap-2">
        <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
        <span className="font-bold text-xs">
          {title} · Pratinjau Cetak Mandiri Bebas Hambatan Sandbox
        </span>
      </div>
      <div className="flex gap-2">
        <button
          onClick={safePrint}
          className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold flex items-center gap-1.5 cursor-pointer text-xs shadow-sm transition"
        >
          <Printer className="w-4 h-4" />
          <span>Cetak Sekarang (Ctrl+P)</span>
        </button>
        <button
          onClick={() => window.close()}
          className="px-3.5 py-1.5 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-xl font-bold flex items-center gap-1 cursor-pointer text-xs transition"
        >
          <X className="w-4 h-4" />
          <span>Tutup Jendela</span>
        </button>
      </div>
    </div>
  );

  // Print style sheet
  const printStyles = (
    <style>{`
      @media print {
        .no-print { display: none !important; }
        html, body { background: #ffffff !important; color: #000000 !important; padding: 0 !important; margin: 0 !important; overflow: visible !important; }
        #printable-section { display: block !important; visibility: visible !important; border: none !important; box-shadow: none !important; padding: 0 !important; width: 100% !important; }
        #printable-section * { visibility: visible !important; color: #000000 !important; }
        #printable-section img { display: block !important; visibility: visible !important; opacity: 1 !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
      }
    `}</style>
  );

  // Helper Terbilang
  const getTerbilang = (amount: number) => {
    const rounded = Math.round(Math.abs(amount));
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
  };

  // 1. SURAT PESANAN (SP / DEFECTA / RE-ORDER RESMI BPOM)
  if (mode === 'surat-pesanan') {
    const supplierParam = searchParams.get('supplier') || 'SEMUA';
    const typeParam = (searchParams.get('spType') || 'REG') as string;
    const poIdParam = searchParams.get('poId') || '';
    const dataParam = searchParams.get('data');

    let defectaItems: any[] = [];
    let spData: any = null;

    // 1. First priority: decode directly from URL/hash data or _payload param (100% resilient across iframe sandboxes and tabs)
    const inlineSpParam = dataParam || searchParams.get('_payload');
    if (inlineSpParam) {
      try {
        let parsedSp: any = null;
        try {
          parsedSp = JSON.parse(inlineSpParam);
        } catch {
          parsedSp = JSON.parse(decodeURIComponent(inlineSpParam));
        }
        if (parsedSp?.items && Array.isArray(parsedSp.items) && parsedSp.items.length > 0) {
          spData = parsedSp;
          defectaItems = parsedSp.items;
        }
      } catch (err) {
        console.warn('URL data param decode error:', err);
      }
    }

    // 2. Second priority: lookup purchase order from localStorage by poId
    if (defectaItems.length === 0 && poIdParam) {
      try {
        const savedPOs = demoGetItem('latisha_purchase_orders');
        if (savedPOs) {
          const pos = JSON.parse(savedPOs);
          const foundPo = pos.find((p: any) => p.id === poIdParam || p.poNumber === poIdParam);
          if (foundPo && foundPo.items && foundPo.items.length > 0) {
            const currentSpType = typeParam || 'SEMUA';
            const matchedItems =
              currentSpType === 'SEMUA' || currentSpType === 'ALL'
                ? foundPo.items
                : foundPo.items.filter((it: any) => it.spType === currentSpType);

            const itemsToUse = matchedItems.length > 0 ? matchedItems : foundPo.items;

            spData = {
              spNumber:
                currentSpType === 'ALL' || currentSpType === 'SEMUA'
                  ? resolveCombinedAllSpNumber(foundPo)
                  : foundPo.spNumbers?.[currentSpType] || foundPo.poNumber,
              spType: currentSpType,
              supplierName: foundPo.supplierName,
              supplierAddress: foundPo.supplierAddress,
              supplierPhone: foundPo.supplierPhone,
              orderDate: foundPo.date,
              notes: foundPo.notes,
              items: itemsToUse
            };
            defectaItems = itemsToUse;
          }
        }
      } catch (err) {
        console.warn('PO lookup error:', err);
      }
    }

    // 3. Third priority: active print payload (URL #_payload / tab-isolated sessionStorage / localStorage)
    if (defectaItems.length === 0) {
      try {
        const parsed = readActivePrintPayload<any>('surat-pesanan', searchParams);
        if (parsed?.items && Array.isArray(parsed.items) && parsed.items.length > 0) {
          spData = parsed;
          defectaItems = parsed.items;
        }
      } catch (e) {
        console.warn('Storage read error:', e);
      }
    }

    // 4. Fourth priority: Fallback to active medicines defecta list
    if (defectaItems.length === 0) {
      let medicines: Medicine[] = INITIAL_MEDICINES;
      try {
        const savedMed = demoGetItem('latisha_medicines');
        if (savedMed) medicines = JSON.parse(savedMed);
      } catch (e) {}
      defectaItems = medicines.filter((m) => m.stock <= m.minStock);
      if (supplierParam !== 'SEMUA') {
        defectaItems = defectaItems.filter((m) => (m.supplier || 'PBF Umum') === supplierParam);
      }
    }

    const rawType = spData?.spType || typeParam || 'REG';
    const spType = (rawType === 'ALL' || rawType === 'SEMUA' ? 'ALL' : rawType) as
      | 'REG'
      | 'ALK'
      | 'PRE'
      | 'OOT'
      | 'PSI'
      | 'NAR'
      | 'ALL';

    const currentSupplier =
      spData?.supplierName ||
      spData?.supplier ||
      (supplierParam === 'SEMUA'
        ? 'PT Kimia Farma Trading & Distribution / PBF Rekanan'
        : supplierParam);
    const supplierAddress =
      spData?.supplierAddress || 'Distributor Resmi Farmasi & Alat Kesehatan Indonesia';
    const todayStr = spData?.orderDate
      ? new Date(spData.orderDate).toLocaleDateString('id-ID', {
          day: 'numeric',
          month: 'long',
          year: 'numeric'
        })
      : new Date().toLocaleDateString('id-ID', {
          day: 'numeric',
          month: 'long',
          year: 'numeric'
        });

    // Format No Surat Pesanan ALF/{jenis SP}/{BLN}/{THN}/{No. Urut}
    const romanMonths = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
    const currentMonthRoman = romanMonths[new Date().getMonth()];
    const currentYear = new Date().getFullYear();
    const defaultSpNumber = `ALF/${spType === 'ALL' ? 'REG' : spType}/${currentMonthRoman}/${currentYear}/001`;
    const spNumber = spData?.spNumber || defaultSpNumber;

    // SP Titles based on BPOM / Kemenkes
    const spMeta: Record<string, { title: string; badge: string; notes: string }> = {
      ALL: {
        title: 'SURAT PESANAN PEMBELIAN OBAT & ALKES',
        badge: 'SURAT PESANAN LENGKAP',
        notes: 'Seluruh daftar pesanan sediaan farmasi dan perbekalan kesehatan apotek.'
      },
      REG: {
        title: 'SURAT PESANAN OBAT JADI (REGULER)',
        badge: 'SURAT PESANAN OBAT REGULER',
        notes: 'Obat yang dipesan adalah obat bebas, bebas terbatas, dan obat keras non-NAPPZA.'
      },
      ALK: {
        title: 'SURAT PESANAN ALAT KESEHATAN & BMHP',
        badge: 'SURAT PESANAN ALAT KESEHATAN',
        notes: 'Barang yang dipesan adalah Alat Kesehatan dan Bahan Medis Habis Pakai berizin edar resmi Kemenkes.'
      },
      PRE: {
        title: 'SURAT PESANAN OBAT MENGANDUNG PREKURSOR FARMASI',
        badge: 'SURAT PESANAN PREKURSOR FARMASI',
        notes: 'Surat Pesanan ini terpisah dan tidak dicampur dengan pesanan obat non-prekursor sesuai regulasi BPOM RI.'
      },
      OOT: {
        title: 'SURAT PESANAN OBAT-OBAT TERTENTU (OOT)',
        badge: 'SURAT PESANAN OBAT-OBAT TERTENTU (BPOM)',
        notes: 'Meliputi Tramadol, Trihexyphenidyl, Chlorpromazine, Amitriptyline, Haloperidol, dan Dextromethorphan.'
      },
      PSI: {
        title: 'SURAT PESANAN PSIKOTROPIKA',
        badge: 'SURAT PESANAN PSIKOTROPIKA',
        notes: 'Surat Pesanan Psikotropika hanya dapat digunakan untuk 1 (satu) PBF dan tidak boleh digabung dengan pesanan obat lain.'
      },
      NAR: {
        title: 'SURAT PESANAN NARKOTIKA',
        badge: 'SURAT PESANAN NARKOTIKA',
        notes: 'Surat Pesanan Narkotika hanya ditujukan kepada PT. Kimia Farma Trading & Distribution sebagai PBF resmi penyalur narkotika.'
      }
    };

    const currentMeta = spMeta[spType] || spMeta.REG;

    const spFilePrefixMap: Record<string, string> = {
      ALL: 'Surat Pesanan Gabungan',
      REG: 'SP Reguler',
      ALK: 'SP Alkes',
      PRE: 'SP Prekursor',
      OOT: 'SP OOT',
      PSI: 'SP Psikotropika',
      NAR: 'SP Narkotika'
    };
    const spDocLabel = spFilePrefixMap[spType] || `SP ${spType}`;
    applyPrintTitle(`${spDocLabel} - ${spNumber} - ${currentSupplier}`);

    const isRegOrAlk = spType === 'REG' || spType === 'ALK';

    return (
      <div className="bg-white min-h-screen text-slate-800 p-6 max-w-4xl mx-auto font-sans text-xs">
        {printStyles}
        {renderFloatingTopBar(`${currentMeta.title} (${spType})`)}

        <div
          id="printable-section"
          className="space-y-4 border-2 border-slate-900 p-8 rounded-2xl bg-white shadow-xs text-xs leading-relaxed"
        >
          {/* KOP APOTEK RESMI */}
          <div className="border-b-2 border-slate-900 pb-3">
            <div className="flex items-center justify-between gap-4">
              {pharmacyProfile.logoUrl ? (
                <div className="w-16 h-16 shrink-0 flex items-center justify-center">
                  <img
                    src={pharmacyProfile.logoUrl}
                    alt="Logo Faskes"
                    className="w-16 h-16 object-contain"
                  />
                </div>
              ) : (
                <div className="w-16 shrink-0" />
              )}
              <div className="flex-1 text-center">
                <h2 className="font-black text-xl text-slate-900 uppercase tracking-wide">
                  {pharmacyProfile.name}
                </h2>
                <p className="text-[11px] text-slate-800 font-medium">
                  {pharmacyFullAddress}
                </p>
                <p className="text-[10px] text-slate-600">
                  Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
                </p>
                <div className="flex flex-wrap justify-center gap-x-4 text-[10px] text-slate-700 font-mono mt-1 border-t border-slate-300 pt-1">
                  {pharmacyProfile.sia && <span>SIA: <strong>{pharmacyProfile.sia}</strong></span>}
                  {pharmacyProfile.nib && <span>NIB: <strong>{pharmacyProfile.nib}</strong></span>}
                  {pharmacyProfile.npwp && <span>NPWP: <strong>{pharmacyProfile.npwp}</strong></span>}
                </div>
              </div>
              {pharmacyProfile.logoUrl ? <div className="w-16 shrink-0" /> : <div className="w-16 shrink-0" />}
            </div>

            <div className="text-center">
              <div className="mt-3 inline-block px-5 py-1 bg-slate-900 text-white rounded-md font-black text-xs uppercase tracking-wider">
                {currentMeta.title}
              </div>
            </div>
          </div>

          {/* Nomor SP & Tujuan PBF */}
          <div className="grid grid-cols-2 gap-4 py-2 border-b border-slate-300 text-xs">
            <div>
              <p className="text-slate-600 font-bold">NOMOR SURAT PESANAN:</p>
              <p className="font-mono font-black text-slate-900 text-sm mt-0.5 tracking-wide">
                {spNumber}
              </p>
              <p className="text-slate-600 mt-2 font-bold">TANGGAL PEMESANAN:</p>
              <p className="font-bold text-slate-800">{todayStr}</p>
            </div>
            <div className="text-right">
              <p className="text-slate-600 font-bold uppercase text-[10px] tracking-wider">
                KEPADA YTH. PIMPINAN PBF / DISTRIBUTOR:
              </p>
              <p className="font-black text-slate-900 text-sm mt-0.5">
                {currentSupplier}
              </p>
              <p className="text-slate-600 text-[11px] mt-0.5">{supplierAddress}</p>
              <p className="text-slate-500 text-[10px]">Di Tempat</p>
            </div>
          </div>

          <div className="text-slate-800 leading-normal">
            <p className="font-medium">
              Yang bertanda tangan di bawah ini Apoteker Penanggung Jawab (APJ) <strong>{pharmacyProfile.name}</strong> ({apjProfile.name} · SIPA: {apjProfile.sipa}), dengan ini mengajukan pesanan sediaan farmasi dengan rincian sebagai berikut:
            </p>
          </div>

          {/* Tabel Pesanan Resmi BPOM */}
          <table className="w-full text-left text-xs border border-collapse border-slate-400">
            <thead className="bg-slate-100 font-bold uppercase text-[10px] text-slate-900 border-b border-slate-400">
              {isRegOrAlk ? (
                <tr>
                  <th className="p-2 border border-slate-400 text-center w-8">No</th>
                  <th className="p-2 border border-slate-400">Nama Obat / Barang</th>
                  <th className="p-2 border border-slate-400 text-center w-44">Bentuk &amp; Kemasan</th>
                  <th className="p-2 border border-slate-400 text-center w-28 bg-slate-200">
                    Jumlah Pesanan
                  </th>
                  <th className="p-2 border border-slate-400">Ket</th>
                </tr>
              ) : (
                <tr>
                  <th className="p-2 border border-slate-400 text-center w-8">No</th>
                  <th className="p-2 border border-slate-400">Nama Obat / Barang</th>
                  <th className="p-2 border border-slate-400 text-center w-36">Zat Aktif, Kekuatan &amp; Bentuk</th>
                  <th className="p-2 border border-slate-400 text-center w-36">Kemasan</th>
                  <th className="p-2 border border-slate-400 text-center w-28 bg-slate-200">
                    Jumlah Pesanan
                  </th>
                  <th className="p-2 border border-slate-400">Jumlah Dalam Huruf (Terbilang)</th>
                </tr>
              )}
            </thead>
            <tbody className="divide-y divide-slate-300 font-medium text-slate-900">
              {defectaItems.length === 0 ? (
                <tr>
                  <td colSpan={isRegOrAlk ? 5 : 6} className="p-8 text-center text-slate-400 italic">
                    Tidak ada obat dalam daftar surat pesanan ini.
                  </td>
                </tr>
              ) : (
                defectaItems.map((item, idx) => {
                  const qty = item.qtyBesar || item.qtyOrder || Math.max(1, (item.minStock * 2) - item.stock);
                  const satuan = item.satuanBesar || item.unit || 'Box';
                  const kemasanLabel = `${item.satuanBesar || 'Box'}${
                    item.rasioKonversi > 1 ? ` @ ${item.rasioKonversi} ${item.satuanKecil || item.unit}` : ''
                  }`;
                  const shapeLabel =
                    spType === 'ALK' && (!item.form || item.form === '-' || item.form === 'Tablet')
                      ? ''
                      : item.form && item.form !== '-'
                      ? item.form
                      : 'Tablet';
                  const bentukKemasanLabel = shapeLabel ? `${shapeLabel} · ${kemasanLabel}` : kemasanLabel;
                  const terbilangText = getTerbilang(qty).replace('Rupiah', satuan);

                  if (isRegOrAlk) {
                    return (
                      <tr key={item.id || idx} className="border-b border-slate-300">
                        <td className="p-2 border border-slate-400 text-center font-mono">{idx + 1}</td>
                        <td className="p-2 border border-slate-400 font-bold text-slate-900">
                          {item.name}
                        </td>
                        <td className="p-2 border border-slate-400 text-center text-[11px]">
                          {bentukKemasanLabel}
                        </td>
                        <td className="p-2 border border-slate-400 text-center font-mono font-black text-slate-900 bg-slate-100 text-xs">
                          {qty} {satuan}
                        </td>
                        <td className="p-2 border border-slate-400 italic text-[11px] text-slate-800">
                          {item.ket || terbilangText}
                        </td>
                      </tr>
                    );
                  }

                  return (
                    <tr key={item.id || idx} className="border-b border-slate-300">
                      <td className="p-2 border border-slate-400 text-center font-mono">{idx + 1}</td>
                      <td className="p-2 border border-slate-400 font-bold text-slate-900">
                        {item.name}
                        {item.nappza && item.nappza !== 'Non-NAPPZA' && (
                          <span className="ml-1 text-[9px] font-mono px-1 bg-slate-200 rounded">
                            {item.nappza}
                          </span>
                        )}
                      </td>
                      <td className="p-2 border border-slate-400 text-center font-mono text-[11px]">
                        {item.kekuatan || '-'} · {item.form || 'Tablet'}
                      </td>
                      <td className="p-2 border border-slate-400 text-center text-[11px]">
                        {kemasanLabel}
                      </td>
                      <td className="p-2 border border-slate-400 text-center font-mono font-black text-slate-900 bg-slate-100 text-xs">
                        {qty} {satuan}
                      </td>
                      <td className="p-2 border border-slate-400 italic text-[11px] text-slate-800">
                        {terbilangText}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>

          {/* Keterangan & Catatan */}
          <div className="p-3 bg-slate-50 border border-slate-300 rounded-xl space-y-1.5 text-[10px] text-slate-700">
            <p>
              <strong className="text-slate-900">Keterangan :</strong> Obat-obatan / sediaan farmasi tersebut di atas akan dipergunakan untuk memenuhi kebutuhan pelayanan kefarmasian resmi di sarana <strong>{pharmacyProfile.name || 'LATISHA FARMA'}</strong> (SIA: {pharmacyProfile.sia || '23082300357340002'}) sesuai ketentuan perundang-undangan.
            </p>
            <p className="font-semibold text-slate-900">
              <strong>Catatan :</strong> "Jangan memberikan produk obat/alkes yang tanggal kedaluwarsa (Expired Date) &lt; 2 (dua) tahun pada saat penyerahan barang."
            </p>
          </div>

          {/* Tanda Tangan APJ Resmi & Pemesan */}
          <div className="grid grid-cols-2 pt-6 text-xs">
            <div className="space-y-1 text-slate-600">
              <p className="font-bold text-slate-900">Alamat Pengiriman Obat:</p>
              <p className="font-bold text-slate-800">{pharmacyProfile.name}</p>
              <p>{pharmacyFullAddress}</p>
              <p>CP: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}</p>
            </div>

            <div className="text-center space-y-14">
              <p className="font-bold text-slate-800">
                {pharmacyProfile.city}, {todayStr}<br />
                Apoteker Pengelola Apotek (APJ),
              </p>
              <div>
                <p className="font-black underline text-slate-900 text-sm">{apjProfile.name}</p>
                <p className="text-[10px] text-slate-700 font-mono">SIPA: {apjProfile.sipa}</p>
                <p className="text-[10px] text-slate-600 font-mono">STRA: {apjProfile.stra}</p>
                <p className="text-[9px] text-slate-500 italic mt-0.5">(Tanda Tangan Asli & Stempel Basah)</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 2. STRUK KASIR POS (THERMAL RECEIPT 58MM / 80MM STYLE)
  if (mode === 'struk-pos') {
    const trxId = searchParams.get('trxId') || '';
    let selectedTrx: Transaction | null = null;

    try {
      const parsedReceipt = readActivePrintPayload<Transaction>('struk-pos', searchParams);
      if (parsedReceipt && (!trxId || parsedReceipt.id === trxId)) {
        selectedTrx = parsedReceipt;
      }
      if (!selectedTrx) {
        const savedList = demoGetItem('latisha_transactions');
        if (savedList) {
          const list: Transaction[] = JSON.parse(savedList);
          selectedTrx = trxId
            ? list.find((t) => t.id === trxId) || null
            : list[0] || null;
        }
      }
    } catch (e) {}

    if (!selectedTrx) {
      return (
        <div className="bg-slate-100 min-h-screen text-slate-900 p-8 font-sans flex flex-col items-center justify-center">
          <div className="bg-white p-6 rounded-2xl shadow-md border border-slate-200 text-center max-w-sm">
            <h2 className="text-sm font-bold text-slate-800 mb-2">Data Transaksi Tidak Ditemukan</h2>
            <p className="text-xs text-slate-500 mb-4">Tidak ada data transaksi yang dapat dicetak saat ini.</p>
            <button onClick={() => window.close()} className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold">
              Tutup Halaman
            </button>
          </div>
        </div>
      );
    }

    const docSummary = summarizeTransactionForDocument(selectedTrx);
    applyPrintTitle(
      `Struk Kasir - ${selectedTrx.id} - ${selectedTrx.customerName || 'Pelanggan Umum'}`
    );

    return (
      <div className="bg-slate-100 min-h-screen text-slate-900 p-4 font-mono text-xs flex flex-col items-center">
        {printStyles}
        <div className="w-full max-w-sm mb-4">
          {renderFloatingTopBar('Struk Pembayaran Kasir')}
        </div>

        {/* Thermal Receipt Paper Card (80mm width standard) */}
        <div
          id="printable-section"
          className="bg-white p-6 rounded-2xl shadow-md border border-slate-200 w-full max-w-sm text-xs space-y-3 leading-relaxed"
        >
          {/* Header Struk Terintegrasi Profil Apotek & APJ */}
          <div className="text-center border-b border-dashed border-slate-400 pb-3">
            {pharmacyProfile.logoUrl && (
              <div className="flex justify-center mb-1.5">
                <img
                  src={pharmacyProfile.logoUrl}
                  alt="Logo Faskes"
                  className="h-12 w-auto max-w-[110px] object-contain"
                />
              </div>
            )}
            <h2 className="font-black text-sm text-slate-900 uppercase">
              {pharmacyProfile.name}
            </h2>
            <p className="text-[10px] text-slate-600">
              {pharmacyFullAddress}
            </p>
            <p className="text-[10px] text-slate-600">Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}</p>
            <p className="text-[9px] text-slate-600 font-mono mt-0.5">
              {formatPharmacyLegalInfo(pharmacyProfile)}
            </p>
          </div>

          {/* Meta Info Transaksi */}
          <div className="text-[11px] space-y-0.5 border-b border-dashed border-slate-300 pb-2">
            <div className="flex justify-between">
              <span className="text-slate-500">No. Struk:</span>
              <strong className="font-bold">{selectedTrx.id}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Waktu:</span>
              <span>{selectedTrx.date}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Kasir:</span>
              <span>{selectedTrx.kasir}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Pelanggan:</span>
              <strong className="text-slate-800">
                {!selectedTrx.customerName || selectedTrx.customerName === 'Pelanggan Umum'
                  ? 'Reguler'
                  : selectedTrx.customerName}
              </strong>
            </div>
            {selectedTrx.rmId && (
              <div className="flex justify-between">
                <span className="text-slate-500">No. RM:</span>
                <span className="font-bold text-sky-800">{selectedTrx.rmId}</span>
              </div>
            )}
            {selectedTrx.doctorName && selectedTrx.doctorName.trim().toLowerCase() !== 'internal' && (
              <div className="flex justify-between">
                <span className="text-slate-500">Dokter/Petugas Pemeriksa:</span>
                <span className="font-semibold text-slate-800">{selectedTrx.doctorName}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-slate-500">Jalur Transaksi:</span>
              <span className="font-bold text-indigo-700">{selectedTrx.type}</span>
            </div>
          </div>

          {/* Petugas yang Bertugas (Multi-Petugas) jika ada */}
          {selectedTrx.assignedStaff && selectedTrx.assignedStaff.length > 0 && (
            <div className="text-[10px] bg-slate-50 p-2 rounded border border-slate-200 space-y-0.5">
              <span className="text-slate-500 font-bold block uppercase text-[9px]">
                Tim Petugas Bertugas:
              </span>
              {selectedTrx.assignedStaff.map((s, idx) => (
                <div key={idx} className="flex justify-between text-slate-700">
                  <span>{s.staffName}</span>
                  <span className="text-slate-500">({s.role})</span>
                </div>
              ))}
            </div>
          )}

          {/* Daftar Item Obat */}
          <div className="space-y-2 border-b border-dashed border-slate-300 pb-2">
            {docSummary.productItems.map((it, idx) => (
              <div key={idx} className="flex justify-between text-[11px]">
                <div className="flex-1 pr-2">
                  <div className="font-bold text-slate-900">{it.name}</div>
                  <div className="text-[10px] text-slate-500">
                    {it.qty} {it.unit} x Rp {it.price.toLocaleString('id-ID')}
                    {it.discount ? ` (disc ${it.discount}%)` : ''}
                  </div>
                  {((Number(it.tuslah) || 0) > 0 || (Number(it.embalase) || 0) > 0) && (
                    <div className="text-[9px] text-teal-700 font-semibold">
                      {(Number(it.tuslah) || 0) > 0
                        ? `Tuslah Rp ${(Number(it.tuslah) || 0).toLocaleString('id-ID')}`
                        : ''}
                      {(Number(it.tuslah) || 0) > 0 && (Number(it.embalase) || 0) > 0 ? ' · ' : ''}
                      {(Number(it.embalase) || 0) > 0
                        ? `Embalase Rp ${(Number(it.embalase) || 0).toLocaleString('id-ID')}`
                        : ''}
                    </div>
                  )}
                </div>
                <div className="font-bold text-slate-900 text-right">
                  Rp {it.subtotal.toLocaleString('id-ID')}
                </div>
              </div>
            ))}
            {docSummary.jasaItems.length > 0 ? (
              <>
                {docSummary.jasaItems.map((it, jIdx) => (
                  <div key={`jasa-${jIdx}`} className="flex justify-between text-[11px]">
                    <div className="flex-1 pr-2">
                      <div className="font-bold text-slate-900">{it.name}</div>
                      <div className="text-[10px] text-slate-500">
                        {it.qty || 1} {it.unit || 'Layanan'} x Rp {it.price.toLocaleString('id-ID')}
                        {it.nama_petugas ? ` · Petugas: ${it.nama_petugas}` : ''}
                      </div>
                    </div>
                    <div className="font-bold text-slate-900 text-right">
                      Rp {it.subtotal.toLocaleString('id-ID')}
                    </div>
                  </div>
                ))}
                {docSummary.isKlinikPath && docSummary.serviceChargeAmount > 0 && (
                  <div className="flex justify-between text-[11px]">
                    <div className="flex-1 pr-2">
                      <div className="font-bold text-slate-900">Biaya Layanan / Service Charge</div>
                      <div className="text-[10px] text-slate-500">
                        1 Layanan x Rp {docSummary.serviceChargeAmount.toLocaleString('id-ID')}
                      </div>
                    </div>
                    <div className="font-bold text-slate-900 text-right">
                      Rp {docSummary.serviceChargeAmount.toLocaleString('id-ID')}
                    </div>
                  </div>
                )}
              </>
            ) : (
              docSummary.totalJasaPelayanan > 0 && (
                <div className="flex justify-between text-[11px]">
                  <div className="flex-1 pr-2">
                    <div className="font-bold text-slate-900">Jasa Pelayanan</div>
                    <div className="text-[10px] text-slate-500">
                      1 Layanan x Rp {docSummary.totalJasaPelayanan.toLocaleString('id-ID')}
                    </div>
                  </div>
                  <div className="font-bold text-slate-900 text-right">
                    Rp {docSummary.totalJasaPelayanan.toLocaleString('id-ID')}
                  </div>
                </div>
              )
            )}
          </div>

          {/* Ringkasan Pembayaran */}
          <div className="space-y-1 text-right border-b border-dashed border-slate-400 pb-2 text-xs">
            <div className="flex justify-between text-slate-600">
              <span>Subtotal:</span>
              <span>Rp {docSummary.displayedSubtotal.toLocaleString('id-ID')}</span>
            </div>
            {selectedTrx.discount > 0 && (
              <div className="flex justify-between text-rose-600 font-bold">
                <span>Diskon:</span>
                <span>-Rp {selectedTrx.discount.toLocaleString('id-ID')}</span>
              </div>
            )}
            {!docSummary.isKlinikPath &&
              Boolean(selectedTrx.serviceCharge) &&
              selectedTrx.serviceCharge! > 0 && (
                <div className="flex justify-between text-indigo-700 font-bold">
                  <span>Service Charge:</span>
                  <span>+Rp {selectedTrx.serviceCharge!.toLocaleString('id-ID')}</span>
                </div>
              )}
            {Boolean(selectedTrx.pembulatan) && selectedTrx.pembulatan! > 0 && (
              <div className="flex justify-between text-slate-600 text-[11px]">
                <span>Pembulatan:</span>
                <span>+Rp {selectedTrx.pembulatan!.toLocaleString('id-ID')}</span>
              </div>
            )}
            {selectedTrx.ppn ? (
              <div className="flex justify-between text-slate-500 text-[11px]">
                <span>PPN 11%:</span>
                <span>Rp {selectedTrx.ppn.toLocaleString('id-ID')}</span>
              </div>
            ) : null}
            <div className="flex justify-between font-black text-sm text-slate-900 pt-1 border-t border-slate-200">
              <span>TOTAL:</span>
              <span className="text-emerald-800">Rp {selectedTrx.total.toLocaleString('id-ID')}</span>
            </div>
            <div className="flex justify-between text-slate-700 pt-1">
              <span>Metode:</span>
              <span className="font-bold">{selectedTrx.paymentMethod}</span>
            </div>
            {(selectedTrx.dueDate || (selectedTrx.term && selectedTrx.term !== 'Cash / COD')) && (
              <div className="flex justify-between text-amber-800 text-[11px] font-bold">
                <span>Term / Tempo:</span>
                <span>
                  {selectedTrx.term || '-'}
                  {selectedTrx.dueDate ? ` (JT: ${selectedTrx.dueDate})` : ''}
                </span>
              </div>
            )}
            <div className="flex justify-between text-slate-700">
              <span>Bayar:</span>
              <span>Rp {selectedTrx.payAmount.toLocaleString('id-ID')}</span>
            </div>
            <div className="flex justify-between text-emerald-700 font-bold">
              <span>Kembali:</span>
              <span>Rp {selectedTrx.change.toLocaleString('id-ID')}</span>
            </div>
          </div>

          {/* Footer Struk */}
          <div className="text-center text-[10px] text-slate-500 pt-2 space-y-1">
            <p className="font-bold text-slate-700">
              Terima kasih atas kepercayaan Anda.
            </p>
            <p>Semoga lekas sembuh dan sehat selalu!</p>
            <p className="text-[9px] text-slate-400 font-mono">
              Barang yang sudah dibeli tidak dapat ditukar/dikembalikan kecuali ada perjanjian.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // 3. MUTASI STOK & KARTU STOK DIGITAL FARMASI
  if (mode === 'mutasi-stok' || mode === 'kartu-stok') {
    const isKartuMode = mode === 'kartu-stok';
    const medId = searchParams.get('medId') || 'ALL';
    const startDate = searchParams.get('startDate') || '';
    const endDate = searchParams.get('endDate') || '';
    const typeFilter = searchParams.get('typeFilter') || 'SEMUA';
    const searchQuery = (searchParams.get('searchQuery') || '').trim().toLowerCase();
    const isAllMode = medId === 'ALL' || !medId;

    const paramMedName = searchParams.get('medName') || '';
    const paramBatchNo = searchParams.get('batchNo') || '';
    const paramExpDate = searchParams.get('expDate') || '';
    const paramRack = searchParams.get('rack') || '';
    const paramUnit = searchParams.get('unit') || '';
    const paramStock = searchParams.get('stock');

    type StockCardPrintRow = StockMutation & {
      unitLabel?: string;
      batchDetails?: { batchNo: string; expDate: string; qty: number }[];
    };

    interface ParsedStockCardPayload {
      subView?: string;
      medId?: string;
      isAllMode?: boolean;
      totalMedicinesCount?: number;
      selectedMed?: Partial<Medicine>;
      startDate?: string;
      endDate?: string;
      typeFilter?: string;
      searchQuery?: string;
      totalIn?: number;
      totalOut?: number;
      mutations?: StockCardPrintRow[];
    }

    let activePayload: ParsedStockCardPayload | null = null;
    try {
      const parsed = readActivePrintPayload<ParsedStockCardPayload>(mode, searchParams);
      if (parsed) {
        const payloadMedMatches = isAllMode
          ? Boolean(parsed.isAllMode || parsed.medId === 'ALL')
          : parsed.medId === medId;
        const payloadFilterMatches =
          (!parsed.subView || parsed.subView === mode) &&
          payloadMedMatches &&
          (parsed.startDate || '') === startDate &&
          (parsed.endDate || '') === endDate &&
          (parsed.typeFilter || 'SEMUA') === typeFilter &&
          (parsed.searchQuery || '').trim().toLowerCase() === searchQuery;

        if (payloadFilterMatches && Array.isArray(parsed.mutations)) {
          activePayload = parsed;
        }
      }
    } catch {}

    let medicines: Medicine[] = INITIAL_MEDICINES;
    let mutations: StockMutation[] = INITIAL_STOCK_MUTATIONS;
    let transactionsList: Transaction[] = INITIAL_TRANSACTIONS;
    let purchasesList: PurchaseInvoice[] = [];
    let opnameList: StockOpnameRecord[] = [];

    try {
      const savedMed = demoGetItem('latisha_medicines');
      if (savedMed) medicines = JSON.parse(savedMed);
      const savedMut = demoGetItem('latisha_stock_mutations');
      if (savedMut) mutations = JSON.parse(savedMut);
      const savedTrx = demoGetItem('latisha_transactions');
      if (savedTrx) transactionsList = JSON.parse(savedTrx);
      const savedPur = demoGetItem('latisha_purchase_invoices');
      if (savedPur) purchasesList = JSON.parse(savedPur);
      const savedOpn = demoGetItem('latisha_stock_opname_records');
      if (savedOpn) opnameList = JSON.parse(savedOpn);
    } catch (e) {}

    const matchingMedMutations = !isAllMode
      ? (activePayload?.mutations || mutations).filter((m) => m.medicineId === medId)
      : [];

    const matchedMedFromStore = !isAllMode
      ? medicines.find((m) => m.id === medId)
      : undefined;

    const selectedMed: Partial<Medicine> | undefined = isAllMode
      ? undefined
      : activePayload?.selectedMed ||
        matchedMedFromStore ||
        (paramMedName || matchingMedMutations.length > 0
          ? {
              id: medId,
              name: paramMedName || matchingMedMutations[0]?.medicineName || medId,
              batchNo: paramBatchNo || matchingMedMutations[0]?.batchNo || '-',
              expDate: paramExpDate || matchingMedMutations[0]?.expDate || '-',
              rack: paramRack || '-',
              unit: paramUnit || (matchingMedMutations[0] as StockCardPrintRow | undefined)?.unitLabel || 'Unit',
              stock:
                paramStock !== null && paramStock !== ''
                  ? Number(paramStock) || 0
                  : matchingMedMutations[0]?.balance ?? 0
            }
          : undefined);

    if (!isAllMode && !selectedMed) {
      return (
        <div className="bg-slate-100 min-h-screen text-slate-900 p-8 font-sans flex flex-col items-center justify-center">
          <div className="bg-white p-6 rounded-2xl shadow-md border border-slate-200 text-center max-w-sm">
            <h2 className="text-sm font-bold text-slate-800 mb-2">Data Obat Tidak Ditemukan</h2>
            <p className="text-xs text-slate-500 mb-4">Belum ada data master obat untuk dokumen stok ini.</p>
            <button onClick={() => window.close()} className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold">
              Tutup Halaman
            </button>
          </div>
        </div>
      );
    }

    const medicineById = new Map<string, Medicine>();
    medicines.forEach((m) => {
      if (m.id) medicineById.set(m.id, m);
    });
    const transactionById = new Map<string, Transaction>();
    transactionsList.forEach((t) => {
      if (t.id) transactionById.set(t.id, t);
    });
    const purchaseByInvoiceNo = new Map<string, PurchaseInvoice>();
    purchasesList.forEach((inv) => {
      if (inv.invoiceNo) purchaseByInvoiceNo.set(inv.invoiceNo, inv);
      if (inv.id) purchaseByInvoiceNo.set(inv.id, inv);
    });
    const opnameByRefNo = new Map<string, StockOpnameRecord>();
    opnameList.forEach((rec) => {
      if (rec.refNo) opnameByRefNo.set(rec.refNo, rec);
      if (rec.id) opnameByRefNo.set(rec.id, rec);
    });

    const batchCtx = {
      medicineById,
      transactionById,
      purchaseByInvoiceNo,
      opnameByRefNo
    };

    const filteredMutations: StockCardPrintRow[] = activePayload
      ? activePayload.mutations || []
      : mutations.filter((m) => {
          if (!isAllMode && m.medicineId !== (selectedMed?.id || medId)) return false;
          if (startDate && m.date < startDate) return false;
          if (endDate && m.date > endDate) return false;
          if (typeFilter !== 'SEMUA') {
            if (typeFilter === 'STOK_OPNAME') {
              const isStokAwalFromOpname =
                m.type === 'STOK_AWAL' &&
                (/^SO-/i.test(m.refNo || '') || /opname/i.test(m.ket || ''));
              if (m.type !== 'STOK_OPNAME' && !isStokAwalFromOpname) return false;
            } else if (m.type !== typeFilter) {
              return false;
            }
          }
          if (searchQuery) {
            const med = medicineById.get(m.medicineId);
            const bInfo = resolveMutationBatchDetails(m, batchCtx);
            const bText = bInfo.details.map((d) => `${d.batchNo} ${d.expDate}`).join(' ');
            const hay = `${m.refNo} ${m.medicineName} ${m.medicineId} ${med?.batchNo || ''} ${med?.barcode || ''} ${bText} ${m.ket} ${m.petugas} ${m.type}`.toLowerCase();
            if (!hay.includes(searchQuery)) return false;
          }
          return true;
        });

    const totalMedicinesCount = activePayload?.totalMedicinesCount ?? medicines.length;
    const totalIn =
      activePayload?.totalIn ??
      filteredMutations.reduce((acc, m) => acc + (Number(m.inQty) || 0), 0);
    const totalOut =
      activePayload?.totalOut ??
      filteredMutations.reduce((acc, m) => acc + (Number(m.outQty) || 0), 0);
    const periodLabel = startDate || endDate ? ` - ${startDate || 'awal'} sd ${endDate || 'akhir'}` : '';
    applyPrintTitle(
      isAllMode
        ? `${isKartuMode ? 'Kartu Stok Semua Obat' : 'Laporan Mutasi Stok'}${periodLabel}`
        : `${isKartuMode ? 'Kartu Stok' : 'Mutasi Stok'} - ${selectedMed?.name || medId}${periodLabel}`
    );

    return (
      <div className="bg-white min-h-screen text-slate-800 p-6 max-w-5xl mx-auto font-sans text-xs">
        {printStyles}
        {renderFloatingTopBar(
          isKartuMode ? 'Kartu Stok Digital Farmasi' : 'Laporan Mutasi Stok Farmasi'
        )}

        <div id="printable-section" className="space-y-4 border border-slate-300 p-6 rounded-2xl bg-white shadow-xs">
          <div className="border-b-2 border-slate-900 pb-3">
            <div className="flex items-center justify-between gap-4">
              {pharmacyProfile.logoUrl ? (
                <div className="w-14 h-14 shrink-0 flex items-center justify-center">
                  <img
                    src={pharmacyProfile.logoUrl}
                    alt="Logo Faskes"
                    className="w-14 h-14 object-contain"
                  />
                </div>
              ) : (
                <div className="w-14 shrink-0" />
              )}
              <div className="flex-1 text-center">
                <h2 className="font-black text-base text-slate-900 uppercase">
                  {pharmacyProfile.name}
                </h2>
                <p className="text-[11px] text-slate-600 font-medium">
                  {pharmacyFullAddress} · Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
                </p>
                <p className="text-[10px] text-slate-600 font-mono">
                  {formatPharmacyLegalInfo(pharmacyProfile)}
                </p>
                <h3 className="font-black text-xs text-slate-900 uppercase tracking-wide mt-1.5">
                  {isKartuMode
                    ? 'KARTU STOK DIGITAL FARMASI (BATCH & EXPIRY DATE FEFO)'
                    : 'LAPORAN MUTASI STOK FARMASI'}
                </h3>
                {isAllMode ? (
                  <p className="text-[10px] text-slate-500 font-semibold mt-1">
                    Cakupan: <strong className="text-slate-900">Semua Produk ({totalMedicinesCount} Item Terdaftar)</strong> · Total Catatan:{' '}
                    <strong className="text-slate-900">{filteredMutations.length}</strong>
                    {(startDate || endDate) && (
                      <span>
                        {' '}
                        · Periode: <strong className="text-slate-900">{startDate || '...'} s/d {endDate || '...'}</strong>
                      </span>
                    )}
                  </p>
                ) : (
                  <p className="text-[10px] text-slate-500 font-semibold mt-1">
                    Nama Produk: <strong className="text-slate-900">{selectedMed?.name}</strong> · Batch Utama:{' '}
                    <strong className="text-slate-900">{selectedMed?.batchNo || '-'}</strong> · Exp Date:{' '}
                    <strong className="text-slate-900">{selectedMed?.expDate || '-'}</strong> · Lokasi:{' '}
                    <strong className="text-slate-900">{selectedMed?.rack || '-'}</strong>
                  </p>
                )}
              </div>
              <div className="w-14 shrink-0" />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 p-2 bg-slate-50 rounded-xl border border-slate-200 text-center font-bold text-[11px]">
            <div>
              Total Masuk:{' '}
              <span className="text-emerald-700">
                +{totalIn.toLocaleString('id-ID')} {isAllMode ? 'Unit' : selectedMed?.unit}
              </span>
            </div>
            <div>
              Total Keluar:{' '}
              <span className="text-rose-700">
                -{totalOut.toLocaleString('id-ID')} {isAllMode ? 'Unit' : selectedMed?.unit}
              </span>
            </div>
            <div>
              {isAllMode ? 'Jumlah Catatan:' : 'Saldo Saat Ini:'}{' '}
              <span className="text-sky-800">
                {isAllMode
                  ? `${filteredMutations.length} Baris`
                  : `${selectedMed?.stock ?? 0} ${selectedMed?.unit || ''}`}
              </span>
            </div>
          </div>

          {isKartuMode ? (
            <table className="w-full text-left text-xs border border-collapse">
              <thead className="bg-indigo-50 font-bold uppercase text-[10px] text-slate-700">
                <tr>
                  <th className="p-2 border">Tanggal &amp; Jam</th>
                  {isAllMode && <th className="p-2 border">Nama Obat</th>}
                  <th className="p-2 border">Batch &amp; ED</th>
                  <th className="p-2 border text-center w-20">Masuk</th>
                  <th className="p-2 border text-center w-20">Keluar</th>
                  <th className="p-2 border text-center w-24">Stok Akhir</th>
                  <th className="p-2 border">Petugas</th>
                </tr>
              </thead>
              <tbody className="divide-y font-medium text-slate-700">
                {filteredMutations.length === 0 ? (
                  <tr>
                    <td colSpan={isAllMode ? 7 : 6} className="p-6 text-center text-slate-400 italic">
                      Belum ada rekaman Kartu Stok Digital untuk filter yang dipilih.
                    </td>
                  </tr>
                ) : (
                  filteredMutations.map((m) => {
                    const med = medicineById.get(m.medicineId);
                    const details =
                      Array.isArray(m.batchDetails) && m.batchDetails.length > 0
                        ? m.batchDetails
                        : resolveMutationBatchDetails(m, batchCtx).details;
                    const trxLabel = getTransactionTypeShortLabel(m.type, m.ket);
                    const unitLabel = m.unitLabel || med?.satuanKecil || med?.unit || '';
                    return (
                      <tr key={m.id} className="border-b align-top">
                        <td className="p-2 border font-mono whitespace-nowrap">
                          <div className="font-bold text-slate-900">{m.date}</div>
                          {m.time && <div className="text-[10px] text-slate-500">{m.time}</div>}
                        </td>
                        {isAllMode && (
                          <td className="p-2 border font-bold text-slate-800">
                            {m.medicineName || med?.name || '-'}
                          </td>
                        )}
                        <td className="p-2 border">
                          <div className="space-y-0.5 text-[10px] font-mono text-slate-700">
                            {details.map((bd, idx) => (
                              <div key={`${m.id}-pbd-${idx}`}>
                                Batch: <strong>{bd.batchNo || '-'}</strong> · ED:{' '}
                                <strong>{bd.expDate || '-'}</strong>
                                {details.length > 1 && bd.qty > 0
                                  ? ` (${bd.qty}${unitLabel ? ` ${unitLabel}` : ''})`
                                  : ''}
                              </div>
                            ))}
                          </div>
                          <div className="mt-0.5 text-[10px] font-semibold text-slate-500">
                            [{trxLabel}{m.refNo && m.refNo !== '-' ? ` #${m.refNo}` : ''}]
                          </div>
                        </td>
                        <td className="p-2 border text-center font-mono font-bold text-emerald-600 whitespace-nowrap">
                          {m.inQty > 0 ? `+${m.inQty}` : '-'}
                        </td>
                        <td className="p-2 border text-center font-mono font-bold text-rose-600 whitespace-nowrap">
                          {m.outQty > 0 ? `-${m.outQty}` : '-'}
                        </td>
                        <td className="p-2 border text-center font-mono font-black text-slate-900 bg-slate-50">
                          {m.balance}
                        </td>
                        <td className="p-2 border text-slate-600 font-mono text-[10px] whitespace-nowrap">
                          {m.petugas || '-'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left text-xs border border-collapse">
              <thead className="bg-slate-100 font-bold uppercase text-[10px] text-slate-700">
                <tr>
                  <th className="p-2 border">Tanggal &amp; Jam</th>
                  <th className="p-2 border">No. Referensi</th>
                  {isAllMode && <th className="p-2 border">Nama Obat</th>}
                  <th className="p-2 border">Jenis Mutasi</th>
                  <th className="p-2 border text-center w-20">Masuk</th>
                  <th className="p-2 border text-center w-20">Keluar</th>
                  <th className="p-2 border text-center w-24">Saldo Akhir</th>
                  <th className="p-2 border">Keterangan</th>
                  <th className="p-2 border">Petugas</th>
                </tr>
              </thead>
              <tbody className="divide-y font-medium text-slate-700">
                {filteredMutations.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isAllMode ? 9 : 8}
                      className="p-6 text-center text-slate-400 italic"
                    >
                      Belum ada catatan mutasi pergerakan stok untuk filter yang dipilih.
                    </td>
                  </tr>
                ) : (
                  filteredMutations.map((m) => (
                    <tr key={m.id} className="border-b">
                      <td className="p-2 border font-mono whitespace-nowrap">
                        <div>{m.date}</div>
                        {m.time && <div className="text-[10px] text-slate-400">{m.time}</div>}
                      </td>
                      <td className="p-2 border font-mono font-bold text-sky-700 whitespace-nowrap">
                        {m.refNo}
                      </td>
                      {isAllMode && (
                        <td className="p-2 border font-bold text-slate-800">{m.medicineName}</td>
                      )}
                      <td className="p-2 border whitespace-nowrap">
                        <span className="font-bold text-[10px] uppercase">{m.type}</span>
                      </td>
                      <td className="p-2 border text-center font-mono font-bold text-emerald-600">
                        {m.inQty > 0 ? `+${m.inQty}` : '-'}
                      </td>
                      <td className="p-2 border text-center font-mono font-bold text-rose-600">
                        {m.outQty > 0 ? `-${m.outQty}` : '-'}
                      </td>
                      <td className="p-2 border text-center font-mono font-black text-slate-900 bg-slate-50">
                        {m.balance}
                      </td>
                      <td className="p-2 border text-slate-600 text-[11px]">{m.ket}</td>
                      <td className="p-2 border text-slate-500 font-mono text-[10px] whitespace-nowrap">
                        {m.petugas}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          <div className="grid grid-cols-2 pt-6 text-xs">
            <div />
            <div className="text-center space-y-12">
              <p className="font-semibold text-slate-700">
                {pharmacyProfile.city}, {new Date().toLocaleDateString('id-ID')}<br />
                Penanggung Jawab Teknis Kefarmasian (APJ),
              </p>
              <div>
                <p className="font-extrabold underline text-slate-900">{apjProfile.name}</p>
                <p className="text-[10px] text-slate-600 font-mono">SIPA: {apjProfile.sipa}</p>
                <p className="text-[10px] text-slate-500 font-mono">STRA: {apjProfile.stra}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 4. FAKTUR PENJUALAN RESMI & KWITANSI PEMBAYARAN
  if (mode === 'faktur-penjualan' || mode === 'kwitansi-penjualan') {
    const trxId = searchParams.get('trxId') || '';
    const loggedInStaffName =
      searchParams.get('petugas') || demoGetItem('latisha_user_name') || '';

    let selectedTrx: Transaction | null = null;
    try {
      const parsedTrx = readActivePrintPayload<Transaction>(mode, searchParams);
      if (parsedTrx && (!trxId || parsedTrx.id === trxId)) {
        selectedTrx = parsedTrx;
      }
      if (!selectedTrx) {
        const savedList = demoGetItem('latisha_transactions');
        if (savedList) {
          const list: Transaction[] = JSON.parse(savedList);
          selectedTrx = trxId
            ? list.find((t) => t.id === trxId) || null
            : list[0] || null;
        }
      }
    } catch (e) {}

    if (!selectedTrx) {
      return (
        <div className="bg-slate-100 min-h-screen text-slate-900 p-8 font-sans flex flex-col items-center justify-center">
          <div className="bg-white p-6 rounded-2xl shadow-md border border-slate-200 text-center max-w-sm">
            <h2 className="text-sm font-bold text-slate-800 mb-2">Data Faktur Tidak Ditemukan</h2>
            <p className="text-xs text-slate-500 mb-4">Tidak ada data faktur penjualan yang dapat dicetak saat ini.</p>
            <button onClick={() => window.close()} className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold">
              Tutup Halaman
            </button>
          </div>
        </div>
      );
    }

    const resolvedCustomer =
      !selectedTrx.customerName || selectedTrx.customerName === 'Pelanggan Umum'
        ? 'Reguler'
        : selectedTrx.customerName;

    const petugasAkun = loggedInStaffName || selectedTrx.kasir || apjProfile.name;
    const docSummary = summarizeTransactionForDocument(selectedTrx);
    const paramKeterangan = searchParams.get('keterangan');
    const effectiveKeterangan =
      printKwitansiKeterangan !== null
        ? printKwitansiKeterangan
        : paramKeterangan !== null
        ? paramKeterangan
        : getDefaultKwitansiKeterangan(selectedTrx);
    applyPrintTitle(
      `${activeInvoicePrintType === 'kwitansi' ? 'Kwitansi Pembayaran' : 'Faktur Penjualan'} - ${selectedTrx.id} - ${resolvedCustomer}`
    );

    return (
      <div className="bg-white min-h-screen text-slate-800 p-6 max-w-4xl mx-auto font-sans text-xs">
        {printStyles}
        <div className="no-print bg-slate-900 text-white p-3.5 rounded-2xl mb-6 flex flex-wrap justify-between items-center gap-3 shadow-lg">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
            <span className="font-bold text-xs">
              {activeInvoicePrintType === 'kwitansi' ? 'Kwitansi Pembayaran' : 'Faktur Penjualan Apotek'} · Pratinjau Cetak Mandiri
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => {
                setActiveInvoicePrintType('faktur');
                setTimeout(safePrint, 150);
              }}
              className={`px-4 py-1.5 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer text-xs shadow-sm transition ${
                activeInvoicePrintType === 'faktur'
                  ? 'bg-indigo-600 hover:bg-indigo-700 text-white ring-2 ring-indigo-300'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600'
              }`}
            >
              <Printer className="w-4 h-4" />
              <span>Cetak Faktur</span>
            </button>
            <button
              onClick={() => {
                setActiveInvoicePrintType('kwitansi');
                setTimeout(safePrint, 150);
              }}
              className={`px-4 py-1.5 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer text-xs shadow-sm transition ${
                activeInvoicePrintType === 'kwitansi'
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white ring-2 ring-emerald-300'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600'
              }`}
            >
              <Printer className="w-4 h-4" />
              <span>Cetak Kwitansi</span>
            </button>
            <button
              onClick={() => window.close()}
              className="px-3.5 py-1.5 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-xl font-bold flex items-center gap-1 cursor-pointer text-xs transition"
            >
              <X className="w-4 h-4" />
              <span>Tutup Jendela</span>
            </button>
          </div>
        </div>

        {activeInvoicePrintType === 'kwitansi' ? (
          <div
            id="printable-section"
            className="bg-white p-8 rounded-2xl shadow-xs border-2 border-slate-800 w-full max-w-2xl mx-auto text-slate-900 text-xs leading-relaxed space-y-4"
          >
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
                  : {selectedTrx.id}
                </div>
              </div>

              <div className="grid grid-cols-12 items-center border-b border-dashed border-slate-300 pb-2.5">
                <div className="col-span-4 font-bold text-slate-600 uppercase tracking-wider">
                  DITERIMA Dari
                </div>
                <div className="col-span-8 font-extrabold text-slate-900 text-sm">
                  : {resolvedCustomer}
                </div>
              </div>

              {docSummary.totalJasaPelayanan > 0 && (
                <div className="grid grid-cols-12 items-center border-b border-dashed border-slate-300 pb-2.5">
                  <div className="col-span-4 font-bold text-slate-600 uppercase tracking-wider">
                    Jasa Pelayanan
                  </div>
                  <div className="col-span-8 font-mono font-black text-slate-900 text-sm">
                    : Rp {docSummary.totalJasaPelayanan.toLocaleString('id-ID')}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-12 items-start border-b border-dashed border-slate-300 pb-3">
                <div className="col-span-4 font-bold text-slate-600 uppercase tracking-wider pt-1">
                  Keterangan
                </div>
                <div className="col-span-8">
                  <div className="no-print flex items-start gap-1.5">
                    <span className="font-bold text-slate-900 pt-1.5">:</span>
                    <textarea
                      rows={2}
                      value={effectiveKeterangan}
                      onChange={(e) => setPrintKwitansiKeterangan(e.target.value)}
                      placeholder="Ketik keterangan kwitansi..."
                      className="w-full p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none resize-y"
                    />
                  </div>
                  <div className="hidden print:block font-semibold text-slate-900 whitespace-pre-wrap leading-relaxed">
                    : {effectiveKeterangan.trim() || '-'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-12 items-center border-b border-dashed border-slate-300 pb-2.5">
                <div className="col-span-4 font-bold text-slate-600 uppercase tracking-wider">
                  Nilai Tagihan
                </div>
                <div className="col-span-8">
                  <span className="inline-block px-4 py-1.5 bg-slate-100 border-2 border-slate-800 rounded font-mono font-black text-base text-slate-900">
                    Rp {selectedTrx.total.toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-12 items-start border-b border-dashed border-slate-300 pb-3">
                <div className="col-span-4 font-bold text-slate-600 uppercase tracking-wider pt-1">
                  Terbilang
                </div>
                <div className="col-span-8 p-2.5 bg-slate-50 border border-slate-300 rounded italic font-bold text-slate-900">
                  # {getTerbilang(selectedTrx.total)} #
                </div>
              </div>
            </div>

            {/* TANGGAL & TANDA TANGAN PETUGAS SESUAI AKUN */}
            <div className="mt-10 pt-4 flex justify-end">
              <div className="w-72 text-center">
                <p className="text-[11px] font-semibold text-slate-700">
                  {pharmacyProfile.city || 'Tangerang'}, {selectedTrx.date}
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
                  {petugasAkun}
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div
            id="printable-section"
            className="bg-white p-8 rounded-2xl shadow-xs border border-slate-300 w-full text-slate-900 text-xs leading-relaxed space-y-4"
          >
            {/* KOP APOTEK RESMI */}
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
                  No: <strong>{selectedTrx.id}</strong>
                </div>
              </div>
            </div>

            {/* Info Header */}
            <div className="grid grid-cols-2 gap-4 mb-4 bg-slate-50 p-3 rounded-lg border border-slate-200 text-[11px]">
              <div>
                <p className="text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">
                  KEPADA YTH. (PEMESAN / FASKES):
                </p>
                <p className="font-bold text-slate-900 text-sm">
                  {resolvedCustomer}
                </p>
                {selectedTrx.customerAddress && (
                  <p className="text-slate-600 mt-0.5">{selectedTrx.customerAddress}</p>
                )}
                {selectedTrx.customerPhone && (
                  <p className="text-slate-600">Telp: {selectedTrx.customerPhone}</p>
                )}
              </div>

              <div className="space-y-1 text-right">
                <div className="flex justify-between">
                  <span className="text-slate-500">Tanggal Faktur:</span>
                  <strong className="text-slate-800">{selectedTrx.date}</strong>
                </div>
                {selectedTrx.dueDate && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Jatuh Tempo:</span>
                    <strong className="text-amber-700">{selectedTrx.dueDate}</strong>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500">Syarat Pembayaran:</span>
                  <strong>{selectedTrx.term || 'Tunai / COD'}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Petugas / Kasir:</span>
                  <strong>{selectedTrx.kasir}</strong>
                </div>
                {selectedTrx.doctorName && selectedTrx.doctorName.trim().toLowerCase() !== 'internal' && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Dokter/Petugas Pemeriksa:</span>
                    <strong className="text-slate-800">{selectedTrx.doctorName}</strong>
                  </div>
                )}
              </div>
            </div>

            {/* Tabel Rincian */}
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
                    <td className="border border-slate-300 p-1.5 font-bold text-slate-800">
                      <div>{it.name}</div>
                      {((Number(it.tuslah) || 0) > 0 || (Number(it.embalase) || 0) > 0) && (
                        <div className="text-[9px] font-semibold text-teal-700">
                          {(Number(it.tuslah) || 0) > 0
                            ? `Tuslah Rp ${(Number(it.tuslah) || 0).toLocaleString('id-ID')}`
                            : ''}
                          {(Number(it.tuslah) || 0) > 0 && (Number(it.embalase) || 0) > 0
                            ? ' · '
                            : ''}
                          {(Number(it.embalase) || 0) > 0
                            ? `Embalase Rp ${(Number(it.embalase) || 0).toLocaleString('id-ID')}`
                            : ''}
                        </div>
                      )}
                    </td>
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

            {/* Ringkasan */}
            <div className="flex justify-between items-start gap-6 mb-6 text-[11px]">
              <div className="flex-1 space-y-2">
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <p className="font-bold text-slate-700">Terbilang:</p>
                  <p className="italic font-semibold text-slate-900 mt-0.5">
                    # {getTerbilang(selectedTrx.total)} #
                  </p>
                </div>

                <div className="text-[10px] text-slate-500 space-y-0.5">
                  <p><strong>Ketentuan Faktur:</strong></p>
                  <p>1. Barang yang sudah diterima dalam kondisi baik tidak dapat dikembalikan tanpa persetujuan.</p>
                  <p>2. Pembayaran via transfer harap ke Rekening Resmi: <strong>SEABANK 9015-5031-5849 a/n Mardin, BRI 7704-0101-3765-531 a/n Mardin</strong>.</p>
                </div>
              </div>

              <div className="w-64 space-y-1 text-slate-700 border border-slate-300 p-3 rounded bg-slate-50">
                {(() => {
                  const resolvedDpp =
                    selectedTrx.dpp ||
                    selectedTrx.total -
                      (selectedTrx.ppn || 0) -
                      (selectedTrx.shippingFee || 0) -
                      (selectedTrx.pembulatan || 0);
                  const totalDisc = Number(selectedTrx.discount) || 0;
                  return (
                    <>
                      {totalDisc > 0 && (
                        <>
                          <div className="flex justify-between">
                            <span>Subtotal:</span>
                            <span className="font-mono">Rp {(resolvedDpp + totalDisc).toLocaleString('id-ID')}</span>
                          </div>
                          <div className="flex justify-between text-rose-700">
                            <span>Total Diskon:</span>
                            <span className="font-mono">- Rp {totalDisc.toLocaleString('id-ID')}</span>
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
                {selectedTrx.ppn ? (
                  <div className="flex justify-between">
                    <span>PPN 11%:</span>
                    <span className="font-mono">Rp {selectedTrx.ppn.toLocaleString('id-ID')}</span>
                  </div>
                ) : null}
                {selectedTrx.shippingFee ? (
                  <div className="flex justify-between">
                    <span>Est. Ongkir:</span>
                    <span className="font-mono">Rp {selectedTrx.shippingFee.toLocaleString('id-ID')}</span>
                  </div>
                ) : null}
                {selectedTrx.pembulatan ? (
                  <div className="flex justify-between text-slate-600">
                    <span>Pembulatan:</span>
                    <span className="font-mono">+ Rp {selectedTrx.pembulatan.toLocaleString('id-ID')}</span>
                  </div>
                ) : null}
                <div className="flex justify-between font-black text-slate-900 border-t border-slate-300 pt-1 text-xs">
                  <span>TOTAL FAKTUR:</span>
                  <span className="font-mono text-emerald-800">Rp {selectedTrx.total.toLocaleString('id-ID')}</span>
                </div>
              </div>
            </div>

            {/* 3 Kolom Tanda Tangan */}
            <div className="grid grid-cols-3 gap-4 text-center text-[10px] pt-4 border-t border-slate-300">
              <div>
                <p className="font-bold text-slate-700">Yang Menerima / Faskes Pemesan,</p>
                <div className="h-16 flex items-end justify-center">
                  <p className="text-slate-400 italic text-[9px]">(Stempel & Tanda Tangan)</p>
                </div>
                <p className="font-bold text-slate-900 border-t border-slate-400 pt-1">
                  {resolvedCustomer}
                </p>
              </div>

              <div>
                <p className="font-bold text-slate-700">Petugas Gudang / Kasir,</p>
                <div className="h-16 flex items-end justify-center">
                  <p className="text-slate-400 italic text-[9px]">(Tanda Tangan)</p>
                </div>
                <p className="font-bold text-slate-900 border-t border-slate-400 pt-1">
                  {selectedTrx.kasir}
                </p>
              </div>

              <div>
                <p className="font-bold text-slate-700">Apoteker Pengelola Apotek (APJ),</p>
                <div className="h-16 flex items-end justify-center">
                  <p className="text-indigo-600 font-mono font-bold text-[9px]">Latisha Farma APJ Seal</p>
                </div>
                <p className="font-bold text-slate-900 border-t border-slate-400 pt-1">
                  {apjProfile.name}
                </p>
                <p className="text-[9px] text-slate-600 font-mono">SIPA: {apjProfile.sipa}</p>
                <p className="text-[9px] text-slate-500 font-mono">STRA: {apjProfile.stra}</p>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // 5. RESUME RME, SALINAN RESEP (COPY RX / APOGRAPH), ATAU SURAT SAKIT
  if (mode === 'rme' || mode === 'copy-resep' || mode === 'surat-sakit') {
    interface RmePrintRecord extends RMERecord {
      _printMeta?: {
        examinerCreds?: ReturnType<typeof resolveExaminerCredentials>;
        patientAddress?: string;
        patientPhone?: string;
        patientAllergy?: string;
      };
    }

    const rmeId = (searchParams.get('rmeId') || '').trim();
    let record: RmePrintRecord | null = null;

    try {
      const deletedRmeSet = getDeletedIdsSet('rme_records');
      const parsedActive = readActivePrintPayload<RmePrintRecord>(mode, searchParams);
      if (parsedActive) {
        const parsedId = String(parsedActive?.id || '').trim();
        if (parsedId && !deletedRmeSet.has(parsedId) && (!rmeId || parsedId === rmeId)) {
          record = parsedActive;
        }
      }
      if (!record) {
        const savedList = demoGetItem('latisha_rme_records');
        const rawList: RMERecord[] = savedList ? JSON.parse(savedList) : INITIAL_RME_RECORDS;
        const list = rawList.filter((r) => r?.id && !deletedRmeSet.has(String(r.id).trim()));
        if (rmeId) {
          record = list.find((r) => String(r.id).trim() === rmeId) || null;
        } else {
          record = list[0] || null;
        }
      }
    } catch (e) {
      if (rmeId) {
        record = INITIAL_RME_RECORDS.find((r) => r.id === rmeId) || null;
      } else {
        record = INITIAL_RME_RECORDS[0] || null;
      }
    }

    if (!record) {
      return (
        <div className="bg-slate-100 min-h-screen text-slate-900 p-8 font-sans flex flex-col items-center justify-center">
          <div className="bg-white p-6 rounded-2xl shadow-md border border-slate-200 text-center max-w-sm">
            <h2 className="text-sm font-bold text-slate-800 mb-2">Data Rekam Medis Tidak Ditemukan</h2>
            <p className="text-xs text-slate-500 mb-4">
              {rmeId
                ? `Dokumen RME (${rmeId}) tidak ditemukan atau belum termuat. Silakan tutup dan klik tombol cetak kembali dari halaman RME.`
                : 'Tidak ada catatan RME yang dipilih untuk dicetak saat ini.'}
            </p>
            <button onClick={() => window.close()} className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold">
              Tutup Halaman
            </button>
          </div>
        </div>
      );
    }

    const lookupPatientForRx = (rmId: string, patientName: string): Patient | null => {
      try {
        const saved = demoGetItem('latisha_patients');
        const list: Patient[] = saved ? JSON.parse(saved) : INITIAL_PATIENTS;
        return list.find((p) => p.id === rmId || p.name.toLowerCase() === patientName.toLowerCase()) || null;
      } catch {
        return INITIAL_PATIENTS.find((p) => p.id === rmId || p.name.toLowerCase() === patientName.toLowerCase()) || null;
      }
    };

    const patientInfo = lookupPatientForRx(record.rmId, record.patientName);
    const patientAddress =
      record._printMeta?.patientAddress ||
      patientInfo?.address ||
      `${pharmacyProfile.city} (Sesuai Data Rekam Medis)`;
    const patientPhone = record._printMeta?.patientPhone || patientInfo?.phone || '-';
    const patientAllergy =
      record._printMeta?.patientAllergy ||
      patientInfo?.allergy ||
      'Tidak ada riwayat alergi obat';

    let savedStaffForRme: Staff[] = INITIAL_STAFF;
    let savedDoctorsForRme: any[] = [];
    try {
      const sRaw = demoGetItem('latisha_staff');
      if (sRaw) savedStaffForRme = JSON.parse(sRaw);
    } catch {}
    try {
      const dRaw = demoGetItem('latisha_doctors');
      if (dRaw) savedDoctorsForRme = JSON.parse(dRaw);
    } catch {}

    const rmeExaminerCreds =
      record._printMeta?.examinerCreds ||
      resolveExaminerCredentials(record.doctorName, {
        staffList: savedStaffForRme,
        doctors: savedDoctorsForRme,
        dpjProfile
      });
    const rmeDocPrefix =
      mode === 'rme'
        ? 'Resume RME'
        : mode === 'copy-resep'
        ? 'Salinan Resep'
        : 'Surat Keterangan Sakit';
    applyPrintTitle(
      `${rmeDocPrefix} - ${record.patientName || 'Pasien'} - ${record.rmId || record.id} - ${record.date || ''}`
    );

    return (
      <div className="bg-white min-h-screen text-slate-800 p-6 max-w-4xl mx-auto font-sans text-xs">
        {printStyles}
        {renderFloatingTopBar(
          mode === 'rme'
            ? 'Resume e-RME Pasien'
            : mode === 'copy-resep'
            ? 'Salinan Resep (Copy Rx / Apograph)'
            : 'Surat Keterangan Sakit'
        )}

        <div
          id="printable-section"
          className="space-y-6 border border-slate-300 p-8 rounded-2xl bg-white shadow-xs text-xs"
        >
          {/* Header Terintegrasi Profil Apotek, APJ, dan DPJ */}
          <div className="border-b-2 border-slate-900 pb-4">
            <div className="flex items-center justify-between gap-4">
              {pharmacyProfile.logoUrl ? (
                <div className="w-16 h-16 shrink-0 flex items-center justify-center">
                  <img
                    src={
                      pharmacyProfile.logoUrl ||
                      (hasLocalServerBackend()
                        ? '/api/facility-logo'
                        : `${import.meta.env.BASE_URL}assets/aistudio/logo_resmi_apotek_673c56f0.png`)
                    }
                    onError={(e) => {
                      e.currentTarget.onerror = null;
                      e.currentTarget.src = `${import.meta.env.BASE_URL}assets/aistudio/logo_resmi_apotek_673c56f0.png`;
                    }}
                    alt="Logo Faskes"
                    className="w-16 h-16 object-contain"
                  />
                </div>
              ) : (
                <div className="w-16 shrink-0" />
              )}
              <div className="flex-1 text-center">
                <h2 className="text-base font-black tracking-wider text-slate-900 uppercase">
                  {pharmacyProfile.name}
                </h2>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  {pharmacyFullAddress} · Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
                </p>
                <p className="text-[10px] text-slate-600 font-mono">
                  {formatPharmacyLegalInfo(pharmacyProfile)}
                </p>
              </div>
              <div className="w-16 shrink-0" />
            </div>
            <div className="text-center">
              <div className="mt-2 inline-block px-4 py-1 bg-sky-50 text-sky-900 rounded-full font-black text-xs uppercase border border-sky-200">
                {mode === 'rme'
                  ? 'RESUME REKAM MEDIS PASIEN'
                  : mode === 'copy-resep'
                  ? 'SALINAN RESEP (COPY RESEP / APOGRAPH)'
                  : 'SURAT KETERANGAN ISTIRAHAT SAKIT'}
              </div>
            </div>
          </div>

          {mode === 'rme' ? (
            <>
              <div className="grid grid-cols-2 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs">
                <div>
                  <span className="text-[10px] text-slate-400 font-bold uppercase">Identitas Pasien</span>
                  <div className="font-bold text-sm text-slate-900 mt-0.5">{record.patientName}</div>
                  <div className="font-mono text-slate-600 mt-0.5">
                    No. RM: <strong>{record.rmId}</strong> · {record.gender}, {record.age} tahun
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-slate-400 font-bold uppercase">Waktu Pemeriksaan</span>
                  <div className="font-bold text-slate-800 mt-0.5">{record.date} · {record.time} WIB</div>
                  <div className="text-slate-600">Dokter/Petugas Pemeriksa: <strong>{rmeExaminerCreds.name}</strong></div>
                </div>
              </div>

              {record.assignedStaff && record.assignedStaff.length > 0 && (
                <div className="p-3 bg-indigo-50/60 rounded-xl border border-indigo-200 text-xs">
                  <span className="text-[10px] text-indigo-900 font-bold uppercase block mb-1">
                    Tim Petugas Medis Bertugas:
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {record.assignedStaff.map((st, i) => (
                      <span
                        key={i}
                        className="bg-white px-2 py-1 rounded-md border border-indigo-200 text-indigo-950 text-[10px] font-medium"
                      >
                        <strong>{st.staffName}</strong> ({st.role})
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="border border-slate-200 p-3 rounded-xl bg-slate-50 font-mono text-xs flex flex-wrap gap-4 justify-between">
                <span>TD: <strong>{record.vitalSign?.td && record.vitalSign.td !== '-' ? `${record.vitalSign.td} mmHg` : '-'}</strong></span>
                <span>Suhu: <strong>{record.vitalSign?.suhu && record.vitalSign.suhu > 0 ? `${record.vitalSign.suhu}°C` : '-'}</strong></span>
                <span>Nadi: <strong>{record.vitalSign?.nadi && record.vitalSign.nadi > 0 ? `${record.vitalSign.nadi} bpm` : '-'}</strong></span>
                <span>SpO2: <strong>{record.vitalSign?.spo2 && record.vitalSign.spo2 > 0 ? `${record.vitalSign.spo2}%` : '-'}</strong></span>
                {record.vitalSign?.bb ? <span>BB: <strong>{record.vitalSign.bb} kg</strong></span> : null}
              </div>

              <div className="space-y-3">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <strong className="text-sky-800 block text-[11px] mb-0.5 font-extrabold uppercase">
                    S - Subjective:
                  </strong>
                  <p className="text-slate-700">{record.soapS}</p>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <strong className="text-sky-800 block text-[11px] mb-0.5 font-extrabold uppercase">
                    O - Objective:
                  </strong>
                  <p className="text-slate-700">{record.soapO}</p>
                </div>
                <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200">
                  <strong className="text-emerald-900 block text-[11px] mb-0.5 font-extrabold uppercase">
                    A - Assessment (Diagnosis ICD-10):
                  </strong>
                  <p className="font-extrabold text-emerald-950 text-sm">{record.soapA}</p>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <strong className="text-sky-800 block text-[11px] mb-0.5 font-extrabold uppercase">
                    P - Plan (Rencana Terapi &amp; Edukasi):
                  </strong>
                  <p className="text-slate-700">{record.soapP || 'Edukasi dan terapi farmakologis sesuai resep.'}</p>
                </div>
              </div>

              {/* Therapy / Prescription Table — 100% sinkron dengan pratinjau RME */}
              <div className="space-y-2">
                <h5 className="font-black text-xs text-slate-800 uppercase tracking-wider">
                  Resep Obat yang Diterbitkan (Therapy):
                </h5>
                <table className="w-full text-left text-xs border border-collapse">
                  <thead className="bg-slate-100 font-bold text-slate-700">
                    <tr>
                      <th className="p-2 border">Nama Obat</th>
                      <th className="p-2 border w-20 text-center">Jumlah</th>
                      <th className="p-2 border">Signa / Aturan Minum</th>
                    </tr>
                  </thead>
                  <tbody>
                    {record.prescription && record.prescription.length > 0 ? (
                      record.prescription.map((item, idx) => {
                        const isRacik = isRacikanPrescriptionItem(item);
                        const bulletLines = isRacik ? getRacikanIngredientBulletLines(item) : [];
                        return (
                          <tr key={idx} className="border-b">
                            <td className="p-2 border font-bold">
                              {isRacik && bulletLines.length > 0 ? (
                                <div className="space-y-0.5">
                                  {bulletLines.map((line, i) => (
                                    <div key={i} className="leading-snug">
                                      • {line}
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                item.name
                              )}
                            </td>
                            <td className="p-2 border text-center font-mono font-bold">
                              {item.qty} {item.unit}
                            </td>
                            <td className="p-2 border italic">
                              {item.isAlkesBmhp
                                ? item.dosage?.trim() || 'Pemakaian ALK / BMHP'
                                : formatPrescriptionSignaAndWaktu(item)}
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td colSpan={3} className="p-3 text-center text-slate-400 italic">
                          Tidak ada obat yang diresepkan pada kunjungan ini.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : mode === 'copy-resep' ? (
            /* FORMAT BAKU SALINAN RESEP (COPY RX / APOGRAPH) SESUAI DOKUMEN PRATINJAU */
            <div className="space-y-4 text-xs text-slate-900">
              {/* 1. INSCRIPTIO: Identitas Administratif Resep, Dokter & Pasien */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-300 text-[11px]">
                <div className="space-y-1 border-b sm:border-b-0 sm:border-r border-slate-300 pb-2 sm:pb-0 sm:pr-3">
                  <div className="text-[10px] font-black uppercase tracking-wider text-indigo-900 mb-1">
                    I. Inscriptio (Asal Resep &amp; Dokter/Petugas Penulis)
                  </div>
                  <div className="grid grid-cols-12">
                    <span className="col-span-5 text-slate-600 font-semibold">No. Salinan Resep</span>
                    <span className="col-span-7 font-mono font-black text-slate-900">: CRX/{record.id}</span>
                  </div>
                  <div className="grid grid-cols-12">
                    <span className="col-span-5 text-slate-600 font-semibold">Dari Pemeriksa</span>
                    <span className="col-span-7 font-bold text-slate-900">: {rmeExaminerCreds.name}</span>
                  </div>
                  <div className="grid grid-cols-12">
                    <span className="col-span-5 text-slate-600 font-semibold">No. {rmeExaminerCreds.regLabel}</span>
                    <span className="col-span-7 font-mono text-slate-800">: {rmeExaminerCreds.regNumber}</span>
                  </div>
                  <div className="grid grid-cols-12">
                    <span className="col-span-5 text-slate-600 font-semibold">Tertanggal Resep</span>
                    <span className="col-span-7 font-mono font-bold text-slate-900">: {record.date} ({record.time} WIB)</span>
                  </div>
                  <div className="grid grid-cols-12">
                    <span className="col-span-5 text-slate-600 font-semibold">Tgl. Copy Resep</span>
                    <span className="col-span-7 font-mono text-slate-800">: {record.date}</span>
                  </div>
                </div>

                <div className="space-y-1 sm:pl-1">
                  <div className="text-[10px] font-black uppercase tracking-wider text-indigo-900 mb-1">
                    II. Identitas Lengkap Pasien (Pro)
                  </div>
                  <div className="grid grid-cols-12">
                    <span className="col-span-4 text-slate-600 font-semibold">Pro (Pasien)</span>
                    <span className="col-span-8 font-black text-slate-900">: {record.patientName} ({record.rmId})</span>
                  </div>
                  <div className="grid grid-cols-12">
                    <span className="col-span-4 text-slate-600 font-semibold">Umur / JK</span>
                    <span className="col-span-8 font-bold text-slate-800">
                      : {record.age} Tahun / {record.gender}
                      {record.vitalSign?.bb ? ` · BB: ${record.vitalSign.bb} kg` : ''}
                    </span>
                  </div>
                  <div className="grid grid-cols-12">
                    <span className="col-span-4 text-slate-600 font-semibold">Alamat</span>
                    <span className="col-span-8 text-slate-800 truncate" title={patientAddress}>: {patientAddress}</span>
                  </div>
                  <div className="grid grid-cols-12">
                    <span className="col-span-4 text-slate-600 font-semibold">No. Telp</span>
                    <span className="col-span-8 font-mono text-slate-800">: {patientPhone}</span>
                  </div>
                  <div className="grid grid-cols-12">
                    <span className="col-span-4 text-slate-600 font-semibold">Alergi Obat</span>
                    <span className="col-span-8 font-bold text-rose-700">: {patientAllergy}</span>
                  </div>
                </div>
              </div>

              {/* 2. INVOCATIO (R/), PRAESCRIPTIO / ORDONATIO, SIGNATURA (S), & SUBSCRIPTIO (det) */}
              <div className="border-2 border-slate-900 rounded-2xl p-5 bg-white space-y-4 min-h-[250px] flex flex-col justify-between">
                <div className="space-y-4">
                  {record.prescription && record.prescription.length > 0 ? (
                    record.prescription.map((item, idx) => {
                      const romanQty = toRomanNumeral(item.qty);
                      const signa = formatCopyResepSigna(item);
                      return (
                        <div key={idx} className="pb-3 border-b border-dashed border-slate-300 last:border-b-0">
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-start gap-3 flex-1">
                              {/* Invocatio: Tanda R/ */}
                              <span className="font-serif italic font-black text-lg text-slate-900 leading-none select-none pt-0.5">
                                R/
                              </span>
                              <div className="flex-1 space-y-1">
                                {/* Praescriptio / Ordonatio: Nama Sediaan + Numero Angka Romawi */}
                                <div className="flex flex-wrap items-baseline justify-between gap-2">
                                  <div className="font-bold text-sm text-slate-900">
                                    {(() => {
                                      const isRacik = isRacikanPrescriptionItem(item);
                                      const bulletLines = isRacik ? getRacikanIngredientBulletLines(item) : [];
                                      if (isRacik && bulletLines.length > 0) {
                                        return (
                                          <div className="space-y-0.5">
                                            {bulletLines.map((line, i) => (
                                              <div key={i} className="leading-snug">
                                                • {line}
                                              </div>
                                            ))}
                                          </div>
                                        );
                                      }
                                      return item.name;
                                    })()}
                                  </div>
                                  <span className="font-serif font-black text-sm text-slate-900 tracking-wide">
                                    No. {romanQty}{' '}
                                    <span className="font-sans font-normal text-[11px] text-slate-600">
                                      ({item.qty} {item.unit})
                                    </span>
                                  </span>
                                </div>

                                {/* Signatura: Simbol S + Aturan Pakai Latin & Indonesia */}
                                <div className="pl-3 flex flex-wrap items-baseline gap-2 text-slate-800">
                                  <span className="font-serif italic font-black text-sm text-slate-900">
                                    ∫
                                  </span>
                                  <span className="font-mono font-bold text-xs text-indigo-950">
                                    {signa.latin}
                                  </span>
                                  <span className="text-[11px] text-slate-700 italic">
                                    — ({signa.clearText}{item.notes ? ` · ${item.notes}` : ''})
                                  </span>
                                </div>

                                {/* Garis Penutup Setiap R/ + Paraf */}
                                <div className="pt-1.5 flex items-center gap-2">
                                  <div className="flex-1 border-b border-slate-400" />
                                  <span className="text-[9px] font-mono text-slate-500 italic">paraf</span>
                                </div>
                              </div>
                            </div>

                            {/* Keterangan Penyerahan Salinan Resep (det / nedet) */}
                            <div className="shrink-0 text-right pl-2">
                              <span className="inline-block px-2.5 py-1 rounded border border-slate-800 bg-slate-100 font-serif italic font-black text-xs text-slate-900">
                                det orig
                              </span>
                              <span className="block text-[9px] text-slate-500 mt-0.5 font-mono">
                                (Sudah diserahkan)
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="py-12 text-center text-slate-400 italic">
                      Tidak ada item obat pada resep kunjungan ini.
                    </div>
                  )}
                </div>

                {/* Tanda Penutup Salinan Resep: p.c.c (Pro Copia Conform) */}
                <div className="pt-4 border-t-2 border-slate-800 flex items-center justify-between text-xs">
                  <div className="text-[10px] text-slate-600">
                    <div>
                      <strong>Diagnosa Klinis (ICD-10):</strong> {record.soapA}
                    </div>
                  </div>
                  <div className="text-right shrink-0 pl-4">
                    <span className="font-serif italic font-black text-base tracking-widest text-slate-900 border-2 border-slate-900 px-3 py-0.5 rounded">
                      p. c. c
                    </span>
                    <span className="block text-[9px] text-slate-600 font-semibold mt-0.5">
                      (Pro Copia Conform / Sesuai Aslinya)
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4 py-4 text-xs leading-relaxed">
              <p>
                Yang bertanda tangan di bawah ini, Dokter/Petugas Pemeriksa <strong>{pharmacyProfile.name}</strong> ({rmeExaminerCreds.name} · {rmeExaminerCreds.roleLabel}) menerangkan bahwa:
              </p>
              <div className="pl-6 space-y-1.5 font-medium">
                <div className="grid grid-cols-4">
                  <span className="text-slate-500">Nama Pasien</span>
                  <span className="col-span-3 font-bold text-slate-900">: {record.patientName}</span>
                </div>
                <div className="grid grid-cols-4">
                  <span className="text-slate-500">No. Rekam Medis</span>
                  <span className="col-span-3 font-mono font-bold">: {record.rmId}</span>
                </div>
                <div className="grid grid-cols-4">
                  <span className="text-slate-500">Umur / Gender</span>
                  <span className="col-span-3">: {record.age} tahun / {record.gender}</span>
                </div>
                <div className="grid grid-cols-4">
                  <span className="text-slate-500">Diagnosis Medis</span>
                  <span className="col-span-3 font-bold text-emerald-800">: {record.soapA}</span>
                </div>
              </div>

              <p>
                Berdasarkan hasil pemeriksaan klinis kami, yang bersangkutan dalam keadaan <strong>SAKIT</strong> dan memerlukan istirahat selama <strong>2 (dua) hari</strong> terhitung sejak tanggal <strong>{record.date}</strong> sampai dengan <strong>{new Date(Date.now() + 86400000).toISOString().split('T')[0]}</strong>.
              </p>
              <p>Demikian surat keterangan ini dibuat dengan sebenarnya untuk dipergunakan sebagaimana mestinya.</p>
            </div>
          )}

          {/* Signature Block: Copy Resep (APJ p.c.c only) vs RME / Surat Sakit */}
          {mode === 'copy-resep' ? (
            <div className="grid grid-cols-2 pt-4 text-xs gap-4">
              <div />
              <div className="text-center space-y-12">
                <p className="font-semibold text-slate-700">
                  {pharmacyProfile.city}, {record.date}<br />
                  Disalin Sesuai Aslinya (p.c.c) Oleh Apoteker (APJ),
                </p>
                <div>
                  <p className="font-extrabold underline text-slate-900">{apjProfile.name}</p>
                  <p className="text-[10px] text-slate-600 font-mono">SIPA: {apjProfile.sipa}</p>
                  <p className="text-[10px] text-slate-500 font-mono">STRA: {apjProfile.stra}</p>
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 pt-6 text-xs">
              <div />
              <div className="text-center space-y-14">
                <p className="font-semibold text-slate-700">
                  {pharmacyProfile.city}, {record.date}<br />
                  Dokter/Petugas Pemeriksa,
                </p>
                <div>
                  <p className="font-extrabold underline text-slate-900">{rmeExaminerCreds.name}</p>
                  <p className="text-[10px] text-slate-600 font-mono">{rmeExaminerCreds.regLabel}: {rmeExaminerCreds.regNumber}</p>
                  {rmeExaminerCreds.orgLabel && (
                    <p className="text-[10px] text-slate-500 font-mono">{rmeExaminerCreds.orgLabel}</p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // 5B. FORM RM MANUAL (LEMBAR PEMERIKSAAN RME - SOAP TULIS TANGAN + KOLOM RESEP)
  if (mode === 'rme-manual') {
    interface ManualRMEPrintPayload {
      printedDate: string;
      printedTime: string;
      queueNomor: string;
      queueStatus: string;
      checkinTime: string;
      source: string;
      serviceType: string;
      patient: {
        rmId: string;
        name: string;
        husbandName?: string;
        nik?: string;
        age: number;
        gender: string;
        birthDate?: string;
        phone?: string;
        address?: string;
        category?: string;
        bpjsNo?: string;
        ihsNumber?: string;
        allergy?: string;
      };
      vital: {
        td?: string;
        suhu?: number;
        nadi?: number;
        spo2?: number;
        bb?: number;
        tb?: number;
        respirasi?: number;
      };
      initialComplaint?: string;
      doctor: {
        id?: string;
        name: string;
        sip?: string;
        specialization?: string;
      };
      assignedStaff?: Array<{ staffId?: string; staffName: string; role: string }>;
      soap?: {
        s?: string;
        o?: string;
        a?: string;
        p?: string;
        selectedIcds?: ICD10Item[];
      };
      prescription?: PrescriptionItem[];
      labRecords?: Array<{
        id: string;
        date: string;
        time?: string;
        conclusion?: string;
        items: Array<{
          parameter: string;
          result: string;
          unit?: string;
          referenceRange?: string;
          status?: string;
        }>;
      }>;
    }

    const nomorParam = searchParams.get('nomor') || '';
    const rmIdParam = searchParams.get('rmId') || '';
    let payload: ManualRMEPrintPayload | null = null;

    try {
      const parsed = readActivePrintPayload<ManualRMEPrintPayload>('rme-manual', searchParams);
      if (
        parsed &&
        parsed.patient &&
        (!nomorParam || parsed.queueNomor === nomorParam) &&
        (!rmIdParam || parsed.patient.rmId === rmIdParam)
      ) {
        payload = parsed;
      }
    } catch {
      payload = null;
    }

    // Fallback: build directly from queue + patients master if direct URL reload occurred
    if (!payload) {
      try {
        const savedQueueRaw = demoGetItem('latisha_queue');
        const queueList: PatientQueue[] = savedQueueRaw ? JSON.parse(savedQueueRaw) : [];
        const matchedQ =
          queueList.find((q) => (nomorParam && q.nomor === nomorParam) || (rmIdParam && q.rmId === rmIdParam)) ||
          (!nomorParam && !rmIdParam ? queueList[0] || null : null);

        const savedPatientsRaw = demoGetItem('latisha_patients');
        const patList: Patient[] = savedPatientsRaw ? JSON.parse(savedPatientsRaw) : INITIAL_PATIENTS;
        const matchedP = matchedQ
          ? patList.find(
              (p) =>
                p.id === matchedQ.rmId ||
                p.noRm === matchedQ.rmId ||
                p.name.toLowerCase() === matchedQ.name.toLowerCase()
            ) || null
          : patList.find((p) => rmIdParam && (p.id === rmIdParam || p.noRm === rmIdParam)) || null;

        if (matchedQ || matchedP) {
          let staffPool: Staff[] = [];
          try {
            const rawStaff = demoGetItem('latisha_staff');
            if (rawStaff) staffPool = JSON.parse(rawStaff);
          } catch {}
          const matchedStaffEx = matchedQ?.doctorName
            ? staffPool.find(
                (s) =>
                  s.id === matchedQ.examinerStaffId ||
                  s.name.trim().toLowerCase() === matchedQ.doctorName.trim().toLowerCase()
              )
            : undefined;
          const now = new Date();
          payload = {
            printedDate: now.toISOString().split('T')[0],
            printedTime: now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
            queueNomor: matchedQ?.nomor || '-',
            queueStatus: matchedQ?.status || 'Diperiksa',
            checkinTime: matchedQ?.checkinTime || '-',
            source: matchedQ?.source || 'Pendaftaran Langsung (Walk-in)',
            serviceType: matchedQ?.serviceType || 'Poli Umum',
            patient: {
              rmId: matchedQ?.rmId || matchedP?.id || '-',
              name: matchedQ?.name || matchedP?.name || '-',
              husbandName: matchedP?.husbandName || '',
              nik: matchedP?.nik || '',
              age: matchedQ?.age ?? matchedP?.age ?? 0,
              gender: matchedQ?.gender || matchedP?.gender || '-',
              birthDate: matchedP?.birthDate || '',
              phone: matchedP?.phone || '',
              address: matchedP?.address || '',
              category: matchedP?.category || 'Pasien Praktik',
              bpjsNo: matchedP?.bpjsNo || '',
              ihsNumber: matchedP?.ihsNumber || '',
              allergy: matchedP?.allergy || 'Tidak Ada Riwayat Alergi'
            },
            vital: matchedQ?.vital || { td: '', suhu: undefined, nadi: undefined, spo2: undefined },
            initialComplaint: matchedQ?.complaint || '',
            doctor: {
              name: matchedQ?.doctorName || dpjProfile.name,
              sip:
                matchedStaffEx?.sipNumber ||
                matchedStaffEx?.sipbNumber ||
                matchedStaffEx?.estrNumber ||
                dpjProfile.sip,
              specialization:
                matchedQ?.examinerRole ||
                matchedStaffEx?.role ||
                dpjProfile.specialization ||
                'Dokter Umum'
            },
            assignedStaff: [],
            soap: { s: '', o: '', a: '', p: '', selectedIcds: [] },
            prescription: [],
            labRecords: []
          };
        }
      } catch {
        payload = null;
      }
    }

    if (!payload) {
      return (
        <div className="bg-slate-100 min-h-screen text-slate-900 p-8 font-sans flex flex-col items-center justify-center">
          <div className="bg-white p-6 rounded-2xl shadow-md border border-slate-200 text-center max-w-sm">
            <h2 className="text-sm font-bold text-slate-800 mb-2">Data Pasien Ruang Periksa Tidak Ditemukan</h2>
            <p className="text-xs text-slate-500 mb-4">
              Silakan pilih pasien di Ruang Periksa Dokter terlebih dahulu lalu klik Cetak Form RM Manual.
            </p>
            <button
              onClick={() => window.close()}
              className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold cursor-pointer"
            >
              Tutup Halaman
            </button>
          </div>
        </div>
      );
    }

    const pInfo = payload.patient;
    const vit = payload.vital || {};
    const soap = payload.soap || {};
    const selectedIcds = Array.isArray(soap.selectedIcds) ? soap.selectedIcds : [];
    const presList = Array.isArray(payload.prescription) ? payload.prescription : [];
    const assignedStaff = Array.isArray(payload.assignedStaff) ? payload.assignedStaff : [];
    const labList = Array.isArray(payload.labRecords) ? payload.labRecords : [];
    const blankPrescriptionRowsCount = Math.max(4, 7 - presList.length);
    const companionStaff = assignedStaff.find(
      (s) => s.role !== 'Dokter' && s.staffName !== payload?.doctor?.name
    );

    const formattedVisitDate = payload.printedDate
      ? formatDateDDMMYYYY(payload.printedDate)
      : formatDateDDMMYYYY(new Date().toISOString().split('T')[0]);
    const formattedBirthDate = pInfo.birthDate ? formatDateDDMMYYYY(pInfo.birthDate) : '-';

    const hasAllergyRisk =
      Boolean(pInfo.allergy) &&
      !['tidak ada', 'tidak ada riwayat alergi', 'tidak ada alergi', 'nihil', '-'].includes(
        pInfo.allergy!.trim().toLowerCase()
      );

    const renderWritingLines = (count: number) =>
      Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="h-5 border-b border-dotted border-slate-400 print:border-slate-500"
        />
      ));
    applyPrintTitle(
      `Form RME Manual - ${pInfo.name || 'Pasien'} - ${payload.queueNomor || pInfo.rmId} - ${payload.printedDate || ''}`
    );

    return (
      <div className="bg-white min-h-screen text-slate-900 p-4 sm:p-6 max-w-4xl mx-auto font-sans text-xs">
        {printStyles}
        <style>{`
          @page { size: A4 portrait; margin: 9mm 10mm; }
          @media print {
            .manual-rm-box { border-color: #1e293b !important; }
            .manual-rm-subtle { background-color: #f8fafc !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
            .manual-rm-alert { background-color: #fff1f2 !important; border-color: #9f1239 !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
            .manual-rm-section { break-inside: avoid; page-break-inside: avoid; }
          }
        `}</style>
        {renderFloatingTopBar('Form RM Manual — Lembar Pemeriksaan RME (SOAP)')}

        <div
          id="printable-section"
          className="space-y-3 border border-slate-300 p-5 sm:p-6 rounded-2xl bg-white shadow-xs text-[11px] leading-snug"
        >
          {/* KOP RESMI FASKES */}
          <div className="border-b-2 border-slate-900 pb-2.5">
            <div className="flex items-center justify-between gap-3">
              {pharmacyProfile.logoUrl ? (
                <div className="w-14 h-14 shrink-0 flex items-center justify-center">
                  <img
                    src={
                      pharmacyProfile.logoUrl ||
                      (hasLocalServerBackend()
                        ? '/api/facility-logo'
                        : `${import.meta.env.BASE_URL}assets/aistudio/logo_resmi_apotek_673c56f0.png`)
                    }
                    onError={(e) => {
                      e.currentTarget.onerror = null;
                      e.currentTarget.src = `${import.meta.env.BASE_URL}assets/aistudio/logo_resmi_apotek_673c56f0.png`;
                    }}
                    alt="Logo Faskes"
                    className="w-14 h-14 object-contain"
                  />
                </div>
              ) : (
                <div className="w-14 shrink-0" />
              )}
              <div className="flex-1 text-center">
                <h2 className="text-sm sm:text-base font-black tracking-wider text-slate-900 uppercase">
                  {pharmacyProfile.name}
                </h2>
                <p className="text-[10px] text-slate-700 mt-0.5">
                  {pharmacyFullAddress} · Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
                </p>
                <p className="text-[9.5px] text-slate-600 font-mono">
                  {formatPharmacyLegalInfo(pharmacyProfile)}
                </p>
              </div>
              <div className="w-24 shrink-0 text-right border border-slate-800 rounded-lg px-2 py-1 manual-rm-box">
                <div className="text-[8.5px] uppercase font-bold text-slate-500">No. Antrean</div>
                <div className="font-mono font-black text-sm text-slate-900 leading-tight">
                  {payload.queueNomor}
                </div>
                <div className="text-[8.5px] font-bold text-slate-600">
                  {payload.queueStatus}
                </div>
              </div>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-300">
              <div className="font-black text-xs uppercase tracking-wide text-slate-900">
                LEMBAR PEMERIKSAAN REKAM MEDIS (RME - SOAP) · FORM MANUAL
              </div>
              <div className="text-[10px] font-mono text-slate-700">
                Tanggal: <strong>{formattedVisitDate}</strong> · Jam Masuk: <strong>{payload.checkinTime || payload.printedTime} WIB</strong>
              </div>
            </div>
          </div>

          {/* BAGIAN I: IDENTITAS LENGKAP PASIEN & DATA RUANG PERIKSA DOKTER */}
          <div className="grid grid-cols-2 gap-3 border border-slate-800 rounded-xl p-3 manual-rm-box manual-rm-subtle">
            <div className="space-y-1 border-r border-slate-300 pr-3">
              <div className="text-[9.5px] font-black uppercase tracking-wider text-slate-800 border-b border-slate-300 pb-0.5 mb-1">
                I. Identitas Lengkap Pasien
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">Nama Pasien</span>
                <span className="col-span-8 font-black text-slate-900">
                  : {pInfo.name}
                  {pInfo.husbandName ? ` (Suami/Wali: ${pInfo.husbandName})` : ''}
                </span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">No. Rekam Medis</span>
                <span className="col-span-8 font-mono font-black text-slate-900">: {pInfo.rmId}</span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">NIK</span>
                <span className="col-span-8 font-mono text-slate-800">: {pInfo.nik || '-'}</span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">JK / Usia / Tgl Lahir</span>
                <span className="col-span-8 font-bold text-slate-800">
                  : {pInfo.gender}, {pInfo.age} thn ({formattedBirthDate})
                </span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">Alamat</span>
                <span className="col-span-8 text-slate-800">
                  : {pInfo.address || '-'}
                </span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">No. HP / Telepon</span>
                <span className="col-span-8 font-mono text-slate-800">: {pInfo.phone || '-'}</span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">Kategori / Penjamin</span>
                <span className="col-span-8 text-slate-800">
                  : {pInfo.category || 'Pasien Praktik'}
                  {pInfo.bpjsNo ? ` · BPJS: ${pInfo.bpjsNo}` : ''}
                </span>
              </div>
            </div>

            <div className="space-y-1 pl-1">
              <div className="text-[9.5px] font-black uppercase tracking-wider text-slate-800 border-b border-slate-300 pb-0.5 mb-1">
                II. Informasi Ruang Periksa &amp; Tim Medis
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">Dokter/Petugas Pemeriksa</span>
                <span className="col-span-8 font-black text-slate-900">
                  : {payload.doctor?.name || dpjProfile.name}
                </span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">SIP / Poli</span>
                <span className="col-span-8 font-mono text-slate-800">
                  : {payload.doctor?.sip || dpjProfile.sip} ({payload.doctor?.specialization || 'Umum'})
                </span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">Jenis Layanan</span>
                <span className="col-span-8 font-bold text-slate-800">
                  : {payload.serviceType || 'Poli Umum'}
                </span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">Sumber Kunjungan</span>
                <span className="col-span-8 text-slate-800">: {payload.source}</span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">Petugas Bertugas</span>
                <span className="col-span-8 text-slate-800">
                  :{' '}
                  {assignedStaff.length > 0
                    ? assignedStaff.map((s) => `${s.staffName} (${s.role})`).join(', ')
                    : '.......................................................'}
                </span>
              </div>
              <div className="mt-1.5 pt-1 border-t border-slate-300">
                <div
                  className={`px-2 py-1 rounded border text-[10px] font-extrabold ${
                    hasAllergyRisk
                      ? 'bg-rose-50 border-rose-700 text-rose-900 manual-rm-alert'
                      : 'bg-white border-slate-400 text-slate-800'
                  }`}
                >
                  PERINGATAN ALERGI PASIEN: {pInfo.allergy || 'Tidak Ada Riwayat Alergi'}
                </div>
              </div>
            </div>
          </div>

          {/* TANDA-TANDA VITAL (TTV) & KELUHAN AWAL PASIEN */}
          <div className="border border-slate-800 rounded-xl p-2.5 space-y-2 manual-rm-box">
            <div className="flex items-center justify-between border-b border-slate-300 pb-1">
              <span className="text-[9.5px] font-black uppercase tracking-wider text-slate-900">
                III. Hasil Tanda-Tanda Vital (TTV) &amp; Keluhan Awal Masuk Ruang Periksa
              </span>
              <span className="text-[9px] text-slate-500 italic">
                (Dapat dikoreksi / dilengkapi tulis tangan)
              </span>
            </div>

            <div className="grid grid-cols-7 gap-1.5 text-center font-mono text-[10px]">
              <div className="border border-slate-300 rounded-lg py-1 px-1 bg-slate-50 manual-rm-subtle">
                <div className="text-[8.5px] text-slate-500 font-sans font-bold uppercase">TD</div>
                <div className="font-black text-slate-900">
                  {vit.td ? `${vit.td} mmHg` : '...../.....'}
                </div>
              </div>
              <div className="border border-slate-300 rounded-lg py-1 px-1 bg-slate-50 manual-rm-subtle">
                <div className="text-[8.5px] text-slate-500 font-sans font-bold uppercase">Suhu</div>
                <div className="font-black text-slate-900">
                  {vit.suhu !== undefined && vit.suhu !== null ? `${vit.suhu} °C` : '...... °C'}
                </div>
              </div>
              <div className="border border-slate-300 rounded-lg py-1 px-1 bg-slate-50 manual-rm-subtle">
                <div className="text-[8.5px] text-slate-500 font-sans font-bold uppercase">Nadi</div>
                <div className="font-black text-slate-900">
                  {vit.nadi !== undefined && vit.nadi !== null ? `${vit.nadi} bpm` : '..... bpm'}
                </div>
              </div>
              <div className="border border-slate-300 rounded-lg py-1 px-1 bg-slate-50 manual-rm-subtle">
                <div className="text-[8.5px] text-slate-500 font-sans font-bold uppercase">SpO2</div>
                <div className="font-black text-slate-900">
                  {vit.spo2 !== undefined && vit.spo2 !== null ? `${vit.spo2} %` : '..... %'}
                </div>
              </div>
              <div className="border border-slate-300 rounded-lg py-1 px-1 bg-slate-50 manual-rm-subtle">
                <div className="text-[8.5px] text-slate-500 font-sans font-bold uppercase">BB</div>
                <div className="font-black text-slate-900">
                  {vit.bb !== undefined && vit.bb !== null ? `${vit.bb} kg` : '..... kg'}
                </div>
              </div>
              <div className="border border-slate-300 rounded-lg py-1 px-1 bg-slate-50 manual-rm-subtle">
                <div className="text-[8.5px] text-slate-500 font-sans font-bold uppercase">TB</div>
                <div className="font-black text-slate-900">
                  {vit.tb !== undefined && vit.tb !== null ? `${vit.tb} cm` : '..... cm'}
                </div>
              </div>
              <div className="border border-slate-300 rounded-lg py-1 px-1 bg-slate-50 manual-rm-subtle">
                <div className="text-[8.5px] text-slate-500 font-sans font-bold uppercase">RR</div>
                <div className="font-black text-slate-900">
                  {vit.respirasi !== undefined && vit.respirasi !== null ? `${vit.respirasi} x/m` : '.... x/m'}
                </div>
              </div>
            </div>

            <div className="text-[10.5px] pt-0.5">
              <span className="font-extrabold text-slate-800">Keluhan Awal Pasien: </span>
              {payload.initialComplaint ? (
                <span className="text-slate-900 font-medium">{payload.initialComplaint}</span>
              ) : (
                <span className="text-slate-400">
                  ...........................................................................................................................
                </span>
              )}
            </div>

            {labList.length > 0 && (
              <div className="pt-1 border-t border-dashed border-slate-300 text-[10px]">
                <span className="font-extrabold text-slate-800 uppercase">Hasil Lab Terkait: </span>
                {labList.map((lab, idx) => (
                  <span key={lab.id || idx} className="text-slate-800">
                    [{lab.date}] {lab.items.map((it) => `${it.parameter}: ${it.result} ${it.unit || ''} (${it.status || '-'})`).join('; ')}
                    {lab.conclusion ? ` — Kesimpulan: ${lab.conclusion}` : ''}
                    {idx < labList.length - 1 ? ' | ' : ''}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* BAGIAN IV: LEMBAR PEMERIKSAAN KLINIS (RME - SOAP) */}
          <div className="border border-slate-800 rounded-xl overflow-hidden manual-rm-box">
            <div className="bg-slate-900 text-white px-3 py-1.5 flex items-center justify-between">
              <span className="font-black text-[10px] uppercase tracking-wider">
                IV. Lembar Pemeriksaan Rekam Medis (SOAP) — Catatan Dokter
              </span>
              <span className="text-[9px] text-slate-300">
                Isi tulis tangan secara jelas dan terbaca
              </span>
            </div>

            <div className="divide-y divide-slate-400">
              {/* S - Subjective */}
              <div className="p-2.5 min-h-[82px]">
                <div className="font-black text-[11px] text-slate-900 mb-1">
                  S :
                </div>
                {soap.s && (
                  <p className="text-[10.5px] text-slate-900 font-medium whitespace-pre-wrap bg-slate-50 px-2 py-1 rounded border border-slate-200 mb-6">
                    {soap.s}
                  </p>
                )}
              </div>

              {/* O - Objective */}
              <div className="p-2.5 min-h-[104px]">
                <div className="font-black text-[11px] text-slate-900 mb-1">
                  O :
                </div>
                {soap.o && (
                  <p className="text-[10.5px] text-slate-900 font-medium whitespace-pre-wrap bg-slate-50 px-2 py-1 rounded border border-slate-200 mb-6">
                    {soap.o}
                  </p>
                )}
              </div>

              {/* A - Assessment */}
              <div className="p-2.5">
                <div className="font-black text-[10px] uppercase text-slate-900 mb-1.5">
                  A — Assessment (Diagnosis Klinis &amp; Kode ICD-10):
                </div>
                {(selectedIcds.length > 0 || soap.a) && (
                  <div className="mb-1.5 bg-slate-50 px-2 py-1 rounded border border-slate-200 text-[10.5px] font-bold text-slate-900">
                    {selectedIcds.length > 0
                      ? selectedIcds
                          .map((icd, idx) => `${idx === 0 ? '[Utama]' : `[Sekunder ${idx}]`} ${icd.code} - ${icd.name}`)
                          .join(' ; ')
                      : soap.a}
                  </div>
                )}
                <div className="space-y-1.5">
                  <div className="flex items-end gap-2">
                    <span className="w-32 shrink-0 text-[10px] font-bold text-slate-700">
                      1. Diagnosis Utama :
                    </span>
                    <div className="flex-1 border-b border-dotted border-slate-500 h-4" />
                    <div className="w-32 shrink-0 border border-slate-700 rounded px-1.5 py-0.5 text-[9.5px] font-mono text-slate-600">
                      ICD-10:
                    </div>
                  </div>
                  <div className="flex items-end gap-2">
                    <span className="w-32 shrink-0 text-[10px] font-bold text-slate-700">
                      2. Diagnosis Sekunder :
                    </span>
                    <div className="flex-1 border-b border-dotted border-slate-500 h-4" />
                    <div className="w-32 shrink-0 border border-slate-700 rounded px-1.5 py-0.5 text-[9.5px] font-mono text-slate-600">
                      ICD-10:
                    </div>
                  </div>
                </div>
              </div>

              {/* P - Plan */}
              <div className="p-2.5">
                <div className="font-black text-[10px] uppercase text-slate-900 mb-1">
                  P — Plan (Rencana Terapi Non-Farmakologis, Tindakan Medis &amp; Edukasi Pasien):
                </div>
                {soap.p && (
                  <p className="text-[10.5px] text-slate-900 font-medium whitespace-pre-wrap mb-1 bg-slate-50 px-2 py-1 rounded border border-slate-200">
                    {soap.p}
                  </p>
                )}
                {renderWritingLines(soap.p ? 1 : 3)}
              </div>
            </div>
          </div>

          {/* BAGIAN V: KOLOM RESEP OBAT (R/ TERINTEGRASI FARMASI) */}
          <div className="border-2 border-slate-900 rounded-xl overflow-hidden manual-rm-box manual-rm-section">
            <div className="bg-slate-100 border-b border-slate-800 px-3 py-1.5 flex items-center justify-between manual-rm-subtle">
              <div className="flex items-center gap-2">
                <span className="font-serif font-black text-base italic text-slate-900 leading-none">
                  R/
                </span>
                <span className="font-black text-[10px] uppercase tracking-wider text-slate-900">
                  V. Lembar Resep Obat / Terapi Farmakologis (Diteruskan ke Farmasi)
                </span>
              </div>
              <span className="text-[9.5px] font-mono text-slate-700">
                Pro: <strong>{pInfo.name}</strong> ({pInfo.age} thn{vit.bb ? ` / ${vit.bb} kg` : ''})
              </span>
            </div>

            <table className="w-full text-left border-collapse text-[10.5px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-800 text-[9.5px] uppercase font-black text-slate-800">
                  <th className="py-1.5 px-2 w-8 text-center border-r border-slate-400">No</th>
                  <th className="py-1.5 px-2 border-r border-slate-400">
                    R/ Nama Obat / Sediaan / Racikan &amp; Komposisi
                  </th>
                  <th className="py-1.5 px-2 w-24 text-center border-r border-slate-400">
                    Jumlah / Satuan
                  </th>
                  <th className="py-1.5 px-2 w-44 border-r border-slate-400">
                    Signa / Aturan Pakai
                  </th>
                  <th className="py-1.5 px-2 w-24 text-center">Keterangan / Paraf</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {presList.map((item, idx) => (
                  <tr key={`pres-${idx}`}>
                    <td className="py-1.5 px-2 text-center font-mono font-bold border-r border-slate-400 align-top">
                      {idx + 1}
                    </td>
                    <td className="py-1.5 px-2 border-r border-slate-400 align-top">
                      {(() => {
                        const isRacik = isRacikanPrescriptionItem(item);
                        const bulletLines = isRacik ? getRacikanIngredientBulletLines(item) : [];
                        if (isRacik && bulletLines.length > 0) {
                          return (
                            <div className="space-y-0.5">
                              {bulletLines.map((line, i) => (
                                <div key={i} className="font-extrabold text-slate-900 leading-snug">
                                  • {line}
                                </div>
                              ))}
                              {item.budDate && (
                                <div className="text-[9.5px] text-slate-700 pl-3">
                                  BUD: {formatDateDDMMYYYY(item.budDate)}
                                </div>
                              )}
                            </div>
                          );
                        }
                        return (
                          <div className="font-extrabold text-slate-900">
                            <span className="font-serif italic mr-1">R/</span>
                            {item.name}
                          </div>
                        );
                      })()}
                      {item.notes && (
                        <div className="text-[9.5px] text-slate-600 italic pl-3">{item.notes}</div>
                      )}
                    </td>
                    <td className="py-1.5 px-2 text-center font-mono font-bold border-r border-slate-400 align-top">
                      {item.qty} {item.unit}
                    </td>
                    <td className="py-1.5 px-2 font-semibold border-r border-slate-400 align-top">
                      {item.dosage}
                    </td>
                    <td className="py-1.5 px-2 text-center text-[9.5px] text-slate-500 align-top" />
                  </tr>
                ))}

                {Array.from({ length: blankPrescriptionRowsCount }).map((_, idx) => (
                  <tr key={`blank-rx-${idx}`} className="h-7">
                    <td className="py-1.5 px-2 text-center font-mono text-slate-500 border-r border-slate-400">
                      {presList.length + idx + 1}
                    </td>
                    <td className="py-1.5 px-2 border-r border-slate-400">
                      <span className="font-serif italic font-bold text-slate-400">R/</span>
                    </td>
                    <td className="py-1.5 px-2 border-r border-slate-400" />
                    <td className="py-1.5 px-2 border-r border-slate-400">
                      <span className="font-serif italic text-slate-400">S </span>
                    </td>
                    <td className="py-1.5 px-2" />
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-400 flex flex-wrap items-center justify-between gap-2 text-[9.5px] text-slate-700 manual-rm-subtle">
              <span>
                <strong>Iter Resep:</strong> [ &nbsp; ] Tidak &nbsp; [ &nbsp; ] Ya (___ x)
              </span>
              <span>
                <strong>Jadwal Kontrol:</strong> _____ / _____ / 20_____
              </span>
              <span>
                <strong>Catatan Farmasi / Rujuk:</strong> _________________________________
              </span>
            </div>
          </div>

          {/* BAGIAN VI: TANDA TANGAN & PENGESAHAN */}
          <div className="grid grid-cols-3 gap-4 pt-2 text-center text-[10.5px] manual-rm-section">
            <div className="flex flex-col justify-between min-h-[82px]">
              <p className="font-semibold text-slate-700">
                Pasien / Keluarga Pasien,
              </p>
              <div>
                <div className="border-b border-slate-700 mx-4 mb-1" />
                <p className="font-bold text-slate-900">({pInfo.name})</p>
                <p className="text-[9px] text-slate-500">Persetujuan &amp; Edukasi</p>
              </div>
            </div>

            <div className="flex flex-col justify-between min-h-[82px]">
              <p className="font-semibold text-slate-700">
                Perawat / Petugas Pendamping,
              </p>
              <div>
                <div className="border-b border-slate-700 mx-4 mb-1" />
                <p className="font-bold text-slate-900">
                  {companionStaff ? companionStaff.staffName : '( .................................... )'}
                </p>
                <p className="text-[9px] text-slate-500">
                  {companionStaff ? companionStaff.role : 'Tim Medis / Keperawatan'}
                </p>
              </div>
            </div>

            <div className="flex flex-col justify-between min-h-[82px]">
              <p className="font-semibold text-slate-700">
                {pharmacyProfile.city}, {formattedVisitDate}
                <br />
                Dokter/Petugas Pemeriksa,
              </p>
              <div>
                <div className="border-b border-slate-700 mx-4 mb-1" />
                <p className="font-extrabold text-slate-900">
                  {payload.doctor?.name || dpjProfile.name}
                </p>
                <p className="text-[9px] text-slate-600 font-mono">
                  SIP: {payload.doctor?.sip || dpjProfile.sip}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 5C. FORM INFORMED CONSENT (PEMBERIAN INFORMASI & PERSETUJUAN / PENOLAKAN TINDAKAN MEDIS)
  if (mode === 'informed-consent') {
    interface InformedConsentPrintPayload {
      printedDate: string;
      printedTime: string;
      queueNomor: string;
      queueStatus: string;
      checkinTime: string;
      source: string;
      serviceType: string;
      patient: {
        rmId: string;
        name: string;
        husbandName?: string;
        nik?: string;
        age: number;
        gender: string;
        birthDate?: string;
        phone?: string;
        address?: string;
        category?: string;
        bpjsNo?: string;
        allergy?: string;
      };
      doctor: {
        id?: string;
        name: string;
        sip?: string;
        specialization?: string;
      };
      assignedStaff?: Array<{ staffId?: string; staffName: string; role: string }>;
      soap?: {
        s?: string;
        o?: string;
        a?: string;
        p?: string;
        selectedIcds?: ICD10Item[];
      };
    }

    const nomorParam = searchParams.get('nomor') || '';
    const rmIdParam = searchParams.get('rmId') || '';
    let payload: InformedConsentPrintPayload | null = null;

    try {
      const parsed = readActivePrintPayload<InformedConsentPrintPayload>(
        'informed-consent',
        searchParams
      );
      if (
        parsed &&
        parsed.patient &&
        (!nomorParam || parsed.queueNomor === nomorParam) &&
        (!rmIdParam || parsed.patient.rmId === rmIdParam)
      ) {
        payload = parsed;
      }
    } catch {
      payload = null;
    }

    // Fallback: build directly from queue + patients master
    if (!payload) {
      try {
        const savedQueueRaw = demoGetItem('latisha_queue');
        const queueList: PatientQueue[] = savedQueueRaw ? JSON.parse(savedQueueRaw) : [];
        const matchedQ =
          queueList.find((q) => (nomorParam && q.nomor === nomorParam) || (rmIdParam && q.rmId === rmIdParam)) ||
          (!nomorParam && !rmIdParam ? queueList[0] || null : null);

        const savedPatientsRaw = demoGetItem('latisha_patients');
        const patList: Patient[] = savedPatientsRaw ? JSON.parse(savedPatientsRaw) : INITIAL_PATIENTS;
        const matchedP = matchedQ
          ? patList.find(
              (p) =>
                p.id === matchedQ.rmId ||
                p.noRm === matchedQ.rmId ||
                p.name.toLowerCase() === matchedQ.name.toLowerCase()
            ) || null
          : patList.find((p) => rmIdParam && (p.id === rmIdParam || p.noRm === rmIdParam)) || null;

        if (matchedQ || matchedP) {
          let staffPool: Staff[] = [];
          try {
            const rawStaff = demoGetItem('latisha_staff');
            if (rawStaff) staffPool = JSON.parse(rawStaff);
          } catch {}
          const matchedStaffEx = matchedQ?.doctorName
            ? staffPool.find(
                (s) =>
                  s.id === matchedQ.examinerStaffId ||
                  s.name.trim().toLowerCase() === matchedQ.doctorName.trim().toLowerCase()
              )
            : undefined;
          const now = new Date();
          payload = {
            printedDate: now.toISOString().split('T')[0],
            printedTime: now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
            queueNomor: matchedQ?.nomor || '-',
            queueStatus: matchedQ?.status || 'Diperiksa',
            checkinTime: matchedQ?.checkinTime || '-',
            source: matchedQ?.source || 'Pendaftaran Langsung (Walk-in)',
            serviceType: matchedQ?.serviceType || 'Poli Umum',
            patient: {
              rmId: matchedQ?.rmId || matchedP?.id || '-',
              name: matchedQ?.name || matchedP?.name || '-',
              husbandName: matchedP?.husbandName || '',
              nik: matchedP?.nik || '',
              age: matchedQ?.age ?? matchedP?.age ?? 0,
              gender: matchedQ?.gender || matchedP?.gender || '-',
              birthDate: matchedP?.birthDate || '',
              phone: matchedP?.phone || '',
              address: matchedP?.address || '',
              category: matchedP?.category || 'Pasien Praktik',
              bpjsNo: matchedP?.bpjsNo || '',
              allergy: matchedP?.allergy || 'Tidak Ada Riwayat Alergi'
            },
            doctor: {
              name: matchedQ?.doctorName || dpjProfile.name,
              sip:
                matchedStaffEx?.sipNumber ||
                matchedStaffEx?.sipbNumber ||
                matchedStaffEx?.estrNumber ||
                dpjProfile.sip,
              specialization:
                matchedQ?.examinerRole ||
                matchedStaffEx?.role ||
                dpjProfile.specialization ||
                'Dokter Umum'
            },
            assignedStaff: [],
            soap: { s: '', o: '', a: '', p: '', selectedIcds: [] }
          };
        }
      } catch {
        payload = null;
      }
    }

    if (!payload) {
      return (
        <div className="bg-slate-100 min-h-screen text-slate-900 p-8 font-sans flex flex-col items-center justify-center">
          <div className="bg-white p-6 rounded-2xl shadow-md border border-slate-200 text-center max-w-sm">
            <h2 className="text-sm font-bold text-slate-800 mb-2">Data Pasien Tidak Ditemukan</h2>
            <p className="text-xs text-slate-500 mb-4">
              Silakan pilih pasien di Ruang Periksa Dokter terlebih dahulu lalu pilih Form Informed Consent.
            </p>
            <button
              onClick={() => window.close()}
              className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold cursor-pointer"
            >
              Tutup Halaman
            </button>
          </div>
        </div>
      );
    }

    const pInfo = payload.patient;
    const soap = payload.soap || {};
    const selectedIcds = Array.isArray(soap.selectedIcds) ? soap.selectedIcds : [];
    const assignedStaff = Array.isArray(payload.assignedStaff) ? payload.assignedStaff : [];
    const companionStaff = assignedStaff.find(
      (s) => s.role !== 'Dokter' && s.staffName !== payload?.doctor?.name
    );

    const formattedVisitDate = payload.printedDate
      ? formatDateDDMMYYYY(payload.printedDate)
      : formatDateDDMMYYYY(new Date().toISOString().split('T')[0]);
    const formattedBirthDate = pInfo.birthDate ? formatDateDDMMYYYY(pInfo.birthDate) : '-';

    const diagnosisSummary =
      selectedIcds.length > 0
        ? selectedIcds.map((icd) => `${icd.code} - ${icd.name}`).join('; ')
        : soap.a || '';

    const consentInfoRows: Array<{ no: number; label: string; prefill?: string }> = [
      { no: 1, label: 'Diagnosis (WD & DD)', prefill: diagnosisSummary },
      { no: 2, label: 'Dasar Diagnosis' },
      { no: 3, label: 'Tindakan Kedokteran yang Dilakukan', prefill: soap.p || '' },
      { no: 4, label: 'Indikasi Tindakan' },
      { no: 5, label: 'Tata Cara / Prosedur Tindakan' },
      { no: 6, label: 'Tujuan Tindakan' },
      { no: 7, label: 'Risiko & Komplikasi yang Mungkin Terjadi' },
      { no: 8, label: 'Prognosis' },
      { no: 9, label: 'Alternatif Tindakan & Risikonya' },
      { no: 10, label: 'Perkiraan Biaya / Informasi Tambahan' }
    ];
    applyPrintTitle(
      `Informed Consent - ${pInfo.name || 'Pasien'} - ${pInfo.rmId || payload.queueNomor} - ${payload.printedDate || ''}`
    );

    return (
      <div className="bg-white min-h-screen text-slate-900 p-4 sm:p-6 max-w-4xl mx-auto font-sans text-xs">
        {printStyles}
        <style>{`
          @page { size: A4 portrait; margin: 9mm 10mm; }
          @media print {
            .ic-box { border-color: #1e293b !important; }
            .ic-subtle { background-color: #f8fafc !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
            .ic-section { break-inside: avoid; page-break-inside: avoid; }
          }
        `}</style>
        {renderFloatingTopBar('Form Informed Consent — Persetujuan / Penolakan Tindakan Medis')}

        <div
          id="printable-section"
          className="space-y-3 border border-slate-300 p-5 sm:p-6 rounded-2xl bg-white shadow-xs text-[10.5px] leading-snug"
        >
          {/* KOP RESMI FASKES */}
          <div className="border-b-2 border-slate-900 pb-2.5">
            <div className="flex items-center justify-between gap-3">
              {pharmacyProfile.logoUrl ? (
                <div className="w-14 h-14 shrink-0 flex items-center justify-center">
                  <img
                    src={
                      pharmacyProfile.logoUrl ||
                      (hasLocalServerBackend()
                        ? '/api/facility-logo'
                        : `${import.meta.env.BASE_URL}assets/aistudio/logo_resmi_apotek_673c56f0.png`)
                    }
                    onError={(e) => {
                      e.currentTarget.onerror = null;
                      e.currentTarget.src = `${import.meta.env.BASE_URL}assets/aistudio/logo_resmi_apotek_673c56f0.png`;
                    }}
                    alt="Logo Faskes"
                    className="w-14 h-14 object-contain"
                  />
                </div>
              ) : (
                <div className="w-14 shrink-0" />
              )}
              <div className="flex-1 text-center">
                <h2 className="text-sm sm:text-base font-black tracking-wider text-slate-900 uppercase">
                  {pharmacyProfile.name}
                </h2>
                <p className="text-[10px] text-slate-700 mt-0.5">
                  {pharmacyFullAddress} · Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
                </p>
                <p className="text-[9.5px] text-slate-600 font-mono">
                  {formatPharmacyLegalInfo(pharmacyProfile)}
                </p>
              </div>
              <div className="w-28 shrink-0 text-right border border-slate-800 rounded-lg px-2 py-1 ic-box">
                <div className="text-[8.5px] uppercase font-bold text-slate-500">No. Rekam Medis</div>
                <div className="font-mono font-black text-xs text-slate-900 leading-tight">
                  {pInfo.rmId}
                </div>
                <div className="text-[8.5px] font-mono text-slate-600">
                  Antrean: {payload.queueNomor}
                </div>
              </div>
            </div>

            <div className="mt-2 pt-1.5 border-t border-slate-300 text-center">
              <div className="font-black text-xs sm:text-[13px] uppercase tracking-wide text-slate-900">
                FORMULIR PEMBERIAN INFORMASI &amp; PERSETUJUAN / PENOLAKAN TINDAKAN MEDIS
              </div>
              <div className="text-[9.5px] font-semibold text-slate-600">
                (INFORMED CONSENT · Permenkes RI No. 290/MENKES/PER/III/2008)
              </div>
            </div>
          </div>

          {/* BAGIAN I: IDENTITAS PASIEN & PELAKSANA */}
          <div className="grid grid-cols-2 gap-3 border border-slate-800 rounded-xl p-2.5 ic-box ic-subtle">
            <div className="space-y-0.5 border-r border-slate-300 pr-3">
              <div className="text-[9.5px] font-black uppercase text-slate-800 border-b border-slate-300 pb-0.5 mb-1">
                I. Identitas Pasien
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">Nama Pasien</span>
                <span className="col-span-8 font-black text-slate-900">: {pInfo.name}</span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">No. RM / NIK</span>
                <span className="col-span-8 font-mono text-slate-900">
                  : <strong>{pInfo.rmId}</strong> {pInfo.nik ? `/ ${pInfo.nik}` : ''}
                </span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">JK / Usia / Tgl Lahir</span>
                <span className="col-span-8 font-bold text-slate-800">
                  : {pInfo.gender}, {pInfo.age} thn ({formattedBirthDate})
                </span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">Alamat</span>
                <span className="col-span-8 text-slate-800">: {pInfo.address || '-'}</span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-4 text-slate-600 font-semibold">No. HP / Alergi</span>
                <span className="col-span-8 text-slate-800">
                  : {pInfo.phone || '-'} · Alergi: <strong>{pInfo.allergy || 'Tidak Ada'}</strong>
                </span>
              </div>
            </div>

            <div className="space-y-0.5 pl-1">
              <div className="text-[9.5px] font-black uppercase text-slate-800 border-b border-slate-300 pb-0.5 mb-1">
                II. Pelaksana &amp; Pemberi Informasi
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-5 text-slate-600 font-semibold">Dokter/Petugas Pelaksana</span>
                <span className="col-span-7 font-black text-slate-900">
                  : {payload.doctor?.name || dpjProfile.name}
                </span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-5 text-slate-600 font-semibold">
                  No. {resolveExaminerCredentials(payload.doctor?.name, { dpjProfile, examinerRole: payload.doctor?.specialization }).regLabel}
                </span>
                <span className="col-span-7 font-mono text-slate-800">
                  : {payload.doctor?.sip || resolveExaminerCredentials(payload.doctor?.name, { dpjProfile, examinerRole: payload.doctor?.specialization }).regNumber}
                </span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-5 text-slate-600 font-semibold">Pemberi Informasi</span>
                <span className="col-span-7 text-slate-800">
                  : {payload.doctor?.name || dpjProfile.name}
                </span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-5 text-slate-600 font-semibold">Tgl. / Layanan</span>
                <span className="col-span-7 font-mono text-slate-800">
                  : {formattedVisitDate} · {payload.serviceType || 'Poli Umum'}
                </span>
              </div>
              <div className="grid grid-cols-12">
                <span className="col-span-5 text-slate-600 font-semibold">Penerima Informasi</span>
                <span className="col-span-7 text-slate-800">
                  : ............................................
                </span>
              </div>
            </div>
          </div>

          {/* BAGIAN II: TABEL PEMBERIAN INFORMASI */}
          <div className="border border-slate-800 rounded-xl overflow-hidden ic-box">
            <div className="bg-slate-900 text-white px-3 py-1 flex items-center justify-between">
              <span className="font-black text-[10px] uppercase tracking-wider">
                III. Pemberian Informasi Tindakan Kedokteran
              </span>
              <span className="text-[9px] text-slate-300">
                Beri tanda centang (✓) pada kolom kanan setelah dijelaskan
              </span>
            </div>

            <table className="w-full text-left border-collapse text-[10px]">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-800 font-black uppercase text-[9.5px] text-slate-800 ic-subtle">
                  <th className="py-1 px-2 w-8 text-center border-r border-slate-400">No</th>
                  <th className="py-1 px-2 w-48 border-r border-slate-400">Jenis Informasi</th>
                  <th className="py-1 px-2 border-r border-slate-400">Isi Informasi</th>
                  <th className="py-1 px-2 w-14 text-center">Tanda (✓)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {consentInfoRows.map((row) => (
                  <tr key={row.no} className="min-h-[22px]">
                    <td className="py-1 px-2 text-center font-mono font-bold border-r border-slate-400 align-top">
                      {row.no}
                    </td>
                    <td className="py-1 px-2 font-bold text-slate-800 border-r border-slate-400 align-top">
                      {row.label}
                    </td>
                    <td className="py-1 px-2 text-slate-900 border-r border-slate-400 align-top min-h-[22px]">
                      {row.prefill ? (
                        <span className="font-medium">{row.prefill}</span>
                      ) : (
                        <span className="inline-block h-3.5" />
                      )}
                    </td>
                    <td className="py-1 px-2 text-center align-middle">
                      <span className="inline-block w-3.5 h-3.5 border border-slate-700 rounded-[2px]" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Konfirmasi Pemberian & Penerimaan Informasi */}
            <div className="grid grid-cols-12 border-t border-slate-800 text-[9.5px]">
              <div className="col-span-9 p-2 border-r border-slate-400">
                Dengan ini menyatakan bahwa saya (Dokter/Petugas Pemeriksa) telah menerangkan hal-hal di atas secara benar dan jelas serta memberikan kesempatan untuk bertanya dan/atau berdiskusi.
              </div>
              <div className="col-span-3 p-2 text-center flex flex-col justify-between">
                <span className="font-bold text-slate-700">Paraf Pemeriksa</span>
                <span className="text-slate-400 mt-3">( .................... )</span>
              </div>
            </div>
            <div className="grid grid-cols-12 border-t border-slate-400 text-[9.5px]">
              <div className="col-span-9 p-2 border-r border-slate-400">
                Dengan ini menyatakan bahwa saya (Pasien / Keluarga / Wali) telah menerima dan memahami informasi sebagaimana di atas serta telah diberikan kesempatan bertanya.
              </div>
              <div className="col-span-3 p-2 text-center flex flex-col justify-between">
                <span className="font-bold text-slate-700">Paraf Pasien/Wali</span>
                <span className="text-slate-400 mt-3">( .................... )</span>
              </div>
            </div>
          </div>

          {/* BAGIAN III: PERNYATAAN PERSETUJUAN / PENOLAKAN TINDAKAN KEDOKTERAN */}
          <div className="border-2 border-slate-900 rounded-xl p-3 space-y-2 ic-box ic-section">
            <div className="text-center font-black text-[11px] uppercase tracking-wide border-b border-slate-400 pb-1">
              IV. PERNYATAAN PERSETUJUAN / PENOLAKAN TINDAKAN MEDIS
            </div>

            <p className="text-[10px]">Yang bertanda tangan di bawah ini:</p>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[10px] pl-2">
              <div className="flex gap-1">
                <span className="w-24 shrink-0 font-semibold">Nama Lengkap</span>
                <span className="flex-1 border-b border-dotted border-slate-500">: </span>
              </div>
              <div className="flex gap-1">
                <span className="w-24 shrink-0 font-semibold">Umur / JK</span>
                <span className="flex-1 border-b border-dotted border-slate-500">: ........... thn / ( L / P )</span>
              </div>
              <div className="flex gap-1">
                <span className="w-24 shrink-0 font-semibold">Alamat</span>
                <span className="flex-1 border-b border-dotted border-slate-500">: </span>
              </div>
              <div className="flex gap-1">
                <span className="w-24 shrink-0 font-semibold">No. HP / Telp</span>
                <span className="flex-1 border-b border-dotted border-slate-500">: </span>
              </div>
              <div className="col-span-2 flex flex-wrap items-center gap-2 pt-0.5">
                <span className="w-24 shrink-0 font-semibold">Hubungan dgn Pasien</span>
                <span>:</span>
                <span>[ &nbsp; ] Pasien Sendiri</span>
                <span>[ &nbsp; ] Suami/Istri</span>
                <span>[ &nbsp; ] Orang Tua</span>
                <span>[ &nbsp; ] Anak</span>
                <span>[ &nbsp; ] Wali/Lainnya: ......................</span>
              </div>
            </div>

            <div className="pt-1 space-y-1.5 text-[10px] leading-relaxed">
              <div className="flex flex-wrap items-center gap-3 font-extrabold text-[10.5px] bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-400 ic-subtle">
                <span>Dengan ini menyatakan:</span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block w-3.5 h-3.5 border-2 border-slate-900 rounded-[2px]" />
                  <span>MENYETUJUI (PERSETUJUAN)</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block w-3.5 h-3.5 border-2 border-slate-900 rounded-[2px]" />
                  <span>MENOLAK (PENOLAKAN)</span>
                </span>
              </div>

              <p>
                Untuk dilakukannya tindakan kedokteran berupa:{' '}
                <span className="inline-block min-w-[260px] border-b border-dotted border-slate-600 font-bold">
                  {soap.p ? soap.p : '\u00A0'}
                </span>{' '}
                terhadap diri saya sendiri / pasien bernama <strong>{pInfo.name}</strong> (No. RM:{' '}
                <strong className="font-mono">{pInfo.rmId}</strong>, Usia: <strong>{pInfo.age} tahun</strong>,{' '}
                {pInfo.gender}, Alamat: {pInfo.address || '-'}).
              </p>

              <p className="text-[9.5px] text-slate-700">
                Saya memahami perlunya dan manfaat tindakan tersebut sebagaimana telah dijelaskan kepada saya, termasuk risiko dan komplikasi yang mungkin timbul, serta bertanggung jawab penuh atas keputusan yang saya ambil secara sadar dan tanpa paksaan dari pihak mana pun.
              </p>
            </div>
          </div>

          {/* BAGIAN IV: PENGESAHAN & TANDA TANGAN */}
          <div className="space-y-2 pt-1 ic-section">
            <div className="text-right text-[10px] font-semibold text-slate-800">
              {pharmacyProfile.city}, {formattedVisitDate} · Pukul: ........ : ........ WIB
            </div>

            <div className="grid grid-cols-4 gap-2 text-center text-[9.5px]">
              <div className="flex flex-col justify-between min-h-[76px] border border-slate-300 rounded-lg p-2">
                <p className="font-bold text-slate-800 leading-tight">
                  Yang Menyatakan
                  <br />
                  <span className="font-normal text-[8.5px] text-slate-500">(Pasien / Keluarga / Wali)</span>
                </p>
                <div>
                  <div className="border-b border-slate-700 mx-1 mb-1" />
                  <p className="font-bold text-slate-900 truncate">({pInfo.name})</p>
                </div>
              </div>

              <div className="flex flex-col justify-between min-h-[76px] border border-slate-300 rounded-lg p-2">
                <p className="font-bold text-slate-800 leading-tight">
                  Dokter/Petugas Pelaksana /
                  <br />
                  <span className="font-normal text-[8.5px] text-slate-500">Pemberi Informasi</span>
                </p>
                <div>
                  <div className="border-b border-slate-700 mx-1 mb-1" />
                  <p className="font-extrabold text-slate-900 leading-tight">
                    {payload.doctor?.name || dpjProfile.name}
                  </p>
                  <p className="text-[8px] font-mono text-slate-600">
                    {resolveExaminerCredentials(payload.doctor?.name, { dpjProfile, examinerRole: payload.doctor?.specialization }).regLabel}:{' '}
                    {payload.doctor?.sip || resolveExaminerCredentials(payload.doctor?.name, { dpjProfile, examinerRole: payload.doctor?.specialization }).regNumber}
                  </p>
                </div>
              </div>

              <div className="flex flex-col justify-between min-h-[76px] border border-slate-300 rounded-lg p-2">
                <p className="font-bold text-slate-800 leading-tight">
                  Saksi I
                  <br />
                  <span className="font-normal text-[8.5px] text-slate-500">(Petugas / Perawat Faskes)</span>
                </p>
                <div>
                  <div className="border-b border-slate-700 mx-1 mb-1" />
                  <p className="font-bold text-slate-900 truncate">
                    {companionStaff ? companionStaff.staffName : '( .......................... )'}
                  </p>
                </div>
              </div>

              <div className="flex flex-col justify-between min-h-[76px] border border-slate-300 rounded-lg p-2">
                <p className="font-bold text-slate-800 leading-tight">
                  Saksi II
                  <br />
                  <span className="font-normal text-[8.5px] text-slate-500">(Pihak Keluarga / Pasien)</span>
                </p>
                <div>
                  <div className="border-b border-slate-700 mx-1 mb-1" />
                  <p className="font-bold text-slate-900">( .......................... )</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 6. KARTU PASIEN (PATIENT MEMBERSHIP CARD)
  if (mode === 'kartu-pasien') {
    const patientId = searchParams.get('patientId') || '';
    let patient: Patient | null = null;

    try {
      const parsedPatient = readActivePrintPayload<Patient>('kartu-pasien', searchParams);
      if (
        parsedPatient &&
        (!patientId || parsedPatient.id === patientId || parsedPatient.noRm === patientId)
      ) {
        patient = parsedPatient;
      }
      if (!patient) {
        const savedList = demoGetItem('latisha_patients');
        if (savedList) {
          const list: Patient[] = JSON.parse(savedList);
          patient = patientId
            ? list.find((p) => p.id === patientId || p.noRm === patientId) || null
            : list[0] || null;
        }
      }
    } catch (e) {}

    if (!patient) {
      return (
        <div className="bg-slate-100 min-h-screen text-slate-900 p-8 font-sans flex flex-col items-center justify-center">
          <div className="bg-white p-6 rounded-2xl shadow-md border border-slate-200 text-center max-w-sm">
            <h2 className="text-sm font-bold text-slate-800 mb-2">Data Pasien Tidak Ditemukan</h2>
            <p className="text-xs text-slate-500 mb-4">Tidak ada data pasien yang dipilih untuk dicetak saat ini.</p>
            <button onClick={() => window.close()} className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold">
              Tutup Halaman
            </button>
          </div>
        </div>
      );
    }
    applyPrintTitle(`Kartu Pasien - ${patient.name} - ${patient.noRm || patient.id}`);

    return (
      <div className="bg-slate-100 min-h-screen text-slate-900 p-6 flex flex-col items-center justify-center font-sans text-xs">
        {printStyles}
        <div className="w-full max-w-md mb-4">
          {renderFloatingTopBar('Kartu Berobat Pasien')}
        </div>

        {/* Card Component */}
        <div
          id="printable-section"
          className="w-full max-w-md bg-gradient-to-br from-sky-900 via-sky-800 to-indigo-900 text-white rounded-3xl p-6 shadow-2xl relative overflow-hidden border border-sky-700 space-y-4"
        >
          <div className="flex justify-between items-start border-b border-sky-700/60 pb-3 gap-2">
            <div className="flex items-center gap-2.5">
              {pharmacyProfile.logoUrl && (
                <div className="w-10 h-10 rounded-xl bg-white p-1 shrink-0 flex items-center justify-center shadow-xs">
                  <img
                    src={pharmacyProfile.logoUrl}
                    alt="Logo Faskes"
                    className="w-full h-full object-contain"
                  />
                </div>
              )}
              <div>
                <h2 className="font-black text-sm tracking-wide uppercase text-white">
                  {pharmacyProfile.name}
                </h2>
                <p className="text-[9px] text-sky-200 mt-0.5">
                  {pharmacyFullAddress} · Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
                </p>
                <p className="text-[9px] text-sky-200 font-mono">
                  {formatPharmacyLegalInfo(pharmacyProfile)}
                </p>
              </div>
            </div>
            <span className="px-2 py-0.5 bg-emerald-500 text-slate-950 font-black text-[9px] rounded-full uppercase tracking-wider shrink-0">
              {patient.category || 'Pasien Umum'}
            </span>
          </div>

          <div className="space-y-1">
            <span className="text-[10px] text-sky-300 font-bold uppercase tracking-wider block">
              Nomor Rekam Medis (No. RM)
            </span>
            <div className="font-mono font-black text-2xl tracking-widest text-white">
              {patient.id}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs pt-1">
            <div>
              <span className="text-[9px] text-sky-300 uppercase block font-semibold">Nama Pasien</span>
              <strong className="text-white text-sm block font-bold truncate">{patient.name}</strong>
              <span className="text-[10px] text-sky-200 font-mono">
                {patient.gender} · {patient.age} Tahun
              </span>
            </div>
            <div>
              <span className="text-[9px] text-sky-300 uppercase block font-semibold">NIK Pasien</span>
              <span className="font-mono text-white text-[11px] block">{patient.nik}</span>
              <span className="text-[10px] text-sky-200 font-mono">
                Telp: {patient.phone || '-'}
              </span>
            </div>
          </div>

          <div className="pt-2 border-t border-sky-700/60 flex justify-between items-center text-[9px] text-sky-200">
            <span>Tgl Registrasi: {patient.registrationDate || '2026-01-01'}</span>
            <span className="font-mono italic font-bold">Wajib dibawa saat berobat</span>
          </div>
        </div>
      </div>
    );
  }

  // 7. LAPORAN KEUANGAN & AUDIT MEDIS
  if (mode === 'laporan-keuangan') {
    const tabParam = searchParams.get('tab') || 'laba-rugi';
    const startDate = searchParams.get('startDate') || '2026-10-01';
    const endDate = searchParams.get('endDate') || new Date().toISOString().split('T')[0];
    const salaryModeParam = (searchParams.get('salaryMode') || 'config') as
      | 'config'
      | 'full-month'
      | 'prorata-days';
    const ownershipFilterParam = (searchParams.get('ownershipFilter') || 'ALL') as
      | 'ALL'
      | 'MILIK_SENDIRI'
      | 'KONSINYASI';
    const roleFilterParam = searchParams.get('roleFilter') || 'SEMUA';

    let transactions: Transaction[] = INITIAL_TRANSACTIONS;
    let rmeRecords: RMERecord[] = INITIAL_RME_RECORDS;
    let staffList: Staff[] = INITIAL_STAFF;
    let schedules: DutySchedule[] = [];
    let medicinesList: Medicine[] = INITIAL_MEDICINES;
    let stockMutationsList: StockMutation[] = INITIAL_STOCK_MUTATIONS;
    let opnameRecordsList: StockOpnameRecord[] = [];
    let disposalRecordsList: ProductDisposalRecord[] = [];
    let purchaseInvoicesList: PurchaseInvoice[] = INITIAL_PURCHASE_INVOICES;
    let consignmentSalesLedgerList: ConsignmentSaleLedgerEntry[] = [];
    let savedFeeConfigObj: FeeConfig | null = null;
    try {
      const savedTrx = demoGetItem('latisha_transactions');
      if (savedTrx) transactions = JSON.parse(savedTrx);
      const savedRme = demoGetItem('latisha_rme_records');
      if (savedRme) rmeRecords = JSON.parse(savedRme);
      const savedStaff = demoGetItem('latisha_staff');
      if (savedStaff) staffList = JSON.parse(savedStaff);
      const savedSchedules = demoGetItem('latisha_schedules');
      if (savedSchedules) schedules = JSON.parse(savedSchedules);
      const savedMeds = demoGetItem('latisha_medicines');
      if (savedMeds) medicinesList = JSON.parse(savedMeds);
      const savedMuts = demoGetItem('latisha_stock_mutations');
      if (savedMuts) stockMutationsList = JSON.parse(savedMuts);
      const savedOpnames =
        demoGetItem('latisha_stock_opname_records') || demoGetItem('latisha_stock_opnames');
      if (savedOpnames) opnameRecordsList = JSON.parse(savedOpnames);
      const savedDisposals = demoGetItem('latisha_product_disposal_history');
      if (savedDisposals) disposalRecordsList = JSON.parse(savedDisposals);
      const savedInvoices = demoGetItem('latisha_purchase_invoices');
      if (savedInvoices) purchaseInvoicesList = JSON.parse(savedInvoices);
      const savedConsLedger = demoGetItem('latisha_consignment_sales_ledger_v1');
      if (savedConsLedger) consignmentSalesLedgerList = JSON.parse(savedConsLedger);
      const savedFeeCfg = demoGetItem('latisha_fee_config');
      if (savedFeeCfg) savedFeeConfigObj = JSON.parse(savedFeeCfg);
    } catch (e) {}

    const deletedTrxIdsGlobal = getDeletedIdsSet('transactions');
    const deletedRmeIdsGlobal = getDeletedIdsSet('rme_records');
    const deletedInvIdsGlobal = getDeletedIdsSet('purchase_invoices');

    const filteredTrx = transactions.filter((t) => {
      if (!t?.id || deletedTrxIdsGlobal.has(String(t.id).trim())) return false;
      if (isOpeningReceivableTransaction(t)) return false;
      if (t.status === 'Draft' || t.status === 'Dibatalkan' || t.status === 'Diretur') return false;
      const d = normalizeTransactionDateToYMD(t.date);
      return (!startDate || d >= startDate) && (!endDate || d <= endDate);
    });

    const totalOmzet = filteredTrx.reduce((acc, t) => acc + t.total, 0);
    const totalHpp = filteredTrx.reduce((acc, t) => acc + t.hppTotal, 0);
    const grossProfit = totalOmzet - totalHpp;

    const revenueByChannelPrint = filteredTrx.reduce(
      (acc, t) => {
        const amount = Number(t.total) || 0;
        const trxType = String(t.type || 'REGULER').trim().toUpperCase();
        if (trxType === 'KLINIK' || trxType === 'DPM INTERNAL' || trxType === 'DPM_INTERNAL') {
          acc.dpmInternal.total += amount;
          acc.dpmInternal.count += 1;
        } else if (trxType === 'MITRA' || trxType === 'FAKTUR_PENJUALAN') {
          acc.mitra.total += amount;
          acc.mitra.count += 1;
        } else {
          acc.reguler.total += amount;
          acc.reguler.count += 1;
        }
        return acc;
      },
      {
        reguler: { total: 0, count: 0 },
        dpmInternal: { total: 0, count: 0 },
        mitra: { total: 0, count: 0 }
      }
    );

    const totalOperationalDiscountPrint = filteredTrx.reduce((acc, t) => {
      const trxType = String(t.type || 'REGULER').trim().toUpperCase();
      const headerDiscount = Math.max(0, Number(t.discount) || 0);
      if (trxType === 'FAKTUR_PENJUALAN') {
        return acc + headerDiscount;
      }
      const itemDiscounts = (t.items || []).reduce(
        (sum, item) => sum + Math.max(0, Number(item.discount) || 0),
        0
      );
      return acc + headerDiscount + itemDiscounts;
    }, 0);
    const totalOperationalDiscountPrintPct =
      totalOmzet > 0 ? (totalOperationalDiscountPrint / totalOmzet) * 100 : 0;

    // Consignment sales summary for period (matching FinancialReportsView)
    const cancelledOrReturnedTrxIdsPrint = new Set(
      transactions
        .filter((t) => t?.id && (t.status === 'Dibatalkan' || t.status === 'Diretur'))
        .map((t) => String(t.id).trim())
    );
    const consignmentPeriodSummaryPrint = (consignmentSalesLedgerList || []).reduce(
      (acc, entry) => {
        if (entry.transactionStatus === 'DIBATALKAN') return acc;
        const cleanTrxId = String(entry.transactionId || '').trim();
        if (
          cleanTrxId &&
          (deletedTrxIdsGlobal.has(cleanTrxId) || cancelledOrReturnedTrxIdsPrint.has(cleanTrxId))
        ) {
          return acc;
        }
        const d = normalizeTransactionDateToYMD(entry.transactionDate);
        if ((startDate && d < startDate) || (endDate && d > endDate)) return acc;
        acc.count += 1;
        acc.grossSale += Number(entry.grossSaleTotal) || 0;
        acc.setorTotal += Number(entry.setorTotal) || 0;
        acc.commissionTotal += Number(entry.commissionTotal) || 0;
        acc.remainingPayable += Math.max(0, Number(entry.remainingAmount) || 0);
        return acc;
      },
      { count: 0, grossSale: 0, setorTotal: 0, commissionTotal: 0, remainingPayable: 0 }
    );

    const activeOpnamesPrint = buildUnifiedActiveOpnameRecords({
      opnameRecords: opnameRecordsList,
      stockMutations: stockMutationsList,
      medicines: medicinesList,
      defaultBranchName: pharmacyProfile.name || 'Apotek Latisha Farma'
    });
    const filteredOpnamesPrint = activeOpnamesPrint.filter((rec) => {
      const d = normalizeTransactionDateToYMD(rec.date);
      return (!startDate || d >= startDate) && (!endDate || d <= endDate);
    });
    const totalOpnameSurplusPrint = filteredOpnamesPrint.reduce(
      (acc, r) => acc + (Number(r.totalSurplusNominal) || 0),
      0
    );
    const totalOpnameDeficitPrint = filteredOpnamesPrint.reduce(
      (acc, r) => acc + (Number(r.totalDeficitNominal) || 0),
      0
    );
    const netOpnameNominalPrint = totalOpnameSurplusPrint - totalOpnameDeficitPrint;

    const unifiedDisposalPrint = buildUnifiedDisposalLossRecords({
      disposalRecords: disposalRecordsList,
      stockMutations: stockMutationsList,
      medicines: medicinesList
    });
    const disposalLossPrint = summarizeDisposalLosses(unifiedDisposalPrint, startDate, endDate);
    const totalDisposalLossPrint = disposalLossPrint.totalLoss;
    const filteredDisposalsPrint = disposalLossPrint.filteredRecords;

    // Staff medical fees & payroll summary (needed for both 'laba-rugi' and 'fee-medis')
    let payrollPrintSummary: ReturnType<typeof buildStaffPayrollSummary> | null = null;
    let totalDoctorFeePrint = 0;
    let totalSupportFeePrint = 0;
    let totalPharmacistFeePrint = 0;
    let totalAdminFeePrint = 0;
    let totalMedicalExpensesPrint = 0;
    let ledgerRevenueSplitPrint = {
      serviceLineCount: 0,
      totalBiayaLayanan: 0,
      totalFeePetugas: 0,
      totalFeeFasilitas: 0
    };

    const attendanceRecordsPrint = loadLocalAttendanceRecords();

    if (tabParam === 'fee-medis' || tabParam === 'laba-rugi') {
      const deletedLedgerIds = getDeletedIdsSet('fee_ledger');
      const activeNonCancelledTrxIds = new Set(
        transactions
          .filter(
            (t) =>
              t?.id &&
              t.status !== 'Draft' &&
              t.status !== 'Dibatalkan' &&
              t.status !== 'Diretur' &&
              !deletedTrxIdsGlobal.has(String(t.id).trim())
          )
          .map((t) => String(t.id).trim())
      );
      const feeLedgerEntries = reconcileFeeLedgerWithTransactions(
        loadLocalFeeLedger(),
        transactions,
        savedFeeConfigObj || undefined,
        staffList,
        { pruneMissingTransactions: true, attendanceRecords: attendanceRecordsPrint }
      );
      const activeLedgerEntries = feeLedgerEntries.filter((e) => {
        if (!e?.id || isOvertimeMealLedgerEntry(e)) return false;
        const cleanId = String(e.id).trim();
        const cleanTrxId = String(e.transaction_id || '').trim();
        if (deletedLedgerIds.has(cleanId) || (cleanTrxId && deletedTrxIdsGlobal.has(cleanTrxId))) {
          return false;
        }
        if (!cleanTrxId || !activeNonCancelledTrxIds.has(cleanTrxId)) return false;
        return (
          e.status_pembayaran !== 'dibatalkan' &&
          (Number(e.total_fee_item) || 0) > 0 &&
          (!startDate || normalizeTransactionDateToYMD(e.transaction_date || e.transaction_datetime) >= startDate) &&
          (!endDate || normalizeTransactionDateToYMD(e.transaction_date || e.transaction_datetime) <= endDate)
        );
      });
      ledgerRevenueSplitPrint = summarizeLedgerRevenueSplit(activeLedgerEntries);
      const activeLedgerTrxIds = new Set(activeLedgerEntries.map((e) => e.transaction_id));

      const filteredRme = rmeRecords.filter((r) => {
        if (!r?.id || deletedRmeIdsGlobal.has(String(r.id).trim())) return false;
        const d = normalizeTransactionDateToYMD(r.date);
        return (!startDate || d >= startDate) && (!endDate || d <= endDate);
      });
      const serviceTrx = filteredTrx.filter(
        (t) =>
          t.type === 'KLINIK' ||
          (t.assignedStaff && t.assignedStaff.length > 0) ||
          (t.items || []).some(
            (it) =>
              isJasaCartItem(it) &&
              Boolean(it.petugas_id) &&
              (Number(it.total_fee_item) || 0) > 0
          ) ||
          activeLedgerTrxIds.has(t.id)
      );
      const matchedTrxIds = new Set<string>();
      const allowUnmatchedRmeFeePrint = Boolean(savedFeeConfigObj?.rmeStaffFeeEnabled);
      const feeMap = new Map<
        string,
        { staffId: string; staffName: string; role: string; patientCount: number; totalFee: number }
      >();

      const addFee = (item: StaffFeeItem) => {
        const matched = resolveStaffMatch(item.staffId, item.staffName, staffList);
        const resolvedId = matched?.id || String(item.staffId || '').trim();
        const resolvedName = matched?.name || item.staffName;
        const resolvedRole = matched?.role || item.role;
        const key = resolvedId || resolvedName;
        const prev = feeMap.get(key) || {
          staffId: resolvedId,
          staffName: resolvedName,
          role: resolvedRole,
          patientCount: 0,
          totalFee: 0
        };
        prev.patientCount += 1;
        prev.totalFee += item.fee || 0;
        feeMap.set(key, prev);
      };

      filteredRme.forEach((rme) => {
        const rmeDate = normalizeTransactionDateToYMD(rme.date);
        const rmePatientLow = String(rme.patientName || '').trim().toLowerCase();
        const matchedTrx =
          serviceTrx.find(
            (t) => !matchedTrxIds.has(t.id) && t.description && t.description.includes(rme.id)
          ) ||
          serviceTrx.find(
            (t) =>
              !matchedTrxIds.has(t.id) &&
              normalizeTransactionDateToYMD(t.date) === rmeDate &&
              ((Boolean(rme.rmId) && t.rmId === rme.rmId) ||
                (Boolean(rmePatientLow) &&
                  String(t.customerName || '').trim().toLowerCase() === rmePatientLow))
          ) ||
          serviceTrx.find(
            (t) =>
              !matchedTrxIds.has(t.id) &&
              ((Boolean(rme.rmId) && t.rmId === rme.rmId) ||
                (Boolean(rmePatientLow) &&
                  String(t.customerName || '').trim().toLowerCase() === rmePatientLow))
          );
        if (matchedTrx) matchedTrxIds.add(matchedTrx.id);
        const posResolved = matchedTrx
          ? resolveTransactionStaffFees(matchedTrx, feeLedgerEntries, staffList)
          : [];
        const assigned: StaffFeeItem[] =
          posResolved.length > 0
            ? posResolved
            : allowUnmatchedRmeFeePrint && rme.assignedStaff && rme.assignedStaff.length > 0
            ? rme.assignedStaff
            : [];
        assigned.forEach(addFee);
      });

      serviceTrx.forEach((trx) => {
        if (matchedTrxIds.has(trx.id)) return;
        matchedTrxIds.add(trx.id);
        const assigned = resolveTransactionStaffFees(trx, feeLedgerEntries, staffList);
        assigned.forEach(addFee);
      });

      activeLedgerEntries.forEach((entry) => {
        if (matchedTrxIds.has(entry.transaction_id)) return;
        addFee({
          staffId: entry.petugas_id,
          staffName: entry.nama_petugas,
          role: entry.role_petugas,
          fee: entry.total_fee_item
        });
      });

      const feeSummaryList = Array.from(feeMap.values());
      const totalStaffFeesAcc = feeSummaryList.reduce((acc, s) => acc + s.totalFee, 0);
      const isDocFeeRole = (role?: string) => {
        const low = String(role || '').toLowerCase();
        return role === 'Dokter' || low.includes('dokter');
      };
      const isSupportFeeRole = (role?: string) => {
        const low = String(role || '').toLowerCase();
        return (
          role === 'Perawat' ||
          role === 'Bidan' ||
          role === 'Perawat / Bidan' ||
          role === 'Perawat / Nakes Lapangan' ||
          low.includes('perawat') ||
          low.includes('bidan') ||
          low.includes('nakes')
        );
      };
      const isPharmacistFeeRole = (role?: string) => {
        const low = String(role || '').toLowerCase();
        return (
          role === 'Apoteker' ||
          isOwnerAdminRole(role) ||
          low.includes('apoteker') ||
          low.includes('apj')
        );
      };

      totalDoctorFeePrint = feeSummaryList
        .filter((s) => isDocFeeRole(s.role))
        .reduce((acc, s) => acc + s.totalFee, 0);
      totalSupportFeePrint = feeSummaryList
        .filter((s) => !isDocFeeRole(s.role) && isSupportFeeRole(s.role))
        .reduce((acc, s) => acc + s.totalFee, 0);
      totalPharmacistFeePrint = feeSummaryList
        .filter((s) => !isDocFeeRole(s.role) && !isSupportFeeRole(s.role) && isPharmacistFeeRole(s.role))
        .reduce((acc, s) => acc + s.totalFee, 0);
      totalAdminFeePrint = feeSummaryList
        .filter(
          (s) =>
            !isDocFeeRole(s.role) &&
            !isSupportFeeRole(s.role) &&
            !isPharmacistFeeRole(s.role)
        )
        .reduce((acc, s) => acc + s.totalFee, 0);
      totalMedicalExpensesPrint = totalStaffFeesAcc;

      if (tabParam === 'fee-medis') {
        const rawPayroll = buildStaffPayrollSummary({
          staffList,
          payrollConfig: loadLocalPayrollConfig(savedFeeConfigObj),
          attendanceRecords: attendanceRecordsPrint,
          schedules,
          staffFeeInputs: feeSummaryList,
          startDate,
          endDate,
          salaryModeOverride: salaryModeParam
        });
        if (roleFilterParam && roleFilterParam !== 'SEMUA') {
          const filteredRows = rawPayroll.rows.filter((r) => r.role === roleFilterParam);
          payrollPrintSummary = {
            ...rawPayroll,
            rows: filteredRows,
            totals: {
              ...rawPayroll.totals,
              totalSalaryPay: filteredRows.reduce((s, r) => s + r.totalSalaryPay, 0),
              totalFeePay: filteredRows.reduce((s, r) => s + r.totalFeePay, 0),
              totalOvertimePay: filteredRows.reduce((s, r) => s + r.totalOvertimePay, 0),
              grandTotal: filteredRows.reduce((s, r) => s + r.grandTotal, 0)
            }
          };
        } else {
          payrollPrintSummary = rawPayroll;
        }
      }
    }

    // Pencatatan Biaya Lain-Lain (Beban Apotek) & Pendapatan Non Modal (Manual + Otomatis POS)
    const deletedAccEntryIdsPrint = getDeletedIdsSet('accounting_entries');
    const localAccEntriesPrint = loadLocalAccountingEntries().filter((entry) => {
      if (!entry?.id || deletedAccEntryIdsPrint.has(String(entry.id).trim())) return false;
      const d = normalizeTransactionDateToYMD(entry.date);
      return (!startDate || d >= startDate) && (!endDate || d <= endDate);
    });
    const otherExpensesPrint = localAccEntriesPrint.filter((e) => e.entryType === 'BIAYA_LAIN');
    const manualNonModalPrint = localAccEntriesPrint.filter((e) => e.entryType === 'PENDAPATAN_NON_MODAL');

    const totalOtherExpensesPrint = otherExpensesPrint.reduce(
      (sum, e) => sum + Math.max(0, Number(e.amount) || 0),
      0
    );

    const manualNonModalCatMapPrint = new Map<string, { category: string; count: number; total: number }>();
    let totalManualNonModalPrint = 0;
    manualNonModalPrint.forEach((e) => {
      const amt = Math.max(0, Number(e.amount) || 0);
      totalManualNonModalPrint += amt;
      const cat = (e.category || 'Pendapatan Lain-Lain').trim();
      const existing = manualNonModalCatMapPrint.get(cat);
      if (existing) {
        existing.count += 1;
        existing.total += amt;
      } else {
        manualNonModalCatMapPrint.set(cat, { category: cat, count: 1, total: amt });
      }
    });
    const manualNonModalByCategoryPrint = Array.from(manualNonModalCatMapPrint.values()).sort(
      (a, b) => b.total - a.total
    );

    const autoNonModalPrint =
      tabParam === 'laba-rugi' || !['hasil-stokopname', 'kerugian-pemusnahan', 'valuasi-aset', 'fee-medis', 'hutang-pbf'].includes(tabParam)
        ? computeAutoNonModalRevenues({
            transactions,
            feeLedger: loadLocalFeeLedger(),
            startDate,
            endDate
          })
        : {
            rows: [],
            totalBagiHasilFasilitas: 0,
            countBagiHasilFasilitas: 0,
            totalBiayaFasilitas: 0,
            countBiayaFasilitas: 0,
            totalServiceCharge: 0,
            countServiceCharge: 0,
            totalTuslah: 0,
            totalEmbalase: 0,
            totalTuslahEmbalase: 0,
            countTuslahEmbalase: 0,
            totalAutoNonModal: 0
          };

    const estimatedNetProfitPrint =
      grossProfit +
      totalManualNonModalPrint -
      totalMedicalExpensesPrint -
      totalOtherExpensesPrint +
      netOpnameNominalPrint -
      totalDisposalLossPrint;

    // Valuation data for tabParam === 'valuasi-aset'
    const ownedMedicinesPrint = medicinesList.filter((m) => !isConsignmentMedicine(m));
    const consignmentMedicinesPrint = medicinesList.filter((m) => isConsignmentMedicine(m));
    const totalOwnedAssetValuePrint = ownedMedicinesPrint.reduce((acc, m) => acc + m.stock * m.hpp, 0);
    const totalOwnedRetailValuePrint = ownedMedicinesPrint.reduce((acc, m) => acc + m.stock * m.sellPrice, 0);
    const totalOwnedStockItemsPrint = ownedMedicinesPrint.reduce((acc, m) => acc + m.stock, 0);
    const totalConsignmentAssetValuePrint = consignmentMedicinesPrint.reduce(
      (acc, m) => acc + m.stock * resolveConsignmentSetorPerUnit(m),
      0
    );
    const totalConsignmentRetailValuePrint = consignmentMedicinesPrint.reduce(
      (acc, m) => acc + m.stock * m.sellPrice,
      0
    );
    const totalConsignmentStockItemsPrint = consignmentMedicinesPrint.reduce((acc, m) => acc + m.stock, 0);
    const filteredValuationMedsPrint =
      ownershipFilterParam === 'MILIK_SENDIRI'
        ? ownedMedicinesPrint
        : ownershipFilterParam === 'KONSINYASI'
        ? consignmentMedicinesPrint
        : medicinesList;

    // PBF Invoices data for tabParam === 'hutang-pbf'
    const activePurchaseInvoicesPrint = purchaseInvoicesList.filter(
      (inv) =>
        inv?.id &&
        !deletedInvIdsGlobal.has(String(inv.id).trim()) &&
        inv.processingStatus !== 'DRAFT'
    );
    const unpaidPurchaseInvoicesPrint = activePurchaseInvoicesPrint.filter((inv) => inv.status !== 'Lunas');
    const totalHutangPbfPrint = unpaidPurchaseInvoicesPrint.reduce((acc, inv) => {
      const paid = inv.paidAmount !== undefined ? inv.paidAmount : 0;
      const rem = inv.remainingAmount !== undefined ? inv.remainingAmount : Math.max(0, inv.totalTagihan - paid);
      return acc + rem;
    }, 0);

    const topBarTitle =
      tabParam === 'fee-medis'
        ? 'Rekap Gaji, Fee, dan Lembur Hari Minggu'
        : tabParam === 'hasil-stokopname'
        ? 'Laporan Hasil Stok Opname & Nominal Selisih'
        : tabParam === 'kerugian-pemusnahan'
        ? 'Laporan Beban Kerugian Pemusnahan Obat (HPP)'
        : tabParam === 'valuasi-aset'
        ? 'Laporan Valuasi Aset Inventaris Sentral'
        : tabParam === 'hutang-pbf'
        ? 'Daftar Hutang Faktur Pembelian Supplier (PBF)'
        : 'Laporan Laba Rugi Operasional, Hasil Stokopname & Beban Pemusnahan';

    const reportHeaderBadgeTitle =
      tabParam === 'fee-medis'
        ? 'REKAPITULASI GAJI, FEE LAYANAN MEDIS, DAN LEMBUR HARI MINGGU'
        : tabParam === 'hasil-stokopname'
        ? 'LAPORAN HASIL STOKOPNAME & NOMINAL SELISIH INVENTARIS'
        : tabParam === 'kerugian-pemusnahan'
        ? 'LAPORAN BEBAN KERUGIAN PEMUSNAHAN OBAT ED / RUSAK (HPP)'
        : tabParam === 'valuasi-aset'
        ? 'LAPORAN VALUASI ASET INVENTARIS SENTRAL'
        : tabParam === 'hutang-pbf'
        ? 'DAFTAR HUTANG FAKTUR PEMBELIAN SUPPLIER (PBF)'
        : 'LAPORAN LABA RUGI OPERASIONAL, HASIL STOKOPNAME & BEBAN PEMUSNAHAN';

    const reportFilePrefix =
      tabParam === 'fee-medis'
        ? 'Laporan Fee Medis & Penggajian'
        : tabParam === 'hasil-stokopname'
        ? 'Laporan Hasil Stok Opname'
        : tabParam === 'kerugian-pemusnahan'
        ? 'Laporan Kerugian Pemusnahan'
        : tabParam === 'valuasi-aset'
        ? 'Laporan Valuasi Aset Obat'
        : tabParam === 'hutang-pbf'
        ? 'Laporan Hutang PBF'
        : 'Laporan Laba Rugi';
    applyPrintTitle(`${reportFilePrefix} - ${startDate} sd ${endDate}`);

    return (
      <div className="bg-white min-h-screen text-slate-800 p-6 max-w-4xl mx-auto font-sans text-xs">
        {printStyles}
        {renderFloatingTopBar(topBarTitle)}

        <div id="printable-section" className="space-y-6 border border-slate-300 p-8 rounded-2xl bg-white shadow-xs">
          <div className="border-b-2 border-slate-900 pb-4">
            <div className="flex items-center justify-between gap-4">
              {pharmacyProfile.logoUrl ? (
                <div className="w-16 h-16 shrink-0 flex items-center justify-center">
                  <img
                    src={pharmacyProfile.logoUrl}
                    alt="Logo Faskes"
                    className="w-16 h-16 object-contain"
                  />
                </div>
              ) : (
                <div className="w-16 shrink-0" />
              )}
              <div className="flex-1 text-center">
                <h2 className="font-black text-base text-slate-900 uppercase">
                  {pharmacyProfile.name}
                </h2>
                <p className="text-[11px] text-slate-600">
                  {pharmacyFullAddress} · Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
                </p>
                <p className="text-[10px] text-slate-600 font-mono mt-0.5">
                  {formatPharmacyLegalInfo(pharmacyProfile)}
                </p>
              </div>
              <div className="w-16 shrink-0" />
            </div>
            <div className="text-center">
              <div className="mt-2 inline-block px-4 py-1 bg-emerald-50 text-emerald-900 rounded-full font-black text-xs uppercase border border-emerald-300">
                {reportHeaderBadgeTitle}
              </div>
              <p className="text-[10px] text-slate-500 font-bold mt-1">
                {tabParam === 'valuasi-aset'
                  ? `Posisi Stok Inventaris per ${new Date().toLocaleDateString('id-ID')}${
                      ownershipFilterParam === 'MILIK_SENDIRI'
                        ? ' · Filter: Milik Sendiri'
                        : ownershipFilterParam === 'KONSINYASI'
                        ? ' · Filter: Konsinyasi'
                        : ' · Semua Kepemilikan'
                    }`
                  : tabParam === 'hutang-pbf'
                  ? `Per Tanggal Cetak: ${new Date().toLocaleDateString('id-ID')}`
                  : `Periode: ${startDate} s.d. ${endDate}${
                      tabParam === 'fee-medis' && roleFilterParam !== 'SEMUA'
                        ? ` · Peran: ${roleFilterParam}`
                        : ''
                    }`}
              </p>
            </div>
          </div>

          {tabParam === 'fee-medis' && payrollPrintSummary ? (
            <>
              <div className="grid grid-cols-4 gap-3 text-center">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-[10px] text-slate-500 uppercase block font-bold">Total Gaji & Tunj.</span>
                  <span className="text-sm font-black font-mono text-slate-900 mt-1 block">
                    Rp {payrollPrintSummary.totals.totalSalaryPay.toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="p-3 bg-indigo-50 rounded-xl border border-indigo-200">
                  <span className="text-[10px] text-indigo-700 uppercase block font-bold">Total Fee Medis</span>
                  <span className="text-sm font-black font-mono text-indigo-800 mt-1 block">
                    Rp {payrollPrintSummary.totals.totalFeePay.toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="p-3 bg-amber-50 rounded-xl border border-amber-200">
                  <span className="text-[10px] text-amber-800 uppercase block font-bold">Total Lembur Minggu</span>
                  <span className="text-sm font-black font-mono text-amber-800 mt-1 block">
                    Rp {payrollPrintSummary.totals.totalOvertimePay.toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-300">
                  <span className="text-[10px] text-emerald-800 uppercase block font-bold">Grand Total SDM</span>
                  <span className="text-sm font-black font-mono text-emerald-900 mt-1 block">
                    Rp {payrollPrintSummary.totals.grandTotal.toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <h3 className="font-bold text-xs uppercase tracking-wider text-slate-800">
                  Rincian Gaji, Fee Layanan Medis, dan Lembur Hari Minggu per Pegawai:
                </h3>
                <table className="w-full text-left text-xs border border-collapse">
                  <thead className="bg-slate-100 font-bold text-[10px] uppercase text-slate-700">
                    <tr>
                      <th className="p-2 border text-center w-8">No</th>
                      <th className="p-2 border">Nama Pegawai & Peran</th>
                      <th className="p-2 border text-center">Absensi</th>
                      <th className="p-2 border text-right">Gaji & Tunjangan</th>
                      <th className="p-2 border text-right">Fee Layanan</th>
                      <th className="p-2 border text-right">Lembur Minggu</th>
                      <th className="p-2 border text-right">Total Diterima</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y text-slate-700 font-medium">
                    {payrollPrintSummary.rows.map((r, i) => (
                      <tr key={r.staffId} className="border-b">
                        <td className="p-2 border text-center font-mono">{i + 1}</td>
                        <td className="p-2 border">
                          <span className="font-bold text-slate-900 block">{r.staffName}</span>
                          <span className="text-[10px] text-slate-500">{r.role}</span>
                        </td>
                        <td className="p-2 border text-center text-[10px]">
                          H:{r.presentDays} · C:{r.leaveDays}
                        </td>
                        <td className="p-2 border text-right font-mono">
                          Rp {r.totalSalaryPay.toLocaleString('id-ID')}
                        </td>
                        <td className="p-2 border text-right font-mono">
                          Rp {r.totalFeePay.toLocaleString('id-ID')}
                          <span className="text-[9px] text-slate-500 block">{r.patientCount} pasien</span>
                        </td>
                        <td className="p-2 border text-right font-mono">
                          Rp {r.totalOvertimePay.toLocaleString('id-ID')}
                          {r.sundayOvertimeSessions > 0 && (
                            <span className="text-[9px] text-slate-500 block">
                              {r.sundayOvertimeSessions} sesi ({formatMinutesDuration(r.totalOvertimeMinutes)})
                              {r.totalOvertimeMealAllowance > 0 &&
                                ` · Lauk/Pauk Rp ${r.totalOvertimeMealAllowance.toLocaleString('id-ID')}`}
                            </span>
                          )}
                        </td>
                        <td className="p-2 border text-right font-mono font-black text-emerald-800">
                          Rp {r.grandTotal.toLocaleString('id-ID')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-100 font-black border-t-2 border-slate-300">
                      <td colSpan={3} className="p-2 border text-right uppercase text-[10px]">
                        TOTAL KESELURUHAN:
                      </td>
                      <td className="p-2 border text-right font-mono">
                        Rp {payrollPrintSummary.totals.totalSalaryPay.toLocaleString('id-ID')}
                      </td>
                      <td className="p-2 border text-right font-mono">
                        Rp {payrollPrintSummary.totals.totalFeePay.toLocaleString('id-ID')}
                      </td>
                      <td className="p-2 border text-right font-mono">
                        Rp {payrollPrintSummary.totals.totalOvertimePay.toLocaleString('id-ID')}
                      </td>
                      <td className="p-2 border text-right font-mono text-emerald-900">
                        Rp {payrollPrintSummary.totals.grandTotal.toLocaleString('id-ID')}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </>
          ) : tabParam === 'kerugian-pemusnahan' ? (
            <>
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-[10px] text-slate-500 uppercase block font-bold">Total Berita Acara</span>
                  <span className="text-base font-black font-mono text-slate-900 mt-1 block">
                    {filteredDisposalsPrint.length} Dokumen BA
                  </span>
                </div>
                <div className="p-3 bg-amber-50 rounded-xl border border-amber-200">
                  <span className="text-[10px] text-amber-800 uppercase block font-bold">Total Item / Unit</span>
                  <span className="text-base font-black font-mono text-amber-900 mt-1 block">
                    {disposalLossPrint.totalItems} Item / {disposalLossPrint.totalQty.toLocaleString('id-ID')} Unit
                  </span>
                </div>
                <div className="p-3 bg-rose-50 rounded-xl border border-rose-200">
                  <span className="text-[10px] text-rose-800 uppercase block font-bold">Total Beban Kerugian (HPP)</span>
                  <span className="text-base font-black font-mono text-rose-800 mt-1 block">
                    -Rp {totalDisposalLossPrint.toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              <div className="space-y-3">
                <h3 className="font-bold text-xs uppercase tracking-wider text-slate-800">
                  Rincian Beban Kerugian Pemusnahan Obat ED / Rusak:
                </h3>
                {filteredDisposalsPrint.length === 0 ? (
                  <p className="text-center text-slate-500 py-6 border border-dashed rounded-xl">
                    Tidak ada catatan pemusnahan obat pada periode {startDate} s.d. {endDate}.
                  </p>
                ) : (
                  <table className="w-full text-left text-xs border border-collapse">
                    <thead className="bg-slate-100 font-bold text-[10px] uppercase text-slate-700">
                      <tr>
                        <th className="p-2 border">No. Berita Acara</th>
                        <th className="p-2 border">Tanggal</th>
                        <th className="p-2 border">Metode &amp; Petugas</th>
                        <th className="p-2 border text-center">Item / Unit</th>
                        <th className="p-2 border text-right">Beban Kerugian (HPP)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y text-slate-700 font-medium">
                      {filteredDisposalsPrint.map((rec) => {
                        const recLoss = computeDisposalRecordTotalLoss(rec);
                        return (
                          <tr key={rec.id} className="border-b">
                            <td className="p-2 border font-mono font-bold text-rose-800">{rec.baNumber}</td>
                            <td className="p-2 border font-mono">{rec.date}</td>
                            <td className="p-2 border">
                              <span className="font-bold text-slate-900 block">{rec.method}</span>
                              <span className="text-[10px] text-slate-500">Petugas: {rec.petugas} · Saksi: {rec.witness}</span>
                            </td>
                            <td className="p-2 border text-center font-mono">
                              {rec.totalItems} / {rec.totalQty.toLocaleString('id-ID')}
                            </td>
                            <td className="p-2 border text-right font-mono font-bold text-rose-700">
                              -Rp {recLoss.toLocaleString('id-ID')}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="bg-rose-50 font-black border-t-2 border-rose-200">
                        <td colSpan={4} className="p-2 border text-right uppercase text-[10px] text-rose-900">
                          TOTAL BEBAN KERUGIAN PEMUSNAHAN (HPP):
                        </td>
                        <td className="p-2 border text-right font-mono text-rose-800">
                          -Rp {totalDisposalLossPrint.toLocaleString('id-ID')}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                )}
              </div>
            </>
          ) : tabParam === 'hasil-stokopname' ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-[10px] text-slate-500 uppercase block font-bold">Total Sesi Opname</span>
                  <span className="text-sm font-black font-mono text-slate-900 mt-1 block">
                    {filteredOpnamesPrint.length} Sesi
                  </span>
                </div>
                <div className="p-3 bg-blue-50 rounded-xl border border-blue-200">
                  <span className="text-[10px] text-blue-700 uppercase block font-bold">Selisih Lebih (+)</span>
                  <span className="text-sm font-black font-mono text-blue-800 mt-1 block">
                    +Rp {totalOpnameSurplusPrint.toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="p-3 bg-rose-50 rounded-xl border border-rose-200">
                  <span className="text-[10px] text-rose-700 uppercase block font-bold">Selisih Kurang (-)</span>
                  <span className="text-sm font-black font-mono text-rose-800 mt-1 block">
                    -Rp {totalOpnameDeficitPrint.toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200">
                  <span className="text-[10px] text-emerald-800 uppercase block font-bold">Selisih Bersih (HPP)</span>
                  <span className={`text-sm font-black font-mono mt-1 block ${netOpnameNominalPrint >= 0 ? 'text-emerald-800' : 'text-rose-700'}`}>
                    {netOpnameNominalPrint >= 0 ? '+' : '-'}Rp {Math.abs(netOpnameNominalPrint).toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              <div className="space-y-4">
                <h3 className="font-bold text-xs uppercase tracking-wider text-slate-800">
                  Rincian Sesi Stok Opname Aktif ({startDate} s.d. {endDate}):
                </h3>
                {filteredOpnamesPrint.length === 0 ? (
                  <p className="p-4 text-center text-slate-500 border border-dashed rounded-xl">
                    Tidak ada riwayat stok opname aktif pada periode {startDate} s.d. {endDate}.
                  </p>
                ) : (
                  filteredOpnamesPrint.map((rec) => (
                    <div key={rec.id} className="border border-slate-200 rounded-xl overflow-hidden">
                      <div className="p-2.5 bg-slate-100 border-b border-slate-200 flex flex-wrap justify-between items-center gap-2 text-[11px]">
                        <div>
                          <span className="font-mono font-black text-indigo-800 mr-2">{rec.refNo}</span>
                          <span className="font-bold text-slate-800">{rec.date} · {rec.time}</span>
                          <span className="ml-2 text-slate-600">Petugas: <strong>{rec.petugas}</strong></span>
                        </div>
                        <div className="font-mono font-black">
                          Selisih Bersih:{' '}
                          <span className={rec.netNominalDiff >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                            {rec.netNominalDiff >= 0 ? '+' : '-'}Rp {Math.abs(rec.netNominalDiff).toLocaleString('id-ID')}
                          </span>
                        </div>
                      </div>
                      <table className="w-full text-left text-[11px] border-collapse">
                        <thead className="bg-slate-50 font-bold text-[10px] uppercase text-slate-600">
                          <tr>
                            <th className="p-2 border">Nama Obat</th>
                            <th className="p-2 border text-center">Sistem</th>
                            <th className="p-2 border text-center">Fisik</th>
                            <th className="p-2 border text-center">Selisih</th>
                            <th className="p-2 border text-right">HPP</th>
                            <th className="p-2 border text-right">Nominal Selisih</th>
                            <th className="p-2 border">Keterangan</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y text-slate-700">
                          {(rec.items || []).map((it, idx) => (
                            <tr key={`${rec.id}-${idx}`}>
                              <td className="p-2 border font-bold text-slate-900">{it.medicineName}</td>
                              <td className="p-2 border text-center font-mono">{it.systemStock} {it.unit}</td>
                              <td className="p-2 border text-center font-mono font-bold">{it.physicalStock} {it.unit}</td>
                              <td className="p-2 border text-center font-mono font-bold">
                                {it.difference > 0 ? `+${it.difference}` : it.difference} {it.unit}
                              </td>
                              <td className="p-2 border text-right font-mono">Rp {it.hpp.toLocaleString('id-ID')}</td>
                              <td className={`p-2 border text-right font-mono font-bold ${it.nominalDiffHpp > 0 ? 'text-blue-700' : it.nominalDiffHpp < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                                {it.nominalDiffHpp >= 0 ? '+' : '-'}Rp {Math.abs(it.nominalDiffHpp).toLocaleString('id-ID')}
                              </td>
                              <td className="p-2 border text-slate-600">{it.reason}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : tabParam === 'valuasi-aset' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-sky-50/70 border border-sky-200 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] font-black uppercase text-sky-700 block">
                      Valuasi Aset Obat Milik Sendiri (HPP)
                    </span>
                    <span className="text-base font-black font-mono text-sky-900 mt-0.5 block">
                      Rp {totalOwnedAssetValuePrint.toLocaleString('id-ID')}
                    </span>
                    <span className="text-[10px] text-sky-700/80 block">
                      {ownedMedicinesPrint.length} SKU · {totalOwnedStockItemsPrint.toLocaleString('id-ID')} Unit (Nilai Jual: Rp {totalOwnedRetailValuePrint.toLocaleString('id-ID')})
                    </span>
                  </div>
                  <span className="px-2 py-0.5 rounded-lg bg-sky-600 text-white text-[9px] font-black">
                    ASET APOTEK
                  </span>
                </div>
                <div className="p-3.5 rounded-xl bg-violet-50/70 border border-violet-200 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] font-black uppercase text-violet-700 block">
                      Stok Titipan Konsinyasi (Terpisah)
                    </span>
                    <span className="text-base font-black font-mono text-violet-900 mt-0.5 block">
                      Rp {totalConsignmentAssetValuePrint.toLocaleString('id-ID')}
                    </span>
                    <span className="text-[10px] text-violet-700/80 block">
                      {consignmentMedicinesPrint.length} SKU · {totalConsignmentStockItemsPrint.toLocaleString('id-ID')} Unit (Nilai Jual: Rp {totalConsignmentRetailValuePrint.toLocaleString('id-ID')})
                    </span>
                  </div>
                  <span className="px-2 py-0.5 rounded-lg bg-violet-600 text-white text-[9px] font-black">
                    BUKAN ASET
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <table className="w-full text-left text-[11px] border border-collapse">
                  <thead className="bg-slate-100 font-bold uppercase text-[10px] text-slate-700">
                    <tr>
                      <th className="p-2 border text-center w-8">No</th>
                      <th className="p-2 border">Nama Obat / Barang</th>
                      <th className="p-2 border text-center">Kepemilikan</th>
                      <th className="p-2 border text-center">Kategori</th>
                      <th className="p-2 border text-center w-20">Stok</th>
                      <th className="p-2 border text-right w-24">HPP / Setor</th>
                      <th className="p-2 border text-right w-24">Harga Jual</th>
                      <th className="p-2 border text-right w-28">Nilai Persediaan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y font-medium text-slate-700">
                    {filteredValuationMedsPrint.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="p-4 text-center text-slate-500">
                          Tidak ada data obat inventaris pada filter kepemilikan ini.
                        </td>
                      </tr>
                    ) : (
                      filteredValuationMedsPrint.map((m, idx) => {
                        const isCons = isConsignmentMedicine(m);
                        const unitCost = isCons ? resolveConsignmentSetorPerUnit(m) : m.hpp;
                        const subTotal = m.stock * unitCost;
                        return (
                          <tr key={m.id} className={`border-b ${isCons ? 'bg-violet-50/30' : ''}`}>
                            <td className="p-2 border text-center font-mono">{idx + 1}</td>
                            <td className="p-2 border font-bold text-slate-900">
                              <div>{m.name}</div>
                              {isCons && (m.consignorName || m.supplier) && (
                                <div className="text-[9px] font-semibold text-violet-700">
                                  Penitip: {m.consignorName || m.supplier}
                                </div>
                              )}
                            </td>
                            <td className="p-2 border text-center text-[10px] font-bold">
                              {isCons ? 'KONSINYASI' : 'Milik Sendiri'}
                            </td>
                            <td className="p-2 border text-center text-[10px]">{m.category || '-'}</td>
                            <td className="p-2 border text-center font-mono font-bold">
                              {m.stock} {m.unit}
                            </td>
                            <td className="p-2 border text-right font-mono">
                              Rp {unitCost.toLocaleString('id-ID')}
                            </td>
                            <td className="p-2 border text-right font-mono">
                              Rp {m.sellPrice.toLocaleString('id-ID')}
                            </td>
                            <td className={`p-2 border text-right font-mono font-black ${isCons ? 'text-violet-700' : 'text-sky-800'}`}>
                              Rp {subTotal.toLocaleString('id-ID')}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
                <div className="text-right space-y-1 pt-2 font-mono">
                  <div className="text-xs font-black text-slate-900">
                    Total Valuasi Aset Obat Milik Sendiri: <span className="text-sky-800">Rp {totalOwnedAssetValuePrint.toLocaleString('id-ID')}</span>
                  </div>
                  {consignmentMedicinesPrint.length > 0 && (
                    <div className="text-[11px] font-extrabold text-violet-700">
                      Total Nilai Stok Titipan Konsinyasi (Terpisah / Bukan Aset Apotek): Rp {totalConsignmentAssetValuePrint.toLocaleString('id-ID')}
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : tabParam === 'hutang-pbf' ? (
            <>
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-[10px] text-slate-500 uppercase block font-bold">Total Faktur Aktif</span>
                  <span className="text-sm font-black font-mono text-slate-900 mt-1 block">
                    {activePurchaseInvoicesPrint.length} Faktur
                  </span>
                </div>
                <div className="p-3 bg-amber-50 rounded-xl border border-amber-200">
                  <span className="text-[10px] text-amber-800 uppercase block font-bold">Belum / Sebagian Lunas</span>
                  <span className="text-sm font-black font-mono text-amber-900 mt-1 block">
                    {unpaidPurchaseInvoicesPrint.length} Faktur
                  </span>
                </div>
                <div className="p-3 bg-rose-50 rounded-xl border border-rose-200">
                  <span className="text-[10px] text-rose-800 uppercase block font-bold">Total Hutang Belum Lunas</span>
                  <span className="text-sm font-black font-mono text-rose-800 mt-1 block">
                    Rp {totalHutangPbfPrint.toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <table className="w-full text-left text-xs border border-collapse">
                  <thead className="bg-slate-100 font-bold uppercase text-[10px] text-slate-700">
                    <tr>
                      <th className="p-2 border text-center w-8">No</th>
                      <th className="p-2 border">No. Faktur</th>
                      <th className="p-2 border">Supplier PBF</th>
                      <th className="p-2 border">Tgl Faktur</th>
                      <th className="p-2 border text-rose-700">Jatuh Tempo</th>
                      <th className="p-2 border text-right">Total Tagihan</th>
                      <th className="p-2 border text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y font-medium text-slate-700">
                    {activePurchaseInvoicesPrint.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-4 text-center text-slate-500">
                          Belum ada data faktur pembelian supplier (PBF).
                        </td>
                      </tr>
                    ) : (
                      activePurchaseInvoicesPrint.map((inv, idx) => {
                        const paid =
                          inv.paidAmount !== undefined
                            ? inv.paidAmount
                            : inv.status === 'Lunas'
                            ? inv.totalTagihan
                            : 0;
                        const rem =
                          inv.remainingAmount !== undefined
                            ? inv.remainingAmount
                            : Math.max(0, inv.totalTagihan - paid);
                        return (
                          <tr key={inv.id} className="border-b">
                            <td className="p-2 border text-center font-mono">{idx + 1}</td>
                            <td className="p-2 border font-mono font-bold text-sky-800">
                              <span>{inv.invoiceNo}</span>
                              {isOpeningDebtInvoice(inv) && (
                                <span className="ml-1.5 inline-block px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[9px] font-extrabold uppercase">
                                  Hutang Awal
                                </span>
                              )}
                            </td>
                            <td className="p-2 border font-bold text-slate-900">{inv.pbfName}</td>
                            <td className="p-2 border font-mono">
                              {inv.invoiceDate || inv.date}
                            </td>
                            <td className="p-2 border font-mono font-bold text-rose-700">{inv.dueDate}</td>
                            <td className="p-2 border text-right font-mono font-black">
                              <div>Rp {inv.totalTagihan.toLocaleString('id-ID')}</div>
                              {inv.status !== 'Lunas' && rem !== inv.totalTagihan && (
                                <div className="text-[10px] font-semibold text-rose-600">
                                  Sisa: Rp {rem.toLocaleString('id-ID')}
                                </div>
                              )}
                            </td>
                            <td className="p-2 border text-center">
                              <span
                                className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                                  inv.status === 'Lunas'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : inv.status === 'Sebagian'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-rose-100 text-rose-800'
                                }`}
                              >
                                {inv.status}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
                <div className="text-right text-xs font-black font-mono text-rose-700 pt-2">
                  Total Hutang Dagang PBF Belum Lunas: Rp {totalHutangPbfPrint.toLocaleString('id-ID')}
                </div>
              </div>
            </>
          ) : (
            /* Default & tabParam === 'laba-rugi': LAPORAN LABA RUGI OPERASIONAL, HASIL STOKOPNAME & BEBAN PEMUSNAHAN */
            <div className="space-y-4 font-mono text-xs">
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-1.5">
                <div className="flex justify-between font-bold text-slate-900 text-xs border-b border-slate-200 pb-1.5">
                  <span>1. PENDAPATAN OPERASIONAL</span>
                  <span>Rp {totalOmzet.toLocaleString('id-ID')}</span>
                </div>
                <div className="flex justify-between text-slate-700 pl-4">
                  <span>- Reguler ({revenueByChannelPrint.reguler.count} Transaksi)</span>
                  <span>Rp {revenueByChannelPrint.reguler.total.toLocaleString('id-ID')}</span>
                </div>
                <div className="flex justify-between text-slate-700 pl-4">
                  <span>- DPM Internal ({revenueByChannelPrint.dpmInternal.count} Transaksi)</span>
                  <span>Rp {revenueByChannelPrint.dpmInternal.total.toLocaleString('id-ID')}</span>
                </div>
                <div className="flex justify-between text-slate-700 pl-4">
                  <span>- Mitra ({revenueByChannelPrint.mitra.count} Transaksi)</span>
                  <span>Rp {revenueByChannelPrint.mitra.total.toLocaleString('id-ID')}</span>
                </div>
                <div className="flex justify-between text-amber-800 font-semibold pl-4 pt-1.5 border-t border-dashed border-slate-200">
                  <span>
                    Info Total Diskon ({totalOperationalDiscountPrintPct.toFixed(2)}% dari Pendapatan Operasional)
                  </span>
                  <span>Rp {totalOperationalDiscountPrint.toLocaleString('id-ID')}</span>
                </div>
              </div>

              <div className="p-4 bg-teal-50/60 rounded-2xl border border-teal-200 space-y-1.5">
                <div className="flex justify-between font-bold text-teal-950 text-xs border-b border-teal-200 pb-1.5">
                  <span>PENDAPATAN NON MODAL (NON-STOK / JASA &amp; LAINNYA)</span>
                  <span className="text-teal-700">
                    {totalManualNonModalPrint > 0
                      ? `+Rp ${totalManualNonModalPrint.toLocaleString('id-ID')}`
                      : 'Rp 0 (Manual)'}
                  </span>
                </div>
                <div className="text-[10px] font-sans font-bold uppercase text-teal-800/80 pl-2">
                  A. Otomatis dari POS (Sudah Termasuk di 1. Pendapatan Operasional — Tidak Dihitung Ganda)
                </div>
                <div className="flex justify-between text-slate-700 pl-4">
                  <span>- Bagi Hasil Fasilitas pada Jasa ({autoNonModalPrint.countBagiHasilFasilitas} Item)</span>
                  <span>Rp {autoNonModalPrint.totalBagiHasilFasilitas.toLocaleString('id-ID')}</span>
                </div>
                <div className="flex justify-between text-slate-700 pl-4">
                  <span>- Biaya Fasilitas pada Jasa ({autoNonModalPrint.countBiayaFasilitas} Item)</span>
                  <span>Rp {autoNonModalPrint.totalBiayaFasilitas.toLocaleString('id-ID')}</span>
                </div>
                <div className="flex justify-between text-slate-700 pl-4">
                  <span>- Service Charge POS ({autoNonModalPrint.countServiceCharge} Transaksi)</span>
                  <span>Rp {autoNonModalPrint.totalServiceCharge.toLocaleString('id-ID')}</span>
                </div>
                <div className="flex justify-between text-slate-700 pl-4">
                  <span>
                    - Tuslah &amp; Embalase Resep ({autoNonModalPrint.countTuslahEmbalase} Transaksi: Tuslah Rp{' '}
                    {autoNonModalPrint.totalTuslah.toLocaleString('id-ID')} + Embalase Rp{' '}
                    {autoNonModalPrint.totalEmbalase.toLocaleString('id-ID')})
                  </span>
                  <span>Rp {autoNonModalPrint.totalTuslahEmbalase.toLocaleString('id-ID')}</span>
                </div>
                <div className="flex justify-between font-bold text-teal-900 pl-4 pt-1 border-t border-dashed border-teal-200/80">
                  <span>Subtotal Pendapatan Non Modal Otomatis POS (Info)</span>
                  <span>Rp {autoNonModalPrint.totalAutoNonModal.toLocaleString('id-ID')}</span>
                </div>
                <div className="text-[10px] font-sans font-bold uppercase text-emerald-800 pl-2 pt-1.5 border-t border-teal-200">
                  B. Pendapatan Non Modal Manual (Di Luar POS — Menambah Laba Bersih)
                </div>
                {manualNonModalByCategoryPrint.length === 0 ? (
                  <div className="flex justify-between text-slate-500 pl-4 italic">
                    <span>- Belum ada pencatatan pendapatan non modal manual pada periode ini</span>
                    <span>Rp 0</span>
                  </div>
                ) : (
                  manualNonModalByCategoryPrint.map((cat) => (
                    <div key={cat.category} className="flex justify-between text-emerald-800 pl-4">
                      <span>- {cat.category} ({cat.count} Catatan)</span>
                      <span className="font-bold">+Rp {cat.total.toLocaleString('id-ID')}</span>
                    </div>
                  ))
                )}
              </div>

              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-1.5">
                <div className="flex justify-between font-bold text-amber-900 text-xs border-b border-slate-200 pb-1.5">
                  <span>2. BEBAN POKOK PENJUALAN (HPP / COGS)</span>
                  <span>(Rp {totalHpp.toLocaleString('id-ID')})</span>
                </div>
                <div className="flex justify-between text-slate-700 pl-4">
                  <span>- Harga Pokok Obat Terjual (Batch Cost)</span>
                  <span>Rp {totalHpp.toLocaleString('id-ID')}</span>
                </div>
                <div className="flex justify-between font-black text-slate-900 pt-1.5 border-t border-slate-200">
                  <span>LABA KOTOR (GROSS PROFIT)</span>
                  <span>Rp {grossProfit.toLocaleString('id-ID')}</span>
                </div>
              </div>

              {consignmentPeriodSummaryPrint.count > 0 && (
                <div className="p-4 bg-violet-50/70 rounded-2xl border border-violet-200 space-y-1.5">
                  <div className="flex justify-between font-bold text-violet-900 text-xs border-b border-violet-200 pb-1.5">
                    <span>RINCIAN PENJUALAN PRODUK KONSINYASI ({consignmentPeriodSummaryPrint.count} item terjual)</span>
                    <span>Rp {consignmentPeriodSummaryPrint.grossSale.toLocaleString('id-ID')}</span>
                  </div>
                  <div className="flex justify-between text-violet-800 pl-4">
                    <span>- Kewajiban Setor ke Penitip (Hutang Konsinyasi)</span>
                    <span>(Rp {consignmentPeriodSummaryPrint.setorTotal.toLocaleString('id-ID')})</span>
                  </div>
                  <div className="flex justify-between font-black text-emerald-700 pl-4">
                    <span>- Bagian Komisi / Margin Apotek (Konsinyasi)</span>
                    <span>Rp {consignmentPeriodSummaryPrint.commissionTotal.toLocaleString('id-ID')}</span>
                  </div>
                  {consignmentPeriodSummaryPrint.remainingPayable > 0 && (
                    <div className="flex justify-between text-[11px] text-rose-700 pl-4 pt-1 border-t border-violet-200/70">
                      <span>- Sisa Kewajiban Konsinyasi Belum Lunas Periode Ini</span>
                      <span>Rp {consignmentPeriodSummaryPrint.remainingPayable.toLocaleString('id-ID')}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-1.5">
                <div className="flex justify-between font-bold text-slate-900 text-xs border-b border-slate-200 pb-1.5">
                  <span>3. BIAYA JASA MEDIS &amp; OPERASIONAL</span>
                  <span>(Rp {totalMedicalExpensesPrint.toLocaleString('id-ID')})</span>
                </div>
                <div className="flex justify-between text-slate-700 pl-4">
                  <span>- Jasa Medis Pemeriksaan Dokter</span>
                  <span>Rp {totalDoctorFeePrint.toLocaleString('id-ID')}</span>
                </div>
                <div className="flex justify-between text-slate-700 pl-4">
                  <span>- Jasa Penunjang Medis (Perawat / Bidan)</span>
                  <span>Rp {totalSupportFeePrint.toLocaleString('id-ID')}</span>
                </div>
                <div className="flex justify-between text-slate-700 pl-4">
                  <span>- Jasa Pelayanan Kefarmasian (Apoteker / APJ)</span>
                  <span>Rp {totalPharmacistFeePrint.toLocaleString('id-ID')}</span>
                </div>
                <div className="flex justify-between text-slate-700 pl-4">
                  <span>- Jasa Kasir / Front Office &amp; Petugas Lainnya</span>
                  <span>Rp {totalAdminFeePrint.toLocaleString('id-ID')}</span>
                </div>
                {ledgerRevenueSplitPrint.serviceLineCount > 0 && (
                  <div className="mt-1.5 pt-1.5 border-t border-slate-200/80 pl-4 text-[10px] flex flex-wrap justify-between gap-2 text-slate-600">
                    <span>
                      Info Bagi Hasil Jasa POS ({ledgerRevenueSplitPrint.serviceLineCount} item layanan): Biaya Pasien{' '}
                      <strong className="text-slate-800">Rp {ledgerRevenueSplitPrint.totalBiayaLayanan.toLocaleString('id-ID')}</strong>
                      {' − '}Fee Petugas{' '}
                      <strong className="text-indigo-700">Rp {ledgerRevenueSplitPrint.totalFeePetugas.toLocaleString('id-ID')}</strong>
                    </span>
                    <span className="font-bold text-emerald-700">
                      Bagian Fasilitas: Rp {ledgerRevenueSplitPrint.totalFeeFasilitas.toLocaleString('id-ID')}
                    </span>
                  </div>
                )}
              </div>

              <div className="p-4 bg-indigo-50/60 rounded-2xl border border-indigo-200 space-y-1.5">
                <div className="flex justify-between font-bold text-indigo-950 text-xs border-b border-indigo-200 pb-1.5">
                  <span>4. LAPORAN HASIL STOKOPNAME (NOMINAL SELISIH STOK)</span>
                  <span className={netOpnameNominalPrint > 0 ? 'text-blue-700' : netOpnameNominalPrint < 0 ? 'text-rose-700' : 'text-emerald-700'}>
                    {netOpnameNominalPrint >= 0 ? '+' : '-'}Rp {Math.abs(netOpnameNominalPrint).toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="flex justify-between text-slate-700 pl-4">
                  <span>
                    - Selisih Lebih Stokopname / Surplus Fisik ({filteredOpnamesPrint.reduce((a, r) => a + r.surplusCount, 0)} Item)
                  </span>
                  <span className="text-blue-700 font-bold">+Rp {totalOpnameSurplusPrint.toLocaleString('id-ID')}</span>
                </div>
                <div className="flex justify-between text-slate-700 pl-4">
                  <span>
                    - Selisih Kurang Stokopname / Beban Susut Fisik ({filteredOpnamesPrint.reduce((a, r) => a + r.deficitCount, 0)} Item)
                  </span>
                  <span className="text-rose-700 font-bold">(Rp {totalOpnameDeficitPrint.toLocaleString('id-ID')})</span>
                </div>
                <div className="flex justify-between font-black text-indigo-950 pt-1.5 border-t border-indigo-200 pl-4">
                  <span>TOTAL NOMINAL SELISIH STOKOPNAME BERSIH ({filteredOpnamesPrint.length} Sesi Opname)</span>
                  <span>
                    {netOpnameNominalPrint >= 0 ? '+' : '-'}Rp {Math.abs(netOpnameNominalPrint).toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              <div className="p-4 bg-rose-50/70 rounded-2xl border border-rose-200 space-y-1.5">
                <div className="flex justify-between font-bold text-rose-950 text-xs border-b border-rose-200 pb-1.5">
                  <span>5. BEBAN KERUGIAN PEMUSNAHAN OBAT ED / RUSAK (HPP)</span>
                  <span className={totalDisposalLossPrint > 0 ? 'text-rose-700' : 'text-slate-700'}>
                    {totalDisposalLossPrint > 0 ? `(Rp ${totalDisposalLossPrint.toLocaleString('id-ID')})` : 'Rp 0'}
                  </span>
                </div>
                <div className="flex justify-between text-slate-700 pl-4">
                  <span>
                    - Beban Kerugian Pemusnahan Produk ED / Rusak ({filteredDisposalsPrint.length} Berita Acara · {disposalLossPrint.totalItems} Item / {disposalLossPrint.totalQty.toLocaleString('id-ID')} Unit)
                  </span>
                  <span className="text-rose-700 font-bold">(Rp {totalDisposalLossPrint.toLocaleString('id-ID')})</span>
                </div>
                <div className="flex justify-between font-black text-rose-950 pt-1.5 border-t border-rose-200 pl-4">
                  <span>TOTAL BEBAN KERUGIAN PEMUSNAHAN OBAT (HPP)</span>
                  <span>
                    {totalDisposalLossPrint > 0 ? `-Rp ${totalDisposalLossPrint.toLocaleString('id-ID')}` : 'Rp 0'}
                  </span>
                </div>
              </div>

              <div className="p-4 bg-orange-50/70 rounded-2xl border border-orange-200 space-y-1.5">
                <div className="flex justify-between font-bold text-orange-950 text-xs border-b border-orange-200 pb-1.5">
                  <span>6. BIAYA LAIN-LAIN / BEBAN OPERASIONAL APOTEK</span>
                  <span className={totalOtherExpensesPrint > 0 ? 'text-rose-700' : 'text-slate-700'}>
                    {totalOtherExpensesPrint > 0 ? `(Rp ${totalOtherExpensesPrint.toLocaleString('id-ID')})` : 'Rp 0'}
                  </span>
                </div>
                <div className="flex justify-between font-black text-orange-950 pl-4">
                  <span>TOTAL BEBAN OPERASIONAL APOTEK ({otherExpensesPrint.length} Catatan)</span>
                  <span>
                    {totalOtherExpensesPrint > 0 ? `-Rp ${totalOtherExpensesPrint.toLocaleString('id-ID')}` : 'Rp 0'}
                  </span>
                </div>
              </div>

              <div
                className={`p-4 rounded-2xl border-2 flex justify-between items-center gap-2 font-black text-sm ${
                  estimatedNetProfitPrint < 0
                    ? 'bg-rose-50 border-rose-300 text-rose-950'
                    : 'bg-emerald-50 border-emerald-300 text-emerald-950'
                }`}
              >
                <div>
                  <span className="block">ESTIMASI LABA BERSIH (NET PROFIT):</span>
                  <span className="block text-[10px] font-sans font-semibold opacity-75 mt-0.5">
                    Laba Kotor + Pendapatan Non Modal (Manual) − Biaya Jasa Medis − Biaya Lain-Lain Apotek ± Selisih Stokopname − Beban Pemusnahan (HPP)
                  </span>
                </div>
                <span>
                  {estimatedNetProfitPrint < 0 ? '-' : ''}Rp {Math.abs(estimatedNetProfitPrint).toLocaleString('id-ID')}
                </span>
              </div>
            </div>
          )}

          {tabParam === 'laba-rugi' ? (
            <div className="grid grid-cols-2 pt-8 text-xs">
              <div />
              <div className="text-center space-y-14">
                <p className="font-semibold text-slate-700">
                  {pharmacyProfile.city}, {new Date().toLocaleDateString('id-ID')}<br />
                  Pimpinan,
                </p>
                <div>
                  <p className="font-extrabold underline text-slate-900">
                    {apjProfile.name || 'apt. Mardin, S.Farm'}
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 pt-8 text-xs">
              <div />
              <div className="text-center space-y-12">
                <p className="font-semibold text-slate-700">
                  {pharmacyProfile.city}, {new Date().toLocaleDateString('id-ID')}<br />
                  Disahkan oleh Apoteker Penanggung Jawab (APJ),
                </p>
                <div>
                  <p className="font-extrabold underline text-slate-900">{apjProfile.name}</p>
                  <p className="text-[10px] text-slate-600 font-mono">SIPA: {apjProfile.sipa}</p>
                  <p className="text-[10px] text-slate-500 font-mono">STRA: {apjProfile.stra}</p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // 5. RETUR PEMBELIAN (PURCHASE RETURN NOTE)
  if (mode === 'retur-pembelian') {
    const invoiceId = searchParams.get('invoiceId') || '';
    const returId = searchParams.get('returId') || '';
    let returInv: any = null;

    try {
      // Prioritas 1: Sesi cetak retur aktif (URL #_payload / tab-isolated sessionStorage / localStorage)
      const parsedActive = readActivePrintPayload<any>('retur-pembelian', searchParams);

      const savedReturns = demoGetItem('latisha_purchase_returns');
      let returnList: any[] = [];
      if (savedReturns) {
        try {
          returnList = JSON.parse(savedReturns);
        } catch (e) {}
      }

      // A. Jika returId ditentukan, utamakan yang memiliki ID cocok
      if (returId) {
        if (parsedActive && (parsedActive.id === returId || parsedActive.returnId === returId)) {
          returInv = parsedActive;
        } else if (returnList.length > 0) {
          const matchInList = returnList.find((r: any) => r.id === returId || r.returnId === returId);
          if (matchInList) {
            returInv = matchInList;
          }
        }
      }

      // B. Jika invoiceId ditentukan dan parsedActive cocok (atau tidak ada returId/invoiceId)
      if (!returInv && parsedActive && Array.isArray(parsedActive.items) && parsedActive.items.length > 0) {
        const activeMatchesInvoice =
          !invoiceId ||
          parsedActive.invoiceId === invoiceId ||
          parsedActive.invoiceNo === invoiceId ||
          parsedActive.id === invoiceId;
        if (!returId && activeMatchesInvoice) {
          returInv = parsedActive;
        }
      }

      // C. Prioritas jika belum ketemu: cari di arsip returnList
      if (!returInv && returnList.length > 0) {
        const matchByInv = returnList.find(
          (r: any) =>
            (invoiceId && (r.invoiceId === invoiceId || r.invoiceNo === invoiceId || r.id === invoiceId)) ||
            (returId && (r.id === returId || r.returnId === returId))
        );
        if (matchByInv) {
          returInv = matchByInv;
        }
      }

      // D. Prioritas terakhir: arsip faktur pembelian (latisha_purchase_invoices) jika cetak awal berdasarkan invoiceId
      if (!returInv && invoiceId) {
        const savedInvoices = demoGetItem('latisha_purchase_invoices');
        if (savedInvoices) {
          const invList = JSON.parse(savedInvoices);
          const foundInv = invList.find((i: any) => i.id === invoiceId || i.invoiceNo === invoiceId) || null;
          if (foundInv) {
            returInv = foundInv;
          }
        }
      }
    } catch (e) {
      console.error('Error loading print retur data:', e);
    }

    if (!returInv) {
      return (
        <div className="bg-slate-100 min-h-screen text-slate-900 p-8 font-sans flex flex-col items-center justify-center">
          <div className="bg-white p-6 rounded-2xl shadow-md border border-slate-200 text-center max-w-sm">
            <h2 className="text-sm font-bold text-slate-800 mb-2">Data Retur Pembelian Tidak Ditemukan</h2>
            <p className="text-xs text-slate-500 mb-4">
              Dokumen retur yang diminta tidak ditemukan. Silakan tutup dan klik tombol cetak kembali dari halaman Retur / Faktur Pembelian.
            </p>
            <button onClick={() => window.close()} className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold">
              Tutup Halaman
            </button>
          </div>
        </div>
      );
    }

    const todayStr = new Date().toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });

    const totalRetur = (returInv.items || []).reduce((acc: number, it: any) => acc + (it.subtotal || (it.qty * it.price) || 0), 0);
    applyPrintTitle(
      `Surat Retur Pembelian - ${returInv.id || returInv.invoiceNo || 'Retur'} - ${returInv.pbfName || 'Distributor'}`
    );

    return (
      <div className="bg-white min-h-screen text-slate-800 p-6 max-w-4xl mx-auto font-sans text-xs">
        {printStyles}
        {renderFloatingTopBar('Surat Retur Pembelian / Pengembalian Barang')}

        <div
          id="printable-section"
          className="space-y-4 border-2 border-slate-900 p-8 rounded-2xl bg-white shadow-xs text-xs leading-relaxed"
        >
          {/* KOP APOTEK TERINTEGRASI PROFIL APOTEK & APJ */}
          <div className="border-b-2 border-slate-900 pb-3">
            <div className="flex items-center justify-between gap-4">
              {pharmacyProfile.logoUrl ? (
                <div className="w-16 h-16 shrink-0 flex items-center justify-center">
                  <img
                    src={pharmacyProfile.logoUrl}
                    alt="Logo Faskes"
                    className="w-16 h-16 object-contain"
                  />
                </div>
              ) : (
                <div className="w-16 shrink-0" />
              )}
              <div className="flex-1 text-center">
                <h2 className="font-black text-xl text-slate-900 uppercase tracking-wide">
                  {pharmacyProfile.name}
                </h2>
                <p className="text-[11px] text-slate-800 font-medium">
                  {pharmacyFullAddress}
                </p>
                <p className="text-[10px] text-slate-600">
                  Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
                </p>
                <p className="text-[10px] text-slate-600 font-mono">
                  {formatPharmacyLegalInfo(pharmacyProfile)}
                </p>
              </div>
              <div className="w-16 shrink-0" />
            </div>
            <div className="text-center">
              <div className="mt-3 inline-block px-5 py-1 bg-rose-700 text-white rounded-md font-black text-xs uppercase tracking-wider">
                NOTA / SURAT RETUR PEMBELIAN BARANG KE PBF
              </div>
            </div>
          </div>

          {/* Info Faktur Asal & PBF */}
          <div className="grid grid-cols-2 gap-4 py-2 border-b border-slate-300 text-xs">
            <div>
              <p className="text-slate-600 font-bold uppercase text-[10px]">FAKTUR ASAL PBF:</p>
              <p className="font-mono font-black text-slate-900 text-sm mt-0.5">
                No. Faktur: {returInv.invoiceNo}
              </p>
              {(returInv.returnId || (returInv.id && String(returInv.id).startsWith('RET-'))) && (
                <p className="text-rose-700 font-mono font-extrabold text-xs mt-0.5">
                  No. Dokumen Retur: {returInv.returnId || returInv.id}
                </p>
              )}
              <p className="text-slate-600 mt-1 font-medium">
                Tanggal Faktur: {returInv.invoiceDate || returInv.date}
              </p>
              <p className="text-slate-600 font-medium">Tanggal Cetak Retur: {todayStr}</p>
            </div>
            <div className="text-right">
              <p className="text-slate-600 font-bold uppercase text-[10px]">DIKEMBALIKAN KEPADA PBF:</p>
              <p className="font-black text-slate-900 text-sm mt-0.5">{returInv.pbfName}</p>
              <p className="text-slate-600 text-[11px]">Salesman: {returInv.salesman || '-'}</p>
              {returInv.petugas && (
                <p className="text-slate-500 text-[10px] mt-0.5">Petugas Apotek: {returInv.petugas}</p>
              )}
            </div>
          </div>

          <p className="text-slate-800 font-medium">
            Bersama surat ini, pihak <strong>{pharmacyProfile.name}</strong> secara resmi mengajukan pengembalian (retur) barang/sediaan farmasi dengan rincian dan alasan retur sebagai berikut:
          </p>

          {/* Tabel Item Retur */}
          <table className="w-full text-left text-xs border border-collapse border-slate-400">
            <thead className="bg-slate-100 font-bold uppercase text-[10px] text-slate-900 border-b border-slate-400">
              <tr>
                <th className="p-2 border border-slate-400 text-center w-8">No</th>
                <th className="p-2 border border-slate-400">Nama Obat / Sediaan</th>
                <th className="p-2 border border-slate-400 text-center w-28">No. Batch & ED</th>
                <th className="p-2 border border-slate-400 text-center w-24">Jumlah Retur</th>
                <th className="p-2 border border-slate-400 text-right">Harga Satuan</th>
                <th className="p-2 border border-slate-400 text-right">Subtotal Retur</th>
                <th className="p-2 border border-slate-400">Alasan Retur</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-300 font-medium text-slate-900">
              {(returInv.items || []).map((it: any, idx: number) => {
                // Ekstraksi nilai string alasan retur secara akurat dan bersih tanpa nilai default statis
                const rawReason = (it.reason && String(it.reason).trim() !== '') ? it.reason
                  : (it.alasan && String(it.alasan).trim() !== '') ? it.alasan
                  : (it.alasanRetur && String(it.alasanRetur).trim() !== '') ? it.alasanRetur
                  : (it.notes && String(it.notes).trim() !== '') ? it.notes
                  : (it.keterangan && String(it.keterangan).trim() !== '') ? it.keterangan
                  : (returInv.reason ?? returInv.alasan ?? returInv.alasanRetur ?? returInv.notes ?? '');
                const finalReason = typeof rawReason === 'string' ? rawReason.trim() : String(rawReason || '').trim();

                return (
                  <tr key={idx} className="border-b border-slate-300">
                    <td className="p-2 border border-slate-400 text-center font-mono">{idx + 1}</td>
                    <td className="p-2 border border-slate-400 font-bold text-slate-900">{it.name}</td>
                    <td className="p-2 border border-slate-400 text-center font-mono text-[10px]">
                      <div>{it.batchNo || '-'}</div>
                      <div className="text-slate-500">ED: {it.expDate || '-'}</div>
                    </td>
                    <td className="p-2 border border-slate-400 text-center font-mono font-black text-rose-700">
                      {it.qty} {it.unit}
                    </td>
                    <td className="p-2 border border-slate-400 text-right font-mono">
                      Rp {Number(it.price || 0).toLocaleString('id-ID')}
                    </td>
                    <td className="p-2 border border-slate-400 text-right font-mono font-bold">
                      Rp {Number(it.subtotal || (it.qty * it.price) || 0).toLocaleString('id-ID')}
                    </td>
                    <td className="p-2 border border-slate-400 text-[11px] text-slate-900">
                      {finalReason !== '' ? (
                        <span className="font-bold text-slate-950">{finalReason}</span>
                      ) : (
                        <span className="text-slate-400 italic">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50 font-bold border-t-2 border-slate-400 text-slate-900">
                <td colSpan={5} className="p-2 border border-slate-400 text-right uppercase text-[10px]">
                  Total Nilai Barang Retur:
                </td>
                <td className="p-2 border border-slate-400 text-right font-mono font-black text-rose-700 text-sm">
                  Rp {totalRetur.toLocaleString('id-ID')}
                </td>
                <td className="p-2 border border-slate-400 bg-slate-50"></td>
              </tr>
            </tfoot>
          </table>

          {/* Tanda Tangan */}
          <div className="grid grid-cols-2 pt-8 text-xs">
            <div className="text-center space-y-12">
              <p className="font-bold text-slate-800">
                Disetujui Oleh (Sales / PBF),
              </p>
              <div>
                <p className="font-bold border-b border-slate-400 pb-1 text-slate-900">( ........................................ )</p>
                <p className="text-[10px] text-slate-500 mt-0.5">Nama & Stempel PBF</p>
              </div>
            </div>

            <div className="text-center space-y-12">
              <p className="font-bold text-slate-800">
                {pharmacyProfile.city}, {todayStr}<br />
                Hormat Kami, Apoteker Penanggung Jawab (APJ),
              </p>
              <div>
                <p className="font-black underline text-slate-900 text-sm">{apjProfile.name}</p>
                <p className="text-[10px] text-slate-700 font-mono">SIPA: {apjProfile.sipa}</p>
                <p className="text-[10px] text-slate-500 font-mono">STRA: {apjProfile.stra}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==========================================
  // MODE 9: DOKUMEN RESMI TELAAH DRPs (CDSS APOTEKER)
  // ==========================================
  if (mode === 'telaah-drp') {
    let drpPayload: any = null;
    try {
      drpPayload = readActivePrintPayload<any>('telaah-drp', searchParams);
    } catch (e) {
      console.warn('Error reading active print DRP:', e);
    }

    const reqRxId = (searchParams.get('rxId') || '').trim();
    let rx =
      drpPayload?.rx && (!reqRxId || drpPayload.rx.id === reqRxId)
        ? drpPayload.rx
        : null;
    const patient = drpPayload?.patient;
    let rme = drpPayload?.rme || null;
    const drpData = drpPayload?.data;

    try {
      const targetRxId = reqRxId || rx?.id;
      if (!rx && targetRxId) {
        const savedRx = demoGetItem('latisha_prescriptions');
        if (savedRx) {
          const rxList = JSON.parse(savedRx);
          const freshRx = Array.isArray(rxList) ? rxList.find((r: any) => r.id === targetRxId) : null;
          if (freshRx) rx = freshRx;
        }
      }
      const targetRmeId = rme?.id || rx?.rmeRecordId;
      if (!rme && targetRmeId) {
        const savedRme = demoGetItem('latisha_rme_records');
        if (savedRme) {
          const rmeList = JSON.parse(savedRme);
          const freshRme = Array.isArray(rmeList) ? rmeList.find((r: any) => r.id === targetRmeId) : null;
          if (freshRme) rme = freshRme;
        }
      }
    } catch {}

    const drpIsExtRx = Boolean(
      rx?.isExternalRx || rx?.screeningChecks?.externalMeta?.isExternalRx || String(rx?.id || '').startsWith('RXL-')
    );
    const drpExaminerCreds = resolveExaminerCredentials(
      drpIsExtRx ? rx?.doctorName : (rx?.doctorName || rme?.doctorName),
      { dpjProfile }
    );
    applyPrintTitle(
      `Telaah DRP - ${patient?.name || rx?.patientName || 'Pasien'} - ${rx?.id || ''}`
    );

    return (
      <div className="min-h-screen bg-slate-100 p-4 sm:p-8 flex flex-col items-center">
        {printStyles}
        <div className="w-full max-w-4xl">
          {renderFloatingTopBar('Lembar Hasil Telaah DRPs & Rekomendasi Apoteker (CDSS)')}
        </div>

        <div
          id="printable-section"
          className="bg-white w-full max-w-4xl p-8 rounded-3xl shadow-xl border border-slate-300 text-slate-800 space-y-6"
        >
          {/* Header Kop Apotek Terintegrasi Profil Apotek & APJ */}
          <div className="border-b-2 border-slate-900 pb-4 flex justify-between items-center gap-4">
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
                <h1 className="text-xl font-black tracking-tight text-slate-900 uppercase">
                  {pharmacyProfile.name}
                </h1>
                <p className="text-xs text-slate-600">
                  {pharmacyFullAddress} · Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
                </p>
                <p className="text-xs text-slate-600 font-mono font-medium">
                  {formatPharmacyLegalInfo(pharmacyProfile)}
                </p>
              </div>
            </div>
            <div className="text-right shrink-0">
              <span className="px-3 py-1 bg-sky-50 border border-sky-200 text-sky-900 text-xs font-black rounded-lg inline-block uppercase">
                {drpData?.interactionResult ? 'Interaction Checker' : 'CDSS Clinical Pharmacy'}
              </span>
              <p className="text-[11px] text-slate-500 font-mono mt-1">
                Waktu Telaah: {new Date().toLocaleDateString('id-ID', { dateStyle: 'long' })}
              </p>
            </div>
          </div>

          <div className="text-center pt-1">
            <h2 className="text-base font-black uppercase tracking-wider text-slate-900">
              {drpData?.interactionResult
                ? 'Lembar Hasil Interaction Checker (Database interaksi_obat)'
                : 'Lembar Telaah Drug-Related Problems (DRPs) & Keputusan Klinis Apoteker'}
            </h2>
            <p className="text-xs text-slate-500">
              {drpData?.interactionResult
                ? 'Pencocokan langsung pasangan obat terhadap tabel interaksi_obat (minor, moderate, major, contraindicated)'
                : 'Berdasarkan Standar BNF 86, Lexicomp, Pedoman Praktik Klinis Kemenkes RI, dan Rekam Medis Elektronik (RME)'}
            </p>
          </div>

          {/* Profil Pasien & Resep */}
          <div className="bg-slate-50 p-4 rounded-2xl border border-slate-300 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <span className="text-[10px] text-slate-500 font-bold block uppercase">No. E-Resep</span>
              <span className="font-mono font-black text-slate-900 text-sm">{rx?.id || searchParams.get('rxId') || '-'}</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 font-bold block uppercase">Nama Pasien</span>
              <span className="font-black text-slate-900 text-sm">{patient?.name || rx?.patientName || '-'}</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 font-bold block uppercase">No. RM / Usia</span>
              <span className="font-bold text-slate-900">{patient?.rmId || rx?.rmId || '-'} ({patient?.age || '-'} th)</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 font-bold block uppercase">Dokter/Petugas Peresep</span>
              <span className="font-bold text-slate-900">{drpExaminerCreds.name}</span>
            </div>

            <div className="col-span-2">
              <span className="text-[10px] text-slate-500 font-bold block uppercase">Diagnosa ICD-10 (RME)</span>
              <span className="font-bold text-slate-900">
                {rme?.icdName ? `${rme.icdCode} - ${rme.icdName}` : (rme?.soapA || 'Infeksi Saluran Napas')}
              </span>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 font-bold block uppercase">Tanda Vital RME</span>
              <span className="font-mono font-bold text-slate-900">
                TD: {rme?.vitalSign?.td && rme.vitalSign.td !== '-' ? rme.vitalSign.td : '-'} | S: {rme?.vitalSign?.suhu && rme.vitalSign.suhu > 0 ? `${rme.vitalSign.suhu}°C` : '-'}
              </span>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 font-bold block uppercase">Riwayat Alergi</span>
              <span className="font-bold text-rose-700">
                {patient?.allergy || 'Tidak ada riwayat'}
              </span>
            </div>
          </div>

          {/* Banner Tingkat Risiko */}
          <div
            className={`p-3.5 rounded-2xl border-2 text-xs flex justify-between items-center ${
              drpData?.riskLevel === 'CRITICAL'
                ? 'bg-rose-50 border-rose-400 text-rose-950'
                : drpData?.riskLevel === 'MODERATE'
                ? 'bg-amber-50 border-amber-400 text-amber-950'
                : 'bg-emerald-50 border-emerald-400 text-emerald-950'
            }`}
          >
            <div>
              <span className="font-black uppercase tracking-wider block text-[11px]">
                Status Telaah Risiko Klinis: {drpData?.riskLevel || 'EVALUASI'}
              </span>
              <p className="font-medium mt-0.5">{drpData?.summary || '-'}</p>
            </div>
            <span
              className={`px-3 py-1 rounded-xl text-xs font-black uppercase text-white shrink-0 ml-4 ${
                drpData?.riskLevel === 'CRITICAL'
                  ? 'bg-rose-600'
                  : drpData?.riskLevel === 'MODERATE'
                  ? 'bg-amber-600'
                  : 'bg-emerald-600'
              }`}
            >
              {drpData?.riskLevel === 'CRITICAL' ? 'BAHAYA KRITIS' : drpData?.riskLevel === 'MODERATE' ? 'PERHATIAN / MODERATE' : 'AMAN'}
            </span>
          </div>

          {/* Resep Obat */}
          <div className="space-y-2">
            <h3 className="font-black text-slate-900 text-xs uppercase tracking-wide">
              1. Daftar Obat yang Diresepkan:
            </h3>
            <div className="overflow-x-auto rounded-xl border border-slate-300">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-100 text-slate-800 uppercase font-bold text-[10px]">
                  <tr>
                    <th className="p-2 border-b">No</th>
                    <th className="p-2 border-b">Nama Obat</th>
                    <th className="p-2 border-b">Jumlah</th>
                    <th className="p-2 border-b">Aturan Pakai</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {rx?.items?.map((it: any, idx: number) => (
                    <tr key={idx}>
                      <td className="p-2 font-mono">{idx + 1}</td>
                      <td className="p-2 font-bold text-slate-900">{it.name}</td>
                      <td className="p-2 font-mono">{it.qty} {it.unit}</td>
                      <td className="p-2 font-medium">{it.dosage}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Tabel Terstruktur Temuan DRPs & Literatur Standar */}
          <div className="space-y-2">
            <h3 className="font-black text-slate-900 text-xs uppercase tracking-wide">
              2. Temuan Drug-Related Problems (DRPs) & Rujukan Literatur Standar:
            </h3>
            {drpData?.identifiedDRPs && drpData.identifiedDRPs.length > 0 ? (
              <div className="overflow-x-auto rounded-xl border border-slate-300">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-100 text-slate-800 uppercase font-bold text-[10px]">
                    <tr>
                      <th className="p-2 border-b">Obat Bermasalah</th>
                      <th className="p-2 border-b">Kategori DRP</th>
                      <th className="p-2 border-b text-center">Tingkat</th>
                      <th className="p-2 border-b">Penjelasan Klinis & Mekanisme</th>
                      <th className="p-2 border-b">Rekomendasi Apoteker</th>
                      <th className="p-2 border-b">Literatur Acuan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {drpData.identifiedDRPs.map((drp: any, idx: number) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="p-2 font-bold text-slate-900 align-top">{drp.drugName}</td>
                        <td className="p-2 align-top">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 border text-slate-800">
                            {drp.category}
                          </span>
                        </td>
                        <td className="p-2 text-center align-top">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-black uppercase text-white ${
                              drp.severity === 'Kritis' ? 'bg-rose-600' : 'bg-amber-600'
                            }`}
                          >
                            {drp.severity}
                          </span>
                        </td>
                        <td className="p-2 text-slate-700 align-top leading-relaxed">{drp.clinicalExplanation}</td>
                        <td className="p-2 text-slate-900 font-semibold align-top leading-relaxed">{drp.recommendation}</td>
                        <td className="p-2 text-indigo-900 font-mono text-[10px] align-top space-y-1">
                          <div className="font-semibold">{drp.literatureReference}</div>
                          {drp.referenceUrl && (
                            <div className="text-[9px] text-slate-500 break-all underline">
                              Tautan: {drp.referenceUrl}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl text-emerald-900 text-xs font-bold">
                ✓ Tidak ditemukan masalah DRPs bermakna. Seluruh peresepan rasional menurut BNF dan Formularium Nasional.
              </div>
            )}
          </div>

          {/* Rekomendasi Apoteker */}
          <div className="p-4 bg-slate-50 rounded-2xl border border-slate-300 space-y-1.5 text-xs">
            <h4 className="font-black text-slate-900 uppercase text-[11px]">
              3. Poin Konsultasi Apoteker ke Dokter/Petugas Peresep:
            </h4>
            <ul className="list-disc list-inside space-y-1 text-slate-800 font-medium">
              {drpData?.pharmacistRecommendations?.map((rec: string, idx: number) => (
                <li key={idx}>{rec}</li>
              ))}
            </ul>
          </div>

          {/* Tanda Tangan Pengesahan Terintegrasi Pemeriksa & APJ */}
          <div className="grid grid-cols-2 pt-8 text-xs">
            <div className="text-center space-y-12">
              <p className="font-bold text-slate-800">
                Dokter/Petugas Penulis Resep,
              </p>
              <div>
                <p className="font-bold border-b border-slate-400 pb-1 text-slate-900">
                  {drpExaminerCreds.name}
                </p>
                {!drpIsExtRx && (
                  <p className="text-[10px] text-slate-600 font-mono mt-0.5">
                    {drpExaminerCreds.regLabel}: {drpExaminerCreds.regNumber}
                  </p>
                )}
                {!drpIsExtRx && drpExaminerCreds.orgLabel && (
                  <p className="text-[10px] text-slate-500 font-mono">{drpExaminerCreds.orgLabel}</p>
                )}
              </div>
            </div>

            <div className="text-center space-y-12">
              <p className="font-bold text-slate-800">
                {pharmacyProfile.city}, {new Date().toLocaleDateString('id-ID')}<br />
                Apoteker Penelaah Resep (APJ),
              </p>
              <div>
                <p className="font-black underline text-slate-900 text-sm">{apjProfile.name}</p>
                <p className="text-[10px] text-slate-700 font-mono">SIPA: {apjProfile.sipa}</p>
                <p className="text-[10px] text-slate-500 font-mono">STRA: {apjProfile.stra}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==========================================
  // MODE 10: LAPORAN MEDIS & MORBIDITAS ICD-10 (DOKUMEN RESMI DPJ)
  // ==========================================
  if (mode === 'laporan-morbiditas') {
    const reportType = (searchParams.get('reportType') || 'KUNJUNGAN') as
      | 'KUNJUNGAN'
      | 'KASUS'
      | 'KUNJUNGAN_LAB';
    const startDate = searchParams.get('startDate') || '2026-10-01';
    const endDate = searchParams.get('endDate') || new Date().toISOString().split('T')[0];

    let activePrintPayload: any = null;
    try {
      activePrintPayload = readActivePrintPayload<any>('laporan-morbiditas', searchParams);
    } catch {}

    let rmeRecords: RMERecord[] = INITIAL_RME_RECORDS;
    let labRecordsList: any[] = [];
    try {
      const savedRme = demoGetItem('latisha_rme_records');
      if (savedRme) rmeRecords = JSON.parse(savedRme);
      const savedLab = demoGetItem('latisha_lab_records');
      if (savedLab) labRecordsList = JSON.parse(savedLab);
    } catch (e) {}

    const deletedRmeIdsMorbid = getDeletedIdsSet('rme_records');
    const deletedLabIdsMorbid = getDeletedIdsSet('lab_records');

    const payloadMatches =
      activePrintPayload &&
      activePrintPayload.reportType === reportType &&
      activePrintPayload.startDate === startDate &&
      activePrintPayload.endDate === endDate;

    const filteredRecords: RMERecord[] =
      payloadMatches && reportType === 'KUNJUNGAN' && Array.isArray(activePrintPayload.kunjungan)
        ? activePrintPayload.kunjungan
        : payloadMatches && reportType === 'KASUS' && Array.isArray(activePrintPayload.kasus)
        ? activePrintPayload.kasus
        : rmeRecords.filter((ex) => {
            if (!ex?.id || deletedRmeIdsMorbid.has(String(ex.id).trim())) return false;
            const matchDate = (!startDate || ex.date >= startDate) && (!endDate || ex.date <= endDate);
            return matchDate;
          });

    const filteredLabRecords: any[] =
      payloadMatches && reportType === 'KUNJUNGAN_LAB' && Array.isArray(activePrintPayload.kunjunganLab)
        ? activePrintPayload.kunjunganLab
        : labRecordsList.filter((rec) => {
            if (!rec?.id || deletedLabIdsMorbid.has(String(rec.id).trim())) return false;
            const d = String(rec.date || '').split('T')[0];
            return (!startDate || d >= startDate) && (!endDate || d <= endDate);
          });

    const totalLabParamsPrint = filteredLabRecords.reduce(
      (sum, rec) => sum + (Array.isArray(rec.items) ? rec.items.length : 0),
      0
    );
    const totalLabCostPrint = filteredLabRecords.reduce(
      (sum, rec) => sum + (Number(rec.cost) || 0),
      0
    );
    const morbidFilePrefix =
      reportType === 'KUNJUNGAN_LAB'
        ? 'Laporan Kunjungan Lab'
        : reportType === 'KASUS'
        ? 'Laporan Morbiditas Kasus ICD-10'
        : 'Laporan Kunjungan Medis';
    applyPrintTitle(`${morbidFilePrefix} - ${startDate} sd ${endDate}`);

    return (
      <div className="bg-white min-h-screen text-slate-800 p-6 max-w-4xl mx-auto font-sans text-xs">
        {printStyles}
        {renderFloatingTopBar(
          reportType === 'KUNJUNGAN_LAB'
            ? 'Laporan Medis — Kunjungan Lab & Diagnostik'
            : 'Laporan Medis & Morbiditas ICD-10'
        )}

        <div id="printable-section" className="space-y-6 border border-slate-300 p-8 rounded-2xl bg-white shadow-xs">
          {/* Kop Surat Terintegrasi Profil Apotek, APJ, dan DPJ */}
          <div className="border-b-2 border-slate-900 pb-4">
            <div className="flex items-center justify-between gap-4">
              {pharmacyProfile.logoUrl ? (
                <div className="w-16 h-16 shrink-0 flex items-center justify-center">
                  <img
                    src={pharmacyProfile.logoUrl}
                    alt="Logo Faskes"
                    className="w-16 h-16 object-contain"
                  />
                </div>
              ) : (
                <div className="w-16 shrink-0" />
              )}
              <div className="flex-1 text-center">
                <h2 className="font-black text-base text-slate-900 uppercase tracking-wider">
                  {pharmacyProfile.name}
                </h2>
                <p className="text-[11px] text-slate-700 font-medium mt-0.5">
                  {pharmacyFullAddress} · Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
                </p>
                <p className="text-[10px] text-slate-600 font-mono mt-0.5 flex flex-wrap justify-center gap-x-2">
                  {pharmacyProfile.sia && <span>SIA: <strong>{pharmacyProfile.sia}</strong></span>}
                  {pharmacyProfile.nib && <span>· NIB: <strong>{pharmacyProfile.nib}</strong></span>}
                  {pharmacyProfile.npwp && <span>· NPWP: <strong>{pharmacyProfile.npwp}</strong></span>}
                </p>
              </div>
              <div className="w-16 shrink-0" />
            </div>
            <div className="text-center">
              <div className="mt-3 inline-block px-4 py-1 bg-sky-100 text-sky-900 rounded-full font-black text-xs uppercase border border-sky-200">
                {reportType === 'KUNJUNGAN' && 'LAPORAN MEDIS — REKAPITULASI KUNJUNGAN PASIEN'}
                {reportType === 'KASUS' && 'LAPORAN MEDIS — DISTRIBUSI KASUS & DIAGNOSA (ICD-10)'}
                {reportType === 'KUNJUNGAN_LAB' && 'LAPORAN MEDIS — REKAPITULASI KUNJUNGAN LAB & DIAGNOSTIK'}
              </div>
              <p className="text-[10px] text-slate-500 font-bold mt-1">
                Periode Evaluasi: {startDate} s.d. {endDate}
              </p>
            </div>
          </div>

          {/* Profil DPJ pada Laporan Medis */}
          <div className="p-3 bg-emerald-50/70 rounded-xl border border-emerald-200 flex justify-between items-center text-xs">
            <div>
              <span className="text-[10px] font-black uppercase text-emerald-800 block">
                Dokter Penanggung Jawab (DPJ) Layanan Medis
              </span>
              <strong className="text-slate-900">{dpjProfile.name}</strong> ({dpjProfile.specialization})
              <span className="block font-mono text-[10px] text-slate-600">
                SIP: {dpjProfile.sip} · {dpjProfile.idi} · Telp: {dpjProfile.phone}
              </span>
            </div>
          </div>

          {reportType === 'KUNJUNGAN_LAB' ? (
            <>
              <table className="w-full text-left text-xs border border-collapse">
                <thead className="bg-slate-100 font-bold text-[10px] uppercase text-slate-700">
                  <tr>
                    <th className="p-2 border text-center w-8">No</th>
                    <th className="p-2 border w-24">Tanggal</th>
                    <th className="p-2 border w-24">No. RM</th>
                    <th className="p-2 border">Nama Pasien</th>
                    <th className="p-2 border">Parameter &amp; Hasil Pemeriksaan</th>
                    <th className="p-2 border">Kesimpulan</th>
                    <th className="p-2 border w-28">Pemeriksa</th>
                    <th className="p-2 border text-right w-24">Biaya</th>
                  </tr>
                </thead>
                <tbody className="divide-y text-slate-700 font-medium">
                  {filteredLabRecords.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-6 text-center text-slate-400 italic">
                        Tidak ada data kunjungan laboratorium pada periode ini.
                      </td>
                    </tr>
                  ) : (
                    filteredLabRecords.map((rec: any, idx: number) => (
                      <tr key={rec.id} className="border-b">
                        <td className="p-2 border text-center font-mono">{idx + 1}</td>
                        <td className="p-2 border font-mono">
                          <div>{rec.date}</div>
                          {rec.time && <div className="text-[10px] text-slate-500">{rec.time}</div>}
                        </td>
                        <td className="p-2 border font-mono font-bold text-purple-700">{rec.rmId || '-'}</td>
                        <td className="p-2 border font-bold text-slate-900">
                          <div>{rec.patientName}</div>
                          {rec.age !== undefined && (
                            <div className="text-[10px] font-normal text-slate-500">
                              {rec.age} thn{rec.gender ? ` · ${rec.gender}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="p-2 border text-[11px]">
                          {Array.isArray(rec.items) && rec.items.length > 0
                            ? rec.items
                                .map(
                                  (it: any) =>
                                    `${it.parameter}: ${it.result}${it.unit ? ` ${it.unit}` : ''} (${it.status || 'Normal'})`
                                )
                                .join('; ')
                            : '-'}
                        </td>
                        <td className="p-2 border text-[11px]">
                          {rec.conclusion || rec.clinicalDiagnosis || '-'}
                        </td>
                        <td className="p-2 border text-[11px]">{rec.analystName || rec.doctorName || '-'}</td>
                        <td className="p-2 border text-right font-mono font-bold">
                          Rp {(Number(rec.cost) || 0).toLocaleString('id-ID')}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              <div className="flex flex-wrap justify-between items-center text-xs font-bold text-slate-700 pt-2">
                <span>
                  Total Kunjungan Lab: <strong className="text-purple-700">{filteredLabRecords.length} Pasien</strong> · Total Parameter: <strong className="text-slate-900">{totalLabParamsPrint} Tes</strong>
                </span>
                <span>
                  Total Biaya Lab: <strong className="font-mono text-emerald-700">Rp {totalLabCostPrint.toLocaleString('id-ID')}</strong>
                </span>
              </div>
            </>
          ) : (
            <table className="w-full text-left text-xs border border-collapse">
              <thead className="bg-slate-100 font-bold text-[10px] uppercase text-slate-700">
                <tr>
                  <th className="p-2 border text-center w-10">No</th>
                  <th className="p-2 border w-24">Tanggal</th>
                  <th className="p-2 border w-24">No. RM</th>
                  <th className="p-2 border">Nama Pasien</th>
                  <th className="p-2 border text-center w-20">Usia</th>
                  <th className="p-2 border">Diagnosa ICD-10</th>
                  <th className="p-2 border">Terapi / Obat</th>
                  <th className="p-2 border w-36">Dokter/Petugas Pemeriksa</th>
                </tr>
              </thead>
              <tbody className="divide-y text-slate-700 font-medium">
                {filteredRecords.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-6 text-center text-slate-400 italic">
                      Tidak ada data rekam medis pada periode ini.
                    </td>
                  </tr>
                ) : (
                  filteredRecords.map((item, idx) => (
                    <tr key={item.id} className="border-b">
                      <td className="p-2 border text-center font-mono">{idx + 1}</td>
                      <td className="p-2 border font-mono">{item.date}</td>
                      <td className="p-2 border font-mono font-bold text-sky-700">{item.rmId}</td>
                      <td className="p-2 border font-bold text-slate-900">{item.patientName}</td>
                      <td className="p-2 border text-center">{item.age} thn</td>
                      <td className="p-2 border font-semibold">{item.soapA}</td>
                      <td className="p-2 border text-[11px]">
                        {item.prescription?.map((p) => `${p.name} (${p.qty} ${p.unit})`).join(', ') || '-'}
                      </td>
                      <td className="p-2 border">{item.doctorName || dpjProfile.name}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          <div className="flex justify-end pt-8 text-xs">
            <div className="w-1/2 text-center space-y-12">
              <p className="font-semibold text-slate-700">
                {pharmacyProfile.city}, {new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}<br />
                Dokter Penanggung Jawab Klinis (DPJ),
              </p>
              <div>
                <p className="font-extrabold underline text-slate-900">{dpjProfile.name}</p>
                <p className="text-[10px] text-slate-600 font-mono">SIP: {dpjProfile.sip}</p>
                <p className="text-[10px] text-slate-500 font-mono">{dpjProfile.idi}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 11. HASIL PEMERIKSAAN LABORATORIUM SEDERHANA (POCT)
  if (mode === 'hasil-lab') {
    const labId = (searchParams.get('labId') || '').trim();
    let labRecord: any = null;
    try {
      const parsedActive = readActivePrintPayload<any>('hasil-lab', searchParams);
      if (parsedActive && (!labId || String(parsedActive.id || '').trim() === labId)) {
        labRecord = parsedActive;
      }
      if (!labRecord && labId) {
        const savedList = demoGetItem('latisha_lab_records');
        if (savedList) {
          const list = JSON.parse(savedList);
          const freshLab = Array.isArray(list)
            ? list.find((r: any) => String(r.id || '').trim() === labId)
            : null;
          if (freshLab) {
            labRecord = freshLab;
          }
        }
      }
    } catch {}

    if (!labRecord) {
      return (
        <div className="bg-slate-100 min-h-screen text-slate-900 p-8 font-sans flex flex-col items-center justify-center">
          <div className="bg-white p-6 rounded-2xl shadow-md border border-slate-200 text-center max-w-sm">
            <h2 className="text-sm font-bold text-slate-800 mb-2">Data Hasil Lab Tidak Ditemukan</h2>
            <p className="text-xs text-slate-500 mb-4">
              Dokumen hasil pemeriksaan lab tidak ditemukan. Silakan tutup dan klik tombol cetak kembali.
            </p>
            <button onClick={() => window.close()} className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold">
              Tutup Halaman
            </button>
          </div>
        </div>
      );
    }

    let savedStaffForLab: Staff[] = INITIAL_STAFF;
    let savedDoctorsForLab: any[] = [];
    try {
      const sRaw = demoGetItem('latisha_staff');
      if (sRaw) savedStaffForLab = JSON.parse(sRaw);
    } catch {}
    try {
      const dRaw = demoGetItem('latisha_doctors');
      if (dRaw) savedDoctorsForLab = JSON.parse(dRaw);
    } catch {}

    const labExaminerCreds = resolveExaminerCredentials(labRecord.doctorName, {
      staffList: savedStaffForLab,
      doctors: savedDoctorsForLab,
      dpjProfile
    });
    applyPrintTitle(
      `Hasil Lab - ${labRecord?.patientName || 'Pasien'} - ${labRecord?.id || ''}`
    );

    return (
      <div className="p-8 bg-white min-h-screen text-slate-900 font-sans max-w-3xl mx-auto">
        {printStyles}
        {renderFloatingTopBar('Lembar Hasil Pemeriksaan Laboratorium Resmi')}

        <div id="printable-section" className="p-8 bg-white border border-slate-300 rounded-2xl space-y-5 text-xs text-slate-900 shadow-xs">
          {/* Kop Klinik Terintegrasi Profil Apotek, APJ, dan DPJ */}
          <div className="border-b-2 border-slate-900 pb-3">
            <div className="flex items-center justify-between gap-4">
              {pharmacyProfile.logoUrl ? (
                <div className="w-16 h-16 shrink-0 flex items-center justify-center">
                  <img
                    src={pharmacyProfile.logoUrl}
                    alt="Logo Faskes"
                    className="w-16 h-16 object-contain"
                  />
                </div>
              ) : (
                <div className="w-16 shrink-0" />
              )}
              <div className="flex-1 text-center space-y-0.5">
                <h2 className="text-base font-black tracking-wide uppercase text-slate-900">
                  {pharmacyProfile.name}
                </h2>
                <p className="text-[11px] text-slate-700 font-medium">
                  {pharmacyFullAddress} · Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
                </p>
                <p className="text-[10px] text-slate-600 font-mono">
                  {formatPharmacyLegalInfo(pharmacyProfile)}
                </p>
              </div>
              <div className="w-16 shrink-0" />
            </div>
          </div>

          <div className="text-center space-y-0.5 pt-1">
            <h3 className="text-xs font-black uppercase tracking-wider text-purple-900 underline">
              SURAT HASIL PEMERIKSAAN LABORATORIUM SEDERHANA (POCT)
            </h3>
            <span className="text-[10px] font-mono text-slate-500">
              No. Registrasi Lab: {labRecord?.id || '-'}
            </span>
          </div>

          {labRecord ? (
            <>
              <div className="grid grid-cols-2 gap-4 p-3 bg-slate-50 rounded-xl border border-slate-200 text-[11px]">
                <div className="space-y-1">
                  <div className="flex">
                    <span className="w-24 text-slate-500">Nama Pasien</span>
                    <strong className="text-slate-900">: {labRecord.patientName}</strong>
                  </div>
                  <div className="flex">
                    <span className="w-24 text-slate-500">No. RM</span>
                    <span className="font-mono font-bold">: {labRecord.rmId}</span>
                  </div>
                  <div className="flex">
                    <span className="w-24 text-slate-500">Usia / Gender</span>
                    <span>: {labRecord.age} th / {labRecord.gender}</span>
                  </div>
                  {labRecord.bloodPressure && (
                    <div className="flex">
                      <span className="w-24 text-slate-500">Tekanan Darah</span>
                      <span className="font-mono font-bold">: {labRecord.bloodPressure} mmHg</span>
                    </div>
                  )}
                </div>

                <div className="space-y-1">
                  <div className="flex">
                    <span className="w-28 text-slate-500">Tanggal Periksa</span>
                    <span className="font-mono">: {labRecord.date} ({labRecord.time} WIB)</span>
                  </div>
                  <div className="flex">
                    <span className="w-28 text-slate-500">Dokter/Petugas Pengirim</span>
                    <span>: {labExaminerCreds?.name || dpjProfile.name}</span>
                  </div>
                  <div className="flex">
                    <span className="w-28 text-slate-500">Petugas Analis</span>
                    <span>: {labRecord.analystName}</span>
                  </div>
                </div>
              </div>

              <div className="border border-slate-300 rounded-lg overflow-hidden">
                <table className="w-full text-left text-[11px] border-collapse">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-300 text-slate-700 font-bold uppercase text-[10px]">
                      <th className="p-2 border-r w-8 text-center">No</th>
                      <th className="p-2 border-r">Pemeriksaan</th>
                      <th className="p-2 border-r w-24 text-center">Hasil</th>
                      <th className="p-2 border-r w-20 text-center">Satuan</th>
                      <th className="p-2 border-r w-28 text-center">Nilai Rujukan</th>
                      <th className="p-2 text-center w-24">Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {(labRecord.items || []).map((it: any, idx: number) => {
                      const isHigh = it.status === 'Tinggi' || it.status === 'Kritis';
                      const isLow = it.status === 'Rendah';
                      return (
                        <tr key={idx}>
                          <td className="p-2 border-r text-center font-mono">{idx + 1}</td>
                          <td className="p-2 border-r font-bold text-slate-800">{it.parameter}</td>
                          <td className="p-2 border-r text-center font-mono font-extrabold text-slate-900">
                            {it.result}
                          </td>
                          <td className="p-2 border-r text-center font-mono text-slate-600">{it.unit}</td>
                          <td className="p-2 border-r text-center font-mono text-slate-600">
                            {it.referenceRange || '-'}
                          </td>
                          <td className="p-2 text-center font-bold">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] ${
                                isHigh
                                  ? 'text-rose-700 bg-rose-100'
                                  : isLow
                                  ? 'text-sky-700 bg-sky-100'
                                  : 'text-emerald-700 bg-emerald-100'
                              }`}
                            >
                              {it.status}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                <span className="font-extrabold text-slate-800 text-[10px] uppercase block">
                  Kesimpulan / Catatan Laboratorium:
                </span>
                <p className="text-slate-700 text-xs italic leading-relaxed">
                  "{labRecord.conclusion || 'Hasil pemeriksaan dalam batas normal.'}"
                </p>
              </div>

              <div className="grid grid-cols-2 pt-6 text-center text-xs">
                <div>
                  <span className="text-slate-500 block mb-12">Petugas Pemeriksa / Analis,</span>
                  <strong className="text-slate-900 underline block">{labRecord.analystName}</strong>
                  <span className="text-[10px] text-slate-400">Petugas Laboratorium</span>
                </div>

                <div>
                  <span className="text-slate-500 block mb-12">
                    {pharmacyProfile.city}, {labRecord.date}<br />
                    Dokter/Petugas Pemeriksa / Penanggung Jawab,
                  </span>
                  <strong className="text-slate-900 underline block">
                    {labExaminerCreds?.name || dpjProfile.name}
                  </strong>
                  <span className="text-[10px] text-slate-600 font-mono block">
                    {labExaminerCreds?.regLabel || 'SIP'}: {labExaminerCreds?.regNumber || dpjProfile.sip}
                  </span>
                  {labExaminerCreds?.orgLabel && (
                    <span className="text-[10px] text-slate-400 font-mono block">
                      {labExaminerCreds.orgLabel}
                    </span>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="p-6 text-center text-slate-400 italic">
              Data hasil laboratorium tidak ditemukan.
            </div>
          )}
        </div>
      </div>
    );
  }

  // ==========================================
  // MODE 11: LEMBAR SALINAN RESEP & HASIL SKRINING RESEP APOTEKER
  // ==========================================
  if (mode === 'skrining-resep') {
    let skriningPayload: any = null;
    try {
      skriningPayload = readActivePrintPayload<any>('skrining-resep', searchParams);
    } catch (e) {
      console.warn('Error reading active print skrining resep:', e);
    }

    const reqRxId = (searchParams.get('rxId') || '').trim();
    const rawPayloadRx = skriningPayload?.rx || (skriningPayload?.id ? skriningPayload : null);
    let rx: any =
      rawPayloadRx && (!reqRxId || rawPayloadRx.id === reqRxId) ? rawPayloadRx : {};
    let rme = skriningPayload?.rme || null;
    try {
      const targetRxId = reqRxId || rx?.id;
      if (!rx?.id && targetRxId) {
        const savedRx = demoGetItem('latisha_prescriptions');
        if (savedRx) {
          const rxList = JSON.parse(savedRx);
          const freshRx = Array.isArray(rxList) ? rxList.find((r: any) => r.id === targetRxId) : null;
          if (freshRx) rx = freshRx;
        }
      }
      const targetRmeId = rme?.id || rx?.rmeRecordId;
      if (!rme && targetRmeId) {
        const savedRme = demoGetItem('latisha_rme_records');
        if (savedRme) {
          const rmeList = JSON.parse(savedRme);
          const freshRme = Array.isArray(rmeList) ? rmeList.find((r: any) => r.id === targetRmeId) : null;
          if (freshRme) rme = freshRme;
        }
      }
    } catch {}
    const patient = skriningPayload?.patient;
    const extMeta = rx?.screeningChecks?.externalMeta;
    const isExtRx = Boolean(rx?.isExternalRx || extMeta?.isExternalRx || String(rx?.id || '').startsWith('RXL-'));
    const skriningDoctorName = isExtRx ? (rx?.doctorName || '-') : (rx?.doctorName || rme?.doctorName || '-');
    const skriningExaminerCreds =
      !isExtRx && skriningDoctorName !== '-'
        ? resolveExaminerCredentials(skriningDoctorName, { dpjProfile })
        : null;
    const resolvedOriginFacility = rx?.originFacility || extMeta?.originFacility || '';
    const resolvedPatientAge =
      rx?.patientAge !== undefined && rx?.patientAge !== ''
        ? rx.patientAge
        : extMeta?.patientAge !== undefined && extMeta?.patientAge !== ''
        ? extMeta.patientAge
        : patient?.age || '-';
    const resolvedPatientAddress =
      rx?.patientAddress || extMeta?.patientAddress || patient?.address || '-';
    const checks = rx?.screeningChecks || {
      admin: { namaDokter: true, sip: true, tglResep: true, paraf: true },
      farmasetik: { bentukSediaan: true, dosis: true, stabilitas: true, kompatibilitas: true },
      klinis: { tepatDosis: true, tepatWaktu: true, kontraIndikasi: true, interaksi: true, duplikasi: true }
    };
    applyPrintTitle(
      `${isExtRx ? 'Salinan Resep Luar & Skrining' : 'Salinan Resep & Skrining'} - ${rx?.patientName || patient?.name || 'Pasien'} - ${rx?.id || ''}`
    );

    return (
      <div className="min-h-screen bg-slate-100 p-4 sm:p-8 flex flex-col items-center">
        {printStyles}
        <div className="w-full max-w-3xl">
          {renderFloatingTopBar(
            isExtRx
              ? 'Salinan Resep Luar (Apograph) & Hasil Skrining Apoteker'
              : 'Salinan Resep & Lembar Hasil Skrining Resep Apoteker'
          )}
        </div>

        <div
          id="printable-section"
          className="bg-white w-full max-w-3xl p-8 rounded-3xl shadow-xl border border-slate-300 text-slate-800 space-y-5"
        >
          {/* Kop Apotek Resmi */}
          <div className="border-b-2 border-slate-900 pb-4 flex justify-between items-center gap-4">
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
                <h1 className="text-xl font-black tracking-tight text-slate-900 uppercase">
                  {pharmacyProfile.name}
                </h1>
                <p className="text-xs text-slate-600">
                  {pharmacyFullAddress} · Telp: {pharmacyProfile.phone} · Email: {pharmacyProfile.email}
                </p>
                <p className="text-xs text-slate-600 font-mono font-medium">
                  {formatPharmacyLegalInfo(pharmacyProfile)}
                </p>
                <p className="text-[11px] text-slate-700 font-semibold mt-0.5">
                  Apoteker Penanggung Jawab (APJ): {apjProfile.name} (SIPA: {apjProfile.sipa})
                </p>
              </div>
            </div>
            <div className="text-right shrink-0">
              <span
                className={`px-3 py-1 border text-xs font-black rounded-lg inline-block uppercase ${
                  isExtRx
                    ? 'bg-indigo-50 border-indigo-200 text-indigo-900'
                    : 'bg-sky-50 border-sky-200 text-sky-900'
                }`}
              >
                {isExtRx ? 'Resep Dokter Luar (Rx Luar)' : 'Salinan & Skrining E-Resep'}
              </span>
              <p className="text-[11px] text-slate-500 font-mono mt-1">
                No. Resep: <strong>{rx?.id || searchParams.get('rxId') || '-'}</strong>
              </p>
            </div>
          </div>

          {/* Judul Dokumen */}
          <div className="text-center">
            <h2 className="text-base font-black uppercase tracking-widest text-slate-900 underline">
              SALINAN RESEP (APOGRAPH) &amp; HASIL SKRINING APOTEKER
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Berdasarkan Permenkes RI No. 73 Tahun 2016 tentang Standar Pelayanan Kefarmasian di Apotek
            </p>
          </div>

          {/* Informasi Dokter & Pasien */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-300 text-xs">
            <div className="space-y-1.5">
              <div className="flex">
                <span className="w-32 text-slate-500 font-semibold">No. Resep</span>
                <span className="font-mono font-black text-slate-900">: {rx?.id || '-'}</span>
              </div>
              <div className="flex">
                <span className="w-32 text-slate-500 font-semibold">Tanggal Resep</span>
                <span className="font-mono text-slate-800">: {rx?.timestamp || '-'}</span>
              </div>
              <div className="flex">
                <span className="w-32 text-slate-500 font-semibold">Dokter/Petugas Peresep</span>
                <span className="font-bold text-slate-900">
                  : {skriningDoctorName}
                  {skriningExaminerCreds && skriningExaminerCreds.regNumber !== '-' ? (
                    <span className="font-mono font-normal text-[10px] text-slate-600">
                      {' '}({skriningExaminerCreds.regLabel}: {skriningExaminerCreds.regNumber})
                    </span>
                  ) : null}
                </span>
              </div>
              {resolvedOriginFacility && (
                <div className="flex">
                  <span className="w-32 text-slate-500 font-semibold">Instansi / RS Asal</span>
                  <span className="font-semibold text-slate-800">: {resolvedOriginFacility}</span>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex">
                <span className="w-28 text-slate-500 font-semibold">Nama Pasien</span>
                <span className="font-black text-slate-900">: {rx?.patientName || '-'}</span>
              </div>
              <div className="flex">
                <span className="w-28 text-slate-500 font-semibold">Umur / No. RM</span>
                <span className="font-semibold text-slate-800">
                  : {resolvedPatientAge} Tahun {rx?.rmId ? `(RM: ${rx.rmId})` : ''}
                </span>
              </div>
              <div className="flex">
                <span className="w-28 text-slate-500 font-semibold">Alamat Pasien</span>
                <span className="text-slate-800">: {resolvedPatientAddress}</span>
              </div>
              <div className="flex">
                <span className="w-28 text-slate-500 font-semibold">Status Skrining</span>
                <span className="font-bold text-emerald-800">: {rx?.status || 'Lolos Skrining'}</span>
              </div>
            </div>
          </div>

          {/* Daftar Obat (R/) */}
          <div className="border-2 border-slate-800 rounded-2xl p-4 space-y-3 bg-white">
            <div className="flex justify-between items-center border-b border-slate-200 pb-2">
              <span className="font-serif italic font-black text-lg text-slate-900">R /</span>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Daftar Obat &amp; Signatura ({Array.isArray(rx?.items) ? rx.items.length : 0} Item)
              </span>
            </div>

            <div className="divide-y divide-dashed divide-slate-300">
              {(rx?.items || []).map((it: any, idx: number) => {
                const signa = formatCopyResepSigna(it);
                const romanQty = toRomanNumeral(it.qty);
                const isRacik = isRacikanPrescriptionItem(it);
                const bulletLines = isRacik ? getRacikanIngredientBulletLines(it) : [];
                return (
                  <div key={idx} className="py-2.5 flex justify-between items-start gap-4 text-xs">
                    <div className="space-y-0.5 flex-1">
                      <div className="font-black text-slate-900 text-sm flex flex-wrap items-baseline justify-between gap-2">
                        <div>
                          R/{' '}
                          {isRacik && bulletLines.length > 0 ? (
                            <div className="inline-block align-top space-y-0.5">
                              {bulletLines.map((line, i) => (
                                <div key={i} className="leading-snug">
                                  • {line}
                                </div>
                              ))}
                            </div>
                          ) : (
                            it.name
                          )}
                        </div>
                        <span className="font-serif font-black text-slate-800">
                          No. {romanQty}{' '}
                          <span className="font-mono font-normal text-xs text-slate-600">
                            ({it.qty} {it.unit || 'Tab'})
                          </span>
                        </span>
                      </div>
                      <div className="pl-5 text-slate-700 font-semibold flex flex-wrap items-baseline gap-1.5">
                        <span className="font-serif italic font-black text-slate-900">∫</span>
                        <span className="font-mono font-bold text-indigo-950">{signa.latin}</span>
                        <span className="italic text-slate-700">
                          — ({signa.clearText}{it.notes ? ` · ${it.notes}` : ''})
                        </span>
                      </div>
                    </div>
                    <span className="font-mono text-[11px] font-bold px-2.5 py-0.5 rounded bg-slate-100 border border-slate-300 text-slate-800 shrink-0">
                      det / orig
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Ceklis Skrining Standar Apoteker */}
          <div className="grid grid-cols-3 gap-3 text-[11px]">
            <div className="p-3 rounded-xl border border-slate-300 bg-slate-50 space-y-1">
              <strong className="uppercase text-[10px] text-slate-700 block border-b border-slate-200 pb-1">
                1. Skrining Administratif
              </strong>
              <div>[{checks.admin?.namaDokter ? '✓' : '×'}] Nama &amp; Identitas Dokter</div>
              <div>[{checks.admin?.sip ? '✓' : '×'}] SIP / Asal Faskes</div>
              <div>[{checks.admin?.tglResep ? '✓' : '×'}] Tanggal Penulisan Resep</div>
              <div>[{checks.admin?.paraf ? '✓' : '×'}] Paraf / Validitas Resep</div>
            </div>
            <div className="p-3 rounded-xl border border-slate-300 bg-slate-50 space-y-1">
              <strong className="uppercase text-[10px] text-slate-700 block border-b border-slate-200 pb-1">
                2. Skrining Farmasetik
              </strong>
              <div>[{checks.farmasetik?.bentukSediaan ? '✓' : '×'}] Bentuk &amp; Kekuatan Sediaan</div>
              <div>[{checks.farmasetik?.dosis ? '✓' : '×'}] Dosis &amp; Jumlah Obat</div>
              <div>[{checks.farmasetik?.stabilitas ? '✓' : '×'}] Stabilitas &amp; Ketersediaan</div>
              <div>[{checks.farmasetik?.kompatibilitas ? '✓' : '×'}] Kompatibilitas</div>
            </div>
            <div className="p-3 rounded-xl border border-slate-300 bg-slate-50 space-y-1">
              <strong className="uppercase text-[10px] text-slate-700 block border-b border-slate-200 pb-1">
                3. Pertimbangan Klinis
              </strong>
              <div>[{checks.klinis?.tepatDosis ? '✓' : '×'}] Ketepatan Indikasi &amp; Dosis</div>
              <div>[{checks.klinis?.tepatWaktu ? '✓' : '×'}] Aturan &amp; Cara Penggunaan</div>
              <div>[{checks.klinis?.interaksi ? '✓' : '!'}] Bebas Interaksi Obat</div>
              <div>[{checks.klinis?.kontraIndikasi ? '✓' : '!'}] Bebas Kontraindikasi</div>
            </div>
          </div>

          {/* Catatan Skrining & Hasil Interaction Checker */}
          <div className="p-3.5 bg-slate-50 border border-slate-300 rounded-2xl space-y-1 text-xs">
            <span className="font-black text-slate-800 text-[10px] uppercase tracking-wider block">
              Catatan Skrining Klinis &amp; Hasil Interaction Checker (interaksi_obat):
            </span>
            <p className="text-slate-800 whitespace-pre-line leading-relaxed font-medium">
              {rx?.screeningNotes || 'Memenuhi standar administratif, farmasetik & klinis.'}
            </p>
          </div>

          {/* Tanda Tangan PCC & Apoteker */}
          <div className="grid grid-cols-2 pt-4 text-center text-xs">
            <div>
              <span className="text-slate-500 block mb-12">Penerima Obat / Pasien,</span>
              <strong className="text-slate-900 underline block">{rx?.patientName || '....................'}</strong>
              <span className="text-[10px] text-slate-400">Tanda Tangan &amp; Nama Terang</span>
            </div>

            <div>
              <span className="text-slate-500 block mb-12">
                {pharmacyProfile.city}, {rx?.screenedAt || rx?.timestamp || new Date().toLocaleDateString('id-ID')}
                <br />
                Pro Copy Conform (PCC) — Apoteker Pemeriksa,
              </span>
              <strong className="text-slate-900 underline block">
                {rx?.screenedBy || apjProfile.name}
              </strong>
              <span className="text-[10px] text-slate-600 font-mono block">SIPA: {apjProfile.sipa}</span>
              <span className="text-[10px] text-slate-400 font-mono block">STRA: {apjProfile.stra}</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==========================================
  // MODE 12: ETIKET / LABEL INSTRUKSI PENGGUNAAN OBAT
  // ==========================================
  if (mode === 'etiket-obat') {
    const payload: MedicationLabelPrintPayload | null = loadMedicationLabelPrintPayload(searchParams);
    const rawLayoutParam = searchParams.get('layout');
    const activeLayout = normalizeMedicationLabelLayout(
      etiketLayoutOverride || rawLayoutParam || payload?.layout || 'thermal-80'
    );
    const is58mm = activeLayout === 'thermal-58';
    const is80mm = activeLayout === 'thermal-80';
    const isThermal = is58mm || is80mm;

    const selectedItems = (payload?.labels || []).filter((l) => l.selected !== false);
    const expandedLabels = selectedItems.flatMap((item) => {
      const count = Math.max(1, Math.min(20, Number(item.copies) || 1));
      return Array.from({ length: count }, (_, copyIdx) => ({
        ...item,
        copyIndex: copyIdx + 1,
        totalCopies: count
      }));
    });

    const rxIdDisplay = payload?.rxId || searchParams.get('rxId') || '-';
    const patientNameDisplay = payload?.patientName || '-';
    const dateDisplay = payload?.date || new Date().toLocaleDateString('id-ID');

    const pageSizeCss = is58mm
      ? '@page { size: 58mm auto; margin: 1.5mm 2mm; }'
      : is80mm
      ? '@page { size: 80mm auto; margin: 2mm 3mm; }'
      : '@page { size: A4 portrait; margin: 10mm; }';
    applyPrintTitle(`Etiket Obat - ${patientNameDisplay} - ${rxIdDisplay}`);

    return (
      <div className="min-h-screen bg-slate-100 p-4 sm:p-8 flex flex-col items-center">
        {printStyles}
        <style>{`
          ${pageSizeCss}
          @media print {
            #printable-section.etiket-printable-58 {
              width: 48mm !important;
              max-width: 48mm !important;
              margin: 0 auto !important;
              padding: 0 !important;
            }
            #printable-section.etiket-printable-80 {
              width: 72mm !important;
              max-width: 72mm !important;
              margin: 0 auto !important;
              padding: 0 !important;
            }
            #printable-section .etiket-preserve {
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            #printable-section .etiket-thermal-stack {
              display: flex !important;
              flex-direction: column !important;
              align-items: center !important;
              gap: 2.5mm !important;
            }
            #printable-section .etiket-sheet-grid {
              display: grid !important;
              grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
              gap: 3.5mm !important;
            }
            #printable-section .etiket-card {
              break-inside: avoid !important;
              page-break-inside: avoid !important;
            }
            #printable-section .etiket-card-ext {
              background-color: #f0f9ff !important;
              border-color: #0369a1 !important;
            }
            #printable-section .etiket-card-int {
              background-color: #ffffff !important;
              border-color: #0f172a !important;
            }
            #printable-section .etiket-ext-tint {
              background-color: #e0f2fe !important;
            }
            #printable-section .etiket-int-tint {
              background-color: #f1f5f9 !important;
            }
            #printable-section .etiket-blue-header {
              background-color: #0369a1 !important;
              color: #ffffff !important;
              border-color: #075985 !important;
            }
            #printable-section .etiket-blue-header * {
              color: #ffffff !important;
            }
            #printable-section .etiket-dark-header {
              background-color: #0f172a !important;
              color: #ffffff !important;
              border-color: #0f172a !important;
            }
            #printable-section .etiket-dark-header * {
              color: #ffffff !important;
            }
            #printable-section .etiket-card .etiket-badge-light {
              background-color: #ffffff !important;
              color: #0f172a !important;
            }
            #printable-section .etiket-card-ext .etiket-badge-light {
              color: #0c4a6e !important;
            }
            #printable-section .etiket-warning {
              color: #be123c !important;
            }
            #printable-section .etiket-cut-line {
              border-bottom: 1px dashed #64748b !important;
              padding-bottom: 2mm !important;
            }
          }
        `}</style>

        <div className="w-full max-w-4xl space-y-3">
          {renderFloatingTopBar(
            `Etiket / Label Instruksi Obat (${expandedLabels.length} Label)`
          )}

          {/* Toolbar Pilihan Ukuran / Layout Cetak (Non-Print) */}
          <div className="no-print bg-white p-3 rounded-2xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="text-xs text-slate-700">
              <span className="font-bold">Resep #{rxIdDisplay}</span> · Pasien:{' '}
              <strong className="text-slate-900">{patientNameDisplay}</strong> ·{' '}
              <span className="font-mono text-emerald-700 font-bold">
                {expandedLabels.length} stiker siap cetak
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setEtiketLayoutOverride('thermal-80')}
                className={`px-3 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  is80mm
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Thermal 80 mm
              </button>
              <button
                type="button"
                onClick={() => setEtiketLayoutOverride('thermal-58')}
                className={`px-3 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  is58mm
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Thermal 58 mm
              </button>
              <button
                type="button"
                onClick={() => setEtiketLayoutOverride('sheet')}
                className={`px-3 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  activeLayout === 'sheet'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Lembar A4 (2 Kolom)
              </button>
            </div>
          </div>
        </div>

        <div
          id="printable-section"
          className={`w-full bg-white rounded-2xl shadow-lg border border-slate-300 ${
            is58mm
              ? 'etiket-printable-58 max-w-[58mm] p-2'
              : is80mm
              ? 'etiket-printable-80 max-w-[80mm] p-2.5'
              : 'max-w-[210mm] p-5'
          }`}
        >
          {expandedLabels.length === 0 ? (
            <div className="p-8 text-center text-slate-500 text-xs font-semibold">
              Belum ada item obat yang dipilih untuk dicetak etiketnya.
            </div>
          ) : (
            <div
              className={
                isThermal
                  ? 'etiket-thermal-stack flex flex-col items-center gap-3'
                  : 'etiket-sheet-grid grid grid-cols-1 sm:grid-cols-2 gap-3.5'
              }
            >
              {expandedLabels.map((item, idx) => {
                const isExternal = item.routeType === 'luar';
                const isRacikan = isRacikanPrescriptionItem(item);
                const hasMoreAfter = isThermal && idx < expandedLabels.length - 1;
                return (
                  <div
                    key={`${item.id}-${idx}`}
                    className={`w-full flex flex-col items-center ${
                      hasMoreAfter ? 'etiket-cut-line border-b border-dashed border-slate-300 pb-3' : ''
                    }`}
                  >
                    <div
                      className={`etiket-card etiket-preserve rounded-xl overflow-hidden border-2 flex flex-col justify-between ${
                        is58mm
                          ? 'w-[48mm] max-w-full'
                          : is80mm
                          ? 'w-[72mm] max-w-full'
                          : 'w-full min-h-[48mm]'
                      } ${
                        isExternal
                          ? 'etiket-card-ext bg-sky-50 border-sky-700'
                          : 'etiket-card-int bg-white border-slate-900'
                      }`}
                    >
                      {/* Header Apotek & Status Obat Dalam/Luar */}
                      <div
                        className={`etiket-preserve border-b flex items-start justify-between gap-1.5 ${
                          is58mm ? 'px-2 py-1 flex-col' : 'px-2.5 py-1.5'
                        } ${
                          isExternal
                            ? 'etiket-blue-header bg-sky-700 text-white border-sky-800'
                            : 'etiket-dark-header bg-slate-900 text-white border-slate-900'
                        }`}
                      >
                        <div className="min-w-0 w-full">
                          <div className="flex items-center justify-between gap-1">
                            <div
                              className={`font-black uppercase tracking-wide leading-tight truncate ${
                                is58mm ? 'text-[8.5px]' : 'text-[10px]'
                              }`}
                            >
                              {pharmacyProfile.name}
                            </div>
                            {is58mm && (
                              <span
                                className={`etiket-badge-light px-1 py-0.5 rounded text-[7px] font-black uppercase shrink-0 border bg-white ${
                                  isExternal
                                    ? 'text-sky-900 border-sky-200'
                                    : 'text-slate-900 border-slate-300'
                                }`}
                              >
                                {isExternal ? 'LUAR' : 'DALAM'}
                              </span>
                            )}
                          </div>
                          <div
                            className={`leading-tight opacity-95 truncate ${
                              is58mm ? 'text-[7px]' : 'text-[8px]'
                            }`}
                          >
                            {pharmacyFullAddress}
                            {pharmacyProfile.phone ? ` · ${pharmacyProfile.phone}` : ''}
                          </div>
                          <div
                            className={`font-mono leading-tight opacity-90 truncate ${
                              is58mm ? 'text-[6.5px]' : 'text-[7.5px]'
                            }`}
                          >
                            APJ: {apjProfile.name}
                            {!is58mm && apjProfile.sipa ? ` (${apjProfile.sipa})` : ''}
                            {!is58mm && pharmacyProfile.sia ? ` · SIA: ${pharmacyProfile.sia}` : ''}
                          </div>
                        </div>
                        {!is58mm && (
                          <span
                            className={`etiket-badge-light px-1.5 py-0.5 rounded text-[8px] font-black uppercase shrink-0 border bg-white ${
                              isExternal
                                ? 'text-sky-900 border-sky-200'
                                : 'text-slate-900 border-slate-300'
                            }`}
                          >
                            {isExternal ? 'OBAT LUAR' : 'OBAT DALAM'}
                          </span>
                        )}
                      </div>

                      {/* Isi Etiket */}
                      <div
                        className={`flex-1 flex flex-col justify-between ${
                          is58mm ? 'px-2 py-1.5 space-y-1' : 'px-2.5 py-2 space-y-1.5'
                        }`}
                      >
                        <div className="space-y-0.5">
                          <div
                            className={`flex items-center justify-between font-mono text-slate-700 border-b border-dashed border-slate-300 pb-0.5 ${
                              is58mm ? 'text-[7.5px]' : 'text-[8.5px]'
                            }`}
                          >
                            <span className="truncate">
                              No: <strong className="text-slate-900">{rxIdDisplay}</strong>
                            </span>
                            <span className="shrink-0">
                              {is58mm ? dateDisplay : `Tgl: ${dateDisplay}`}
                            </span>
                          </div>

                          <div
                            className={`flex items-baseline justify-between gap-1 ${
                              is58mm ? 'text-[8.5px]' : 'text-[10px]'
                            }`}
                          >
                            <div className="truncate">
                              <span className="text-slate-600">Pro: </span>
                              <strong className="font-black text-slate-900 uppercase">
                                {patientNameDisplay}
                              </strong>
                              {payload?.patientAge ? (
                                <span className="text-slate-700 font-semibold">
                                  {' '}
                                  ({payload.patientAge} Th)
                                </span>
                              ) : null}
                            </div>
                            {payload?.rmId && !is58mm && (
                              <span className="font-mono text-[8.5px] text-slate-600 shrink-0">
                                RM: {payload.rmId}
                              </span>
                            )}
                          </div>
                          {!is58mm && payload?.doctorName && String(payload.doctorName).trim().toLowerCase() !== 'internal' && (
                            <div className="text-[8px] text-slate-600 truncate">
                              Pemeriksa: <strong className="text-slate-800">{payload.doctorName}</strong>
                            </div>
                          )}
                        </div>

                        <div
                          className={`bg-white border border-slate-300 rounded-lg space-y-1 ${
                            is58mm ? 'px-1.5 py-1' : 'px-2 py-1.5'
                          }`}
                        >
                          {isRacikan ? (
                            <div className="flex items-baseline justify-between gap-1.5">
                              <span
                                className={`font-bold text-slate-600 ${
                                  is58mm ? 'text-[8px]' : 'text-[9.5px]'
                                }`}
                              >
                                Jumlah:
                              </span>
                              <span
                                className={`font-mono font-bold text-slate-800 shrink-0 ${
                                  is58mm ? 'text-[8px]' : 'text-[9.5px]'
                                }`}
                              >
                                {item.qty} {item.unit}
                              </span>
                            </div>
                          ) : (
                            <div className="flex items-baseline justify-between gap-1.5">
                              <strong
                                className={`font-black text-slate-900 leading-tight ${
                                  is58mm ? 'text-[9.5px]' : 'text-[11px]'
                                }`}
                              >
                                {item.name}
                              </strong>
                              <span
                                className={`font-mono font-bold text-slate-800 shrink-0 ${
                                  is58mm ? 'text-[8px]' : 'text-[9.5px]'
                                }`}
                              >
                                {item.qty} {item.unit}
                              </span>
                            </div>
                          )}

                          <div
                            className={`etiket-preserve rounded text-center border ${
                              is58mm ? 'px-1.5 py-0.5' : 'px-2 py-1'
                            } ${
                              isExternal
                                ? 'etiket-ext-tint bg-sky-100/80 border-sky-300 text-sky-950'
                                : 'etiket-int-tint bg-slate-100 border-slate-300 text-slate-950'
                            }`}
                          >
                            <div
                              className={`font-black tracking-wide leading-snug ${
                                is58mm ? 'text-[10px]' : 'text-[12px]'
                              }`}
                            >
                              {item.dosage || 'Sesuai petunjuk'}
                            </div>
                            {item.timingNote && (
                              <div
                                className={`font-bold uppercase leading-tight ${
                                  is58mm ? 'text-[8px]' : 'text-[9.5px]'
                                }`}
                              >
                                {item.timingNote}
                              </div>
                            )}
                          </div>

                          {item.extraWarning && (
                            <div
                              className={`etiket-warning font-extrabold text-rose-700 text-center uppercase tracking-tight ${
                                is58mm ? 'text-[7.5px]' : 'text-[8.5px]'
                              }`}
                            >
                              ⚠ {item.extraWarning}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Footer */}
                      <div
                        className={`etiket-preserve font-mono flex items-center justify-between border-t ${
                          is58mm ? 'px-2 py-0.5 text-[7px]' : 'px-2.5 py-1 text-[8px]'
                        } ${
                          isExternal
                            ? 'etiket-ext-tint bg-sky-100/70 border-sky-200 text-sky-900'
                            : 'bg-slate-50 border-slate-200 text-slate-600'
                        }`}
                      >
                        <span className="truncate">
                          {isRacikan ? (
                            item.budDate ? (
                              <strong className="font-bold">BUD: {formatDateDDMMYYYY(item.budDate)}</strong>
                            ) : is58mm ? (
                              'Simpan tempat sejuk'
                            ) : (
                              'Simpan di tempat sejuk & kering'
                            )
                          ) : (
                            <>
                              {item.expDate
                                ? `ED: ${item.expDate}`
                                : is58mm
                                ? 'Simpan tempat sejuk'
                                : 'Simpan di tempat sejuk & kering'}
                              {item.batchNo && !is58mm ? ` · B: ${item.batchNo}` : ''}
                            </>
                          )}
                        </span>
                        <span className="font-bold shrink-0">
                          {item.totalCopies > 1
                            ? `${item.copyIndex}/${item.totalCopies}`
                            : is58mm
                            ? 'Lekas Sembuh'
                            : 'Semoga Lekas Sembuh'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Fallback
  return (
    <div className="p-6 text-center">
      <h2 className="font-bold text-sm mb-4">Mempersiapkan Dokumen Cetak...</h2>
      <button
        onClick={safePrint}
        className="px-4 py-2 bg-sky-600 text-white rounded-xl font-bold cursor-pointer"
      >
        Cetak Sekarang
      </button>
    </div>
  );
};
