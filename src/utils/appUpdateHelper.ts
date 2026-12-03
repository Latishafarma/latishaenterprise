import { demoGetItem, demoSetItem } from './demoSandbox';
import { safeBackendFetch } from './serverBridgeHelper';

export const CURRENT_APP_VERSION = 'v4.9.1';
export const CURRENT_APP_BUILD_ID = '2026.12.03-conflict-free-queue-sync';
export const CURRENT_APP_RELEASE_DATE = '03 Desember 2026';

export interface AppReleaseFeatureItem {
  id: string;
  category:
    | 'Sinkronisasi & Sistem'
    | 'POS Kasir & Faktur'
    | 'Klinis & e-RME'
    | 'Keuangan & Analitik'
    | 'Manajemen Role & UI';
  title: string;
  description: string;
  impactRoles: string[];
  isNew?: boolean;
}

export interface AppReleaseNote {
  version: string;
  buildId: string;
  releaseDate: string;
  headline: string;
  summary: string;
  features: AppReleaseFeatureItem[];
}

export const APP_RELEASE_NOTES: AppReleaseNote[] = [
  {
    version: 'v4.9.1',
    buildId: '2026.12.03-conflict-free-queue-sync',
    releaseDate: '03 Desember 2026',
    headline: 'Sinkronisasi Antrean Anti-Timpa Lintas Akun, Form Input Rx Baru & Filter Petugas Penjualan',
    summary:
      'Memperkuat sinkronisasi antrean Ruang Periksa & Front Office dengan sistem gabung otomatis (merge) + catatan selesai (tombstone) sehingga beberapa akun yang aktif bersamaan tidak akan saling menimpa.',
    features: [
      {
        id: 'feat-conflict-free-queue-sync',
        category: 'Sinkronisasi & Sistem',
        title: 'Proteksi Antrean Anti-Timpa Lintas Akun (Merge + Tombstone)',
        description:
          'Setiap pasien yang selesai diperiksa atau dikeluarkan dari Ruang Periksa langsung dicatat status selesainya ke Cloud dan digabung otomatis sebelum penyimpanan, sehingga tidak akan muncul kembali meskipun akun lain sedang check-in pasien baru atau mengubah pengaturan secara bersamaan.',
        impactRoles: ['Dokter', 'Perawat / Bidan', 'Front Office', 'APJ / Owner'],
        isNew: true
      },
      {
        id: 'feat-rme-rx-modal-etiket',
        category: 'Klinis & e-RME',
        title: 'Form Input Rx Lebar di e-RME & Pembaruan Otomatis Etiket Obat',
        description:
          'Input resep pada form e-RME kini menggunakan tombol Input Rx dengan jendela kerja lebih luas, pencarian obat otomatis, kolom QTY, Signa, dan Waktu Minum, serta memperbarui format etiket otomatis sesuai resep terbaru.',
        impactRoles: ['Dokter', 'Apoteker / Farmasi'],
        isNew: true
      },
      {
        id: 'feat-sales-petugas-filter',
        category: 'POS Kasir & Faktur',
        title: 'Filter Petugas Transaksi POS & Faktur Penjualan',
        description:
          'Filter dan kolom Petugas pada Riwayat Penjualan kini memfilter secara akurat berdasarkan petugas/kasir yang memproses transaksi penjualan baik melalui POS maupun Faktur Penjualan.',
        impactRoles: ['Kasir', 'APJ / Owner', 'Admin'],
        isNew: true
      }
    ]
  },
  {
    version: 'v4.9.0',
    buildId: '2026.12.03-multi-account-sync',
    releaseDate: '03 Desember 2026',
    headline: 'Sinkronisasi Otomatis Multi-Akun Real-Time, Analitik HPP/Markup/Profit & Notifikasi Update Aplikasi',
    summary:
      'Pembaharuan ini memastikan seluruh akun pegawai (APJ/Owner, Apoteker, Dokter, Perawat, Bidan, serta Kasir & Front Office) selalu memiliki data yang 100% seragam secara otomatis sebelum maupun sesudah bertransaksi.',
    features: [
      {
        id: 'feat-auto-sync-all-accounts',
        category: 'Sinkronisasi & Sistem',
        title: 'Sinkronisasi Otomatis Semua Akun Pegawai Tanpa Selisih Data',
        description:
          'Penyelarasan otomatis 2 arah ke Cloud Supabase untuk seluruh modul (Master Obat, Master Pasien tanpa batas pemotongan, Antrean Poli Live, e-RME SOAP, E-Resep, POS Kasir, Faktur Penjualan & Pembelian, Stok Opname, Mutasi Stok, Hutang-Piutang, Buku Kas, Jasa Medis, Absensi, hingga Metode Pembayaran). Saat berganti akun atau login di perangkat baru, data langsung ditarik utuh.',
        impactRoles: ['Semua Akun Petugas'],
        isNew: true
      },
      {
        id: 'feat-app-update-notif',
        category: 'Sinkronisasi & Sistem',
        title: 'Ikon Update Aplikasi & Notifikasi Pembaharuan Sebelum Transaksi',
        description:
          'Penambahan tombol ikon Update Aplikasi di bilah atas (Header) beserta notifikasi otomatis setiap kali ada versi terbaru. Setiap akun petugas dapat melihat rincian fitur baru dan menekan tombol "Perbaharui & Sinkronkan Sekarang" sebelum memulai transaksi.',
        impactRoles: ['Semua Akun Petugas'],
        isNew: true
      },
      {
        id: 'feat-sales-history-profit',
        category: 'Keuangan & Analitik',
        title: 'Filter Petugas serta Kolom Petugas, HPP, Markup (Rp & %) dan Profit (Rp & %) di Riwayat Penjualan',
        description:
          'Tabel Riwayat Penjualan kini dilengkapi filter per Petugas/Kasir, kolom nama Petugas, kolom HPP historis, kolom Markup dalam nominal & persentase, serta kolom Profit bersih dalam nominal & persentase.',
        impactRoles: ['APJ / Owner', 'Apoteker', 'Kasir & Front Office'],
        isNew: true
      },
      {
        id: 'feat-payment-methods-multibank',
        category: 'POS Kasir & Faktur',
        title: 'Setup Metode Pembayaran Multi-Rekening Bank & Digital QRIS',
        description:
          'Submenu Setup Metode Pembayaran (Tambah, Ubah, Hapus) terintegrasi langsung ke POS Kasir dan Faktur Penjualan. Mendukung lebih dari satu nomor rekening Transfer Bank maupun berbagai akun Digital QRIS.',
        impactRoles: ['APJ / Owner', 'Kasir & Front Office', 'Apoteker'],
        isNew: true
      },
      {
        id: 'feat-eresep-pos-breakdown-rme-autocomplete',
        category: 'Klinis & e-RME',
        title: 'Penjabaran Obat E-Resep di Tabel POS & Pencarian Otomatis Pasien di Edit e-RME',
        description:
          'Transaksi POS dari antrean E-Resep kini menjabarkan rincian item obat secara lengkap di tabel transaksi POS. Form Edit Catat e-RME dilengkapi pencarian otomatis nama pasien yang langsung menyelaraskan nama pasien pada Riwayat Penjualan POS & Faktur.',
        impactRoles: ['Dokter', 'Apoteker', 'Kasir & Front Office'],
        isNew: true
      },
      {
        id: 'feat-role-perawat-bidan-clean-forms',
        category: 'Manajemen Role & UI',
        title: 'Pemisahan Role Perawat & Bidan, Form Input Kosong Bawaan & Navigasi Cepat Sidebar',
        description:
          'Peran Perawat dan Bidan kini dipisahkan menjadi role masing-masing. Kolom Waktu/Cara Pakai Etiket dan form input baru (seperti Check-in & Skrining Tanda Vital) dibiarkan kosong saat pertama dibuka. Modul Pelayanan & Navigasi Cepat dipindahkan ke sidebar atas sejajar tombol Kasir, serta Dashboard menampilkan Daftar Obat Terlaris.',
        impactRoles: ['Perawat', 'Bidan', 'Dokter', 'Apoteker', 'APJ / Owner'],
        isNew: true
      }
    ]
  },
  {
    version: 'v4.8.0',
    buildId: '2026.11.28-consignment-accounting',
    releaseDate: '28 November 2026',
    headline: 'Modul Konsinyasi Terpadu, Pencatatan Akuntansi & Estimasi Pajak PPh',
    summary:
      'Integrasi manajemen barang konsinyasi (nota terima, buku penjualan konsinyasi, bagi hasil, dan retur), pencatatan biaya/pendapatan non-modal, serta kalkulasi estimasi PPh OP & PPh 21.',
    features: [
      {
        id: 'feat-consignment-module',
        category: 'Keuangan & Analitik',
        title: 'Manajemen Konsinyasi & Bagi Hasil Penitip',
        description:
          'Pemisahan stok milik sendiri dan konsinyasi beserta pencatatan otomatis kewajiban setor penitip saat terjual di POS Kasir.',
        impactRoles: ['APJ / Owner', 'Apoteker', 'Kasir & Front Office']
      },
      {
        id: 'feat-tax-estimation',
        category: 'Keuangan & Analitik',
        title: 'Estimasi Pajak PPh WP OP & PPh 21 Pegawai',
        description:
          'Perhitungan pajak UMKM Final 0,5% (dengan batas bebas pajak Rp 500 Juta/tahun), Pembukuan Pasal 17, NPPN, serta PPh 21 TER.',
        impactRoles: ['APJ / Owner']
      }
    ]
  }
];

