import type { jsPDF as JsPDFType } from 'jspdf';
import { APJProfile, Mitra, Patient, PharmacyProfile, Transaction } from '../types';
import {
  formatPharmacyAddress,
  getSavedAPJProfile,
  getSavedPharmacyProfile
} from './facilityProfileHelper';
import { getInvoicePaymentMethods } from './paymentMethodHelper';
import { normalizeWhatsappPhone } from './purchaseOrderWhatsapp';
import { summarizeTransactionForDocument } from './transactionPrintHelper';

export interface GeneratedSalesInvoicePdfResult {
  blob: Blob;
  file: File;
  fileName: string;
  resolvedCustomerName: string;
  resolvedDpp: number;
  officialBankAccountsText: string;
}

export interface SalesInvoicePdfPreviewData {
  trx: Transaction;
  blob: Blob;
  file: File;
  fileName: string;
  previewUrl: string;
  resolvedCustomerName: string;
  resolvedDpp: number;
  officialBankAccountsText: string;
  rawPhone: string;
  normalizedPhone: string | null;
  defaultMessage: string;
}

export interface SendSalesInvoiceWhatsappResult {
  mode: 'web-share' | 'wa-download' | 'cancelled';
  phone: string | null;
  displayPhone: string | null;
  fileName: string;
}

export interface SalesInvoicePdfOptions {
  pharmacyProfile?: PharmacyProfile;
  apjProfile?: APJProfile;
  fallbackCashierName?: string;
}

export interface SendSalesInvoiceWhatsappOptions extends SalesInvoicePdfOptions {
  mitraList?: Mitra[];
  patients?: Patient[];
  customPhone?: string;
  customMessage?: string;
  pregeneratedPdf?: Pick<GeneratedSalesInvoicePdfResult, 'blob' | 'file' | 'fileName'>;
}

const DEFAULT_OFFICIAL_ACCOUNTS_FALLBACK =
  'SEABANK 9015-5031-5849 a/n Mardin, BRI 7704-0101-3765-531 a/n Mardin';

function terbilangRupiah(n: number): string {
  const rounded = Math.round(Math.abs(n));
  if (rounded === 0) return 'Nol Rupiah';

  const bil = [
    '',
    'Satu',
    'Dua',
    'Tiga',
    'Empat',
    'Lima',
    'Enam',
    'Tujuh',
    'Delapan',
    'Sembilan',
    'Sepuluh',
    'Sebelas'
  ];

  const convert = (x: number): string => {
    if (x < 12) return bil[x];
    if (x < 20) return `${convert(x - 10)} Belas`;
    if (x < 100) return `${convert(Math.floor(x / 10))} Puluh ${convert(x % 10)}`;
    if (x < 200) return `Seratus ${convert(x - 100)}`;
    if (x < 1000) return `${convert(Math.floor(x / 100))} Ratus ${convert(x % 100)}`;
    if (x < 2000) return `Seribu ${convert(x - 1000)}`;
    if (x < 1000000) return `${convert(Math.floor(x / 1000))} Ribu ${convert(x % 1000)}`;
    if (x < 1000000000) return `${convert(Math.floor(x / 1000000))} Juta ${convert(x % 1000000)}`;
    return `${convert(Math.floor(x / 1000000000))} Milyar ${convert(x % 1000000000)}`;
  };

  return `${convert(rounded).trim().replace(/\s+/g, ' ')} Rupiah`;
}

const slugifySegment = (value: string, fallback: string): string => {
  const cleaned = value
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
};

export const resolveCustomerNameForSalesInvoice = (trx: Transaction): string => {
  const name = (trx.customerName || '').trim();
  if (!name || name === 'Pelanggan Umum') return 'Reguler';
  return name;
};

export const resolveOfficialBankAccountsText = (pharmacyProfile?: PharmacyProfile): string => {
  const profile = pharmacyProfile || getSavedPharmacyProfile();
  const methods = getInvoicePaymentMethods(profile);
  const accounts = methods
    .filter((m) => m.bankName || m.accountNumber)
    .map((m) =>
      [m.bankName || m.name, m.accountNumber, m.accountHolder ? `a/n ${m.accountHolder}` : '']
        .filter(Boolean)
        .join(' ')
    )
    .filter(Boolean);
  return accounts.length > 0 ? accounts.join(', ') : DEFAULT_OFFICIAL_ACCOUNTS_FALLBACK;
};

