import {
  getSupabaseConfig,
  setSupabaseConfig,
  clearSupabaseTableSchemaCache,
  resetSupabaseOutageCircuit,
  SUPABASE_PATIEN_SQL_SCHEMA,
  SUPABASE_ONLINE_REG_SQL_SCHEMA,
  SUPABASE_ICD10_SQL_SCHEMA,
  SUPABASE_STAFF_SQL_SCHEMA,
  SUPABASE_RME_SQL_SCHEMA,
  SUPABASE_SCHEDULES_SQL_SCHEMA,
  SUPABASE_MEDICINES_SQL_SCHEMA,
  SUPABASE_MITRA_ORDERS_SQL_SCHEMA,
  SUPABASE_INTERAKSI_OBAT_SQL_SCHEMA,
  SUPABASE_FACILITY_PROFILE_SQL_SCHEMA,
  SUPABASE_PRESCRIPTION_SQL_SCHEMA,
  SUPABASE_MITRA_SQL_SCHEMA,
  SUPABASE_MORBIDITY_REPORT_SQL_SCHEMA,
  SUPABASE_TRANSACTIONS_SQL_SCHEMA,
  SUPABASE_STOCK_CARD_SQL_SCHEMA,
  SUPABASE_LAB_TEST_SQL_SCHEMA,
  SUPABASE_OPNAME_SQL_SCHEMA,
  SUPABASE_SUPPLIER_SQL_SCHEMA,
  SUPABASE_MULTI_CABANG_SQL_SCHEMA,
  SUPABASE_CASHIER_SHIFT_SQL_SCHEMA,
  SUPABASE_DEBT_RECEIVABLE_SQL_SCHEMA,
  SUPABASE_PROMO_DISCOUNT_SQL_SCHEMA,
  SUPABASE_FEE_LEDGER_SQL_SCHEMA,
  SUPABASE_FEE_CONFIG_SQL_SCHEMA,
  SUPABASE_PURCHASE_ORDER_SQL_SCHEMA,
  SUPABASE_MARKETING_SQL_SCHEMA,
  SUPABASE_PPH_WPOP_SQL_SCHEMA,
  SUPABASE_KELOLA_PRODUK_SQL_SCHEMA,
  upsertPatientsBatchToSupabase,
  syncOnlineRegistrationToSupabase,
  seedICD10ToSupabase,
  syncICD10ToSupabase,
  syncStaffToSupabase,
  seedStaffToSupabase,
  fetchStaffFromSupabase,
  seedRmeToSupabase,
  seedSchedulesToSupabase,
  seedMedicinesToSupabase,
  fetchMedicinesFromSupabase,
  syncMitraOrderToSupabase,
  syncFacilityProfilesToSupabase,
  seedPrescriptionsToSupabase,
  seedMitraToSupabase,
  seedMorbidityReportsToSupabase,
  seedTransactionsToSupabase,
  seedStockMutationsToSupabase,
  seedLabRecordsToSupabase,
  seedOpnameRecordsToSupabase,
  seedSuppliersToSupabase,
  seedBranchesToSupabase,
  seedBranchTransfersToSupabase,
  seedCashierShiftsToSupabase,
  seedPurchaseInvoicesToSupabase,
  seedDebtPaymentsToSupabase,
  seedReceivablePaymentsToSupabase,
  seedCashFlowsToSupabase,
  seedDiscountsPromosToSupabase,
  syncFeeConfigToSupabase,
  upsertFeeLedgerEntriesToSupabase,
  seedPurchaseOrdersToSupabase,
  seedMarketingCampaignsToSupabase,
  seedDisposalHistoryToSupabase,
  seedPurchaseReturnsToSupabase
} from './supabaseClient';
import {
  SUPABASE_ATTENDANCE_SQL_SCHEMA,
  syncAttendanceRecordToSupabase
} from './attendanceService';
import {
  SUPABASE_ACCOUNTING_ENTRIES_SQL_SCHEMA,
  upsertAccountingEntryToSupabase,
  syncAllAccountingEntriesWithSupabase
} from './accountingEntryService';
import {
  CONSIGNMENT_SUPABASE_SQL,
  syncAllConsignmentWithSupabase
} from './consignmentService';
import { buildSystemBackupPayload } from './autoBackupStorage';
import { clearAllTableDeltaCaches } from './supabaseSyncCache';
import { getDeletedIdsSet } from './deletionRegistry';

export interface MigrationTableStepResult {
  key: string;
  label: string;
  rowCount: number;
  success: boolean;
  needsTableSetup?: boolean;
  error?: string;
}

export interface FullSupabasePushResult {
  success: boolean;
  targetUrl: string;
  totalTablesProcessed: number;
  totalRowsPushed: number;
  steps: MigrationTableStepResult[];
  missingTablesCount: number;
  failedStepsCount: number;
}

/**
 * Menghasilkan 1 Master SQL Script lengkap (30+ tabel + RLS + Index + Proteksi Realtime-Lite 5 Tabel Inti)
 * yang siap di-copy-paste 1 kali ke SQL Editor proyek Supabase baru.
 */