const STAFF_ACK_PREFIX = 'latisha_app_update_ack_v1_';
const GLOBAL_ACK_KEY = 'latisha_app_update_ack_global_v1';
const LAST_FULL_SYNC_AT_KEY = 'latisha_app_update_last_sync_at_v1';

export interface StaffAppUpdateRecord {
  version: string;
  buildId: string;
  staffKey: string;
  staffName: string;
  updatedAt: string;
}

export function normalizeStaffUpdateKey(staffId?: string | null, userName?: string | null): string {
  const cleanId = String(staffId || '').trim();
  if (cleanId) return cleanId.toLowerCase();
  const cleanName = String(userName || '').trim();
  if (cleanName) return cleanName.toLowerCase().replace(/\s+/g, '_');
  return 'default_staff';
}

export function getStaffUpdateAckRecord(
  staffId?: string | null,
  userName?: string | null
): StaffAppUpdateRecord | null {
  const candidateKeys: string[] = [];
  const primaryKey = normalizeStaffUpdateKey(staffId, userName);
  candidateKeys.push(`${STAFF_ACK_PREFIX}${primaryKey}`);
  if (userName) {
    const nameKey = normalizeStaffUpdateKey(null, userName);
    if (nameKey !== primaryKey) {
      candidateKeys.push(`${STAFF_ACK_PREFIX}${nameKey}`);
    }
  }
  candidateKeys.push(GLOBAL_ACK_KEY);

  for (const key of candidateKeys) {
    try {
      const raw =
        demoGetItem(key) ||
        (typeof window !== 'undefined' ? window.localStorage.getItem(key) : null);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.version === 'string') {
        if (key === GLOBAL_ACK_KEY && (staffId || userName)) {
          const recKey = String(parsed.staffKey || '').toLowerCase();
          const recName = String(parsed.staffName || '').trim().toLowerCase();
          const targetName = String(userName || '').trim().toLowerCase();
          if (
            recKey !== primaryKey &&
            (!targetName || recName !== targetName)
          ) {
            continue;
          }
        }
        return parsed as StaffAppUpdateRecord;
      }
    } catch {}
  }
  return null;
}