export const resolveCustomerPhoneForTransaction = (
  trx: Transaction,
  mitraList: Mitra[] = [],
  patients: Patient[] = []
): string => {
  if (trx.customerPhone && trx.customerPhone.trim()) {
    return trx.customerPhone.trim();
  }

  const normalizedCust = (trx.customerName || '').trim().toLowerCase();

  if (mitraList.length > 0 && normalizedCust) {
    const byMitraName = mitraList.find(
      (m) => (m.name || '').trim().toLowerCase() === normalizedCust
    );
    if (byMitraName?.phone?.trim()) return byMitraName.phone.trim();
  }

  if (patients.length > 0) {
    if (trx.rmId) {
      const normalizedRmId = trx.rmId.trim().toLowerCase();
      const byPatientRm = patients.find(
        (p) =>
          (p.id || '').trim().toLowerCase() === normalizedRmId ||
          (p.noRm || '').trim().toLowerCase() === normalizedRmId
      );
      if (byPatientRm?.phone?.trim()) return byPatientRm.phone.trim();
    }
    if (normalizedCust) {
      const byPatientName = patients.find(
        (p) => (p.name || '').trim().toLowerCase() === normalizedCust
      );
      if (byPatientName?.phone?.trim()) return byPatientName.phone.trim();
    }
  }

  return '';
};

const loadImageAsPngDataUrl = (url?: string): Promise<string | null> => {
  if (!url || typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  const trimmed = url.trim();
  if (!trimmed) return Promise.resolve(null);
  if (trimmed.startsWith('data:image/png') || trimmed.startsWith('data:image/jpeg')) {
    return Promise.resolve(trimmed);
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 2500);
    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width || 120;
        canvas.height = img.naturalHeight || img.height || 120;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = trimmed;
  });
};