export function getCompleteSupabaseMasterSqlSchema(): string {
  const sections = [
    `-- ============================================================================
-- MASTER SKEMA SQL LENGKAP — APOTEK & KLINIK LATISHA FARMA (ENTERPRISE CLOUD)
-- Cara Pakai di Proyek Supabase Baru:
--   1. Buka Dashboard Supabase Baru -> menu "SQL Editor" -> klik "New Query"
--   2. Paste seluruh skrip ini lalu klik tombol "Run" (Ctrl + Enter)
--   3. Skrip ini 100% IDEMPOTENT (aman dijalankan berulang) dan sudah dilengkapi
--      Proteksi Kuota Realtime-Lite (hanya 5 tabel antrean inti di supabase_realtime)
-- ============================================================================`,
    SUPABASE_FACILITY_PROFILE_SQL_SCHEMA,
    SUPABASE_MULTI_CABANG_SQL_SCHEMA,
    SUPABASE_STAFF_SQL_SCHEMA,
    SUPABASE_SCHEDULES_SQL_SCHEMA,
    SUPABASE_ATTENDANCE_SQL_SCHEMA,
    SUPABASE_MEDICINES_SQL_SCHEMA,
    SUPABASE_PATIEN_SQL_SCHEMA,
    SUPABASE_ONLINE_REG_SQL_SCHEMA,
    SUPABASE_RME_SQL_SCHEMA,
    SUPABASE_PRESCRIPTION_SQL_SCHEMA,
    SUPABASE_LAB_TEST_SQL_SCHEMA,
    SUPABASE_MORBIDITY_REPORT_SQL_SCHEMA,
    SUPABASE_ICD10_SQL_SCHEMA,
    SUPABASE_INTERAKSI_OBAT_SQL_SCHEMA,
    SUPABASE_SUPPLIER_SQL_SCHEMA,
    SUPABASE_MITRA_SQL_SCHEMA,
    SUPABASE_MITRA_ORDERS_SQL_SCHEMA,
    SUPABASE_TRANSACTIONS_SQL_SCHEMA,
    SUPABASE_STOCK_CARD_SQL_SCHEMA,
    SUPABASE_OPNAME_SQL_SCHEMA,
    SUPABASE_PURCHASE_ORDER_SQL_SCHEMA,
    SUPABASE_DEBT_RECEIVABLE_SQL_SCHEMA,
    SUPABASE_KELOLA_PRODUK_SQL_SCHEMA,
    SUPABASE_CASHIER_SHIFT_SQL_SCHEMA,
    SUPABASE_FEE_CONFIG_SQL_SCHEMA,
    SUPABASE_FEE_LEDGER_SQL_SCHEMA,
    SUPABASE_PROMO_DISCOUNT_SQL_SCHEMA,
    SUPABASE_MARKETING_SQL_SCHEMA,
    SUPABASE_PPH_WPOP_SQL_SCHEMA,
    SUPABASE_ACCOUNTING_ENTRIES_SQL_SCHEMA,
    CONSIGNMENT_SUPABASE_SQL,
    getSupabaseFixPermissionDeniedSql()
  ];

  return sections.join('\n\n');
}

/**
 * Skrip SQL khusus untuk mengatasi error "permission denied for table / schema public" (PostgreSQL 42501)
 * pada proyek Supabase baru (termasuk saat menggunakan Publishable Key `sb_publishable_...`),
 * sekaligus mengunci publikasi `supabase_realtime` hanya pada 5 tabel antrean inti.
 */
export function getSupabaseFixPermissionDeniedSql(): string {
  return `-- ============================================================================
-- PERBAIKAN OTOMATIS "PERMISSION DENIED" (GRANT SCHEMA, TABEL, SEQUENCE & RLS)
-- + PROTEKSI KUOTA REALTIME-LITE (HANYA 5 TABEL INTI)
-- Jalankan di SQL Editor Supabase bila muncul pesan "permission denied"
-- ============================================================================

-- 1. Berikan izin penuh pada schema public, seluruh tabel, dan sequence untuk role API Supabase
GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL PRIVILEGES ON ALL ROUTINES IN SCHEMA public TO postgres, anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL PRIVILEGES ON TABLES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL PRIVILEGES ON SEQUENCES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL PRIVILEGES ON ROUTINES TO postgres, anon, authenticated, service_role;

-- 2. Pastikan setiap tabel public memiliki RLS Policy yang mengizinkan akses anon & authenticated
DO $$
DECLARE
  tbl RECORD;
  pol_name TEXT;
BEGIN
  FOR tbl IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    BEGIN
      EXECUTE format('GRANT ALL PRIVILEGES ON TABLE public.%I TO anon, authenticated, service_role;', tbl.tablename);
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl.tablename);
      pol_name := 'latisha_full_access_' || tbl.tablename;
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', pol_name, tbl.tablename);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO anon, authenticated, service_role USING (true) WITH CHECK (true);',
        pol_name,
        tbl.tablename
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END LOOP;
END $$;

-- 3. Proteksi Kuota Realtime-Lite (7 Tabel Antrean & Klinis Inti di supabase_realtime)
DO $$
DECLARE
  r RECORD;
  core_table TEXT;
  core_tables TEXT[] := ARRAY[
    'pasien',
    'pendaftaran_online',
    'medical_records',
    'riwayat_skrining_resep',
    'cek_lab',
    'pesanan_mitra',
    'profil_fasilitas'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOR r IN
      SELECT schemaname, tablename
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND NOT (tablename = ANY(core_tables))
    LOOP
      BEGIN
        EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE %I.%I;', r.schemaname, r.tablename);
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END LOOP;

    FOREACH core_table IN ARRAY core_tables
    LOOP
      BEGIN
        IF EXISTS (
          SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = core_table
        ) AND NOT EXISTS (
          SELECT 1 FROM pg_publication_tables
          WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = core_table
        ) THEN
          EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', core_table);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END LOOP;
  END IF;
END $$;

-- 4. Segarkan schema cache PostgREST
NOTIFY pgrst, 'reload schema';`;
}