export function hasStaffAcknowledgedVersion(
  targetVersion: string,
  staffId?: string | null,
  userName?: string | null
): boolean {
  const cleanTarget = String(targetVersion || CURRENT_APP_VERSION).trim();
  const rec = getStaffUpdateAckRecord(staffId, userName);
  if (!rec) return false;
  return rec.version === cleanTarget;
}

export function markStaffVersionUpdated(
  targetVersion: string,
  staffId?: string | null,
  userName?: string | null,
  buildId = CURRENT_APP_BUILD_ID
): StaffAppUpdateRecord {
  const staffKey = normalizeStaffUpdateKey(staffId, userName);
  const nameKey = userName ? normalizeStaffUpdateKey(null, userName) : staffKey;
  const nowIso = new Date().toISOString();
  const record: StaffAppUpdateRecord = {
    version: targetVersion || CURRENT_APP_VERSION,
    buildId,
    staffKey,
    staffName: String(userName || 'Petugas').trim(),
    updatedAt: nowIso
  };
  const serialized = JSON.stringify(record);
  try {
    demoSetItem(`${STAFF_ACK_PREFIX}${staffKey}`, serialized);
    if (nameKey !== staffKey) {
      demoSetItem(`${STAFF_ACK_PREFIX}${nameKey}`, serialized);
    }
    demoSetItem(GLOBAL_ACK_KEY, serialized);
    demoSetItem(LAST_FULL_SYNC_AT_KEY, nowIso);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(`${STAFF_ACK_PREFIX}${staffKey}`, serialized);
      if (nameKey !== staffKey) {
        window.localStorage.setItem(`${STAFF_ACK_PREFIX}${nameKey}`, serialized);
      }
      window.localStorage.setItem(GLOBAL_ACK_KEY, serialized);
      window.localStorage.setItem(LAST_FULL_SYNC_AT_KEY, nowIso);
    }
  } catch {}
  return record;
}

export function getLastFullAppSyncTimestamp(): string | null {
  try {
    return demoGetItem(LAST_FULL_SYNC_AT_KEY) || null;
  } catch {
    return null;
  }
}

export function setLastFullAppSyncTimestamp(iso?: string): void {
  try {
    demoSetItem(LAST_FULL_SYNC_AT_KEY, iso || new Date().toISOString());
  } catch {}
}

export async function checkServerAppVersion(): Promise<{
  version: string;
  buildId: string;
  title?: string;
}> {
  try {
    const res = await safeBackendFetch(`/api/app-version?_t=${Date.now()}`, {
      method: 'GET',
      headers: { Accept: 'application/json' }
    });
    if (res && res.ok) {
      const data = await res.json();
      if (data && typeof data.version === 'string') {
        return {
          version: data.version,
          buildId: typeof data.buildId === 'string' ? data.buildId : CURRENT_APP_BUILD_ID,
          title: typeof data.title === 'string' ? data.title : undefined
        };
      }
    }
  } catch {}
  return {
    version: CURRENT_APP_VERSION,
    buildId: CURRENT_APP_BUILD_ID
  };
}

export async function refreshServiceWorkerAndRuntimeCaches(): Promise<{
  swUpdated: boolean;
}> {
  let swUpdated = false;
  if (typeof window === 'undefined') return { swUpdated };

  try {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      for (const reg of registrations) {
        try {
          await reg.update();
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            swUpdated = true;
          }
        } catch {}
      }
    }
  } catch {}

  return { swUpdated };
}