export const generateSalesInvoicePdfFile = async (
  trx: Transaction,
  options: SalesInvoicePdfOptions = {}
): Promise<GeneratedSalesInvoicePdfResult> => {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable')
  ]);

  const pharmacy = options.pharmacyProfile || getSavedPharmacyProfile();
  const apj = options.apjProfile || getSavedAPJProfile();
  const fullAddress = formatPharmacyAddress(pharmacy);
  const resolvedCustomerName = resolveCustomerNameForSalesInvoice(trx);
  const officialBankAccountsText = resolveOfficialBankAccountsText(pharmacy);
  const docSummary = summarizeTransactionForDocument(trx);
  const logoDataUrl = await loadImageAsPngDataUrl(pharmacy.logoUrl);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  let cursorY = 14;

  // 1. KOP APOTEK RESMI (menyesuaikan update terakhir profil apotek & dokumen cetak)
  let headerTextX = marginX;
  const headerTopY = cursorY;

  if (logoDataUrl) {
    try {
      const imgFormat = logoDataUrl.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG';
      doc.addImage(logoDataUrl, imgFormat, marginX, headerTopY - 2, 14, 14, undefined, 'FAST');
      headerTextX = marginX + 17;
    } catch {
      headerTextX = marginX;
    }
  }

  const badgeWidth = 44;
  const headerTextMaxWidth = pageWidth - marginX - badgeWidth - 4 - headerTextX;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text((pharmacy.name || 'APOTEK').toUpperCase(), headerTextX, cursorY + 1);
  cursorY += 5.2;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  if (fullAddress) {
    const addrLines = doc.splitTextToSize(fullAddress, headerTextMaxWidth);
    doc.text(addrLines, headerTextX, cursorY);
    cursorY += addrLines.length * 3.6;
  }

  const contactParts = [
    pharmacy.phone ? `Telp: ${pharmacy.phone}` : '',
    pharmacy.email ? `Email: ${pharmacy.email}` : ''
  ].filter(Boolean);
  if (contactParts.length > 0) {
    const contactLines = doc.splitTextToSize(contactParts.join('  ·  '), headerTextMaxWidth);
    doc.text(contactLines, headerTextX, cursorY);
    cursorY += contactLines.length * 3.6;
  }

  const legalParts = [
    pharmacy.sia ? `SIA: ${pharmacy.sia}` : '',
    pharmacy.nib ? `NIB: ${pharmacy.nib}` : '',
    pharmacy.npwp ? `NPWP: ${pharmacy.npwp}` : ''
  ].filter(Boolean);
  if (legalParts.length > 0) {
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    const legalLines = doc.splitTextToSize(legalParts.join('  ·  '), headerTextMaxWidth);
    doc.text(legalLines, headerTextX, cursorY);
    cursorY += legalLines.length * 3.4;
  }

  // Badge kanan: FAKTUR PENJUALAN + No. Faktur
  const badgeX = pageWidth - marginX - badgeWidth;
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(badgeX, headerTopY - 2, badgeWidth, 7.5, 1.2, 1.2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(255, 255, 255);
  doc.text('FAKTUR PENJUALAN', badgeX + badgeWidth / 2, headerTopY + 3, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text(`No: ${trx.id}`, pageWidth - marginX, headerTopY + 9.8, { align: 'right' });

  let badgeBottomY = headerTopY + 12.5;
  if (trx.status && trx.status !== 'Selesai') {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(trx.status === 'Dibatalkan' ? 190 : 180, trx.status === 'Dibatalkan' ? 18 : 83, trx.status === 'Dibatalkan' ? 60 : 9);
    doc.text(`Status: ${trx.status.toUpperCase()}`, pageWidth - marginX, headerTopY + 13.5, {
      align: 'right'
    });
    badgeBottomY = headerTopY + 15.5;
  }

  cursorY = Math.max(cursorY + 1.5, headerTopY + 14, badgeBottomY);
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.7);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 4.5;

  // 2. BLOK INFO HEADER: PEMESAN / FASKES & DETAIL TRANSAKSI
  const infoBoxX = marginX;
  const infoBoxTopY = cursorY;
  const colGap = 6;
  const leftColW = contentWidth * 0.48;
  const rightColX = marginX + leftColW + colGap;
  const rightColW = contentWidth - leftColW - colGap;

  const custNameLines = doc.splitTextToSize(resolvedCustomerName, leftColW - 6);
  const custAddrLines = trx.customerAddress
    ? doc.splitTextToSize(trx.customerAddress.trim(), leftColW - 6)
    : [];
  const custPhoneLine = trx.customerPhone ? `Telp: ${trx.customerPhone.trim()}` : '';

  const rightRows: { label: string; value: string; highlightAmber?: boolean }[] = [
    { label: 'Tanggal Faktur:', value: trx.date || '-' }
  ];
  if (trx.dueDate) {
    rightRows.push({ label: 'Jatuh Tempo:', value: trx.dueDate, highlightAmber: true });
  }
  rightRows.push({ label: 'Syarat Pembayaran:', value: trx.term || 'Tunai / COD' });
  if (trx.paymentMethod) {
    rightRows.push({ label: 'Metode Bayar:', value: trx.paymentMethod });
  }
  rightRows.push({
    label: 'Petugas / Kasir:',
    value: trx.kasir || options.fallbackCashierName || '-'
  });
  if (trx.doctorName && trx.doctorName.trim().toLowerCase() !== 'internal') {
    rightRows.push({ label: 'Dokter/Pemeriksa:', value: trx.doctorName.trim() });
  }

  const leftContentHeight =
    4.5 +
    custNameLines.length * 4.2 +
    (custAddrLines.length > 0 ? custAddrLines.length * 3.6 + 0.8 : 0) +
    (custPhoneLine ? 3.8 : 0);
  const rightContentHeight = rightRows.length * 4.1;
  const infoBoxHeight = Math.max(leftContentHeight, rightContentHeight) + 6;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.roundedRect(infoBoxX, infoBoxTopY, contentWidth, infoBoxHeight, 1.5, 1.5, 'FD');

  // Kolom Kiri (Pemesan / Faskes)
  let leftY = infoBoxTopY + 4.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(100, 116, 139);
  doc.text('KEPADA YTH. (PEMESAN / FASKES):', infoBoxX + 3, leftY);
  leftY += 4.3;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(custNameLines, infoBoxX + 3, leftY);
  leftY += custNameLines.length * 4.1;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  if (custAddrLines.length > 0) {
    doc.text(custAddrLines, infoBoxX + 3, leftY);
    leftY += custAddrLines.length * 3.6 + 0.6;
  }
  if (custPhoneLine) {
    doc.text(custPhoneLine, infoBoxX + 3, leftY);
  }

  // Kolom Kanan (Metadata Faktur)
  let rightY = infoBoxTopY + 4.8;
  for (const r of rightRows) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(r.label, rightColX, rightY);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(r.highlightAmber ? 180 : 15, r.highlightAmber ? 83 : 23, r.highlightAmber ? 9 : 42);
    const valStr = String(r.value || '-');
    const maxValW = rightColW - 32;
    const clippedVal = doc.splitTextToSize(valStr, Math.max(24, maxValW))[0] || valStr;
    doc.text(clippedVal, pageWidth - marginX - 3, rightY, { align: 'right' });
    rightY += 4.1;
  }

  cursorY = infoBoxTopY + infoBoxHeight + 4.5;

  // 3. TABEL RINCIAN OBAT & JASA (9 Kolom sesuai dokumen cetak Faktur Penjualan terbaru)
  const formatItemDiscount = (
    disc?: number,
    discountType?: 'persen' | 'percent' | 'nominal' | string
  ): string => {
    const val = Number(disc) || 0;
    if (val > 0 && (discountType === 'nominal' || (!discountType && val > 100))) {
      return `Rp ${val.toLocaleString('id-ID')}`;
    }
    return `${val}%`;
  };

  const tableRows: string[][] = [];

  docSummary.productItems.forEach((it, idx) => {
    const extraParts: string[] = [];
    if ((Number(it.tuslah) || 0) > 0) {
      extraParts.push(`Tuslah Rp ${(Number(it.tuslah) || 0).toLocaleString('id-ID')}`);
    }
    if ((Number(it.embalase) || 0) > 0) {
      extraParts.push(`Embalase Rp ${(Number(it.embalase) || 0).toLocaleString('id-ID')}`);
    }
    const itemLabel = extraParts.length > 0 ? `${it.name}\n(${extraParts.join(' · ')})` : it.name;

    tableRows.push([
      String(idx + 1),
      itemLabel,
      it.batchNo || '-',
      it.expDate || '-',
      String(it.qty),
      it.unit || '-',
      (Number(it.price) || 0).toLocaleString('id-ID'),
      formatItemDiscount(it.discount, it.discountType),
      (Number(it.subtotal) || 0).toLocaleString('id-ID')
    ]);
  });

  if (docSummary.jasaItems.length > 0) {
    docSummary.jasaItems.forEach((it, jIdx) => {
      const petugasLine = it.nama_petugas
        ? `\nPetugas: ${it.nama_petugas}${it.role_petugas ? ` (${it.role_petugas})` : ''}`
        : '';
      tableRows.push([
        String(docSummary.productItems.length + jIdx + 1),
        `${it.name}${petugasLine}`,
        '-',
        '-',
        String(it.qty || 1),
        it.unit || 'Layanan',
        (Number(it.price) || 0).toLocaleString('id-ID'),
        formatItemDiscount(it.discount, it.discountType),
        (Number(it.subtotal) || 0).toLocaleString('id-ID')
      ]);
    });
    if (docSummary.serviceChargeAmount > 0) {
      tableRows.push([
        String(docSummary.productItems.length + docSummary.jasaItems.length + 1),
        'Biaya Layanan / Service Charge',
        '-',
        '-',
        '1',
        'Layanan',
        docSummary.serviceChargeAmount.toLocaleString('id-ID'),
        '0%',
        docSummary.serviceChargeAmount.toLocaleString('id-ID')
      ]);
    }
  } else if (docSummary.totalJasaPelayanan > 0) {
    tableRows.push([
      String(docSummary.productItems.length + 1),
      'Jasa Pelayanan',
      '-',
      '-',
      '1',
      'Layanan',
      docSummary.totalJasaPelayanan.toLocaleString('id-ID'),
      '0%',
      docSummary.totalJasaPelayanan.toLocaleString('id-ID')
    ]);
  }

  if (tableRows.length === 0) {
    tableRows.push(['-', 'Tidak ada item transaksi.', '-', '-', '-', '-', '-', '-', '-']);
  }

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    head: [
      [
        'No',
        'Nama Obat / Alat Kesehatan',
        'No. Batch',
        'Exp Date',
        'Qty',
        'Satuan',
        'Harga',
        'Diskon',
        'Total (Rp)'
      ]
    ],
    body: tableRows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.8,
      cellPadding: 2,
      textColor: [30, 41, 59],
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      valign: 'middle'
    },
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 7.6,
      halign: 'center'
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 8 },
      1: { cellWidth: 50, fontStyle: 'bold' },
      2: { cellWidth: 20 },
      3: { halign: 'center', cellWidth: 19 },
      4: { halign: 'center', cellWidth: 11, fontStyle: 'bold' },
      5: { halign: 'center', cellWidth: 15 },
      6: { halign: 'right', cellWidth: 20 },
      7: { halign: 'center', cellWidth: 16 },
      8: { halign: 'right', cellWidth: 23, fontStyle: 'bold' }
    }
  });

  const finalTableY =
    (doc as JsPDFType & { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ??
    cursorY + 30;
  let afterTableY = finalTableY + 5;

  // 4. RINGKASAN PERHITUNGAN & TERBILANG / KETENTUAN FAKTUR
  const resolvedDpp =
    trx.dpp ||
    trx.total - (trx.ppn || 0) - (trx.shippingFee || 0) - (trx.pembulatan || 0);
  const totalDisc = Number(trx.discount) || 0;

  const summaryRows: { label: string; value: string; color?: [number, number, number]; isTotal?: boolean }[] = [];
  if (totalDisc > 0) {
    summaryRows.push({
      label: 'Subtotal:',
      value: `Rp ${(resolvedDpp + totalDisc).toLocaleString('id-ID')}`
    });
    summaryRows.push({
      label: 'Total Diskon:',
      value: `- Rp ${totalDisc.toLocaleString('id-ID')}`,
      color: [190, 18, 60]
    });
  }
  summaryRows.push({
    label: 'Dasar Pengenaan Pajak (DPP):',
    value: `Rp ${resolvedDpp.toLocaleString('id-ID')}`
  });
  if (trx.ppn) {
    summaryRows.push({
      label: 'PPN 11%:',
      value: `Rp ${trx.ppn.toLocaleString('id-ID')}`
    });
  }
  if (trx.shippingFee) {
    summaryRows.push({
      label: 'Est. Ongkir:',
      value: `Rp ${trx.shippingFee.toLocaleString('id-ID')}`
    });
  }
  if (trx.pembulatan) {
    summaryRows.push({
      label: 'Pembulatan:',
      value: `+ Rp ${trx.pembulatan.toLocaleString('id-ID')}`
    });
  }
  summaryRows.push({
    label: 'TOTAL FAKTUR:',
    value: `Rp ${trx.total.toLocaleString('id-ID')}`,
    isTotal: true
  });

  const summaryBoxW = 68;
  const summaryBoxX = pageWidth - marginX - summaryBoxW;
  const leftSummaryW = contentWidth - summaryBoxW - 6;

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8);
  const terbilangLines = doc.splitTextToSize(`# ${terbilangRupiah(trx.total)} #`, leftSummaryW - 6);
  const terbilangBoxH = 6.5 + terbilangLines.length * 3.8;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  const note1Lines = doc.splitTextToSize(
    '1. Barang yang sudah diterima dalam kondisi baik tidak dapat dikembalikan tanpa persetujuan.',
    leftSummaryW
  );
  const note2Lines = doc.splitTextToSize(
    `2. Pembayaran via transfer harap ke Rekening Resmi: ${officialBankAccountsText}.`,
    leftSummaryW
  );
  const leftBlockTotalH =
    terbilangBoxH + 5 + note1Lines.length * 3.4 + note2Lines.length * 3.4 + 2;
  const rightBlockTotalH = summaryRows.length * 4.6 + 6;
  const summarySectionH = Math.max(leftBlockTotalH, rightBlockTotalH);

  // Pastikan ringkasan + blok tanda tangan tidak terpotong buruk
  if (afterTableY + summarySectionH + 40 > pageHeight - 10) {
    if (afterTableY + summarySectionH > pageHeight - 12) {
      doc.addPage();
      afterTableY = 16;
    }
  }

  // Kiri: Box Terbilang
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.roundedRect(marginX, afterTableY, leftSummaryW, terbilangBoxH, 1.2, 1.2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(51, 65, 85);
  doc.text('Terbilang:', marginX + 3, afterTableY + 4.2);

  doc.setFont('helvetica', 'bolditalic');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(terbilangLines, marginX + 3, afterTableY + 8.2);

  // Kiri: Ketentuan Faktur
  let noteY = afterTableY + terbilangBoxH + 4.2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.3);
  doc.setTextColor(71, 85, 105);
  doc.text('Ketentuan Faktur:', marginX, noteY);
  noteY += 3.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.1);
  doc.setTextColor(100, 116, 139);
  doc.text(note1Lines, marginX, noteY);
  noteY += note1Lines.length * 3.4 + 0.5;
  doc.text(note2Lines, marginX, noteY);

  // Kanan: Box Ringkasan Total
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.roundedRect(summaryBoxX, afterTableY, summaryBoxW, rightBlockTotalH, 1.2, 1.2, 'FD');

  let sumY = afterTableY + 4.8;
  summaryRows.forEach((row) => {
    if (row.isTotal) {
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.3);
      doc.line(summaryBoxX + 3, sumY - 2.6, summaryBoxX + summaryBoxW - 3, sumY - 2.6);
      sumY += 0.8;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.8);
      doc.setTextColor(15, 23, 42);
      doc.text(row.label, summaryBoxX + 3, sumY);
      doc.text(row.value, summaryBoxX + summaryBoxW - 3, sumY, { align: 'right' });
    } else {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      if (row.color) {
        doc.setTextColor(row.color[0], row.color[1], row.color[2]);
      } else {
        doc.setTextColor(51, 65, 85);
      }
      doc.text(row.label, summaryBoxX + 3, sumY);
      doc.setFont('helvetica', 'bold');
      doc.text(row.value, summaryBoxX + summaryBoxW - 3, sumY, { align: 'right' });
    }
    sumY += 4.5;
  });

  // 5. BLOK 3 KOLOM TANDA TANGAN RESMI
  let sigTopY = afterTableY + summarySectionH + 6;
  if (sigTopY + 34 > pageHeight - 10) {
    doc.addPage();
    sigTopY = 18;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.line(marginX, sigTopY, pageWidth - marginX, sigTopY);
  sigTopY += 5;

  const colW = contentWidth / 3;
  const colCenters = [marginX + colW * 0.5, marginX + colW * 1.5, marginX + colW * 2.5];
  const lineHalfW = 24;

  // Kolom 1: Penerima / Faskes Pemesan
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(51, 65, 85);
  doc.text('Yang Menerima / Faskes Pemesan,', colCenters[0], sigTopY, { align: 'center' });
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7);
  doc.setTextColor(148, 163, 184);
  doc.text('(Stempel & Tanda Tangan)', colCenters[0], sigTopY + 16.5, { align: 'center' });
  doc.setDrawColor(148, 163, 184);
  doc.line(colCenters[0] - lineHalfW, sigTopY + 19, colCenters[0] + lineHalfW, sigTopY + 19);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(15, 23, 42);
  const sigCustText = doc.splitTextToSize(resolvedCustomerName, colW - 6);
  doc.text(sigCustText, colCenters[0], sigTopY + 23, { align: 'center' });

  // Kolom 2: Petugas Gudang / Kasir
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(51, 65, 85);
  doc.text('Petugas Gudang / Kasir,', colCenters[1], sigTopY, { align: 'center' });
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7);
  doc.setTextColor(148, 163, 184);
  doc.text('(Tanda Tangan)', colCenters[1], sigTopY + 16.5, { align: 'center' });
  doc.line(colCenters[1] - lineHalfW, sigTopY + 19, colCenters[1] + lineHalfW, sigTopY + 19);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(15, 23, 42);
  const sigCashierText = doc.splitTextToSize(
    trx.kasir || options.fallbackCashierName || '-',
    colW - 6
  );
  doc.text(sigCashierText, colCenters[1], sigTopY + 23, { align: 'center' });

  // Kolom 3: APJ
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(51, 65, 85);
  doc.text('Apoteker Pengelola Apotek (APJ),', colCenters[2], sigTopY, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(79, 70, 229);
  doc.text('Latisha Farma APJ Seal', colCenters[2], sigTopY + 16.5, { align: 'center' });
  doc.line(colCenters[2] - lineHalfW, sigTopY + 19, colCenters[2] + lineHalfW, sigTopY + 19);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(15, 23, 42);
  doc.text(apj.name || 'Apoteker Pengelola Apotek', colCenters[2], sigTopY + 23, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(71, 85, 105);
  let apjMetaY = sigTopY + 26.5;
  if (apj.sipa) {
    doc.text(`SIPA: ${apj.sipa}`, colCenters[2], apjMetaY, { align: 'center' });
    apjMetaY += 3.2;
  }
  if (apj.stra) {
    doc.text(`STRA: ${apj.stra}`, colCenters[2], apjMetaY, { align: 'center' });
  }

  const invSlug = slugifySegment(trx.id || 'INV', 'INV');
  const custSlug = slugifySegment(resolvedCustomerName, 'Pelanggan');
  const fileName = `Faktur-Penjualan-${invSlug}-${custSlug}.pdf`;

  const blob = doc.output('blob');
  const file = new File([blob], fileName, { type: 'application/pdf' });

  return {
    blob,
    file,
    fileName,
    resolvedCustomerName,
    resolvedDpp,
    officialBankAccountsText
  };
};

export const downloadSalesInvoicePdf = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
};