/**
 * Menyalin teks ke clipboard dengan aman (mendukung fallback textarea + execCommand
 * sehingga tidak pernah gagal dengan "Write permission denied" di dalam iframe browser).
 */
export async function copyTextToClipboardSafe(text: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Lanjut ke fallback textarea di bawah bila Clipboard API diblokir iframe ("permission denied")
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Mengganti URL & Anon/Publishable Key Supabase aktif dan membersihkan seluruh cache skema & delta
 * agar aplikasi langsung terhubung ke proyek Supabase baru.
 */
export function switchActiveSupabaseProject(url: string, key: string): void {
  setSupabaseConfig({
    url: url.trim(),
    key: key.trim()
  });
  clearSupabaseTableSchemaCache();
  resetSupabaseOutageCircuit();
  clearAllTableDeltaCaches();
}

/**
 * Mendorong (Push / Upsert) seluruh tabel aplikasi (dari memori aktif / localStorage ATAU dari file Backup JSON)
 * ke proyek Supabase yang sedang aktif.
 */
export async function pushAllTablesToSupabase(options?: {
  customTables?: Record<string, any>;
  onProgress?: (info: {
    stepIndex: number;
    totalSteps: number;
    percent: number;
    label: string;
  }) => void;
}): Promise<FullSupabasePushResult> {
  const cfg = getSupabaseConfig();
  clearSupabaseTableSchemaCache();
  resetSupabaseOutageCircuit();
  clearAllTableDeltaCaches();

  // Ambil snapshot lengkap bila customTables tidak diberikan
  let tables: Record<string, any> = options?.customTables || {};
  if (!options?.customTables) {
    const dump = await buildSystemBackupPayload({
      trigger: 'manual-storage',
      triggeredBy: 'Migrasi Cloud Supabase',
      includeSupabasePatients: false
    });
    tables = dump.tables || {};
  }

  const getArray = <T = any>(key: string): T[] => {
    const val = tables[key];
    return Array.isArray(val) ? (val as T[]) : [];
  };

  const steps: MigrationTableStepResult[] = [];
  const totalSteps = 23;
  let currentStep = 0;

  const report = (label: string) => {
    currentStep = Math.min(totalSteps, currentStep + 1);
    const percent = Math.round((currentStep / totalSteps) * 100);
    options?.onProgress?.({
      stepIndex: currentStep,
      totalSteps,
      percent,
      label
    });
  };

  // 1. Profil Fasilitas (Apotek, APJ, DPJ & Hak Akses)
  report('Profil Fasilitas, APJ, DPJ & Hak Akses');
  try {
    const pharmacy = tables['latisha_pharmacy_profile'];
    const apj = tables['latisha_apj_profile'];
    const dpj = tables['latisha_dpj_profile'];
    const rolePermissions = tables['latisha_role_permissions'];
    if (pharmacy && typeof pharmacy === 'object') {
      const res = await syncFacilityProfilesToSupabase({
        pharmacy,
        apj: apj && typeof apj === 'object' ? apj : ({} as any),
        dpj: dpj && typeof dpj === 'object' ? dpj : ({} as any),
        rolePermissions:
          rolePermissions && typeof rolePermissions === 'object' ? rolePermissions : undefined
      });
      steps.push({
        key: 'profil_fasilitas',
        label: 'Profil Fasilitas, APJ, DPJ & Hak Akses',
        rowCount: 1,
        success: res.success,
        needsTableSetup: res.needsTableSetup,
        error: res.error
      });
    } else {
      steps.push({
        key: 'profil_fasilitas',
        label: 'Profil Fasilitas, APJ, DPJ & Hak Akses',
        rowCount: 0,
        success: true
      });
    }
  } catch (err: any) {
    steps.push({
      key: 'profil_fasilitas',
      label: 'Profil Fasilitas, APJ, DPJ & Hak Akses',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 2. Master Cabang & Transfer Stok Antar Cabang
  report('Master Cabang & Mutasi Transfer Cabang');
  try {
    const branches = getArray('latisha_branches');
    const transfers = getArray('latisha_transfers');
    const brRes = branches.length > 0 ? await seedBranchesToSupabase(branches) : { success: true, count: 0 };
    const trRes =
      transfers.length > 0 ? await seedBranchTransfersToSupabase(transfers) : { success: true, count: 0 };
    steps.push({
      key: 'cabang',
      label: 'Master Cabang & Transfer Stok',
      rowCount: (brRes.count || branches.length) + (trRes.count || transfers.length),
      success: brRes.success && trRes.success,
      needsTableSetup: (brRes as any).needsTableSetup || (trRes as any).needsTableSetup,
      error: (brRes as any).error || (trRes as any).error
    });
  } catch (err: any) {
    steps.push({
      key: 'cabang',
      label: 'Master Cabang & Transfer Stok',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 3. Master Pegawai / Staff
  report('Master Data Pegawai & Hak Akses Akun');
  try {
    const staffList = getArray('latisha_staff');
    if (staffList.length > 1) {
      let okCount = 0;
      let lastErr: string | undefined;
      for (const st of staffList) {
        if (!st?.id) continue;
        const r = await syncStaffToSupabase(st);
        if (r.success) okCount++;
        else lastErr = r.error;
      }
      steps.push({
        key: 'pegawai',
        label: 'Master Pegawai / Staff',
        rowCount: okCount,
        success: okCount > 0 || staffList.length === 0,
        error: okCount === 0 ? lastErr : undefined
      });
    } else {
      const fRes = await fetchStaffFromSupabase();
      steps.push({
        key: 'pegawai',
        label: 'Master Pegawai / Staff',
        rowCount: fRes.data?.length || 0,
        success: !fRes.error,
        error: fRes.error
      });
    }
  } catch (err: any) {
    steps.push({
      key: 'pegawai',
      label: 'Master Pegawai / Staff',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 4. Jadwal Petugas
  report('Jadwal Jaga Petugas (Schedules)');
  try {
    const schedules = getArray('latisha_schedules');
    if (schedules.length > 0) {
      const r = await seedSchedulesToSupabase(schedules);
      steps.push({
        key: 'schedules',
        label: 'Jadwal Jaga Petugas',
        rowCount: r.count || schedules.length,
        success: r.success,
        error: r.error
      });
    } else {
      steps.push({ key: 'schedules', label: 'Jadwal Jaga Petugas', rowCount: 0, success: true });
    }
  } catch (err: any) {
    steps.push({
      key: 'schedules',
      label: 'Jadwal Jaga Petugas',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 5. Kehadiran, Cuti & Lembur Petugas
  report('Absensi Kehadiran, Cuti & Lembur Petugas');
  try {
    const attendance = getArray('latisha_staff_attendance');
    if (attendance.length > 0) {
      let okCount = 0;
      let lastErr: string | undefined;
      let needsSetup = false;
      for (const rec of attendance) {
        if (!rec?.id) continue;
        const r = await syncAttendanceRecordToSupabase(rec);
        if (r.success) okCount++;
        else {
          lastErr = r.error;
          if (r.needsTableSetup) {
            needsSetup = true;
            break;
          }
        }
      }
      steps.push({
        key: 'staff_attendance',
        label: 'Absensi Kehadiran & Lembur',
        rowCount: okCount,
        success: !needsSetup && (okCount > 0 || attendance.length === 0),
        needsTableSetup: needsSetup,
        error: okCount === 0 ? lastErr : undefined
      });
    } else {
      steps.push({
        key: 'staff_attendance',
        label: 'Absensi Kehadiran & Lembur',
        rowCount: 0,
        success: true
      });
    }
  } catch (err: any) {
    steps.push({
      key: 'staff_attendance',
      label: 'Absensi Kehadiran & Lembur',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 6. Master Obat & Alkes (Katalog Harga Bertingkat)
  report('Master Obat, Alkes, BHP & Jasa Medis');
  try {
    const medicines = getArray('latisha_medicines');
    if (medicines.length > 0) {
      const r = await seedMedicinesToSupabase(medicines);
      steps.push({
        key: 'master_obat',
        label: 'Master Obat & Alkes',
        rowCount: r.count || medicines.length,
        success: r.success,
        error: r.error
      });
    } else {
      const fRes = await fetchMedicinesFromSupabase({ forceFull: true, seedIfEmpty: false });
      steps.push({
        key: 'master_obat',
        label: 'Master Obat & Alkes',
        rowCount: fRes.data?.length || 0,
        success: !fRes.error,
        needsTableSetup: fRes.needsTableSetup,
        error: fRes.error
      });
    }
  } catch (err: any) {
    steps.push({
      key: 'master_obat',
      label: 'Master Obat & Alkes',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 7. Master Pasien
  report('Master Data Pasien');
  try {
    const patients = getArray('latisha_patients');
    if (patients.length > 0) {
      const r = await upsertPatientsBatchToSupabase(patients);
      steps.push({
        key: 'pasien',
        label: 'Master Data Pasien',
        rowCount: r.count || patients.length,
        success: r.success,
        error: r.error
      });
    } else {
      steps.push({ key: 'pasien', label: 'Master Data Pasien', rowCount: 0, success: true });
    }
  } catch (err: any) {
    steps.push({
      key: 'pasien',
      label: 'Master Data Pasien',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 8. Pendaftaran Online
  report('Pendaftaran Online Pasien');
  try {
    const regs = getArray('latisha_online_registrations');
    if (regs.length > 0) {
      let okCount = 0;
      let lastErr: string | undefined;
      for (const reg of regs) {
        if (!reg?.id) continue;
        const r = await syncOnlineRegistrationToSupabase(reg);
        if (r.success) okCount++;
        else lastErr = r.error;
      }
      steps.push({
        key: 'pendaftaran_online',
        label: 'Pendaftaran Online',
        rowCount: okCount,
        success: okCount > 0 || regs.length === 0,
        error: okCount === 0 ? lastErr : undefined
      });
    } else {
      steps.push({
        key: 'pendaftaran_online',
        label: 'Pendaftaran Online',
        rowCount: 0,
        success: true
      });
    }
  } catch (err: any) {
    steps.push({
      key: 'pendaftaran_online',
      label: 'Pendaftaran Online',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 9. Arsip e-RME (Rekam Medis Elektronik)
  report('Arsip Rekam Medis Elektronik (e-RME)');
  try {
    const deletedRmeIds = getDeletedIdsSet('rme_records');
    const rmeList = getArray('latisha_rme_records').filter(
      (r: any) => r?.id && !deletedRmeIds.has(String(r.id).trim())
    );
    if (rmeList.length > 0) {
      let totalUpserted = 0;
      let lastErr: string | undefined;
      let needsSetup = false;
      for (let i = 0; i < rmeList.length; i += 200) {
        const chunk = rmeList.slice(i, i + 200);
        const r = await seedRmeToSupabase(chunk);
        if (r.success) {
          totalUpserted += r.count || chunk.length;
        } else {
          lastErr = r.error;
          if (r.needsTableSetup) {
            needsSetup = true;
            break;
          }
        }
      }
      steps.push({
        key: 'medical_records',
        label: 'Rekam Medis Elektronik (e-RME)',
        rowCount: totalUpserted,
        success: !needsSetup && (totalUpserted > 0 || rmeList.length === 0),
        needsTableSetup: needsSetup,
        error: totalUpserted === 0 ? lastErr : undefined
      });
    } else {
      steps.push({
        key: 'medical_records',
        label: 'Rekam Medis Elektronik (e-RME)',
        rowCount: 0,
        success: true
      });
    }
  } catch (err: any) {
    steps.push({
      key: 'medical_records',
      label: 'Rekam Medis Elektronik (e-RME)',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 10. Riwayat Skrining Resep & E-Resep
  report('Riwayat Skrining Resep & Antrean E-Resep');
  try {
    const prescriptions = getArray('latisha_prescriptions');
    if (prescriptions.length > 0) {
      const r = await seedPrescriptionsToSupabase(prescriptions);
      steps.push({
        key: 'riwayat_skrining_resep',
        label: 'Riwayat Skrining Resep & E-Resep',
        rowCount: r.count || prescriptions.length,
        success: r.success,
        needsTableSetup: r.needsTableSetup,
        error: r.error
      });
    } else {
      steps.push({
        key: 'riwayat_skrining_resep',
        label: 'Riwayat Skrining Resep & E-Resep',
        rowCount: 0,
        success: true
      });
    }
  } catch (err: any) {
    steps.push({
      key: 'riwayat_skrining_resep',
      label: 'Riwayat Skrining Resep & E-Resep',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 11. Pemeriksaan & Cek Lab POCT
  report('Riwayat Pemeriksaan & Cek Lab POCT');
  try {
    const labs = getArray('latisha_lab_records');
    if (labs.length > 0) {
      const r = await seedLabRecordsToSupabase(labs);
      steps.push({
        key: 'cek_lab',
        label: 'Pemeriksaan & Cek Lab POCT',
        rowCount: r.count || labs.length,
        success: r.success,
        needsTableSetup: r.needsTableSetup,
        error: r.error
      });
    } else {
      steps.push({
        key: 'cek_lab',
        label: 'Pemeriksaan & Cek Lab POCT',
        rowCount: 0,
        success: true
      });
    }
  } catch (err: any) {
    steps.push({
      key: 'cek_lab',
      label: 'Pemeriksaan & Cek Lab POCT',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 12. Laporan Medis & Morbiditas
  report('Arsip Laporan Medis & Morbiditas');
  try {
    const reports = getArray('latisha_morbidity_reports');
    if (reports.length > 0) {
      const r = await seedMorbidityReportsToSupabase(reports);
      steps.push({
        key: 'laporan_morbiditas',
        label: 'Laporan Medis & Morbiditas',
        rowCount: r.count || reports.length,
        success: r.success,
        needsTableSetup: r.needsTableSetup,
        error: r.error
      });
    } else {
      steps.push({
        key: 'laporan_morbiditas',
        label: 'Laporan Medis & Morbiditas',
        rowCount: 0,
        success: true
      });
    }
  } catch (err: any) {
    steps.push({
      key: 'laporan_morbiditas',
      label: 'Laporan Medis & Morbiditas',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 13. Master Supplier & PBF
  report('Master Data Supplier & PBF');
  try {
    const suppliers = getArray('latisha_suppliers');
    if (suppliers.length > 0) {
      const r = await seedSuppliersToSupabase(suppliers);
      steps.push({
        key: 'supplier',
        label: 'Master Supplier & PBF',
        rowCount: r.count || suppliers.length,
        success: r.success,
        needsTableSetup: r.needsTableSetup,
        error: r.error
      });
    } else {
      steps.push({ key: 'supplier', label: 'Master Supplier & PBF', rowCount: 0, success: true });
    }
  } catch (err: any) {
    steps.push({
      key: 'supplier',
      label: 'Master Supplier & PBF',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 14. Master Mitra Faskes & Pesanan Mitra
  report('Master Mitra Faskes & Pesanan Portal Mitra');
  try {
    const mitraList = getArray('latisha_mitra');
    const mitraOrders = getArray('latisha_mitra_orders');
    const mRes =
      mitraList.length > 0 ? await seedMitraToSupabase(mitraList) : { success: true, count: 0 };
    let orderOk = 0;
    for (const ord of mitraOrders) {
      if (!ord?.id) continue;
      const oRes = await syncMitraOrderToSupabase(ord);
      if (oRes.success) orderOk++;
    }
    steps.push({
      key: 'mitra',
      label: 'Master Mitra & Pesanan Mitra',
      rowCount: (mRes.count || mitraList.length) + orderOk,
      success: mRes.success,
      needsTableSetup: (mRes as any).needsTableSetup,
      error: (mRes as any).error
    });
  } catch (err: any) {
    steps.push({
      key: 'mitra',
      label: 'Master Mitra & Pesanan Mitra',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 15. Riwayat & Faktur Penjualan POS
  report('Riwayat Transaksi & Faktur Penjualan POS');
  try {
    const transactions = getArray('latisha_transactions');
    if (transactions.length > 0) {
      let totalUpserted = 0;
      let lastErr: string | undefined;
      let needsSetup = false;
      for (let i = 0; i < transactions.length; i += 250) {
        const chunk = transactions.slice(i, i + 250);
        const r = await seedTransactionsToSupabase(chunk);
        if (r.success) {
          totalUpserted += r.count || chunk.length;
        } else {
          lastErr = r.error;
          if (r.needsTableSetup) {
            needsSetup = true;
            break;
          }
        }
      }
      steps.push({
        key: 'riwayat_penjualan',
        label: 'Riwayat & Faktur Penjualan POS',
        rowCount: totalUpserted,
        success: !needsSetup && (totalUpserted > 0 || transactions.length === 0),
        needsTableSetup: needsSetup,
        error: totalUpserted === 0 ? lastErr : undefined
      });
    } else {
      steps.push({
        key: 'riwayat_penjualan',
        label: 'Riwayat & Faktur Penjualan POS',
        rowCount: 0,
        success: true
      });
    }
  } catch (err: any) {
    steps.push({
      key: 'riwayat_penjualan',
      label: 'Riwayat & Faktur Penjualan POS',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 16. Mutasi & Kartu Stok Digital
  report('Mutasi & Kartu Stok Digital');
  try {
    const mutations = getArray('latisha_stock_mutations');
    if (mutations.length > 0) {
      let totalUpserted = 0;
      let lastErr: string | undefined;
      let needsSetup = false;
      for (let i = 0; i < mutations.length; i += 300) {
        const chunk = mutations.slice(i, i + 300);
        const r = await seedStockMutationsToSupabase(chunk);
        if (r.success) {
          totalUpserted += r.count || chunk.length;
        } else {
          lastErr = r.error;
          if (r.needsTableSetup) {
            needsSetup = true;
            break;
          }
        }
      }
      steps.push({
        key: 'kartu_stok',
        label: 'Mutasi & Kartu Stok Digital',
        rowCount: totalUpserted,
        success: !needsSetup && (totalUpserted > 0 || mutations.length === 0),
        needsTableSetup: needsSetup,
        error: totalUpserted === 0 ? lastErr : undefined
      });
    } else {
      steps.push({
        key: 'kartu_stok',
        label: 'Mutasi & Kartu Stok Digital',
        rowCount: 0,
        success: true
      });
    }
  } catch (err: any) {
    steps.push({
      key: 'kartu_stok',
      label: 'Mutasi & Kartu Stok Digital',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 17. Riwayat Stok Opname
  report('Riwayat Stok Opname & Penyesuaian Fisik');
  try {
    const opnames = getArray('latisha_stock_opname_records');
    if (opnames.length > 0) {
      const r = await seedOpnameRecordsToSupabase(opnames);
      steps.push({
        key: 'riwayat_opname',
        label: 'Riwayat Stok Opname',
        rowCount: r.count || opnames.length,
        success: r.success,
        needsTableSetup: r.needsTableSetup,
        error: r.error
      });
    } else {
      steps.push({
        key: 'riwayat_opname',
        label: 'Riwayat Stok Opname',
        rowCount: 0,
        success: true
      });
    }
  } catch (err: any) {
    steps.push({
      key: 'riwayat_opname',
      label: 'Riwayat Stok Opname',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 18. Surat Pesanan (PO), Faktur Pembelian PBF, Retur & Pemusnahan
  report('Surat Pesanan, Faktur Pembelian PBF, Retur & Pemusnahan');
  try {
    const pos = getArray('latisha_purchase_orders');
    const invoices = getArray('latisha_purchase_invoices');
    const returns = getArray('latisha_purchase_returns');
    const disposals = getArray('latisha_product_disposal_history');

    const poRes = pos.length > 0 ? await seedPurchaseOrdersToSupabase(pos) : { success: true, count: 0 };
    const invRes =
      invoices.length > 0 ? await seedPurchaseInvoicesToSupabase(invoices) : { success: true, count: 0 };
    const retRes =
      returns.length > 0 ? await seedPurchaseReturnsToSupabase(returns) : { success: true, count: 0 };
    const dispRes =
      disposals.length > 0 ? await seedDisposalHistoryToSupabase(disposals) : { success: true, count: 0 };

    const totalCount =
      (poRes.count || pos.length) +
      (invRes.count || invoices.length) +
      (retRes.count || returns.length) +
      (dispRes.count || disposals.length);

    steps.push({
      key: 'pengadaan_pbf',
      label: 'SP, Faktur Pembelian, Retur & Pemusnahan',
      rowCount: totalCount,
      success: poRes.success && invRes.success && retRes.success && dispRes.success,
      needsTableSetup:
        (poRes as any).needsTableSetup ||
        (invRes as any).needsTableSetup ||
        (retRes as any).needsTableSetup ||
        (dispRes as any).needsTableSetup,
      error:
        (poRes as any).error ||
        (invRes as any).error ||
        (retRes as any).error ||
        (dispRes as any).error
    });
  } catch (err: any) {
    steps.push({
      key: 'pengadaan_pbf',
      label: 'SP, Faktur Pembelian, Retur & Pemusnahan',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 19. Pembayaran Hutang PBF, Pelunasan Piutang, Buku Kas & Shift Kasir
  report('Hutang PBF, Piutang Mitra, Buku Kas & Shift Kasir');
  try {
    const debtPayments = getArray('latisha_debt_payments');
    const receivablePayments = getArray('latisha_receivable_payments');
    const cashFlowsPrimary = getArray('latisha_cash_flow');
    const cashFlows = cashFlowsPrimary.length > 0 ? cashFlowsPrimary : getArray('latisha_cash_flows');
    const shifts = getArray('latisha_cashier_shifts');

    const dRes =
      debtPayments.length > 0 ? await seedDebtPaymentsToSupabase(debtPayments) : { success: true, count: 0 };
    const rRes =
      receivablePayments.length > 0
        ? await seedReceivablePaymentsToSupabase(receivablePayments)
        : { success: true, count: 0 };
    const cRes =
      cashFlows.length > 0 ? await seedCashFlowsToSupabase(cashFlows) : { success: true, count: 0 };
    const sRes =
      shifts.length > 0 ? await seedCashierShiftsToSupabase(shifts) : { success: true, count: 0 };

    const totalCount =
      (dRes.count || debtPayments.length) +
      (rRes.count || receivablePayments.length) +
      (cRes.count || cashFlows.length) +
      (sRes.count || shifts.length);

    steps.push({
      key: 'keuangan_kas',
      label: 'Hutang, Piutang, Buku Kas & Shift Kasir',
      rowCount: totalCount,
      success: dRes.success && rRes.success && cRes.success && sRes.success,
      needsTableSetup:
        (dRes as any).needsTableSetup ||
        (rRes as any).needsTableSetup ||
        (cRes as any).needsTableSetup ||
        (sRes as any).needsTableSetup,
      error:
        (dRes as any).error || (rRes as any).error || (cRes as any).error || (sRes as any).error
    });
  } catch (err: any) {
    steps.push({
      key: 'keuangan_kas',
      label: 'Hutang, Piutang, Buku Kas & Shift Kasir',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 20. Pengaturan Tarif Jasa, Gaji & Ledger Fee Petugas
  report('Pengaturan Tarif Jasa, Gaji & Ledger Fee Petugas');
  try {
    const feeConfig = tables['latisha_fee_config'];
    const payrollOvertimeConfig = tables['latisha_payroll_overtime_config'];
    const feeLedger = getArray('latisha_fee_ledger');

    let cfgOk = true;
    let cfgSetup = false;
    let cfgErr: string | undefined;
    if (feeConfig && typeof feeConfig === 'object') {
      const cRes = await syncFeeConfigToSupabase(feeConfig, payrollOvertimeConfig);
      cfgOk = cRes.success;
      cfgSetup = Boolean(cRes.needsTableSetup);
      cfgErr = cRes.error;
    }

    let ledOk = true;
    let ledSetup = false;
    let ledErr: string | undefined;
    let ledCount = 0;
    if (feeLedger.length > 0) {
      const lRes = await upsertFeeLedgerEntriesToSupabase(feeLedger);
      ledOk = lRes.success;
      ledSetup = Boolean(lRes.needsTableSetup);
      ledErr = lRes.error;
      ledCount = lRes.success ? feeLedger.length : 0;
    }

    steps.push({
      key: 'fee_jasa_petugas',
      label: 'Tarif Jasa, Gaji & Ledger Fee Petugas',
      rowCount: (feeConfig ? 1 : 0) + ledCount,
      success: cfgOk && ledOk,
      needsTableSetup: cfgSetup || ledSetup,
      error: cfgErr || ledErr
    });
  } catch (err: any) {
    steps.push({
      key: 'fee_jasa_petugas',
      label: 'Tarif Jasa, Gaji & Ledger Fee Petugas',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 21. Diskon Penjualan, Promo Mitra & Strategi Marketing
  report('Program Diskon, Iklan Promo Mitra & Strategi Marketing');
  try {
    const discounts = getArray('latisha_sales_discounts');
    const promos = getArray('latisha_promo_ads');
    const campaigns = getArray('latisha_marketing_campaigns');

    const dpRes =
      discounts.length > 0 || promos.length > 0
        ? await seedDiscountsPromosToSupabase(discounts, promos)
        : { success: true };
    const mkRes =
      campaigns.length > 0
        ? await seedMarketingCampaignsToSupabase(campaigns)
        : { success: true, count: 0 };

    steps.push({
      key: 'promo_marketing',
      label: 'Diskon, Promo Mitra & Strategi Marketing',
      rowCount: (dpRes.success ? discounts.length + promos.length : 0) + (mkRes.count || campaigns.length),
      success: dpRes.success && mkRes.success,
      needsTableSetup: (dpRes as any).needsTableSetup || (mkRes as any).needsTableSetup,
      error: (dpRes as any).error || (mkRes as any).error
    });
  } catch (err: any) {
    steps.push({
      key: 'promo_marketing',
      label: 'Diskon, Promo Mitra & Strategi Marketing',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 22. Pencatatan Keuangan (Biaya Lain-lain & Pendapatan Non-Modal)
  report('Pencatatan Keuangan & Akuntansi');
  try {
    const entries = getArray('latisha_accounting_entries_v1');
    if (entries.length > 0) {
      let okCount = 0;
      let lastErr: string | undefined;
      let needsSetup = false;
      for (const entry of entries) {
        if (!entry?.id) continue;
        const r = await upsertAccountingEntryToSupabase(entry);
        if (r.success) okCount++;
        else {
          lastErr = r.error;
          if (r.needsTableSetup) {
            needsSetup = true;
            break;
          }
        }
      }
      steps.push({
        key: 'pencatatan_keuangan',
        label: 'Pencatatan Keuangan & Akuntansi',
        rowCount: okCount,
        success: !needsSetup && (okCount > 0 || entries.length === 0),
        needsTableSetup: needsSetup,
        error: okCount === 0 ? lastErr : undefined
      });
    } else {
      const r = await syncAllAccountingEntriesWithSupabase(true);
      steps.push({
        key: 'pencatatan_keuangan',
        label: 'Pencatatan Keuangan & Akuntansi',
        rowCount: r.entries?.length || 0,
        success: r.success,
        needsTableSetup: r.needsTableSetup,
        error: r.success ? undefined : r.message
      });
    }
  } catch (err: any) {
    steps.push({
      key: 'pencatatan_keuangan',
      label: 'Pencatatan Keuangan & Akuntansi',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  // 23. Konsinyasi & Master ICD-10
  report('Data Konsinyasi & Katalog Diagnosa ICD-10');
  try {
    const receipts = getArray('latisha_consignment_receipts_v1');
    const salesLedger = getArray('latisha_consignment_sales_ledger_v1');
    const settlements = getArray('latisha_consignment_settlements_v1');
    const returns = getArray('latisha_consignment_returns_v1');
    const icd10List = getArray('latisha_icd10_list');

    const totalConsignmentRows =
      receipts.length + salesLedger.length + settlements.length + returns.length;

    let consOk = true;
    let consSetup = false;
    let consErr: string | undefined;
    if (totalConsignmentRows > 0) {
      const cRes = await syncAllConsignmentWithSupabase({
        receipts,
        salesLedger,
        settlements,
        returns
      });
      consOk = cRes.success;
      consSetup = Boolean(cRes.needsTableSetup);
      consErr = cRes.error;
    }

    if (icd10List.length > 0) {
      await seedICD10ToSupabase();
      for (const item of icd10List.slice(0, 100)) {
        if (item?.code) {
          await syncICD10ToSupabase(item);
        }
      }
    }

    steps.push({
      key: 'konsinyasi_icd10',
      label: 'Produk Konsinyasi & Katalog ICD-10',
      rowCount: totalConsignmentRows + icd10List.length,
      success: consOk,
      needsTableSetup: consSetup,
      error: consErr
    });
  } catch (err: any) {
    steps.push({
      key: 'konsinyasi_icd10',
      label: 'Produk Konsinyasi & Katalog ICD-10',
      rowCount: 0,
      success: false,
      error: err?.message || String(err)
    });
  }

  const totalRowsPushed = steps.reduce((acc, s) => acc + (Number(s.rowCount) || 0), 0);
  const missingTablesCount = steps.filter((s) => s.needsTableSetup).length;
  const failedStepsCount = steps.filter((s) => !s.success).length;

  return {
    success: failedStepsCount === 0,
    targetUrl: cfg.url,
    totalTablesProcessed: steps.length,
    totalRowsPushed,
    steps,
    missingTablesCount,
    failedStepsCount
  };
}