const openWhatsappLink = (waUrl: string) => {
  const link = document.createElement('a');
  link.href = waUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

export const buildSalesInvoiceWhatsappMessage = (
  trx: Transaction,
  fileName: string,
  options: SalesInvoicePdfOptions = {}
): string => {
  const pharmacy = options.pharmacyProfile || getSavedPharmacyProfile();
  const resolvedCustomerName = resolveCustomerNameForSalesInvoice(trx);
  const officialBankAccountsText = resolveOfficialBankAccountsText(pharmacy);
  const docSummary = summarizeTransactionForDocument(trx);

  const previewItems = [
    ...docSummary.productItems.map((it) => `${it.name} (${it.qty} ${it.unit})`),
    ...docSummary.jasaItems.map((it) => `${it.name} (${it.qty || 1} ${it.unit || 'Layanan'})`)
  ];
  const itemPreviewLines = previewItems.slice(0, 10).map((line, idx) => `${idx + 1}. ${line}`);
  if (previewItems.length > 10) {
    itemPreviewLines.push(`...dan ${previewItems.length - 10} item lainnya (lihat lampiran PDF).`);
  }

  const lines: string[] = [
    `Halo *${resolvedCustomerName}*,`,
    `Berikut kami kirimkan *Faktur Penjualan* resmi dari *${pharmacy.name || 'Apotek'}*:`,
    '',
    `• *No. Faktur:* ${trx.id}`,
    `• *Tanggal:* ${trx.date || '-'}`
  ];

  if (trx.dueDate) {
    lines.push(`• *Jatuh Tempo:* ${trx.dueDate}`);
  }
  lines.push(`• *Pembayaran:* ${trx.paymentMethod || trx.term || 'Tunai / COD'}`);
  if (trx.shippingFee && trx.shippingFee > 0) {
    lines.push(`• *Est. Ongkir:* Rp ${trx.shippingFee.toLocaleString('id-ID')}`);
  }
  lines.push(`• *Total Tagihan:* Rp ${trx.total.toLocaleString('id-ID')}`);

  if (trx.paymentStatus && trx.paymentStatus !== 'Lunas' && (trx.remainingAmount || 0) > 0) {
    lines.push(`• *Status Pembayaran:* ${trx.paymentStatus} (Sisa Rp ${(trx.remainingAmount || 0).toLocaleString('id-ID')})`);
  }

  if (itemPreviewLines.length > 0) {
    lines.push('', '*Rincian Item:*', ...itemPreviewLines);
  }

  lines.push(
    '',
    `Rekening Resmi Pembayaran: *${officialBankAccountsText}*.`,
    `File PDF Faktur Penjualan terbaru (*${fileName}*) sudah disiapkan/terlampir. Terima kasih atas kepercayaan Anda.`
  );

  return lines.join('\n');
};

export const createSalesInvoicePdfPreview = async (
  trx: Transaction,
  options: SalesInvoicePdfOptions & { mitraList?: Mitra[]; patients?: Patient[] } = {}
): Promise<SalesInvoicePdfPreviewData> => {
  const generated = await generateSalesInvoicePdfFile(trx, options);
  const previewUrl = URL.createObjectURL(generated.blob);
  const rawPhone = resolveCustomerPhoneForTransaction(
    trx,
    options.mitraList || [],
    options.patients || []
  );
  const normalizedPhone = normalizeWhatsappPhone(rawPhone);
  const defaultMessage = buildSalesInvoiceWhatsappMessage(trx, generated.fileName, options);

  return {
    trx,
    blob: generated.blob,
    file: generated.file,
    fileName: generated.fileName,
    previewUrl,
    resolvedCustomerName: generated.resolvedCustomerName,
    resolvedDpp: generated.resolvedDpp,
    officialBankAccountsText: generated.officialBankAccountsText,
    rawPhone,
    normalizedPhone,
    defaultMessage
  };
};

export const sendSalesInvoiceViaWhatsapp = async (
  trx: Transaction,
  options: SendSalesInvoiceWhatsappOptions = {}
): Promise<SendSalesInvoiceWhatsappResult> => {
  const { blob, file, fileName } =
    options.pregeneratedPdf || (await generateSalesInvoicePdfFile(trx, options));

  const rawPhone =
    options.customPhone !== undefined
      ? options.customPhone
      : resolveCustomerPhoneForTransaction(trx, options.mitraList || [], options.patients || []);
  const waPhone = normalizeWhatsappPhone(rawPhone);
  const waMessage =
    options.customMessage && options.customMessage.trim()
      ? options.customMessage.trim()
      : buildSalesInvoiceWhatsappMessage(trx, fileName, options);

  // Pada perangkat mobile yang mendukung Web Share API Level 2 dengan lampiran file PDF
  const isTouchDevice =
    typeof navigator !== 'undefined' &&
    (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1);

  if (
    isTouchDevice &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({
        title: `Faktur Penjualan ${trx.id} - ${resolveCustomerNameForSalesInvoice(trx)}`,
        text: waMessage,
        files: [file]
      });
      return {
        mode: 'web-share',
        phone: waPhone,
        displayPhone: rawPhone || null,
        fileName
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return {
          mode: 'cancelled',
          phone: waPhone,
          displayPhone: rawPhone || null,
          fileName
        };
      }
      // Fallback ke unduh PDF + buka chat WhatsApp
    }
  }

  downloadSalesInvoicePdf(blob, fileName);

  const encodedText = encodeURIComponent(waMessage);
  const waUrl = waPhone
    ? `https://wa.me/${waPhone}?text=${encodedText}`
    : `https://wa.me/?text=${encodedText}`;
  openWhatsappLink(waUrl);

  return {
    mode: 'wa-download',
    phone: waPhone,
    displayPhone: rawPhone || null,
    fileName
  };
};
