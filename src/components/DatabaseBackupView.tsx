import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Database,
  HardDriveDownload,
  HardDriveUpload,
  CheckCircle,
  AlertTriangle,
  FileJson,
  ShieldCheck,
  RefreshCw,
  Layers,
  FileText,
  Activity,
  Boxes,
  Users,
  Receipt,
  CalendarClock,
  FolderArchive,
  Download,
  RotateCcw,
  Trash2,
  Play,
  Clock,
  HardDrive,
  X,
  CloudUpload,
  Copy,
  KeyRound,
  Server,
  Check,
  Gauge,
  History
} from 'lucide-react';
import { demoGetItem, demoSetItem, isDemoMode } from '../utils/demoSandbox';
import {
  SupabaseQuotaMode,
  HistoryWindowOption,
  SupabaseQuotaSettings,
  SUPABASE_QUOTA_SETTINGS_UPDATED_EVENT,
  getSupabaseQuotaSettings,
  saveSupabaseQuotaSettings,
  getEffectiveQuotaPolicy
} from '../utils/supabaseQuotaConfig';
import {
  IdbDeltaCacheStats,
  getIdbDeltaCacheStats,
  clearAllTableDeltaCaches
} from '../utils/supabaseSyncCache';
import {
  getSupabaseConfig,
  fetchPatientsTotalCountFromSupabase,
  upsertPatientsBatchToSupabase,
  deduplicatePatients
} from '../utils/supabaseClient';
import {
  getCompleteSupabaseMasterSqlSchema,
  getSupabaseFixPermissionDeniedSql,
  copyTextToClipboardSafe,
  switchActiveSupabaseProject,
  pushAllTablesToSupabase,
  FullSupabasePushResult
} from '../utils/supabaseMigrationHelper';
import {
  BACKUPS_FOLDER_NAME,
  AUTO_BACKUP_UPDATED_EVENT,
  AutoBackupConfig,
  BackupStorageBackend,
  StoredBackupFileMeta,
  getAutoBackupConfig,
  saveAutoBackupConfig,
  buildSystemBackupPayload,
  listBackupsInBrowserFolder,
  readBackupFileFromBrowserFolder,
  downloadStoredBackupFile,
  deleteStoredBackupFile,
  saveManualBackupToBrowserFolder,
  runAutoDailyBackupIfNeeded,
  getLocalDateYMD,
  formatBackupBytes
} from '../utils/autoBackupStorage';
import { useIsOwnerAdmin } from '../utils/roleAccess';
import { Patient } from '../types';

interface DatabaseBackupViewProps {
  onDatabaseRestored?: () => void;
  onLoadFullHistory?: () => Promise<{
    success: boolean;
    transactionsCount: number;
    stockMutationsCount: number;
    rmeCount: number;
    error?: string;
  }>;
  currentUserName?: string;
  onAuditLog?: (module: string, action: string) => void;
  liveCounts?: {
    medicines?: number;
    patients?: number;
    transactions?: number;
    purchaseInvoices?: number;
    rmeRecords?: number;
    queue?: number;
  };
}

export const DatabaseBackupView: React.FC<DatabaseBackupViewProps> = ({
  onDatabaseRestored,
  onLoadFullHistory,
  currentUserName = 'APJ / Owner',
  onAuditLog,
  liveCounts
}) => {
  const isOwnerAdmin = useIsOwnerAdmin();

  const [importStatus, setImportStatus] = useState<{
    type: 'success' | 'error' | 'idle';
    message: string;
  }>({ type: 'idle', message: '' });
  const [isExporting, setIsExporting] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [transferProgressText, setTransferProgressText] = useState<string>('');
  const [supabasePatientCount, setSupabasePatientCount] = useState<number | null>(null);
  const [isSyncingPatientCount, setIsSyncingPatientCount] = useState(false);
  const isTransferringRef = useRef<boolean>(false);
  const realtimeCountTimerRef = useRef<number | null>(null);

  // Auto-backup schedule & browser storage 'Backups' folder state
  const [autoConfig, setAutoConfig] = useState<AutoBackupConfig>(() => getAutoBackupConfig());
  const [storedBackups, setStoredBackups] = useState<StoredBackupFileMeta[]>([]);
  const [storageBackend, setStorageBackend] = useState<BackupStorageBackend>('opfs');
  const [totalFolderBytes, setTotalFolderBytes] = useState<number>(0);
  const [isLoadingFolder, setIsLoadingFolder] = useState<boolean>(false);
  const [isRunningFolderBackup, setIsRunningFolderBackup] = useState<boolean>(false);
  const [folderProgressText, setFolderProgressText] = useState<string>('');
  const [busyFileName, setBusyFileName] = useState<string | null>(null);
  const [confirmRestoreFile, setConfirmRestoreFile] = useState<StoredBackupFileMeta | null>(null);
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<StoredBackupFileMeta | null>(null);

  // Supabase Cloud Migration & 1-Click Full Push State
  const initialSupa = getSupabaseConfig();
  const [migrationUrl, setMigrationUrl] = useState<string>(initialSupa.url || '');
  const [migrationKey, setMigrationKey] = useState<string>(initialSupa.key || '');
  const [sqlCopied, setSqlCopied] = useState<boolean>(false);
  const [fixPermSqlCopied, setFixPermSqlCopied] = useState<boolean>(false);
  const [showMasterSqlPreview, setShowMasterSqlPreview] = useState<boolean>(false);
  const [pushAllToSupabaseOnRestore, setPushAllToSupabaseOnRestore] = useState<boolean>(true);
  const [isPushingAllToCloud, setIsPushingAllToCloud] = useState<boolean>(false);
  const [cloudPushProgress, setCloudPushProgress] = useState<{
    stepIndex: number;
    totalSteps: number;
    percent: number;
    label: string;
  } | null>(null);
  const [cloudPushResult, setCloudPushResult] = useState<FullSupabasePushResult | null>(null);

  // Supabase Quota Saver Mode & IndexedDB Delta Cache State
  const [quotaSettings, setQuotaSettings] = useState<SupabaseQuotaSettings>(() =>
    getSupabaseQuotaSettings()
  );
  const [idbCacheStats, setIdbCacheStats] = useState<IdbDeltaCacheStats | null>(null);
  const [isLoadingIdbStats, setIsLoadingIdbStats] = useState<boolean>(false);
  const [isLoadingFullHistory, setIsLoadingFullHistory] = useState<boolean>(false);
  const [quotaFeedback, setQuotaFeedback] = useState<{
    type: 'success' | 'error' | 'idle';
    message: string;
  }>({ type: 'idle', message: '' });

  const refreshIdbCacheStats = useCallback(async () => {
    setIsLoadingIdbStats(true);
    try {
      const stats = await getIdbDeltaCacheStats();
      setIdbCacheStats(stats);
    } finally {
      setIsLoadingIdbStats(false);
    }
  }, []);

  useEffect(() => {
    void refreshIdbCacheStats();
    const handleQuotaChanged = () => {
      setQuotaSettings(getSupabaseQuotaSettings());
    };
    window.addEventListener(SUPABASE_QUOTA_SETTINGS_UPDATED_EVENT, handleQuotaChanged);
    return () => {
      window.removeEventListener(SUPABASE_QUOTA_SETTINGS_UPDATED_EVENT, handleQuotaChanged);
    };
  }, [refreshIdbCacheStats]);

  const handleSelectQuotaMode = (mode: SupabaseQuotaMode) => {
    const updated = saveSupabaseQuotaSettings({ mode }, { syncHistoryWithMode: true });
    setQuotaSettings(updated);
    onAuditLog?.(
      'Pengaturan Hemat Kuota Supabase',
      `Mengubah mode penghematan kuota Supabase ke "${mode.toUpperCase()}" (batas riwayat awal: ${
        updated.historyWindowDays === 0 ? 'Semua Riwayat' : `${updated.historyWindowDays} hari`
      }).`
    );
    setQuotaFeedback({
      type: 'success',
      message: `Mode Hemat Kuota diubah ke "${
        mode === 'standar' ? 'Standar' : mode === 'hemat' ? 'Hemat (Rekomendasi)' : 'Ekstrem'
      }". Perubahan langsung aktif tanpa perlu muat ulang halaman.`
    });
  };

  const handleSelectHistoryWindow = (days: HistoryWindowOption) => {
    const updated = saveSupabaseQuotaSettings({ historyWindowDays: days });
    setQuotaSettings(updated);
    onAuditLog?.(
      'Pengaturan Hemat Kuota Supabase',
      `Mengatur batas penarikan awal riwayat ke ${days === 0 ? 'Semua Riwayat' : `${days} hari terakhir`}.`
    );
    setQuotaFeedback({
      type: 'success',
      message:
        days === 0
          ? 'Batas penarikan awal diubah ke Semua Riwayat.'
          : `Batas penarikan awal diatur ke ${days} hari terakhir (piutang belum lunas tetap ditarik penuh).`
    });
  };

  const handleTriggerLoadFullHistory = async () => {
    if (!onLoadFullHistory) return;
    if (isDemoMode()) {
      setQuotaFeedback({
        type: 'error',
        message: 'Mode Demo aktif. Muat seluruh riwayat hanya tersedia pada mode produksi.'
      });
      return;
    }
    setIsLoadingFullHistory(true);
    setQuotaFeedback({ type: 'idle', message: '' });
    try {
      const res = await onLoadFullHistory();
      setQuotaSettings(getSupabaseQuotaSettings());
      await refreshIdbCacheStats();
      if (res.success) {
        setQuotaFeedback({
          type: 'success',
          message: `Seluruh riwayat lengkap berhasil dimuat & diamankan ke IndexedDB (Transaksi: ${res.transactionsCount.toLocaleString(
            'id-ID'
          )}, Kartu Stok: ${res.stockMutationsCount.toLocaleString(
            'id-ID'
          )}, e-RME: ${res.rmeCount.toLocaleString('id-ID')}).`
        });
      } else {
        setQuotaFeedback({
          type: 'error',
          message: `Sebagian data gagal ditarik: ${res.error || 'cek koneksi Supabase'}`
        });
      }
    } finally {
      setIsLoadingFullHistory(false);
    }
  };

  const handleResetDeltaCache = async () => {
    clearAllTableDeltaCaches();
    await refreshIdbCacheStats();
    onAuditLog?.(
      'Pengaturan Hemat Kuota Supabase',
      'Membersihkan cache delta lokal & IndexedDB untuk penarikan ulang bersih berikutnya.'
    );
    setQuotaFeedback({
      type: 'success',
      message:
        'Cache delta lokal & IndexedDB berhasil dibersihkan. Penarikan berikutnya akan menyegarkan snapshot terbaru dari Supabase.'
    });
  };

  const activeQuotaPolicy = getEffectiveQuotaPolicy(quotaSettings);

  const supabaseConf = getSupabaseConfig();
  const isSupabasePatientActive = Boolean(
    !isDemoMode() && supabaseConf.url && supabaseConf.key
  );

  const refreshBackupsFolder = useCallback(async () => {
    setIsLoadingFolder(true);
    try {
      setAutoConfig(getAutoBackupConfig());
      const result = await listBackupsInBrowserFolder();
      setStorageBackend(result.backend);
      setStoredBackups(result.files);
      setTotalFolderBytes(result.totalBytes);
    } finally {
      setIsLoadingFolder(false);
    }
  }, []);

  useEffect(() => {
    refreshBackupsFolder();
    const handleUpdated = () => {
      refreshBackupsFolder();
    };
    window.addEventListener(AUTO_BACKUP_UPDATED_EVENT, handleUpdated);
    return () => {
      window.removeEventListener(AUTO_BACKUP_UPDATED_EVENT, handleUpdated);
    };
  }, [refreshBackupsFolder]);

  // Quick stats from localStorage
  const getStorageCount = (key: string) => {
    try {
      const data = demoGetItem(key);
      if (!data) return 0;
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? parsed.length : 1;
    } catch {
      return 0;
    }
  };

  const getLocalDedupedPatientCount = () => {
    try {
      const data = demoGetItem('latisha_patients');
      if (!data) return 0;
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? deduplicatePatients(parsed).length : 0;
    } catch {
      return 0;
    }
  };

  const loadSupabasePatientCount = useCallback(async () => {
    if (!isSupabasePatientActive) {
      setSupabasePatientCount(null);
      return;
    }
    setIsSyncingPatientCount(true);
    try {
      const res = await fetchPatientsTotalCountFromSupabase();
      if (typeof res.count === 'number') {
        setSupabasePatientCount(res.count);
      }
    } finally {
      setIsSyncingPatientCount(false);
    }
  }, [isSupabasePatientActive]);

  useEffect(() => {
    loadSupabasePatientCount();
    const timerRef = realtimeCountTimerRef;
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [loadSupabasePatientCount]);

  const medicineCount = Math.max(liveCounts?.medicines ?? 0, getStorageCount('latisha_medicines'));
  const localPatientCount = Math.max(liveCounts?.patients ?? 0, getLocalDedupedPatientCount());
  const patientCount =
    isSupabasePatientActive && supabasePatientCount !== null
      ? supabasePatientCount
      : localPatientCount;
  const transactionCount = Math.max(liveCounts?.transactions ?? 0, getStorageCount('latisha_transactions'));
  const invoiceCount = Math.max(liveCounts?.purchaseInvoices ?? 0, getStorageCount('latisha_purchase_invoices'));
  const rmeCount = Math.max(liveCounts?.rmeRecords ?? 0, getStorageCount('latisha_rme_records'));
  const queueCount = Math.max(liveCounts?.queue ?? 0, getStorageCount('latisha_queue'));

  const handleSaveSupabaseProjectConfig = () => {
    const cleanUrl = migrationUrl.trim();
    const cleanKey = migrationKey.trim();
    if (!cleanUrl || !cleanKey) {
      setImportStatus({
        type: 'error',
        message: 'Project URL dan Anon / Publishable Key Supabase wajib diisi.'
      });
      return;
    }
    switchActiveSupabaseProject(cleanUrl, cleanKey);
    onAuditLog?.(
      'Migrasi Server Supabase',
      `Mengalihkan koneksi proyek Supabase ke endpoint: ${cleanUrl}`
    );
    setImportStatus({
      type: 'success',
      message: `Koneksi server Supabase berhasil diarahkan ke "${cleanUrl}". Sekarang Anda dapat menjalankan Master SQL di proyek baru lalu klik "Push Seluruh Data ke Supabase".`
    });
    loadSupabasePatientCount();
  };

  const handleCopyMasterSql = async () => {
    const sql = getCompleteSupabaseMasterSqlSchema();
    const ok = await copyTextToClipboardSafe(sql);
    if (ok) {
      setSqlCopied(true);
      setTimeout(() => setSqlCopied(false), 3000);
      setImportStatus({
        type: 'success',
        message:
          'Master Skema SQL Lengkap (30+ Tabel + GRANT Permission + Proteksi Realtime-Lite 5 Tabel Inti) berhasil disalin! Buka SQL Editor di proyek Supabase baru Anda, Paste, lalu klik Run.'
      });
    } else {
      setShowMasterSqlPreview(true);
    }
  };

  const handleCopyFixPermissionSql = async () => {
    const sql = getSupabaseFixPermissionDeniedSql();
    const ok = await copyTextToClipboardSafe(sql);
    if (ok) {
      setFixPermSqlCopied(true);
      setTimeout(() => setFixPermSqlCopied(false), 3000);
      setImportStatus({
        type: 'success',
        message:
          'SQL Perbaikan "Permission Denied" (GRANT ALL TABLES, SEQUENCES & RLS Policy) berhasil disalin! Paste dan klik Run di SQL Editor Supabase Anda.'
      });
    } else {
      setShowMasterSqlPreview(true);
    }
  };

  const handleDownloadMasterSql = () => {
    const sql = getCompleteSupabaseMasterSqlSchema();
    const blob = new Blob([sql], { type: 'text/sql;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `LatishaFarma_Master_Schema_RealtimeLite_${getLocalDateYMD()}.sql`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handlePushAllActiveDataToSupabase = async () => {
    if (isDemoMode()) {
      setImportStatus({
        type: 'error',
        message: 'Tidak dapat mendorong data ke Cloud Supabase saat berada di Mode Demo.'
      });
      return;
    }
    setIsPushingAllToCloud(true);
    setCloudPushResult(null);
    isTransferringRef.current = true;
    try {
      const res = await pushAllTablesToSupabase({
        onProgress: (info) => {
          setCloudPushProgress(info);
        }
      });
      setCloudPushResult(res);
      loadSupabasePatientCount();
      onAuditLog?.(
        'Migrasi Cloud Supabase',
        `Push seluruh tabel ke Supabase (${res.targetUrl}): ${res.totalRowsPushed.toLocaleString('id-ID')} baris diproses pada ${res.totalTablesProcessed} modul.`
      );
      if (res.missingTablesCount > 0) {
        setImportStatus({
          type: 'error',
          message: `Push selesai sebagian (${res.totalRowsPushed.toLocaleString('id-ID')} baris berhasil), namun ada ${res.missingTablesCount} modul yang tabelnya belum dibuat di Supabase. Silakan Salin & Jalankan "Master Skema SQL Lengkap" di SQL Editor Supabase terlebih dahulu.`
        });
      } else {
        setImportStatus({
          type: 'success',
          message: `Migrasi Cloud Berhasil! Seluruh ${res.totalTablesProcessed} modul (${res.totalRowsPushed.toLocaleString('id-ID')} total baris data) telah disinkronkan ke proyek Supabase (${res.targetUrl}).`
        });
      }
    } catch (err) {
      setImportStatus({
        type: 'error',
        message:
          'Gagal mendorong data ke Supabase: ' +
          (err instanceof Error ? err.message : String(err))
      });
    } finally {
      isTransferringRef.current = false;
      setIsPushingAllToCloud(false);
      setCloudPushProgress(null);
    }
  };

  // Shared restore engine (used by both file upload & 1-click restore from 'Backups' folder)
  const restoreDatabaseFromJsonText = async (content: string, sourceLabel: string) => {
    setIsRestoring(true);
    isTransferringRef.current = true;
    setTransferProgressText('Memvalidasi berkas JSON...');
    try {
      const parsed = JSON.parse(content);
      const tables = parsed.tables || parsed;

      let restoredKeys = 0;
      let restoredSupabasePatients = 0;

      for (const key of Object.keys(tables)) {
        if (key.startsWith('latisha_')) {
          if (key === 'latisha_patients' && Array.isArray(tables[key])) {
            const dedupedPatients = deduplicatePatients(tables[key] as Patient[]);
            tables[key] = dedupedPatients;
            try {
              demoSetItem('latisha_patients', JSON.stringify(dedupedPatients.slice(0, 200)));
            } catch {
              // Ignore localStorage cache quota overflow for 5000+ records
            }
            if (isSupabasePatientActive && dedupedPatients.length > 0 && !pushAllToSupabaseOnRestore) {
              const syncRes = await upsertPatientsBatchToSupabase(dedupedPatients, {
                onProgress: (synced, total) => {
                  setTransferProgressText(
                    `Menyinkronkan pasien (${synced.toLocaleString('id-ID')}/${total.toLocaleString('id-ID')})...`
                  );
                }
              });
              if (!syncRes.success && syncRes.error) {
                throw new Error(`Gagal menyinkronkan data pasien ke Supabase: ${syncRes.error}`);
              }
              restoredSupabasePatients = syncRes.count;
              setSupabasePatientCount(syncRes.count);
            }
            restoredKeys++;
          } else {
            try {
              const val = typeof tables[key] === 'object' ? JSON.stringify(tables[key]) : tables[key];
              demoSetItem(key, val);
            } catch {
              // Ignore localStorage 5MB quota overflow on huge tables; cloud push below will still receive full data from `tables`
            }
            restoredKeys++;
          }
        }
      }

      if (restoredKeys === 0) {
        throw new Error('Berkas JSON tidak memuat tabel data Latisha Farma yang valid.');
      }

      let pushedRowsCount = 0;
      if (isSupabasePatientActive && pushAllToSupabaseOnRestore) {
        const pushRes = await pushAllTablesToSupabase({
          customTables: tables,
          onProgress: (info) => {
            setTransferProgressText(
              `Push Cloud (${info.stepIndex}/${info.totalSteps}): ${info.label}...`
            );
          }
        });
        setCloudPushResult(pushRes);
        pushedRowsCount = pushRes.totalRowsPushed;
        loadSupabasePatientCount();
      }

      onAuditLog?.(
        'Restore Database',
        `Pemulihan database berhasil dari ${sourceLabel} (${restoredKeys} tabel dipulihkan${pushedRowsCount > 0 ? `, ${pushedRowsCount} baris didorong ke Supabase` : ''}).`
      );

      setImportStatus({
        type: 'success',
        message:
          pushedRowsCount > 0
            ? `Pemulihan & Migrasi Cloud dari ${sourceLabel} berhasil! ${restoredKeys} tabel dipulihkan dan ${pushedRowsCount.toLocaleString('id-ID')} baris data (Obat, Pasien, Transaksi, RME, Stok, Faktur, dll.) telah didorong ke Supabase.`
            : restoredSupabasePatients > 0
            ? `Pemulihan dari ${sourceLabel} berhasil! ${restoredKeys} tabel data dipulihkan dan ${restoredSupabasePatients.toLocaleString('id-ID')} data pasien disinkronkan ke Supabase.`
            : `Pemulihan dari ${sourceLabel} berhasil! Sebanyak ${restoredKeys} tabel data telah dipulihkan ke sistem.`
      });

      if (onDatabaseRestored) {
        onDatabaseRestored();
      } else {
        setTimeout(() => {
          window.location.reload();
        }, 1500);
      }
    } catch (err) {
      setImportStatus({
        type: 'error',
        message:
          'Gagal memulihkan database. Pastikan berkas adalah file .json valid: ' +
          (err instanceof Error ? err.message : String(err))
      });
    } finally {
      isTransferringRef.current = false;
      setTransferProgressText('');
      setIsRestoring(false);
    }
  };

  // Export full database as downloadable JSON file
  const handleExportDatabase = async () => {
    setIsExporting(true);
    isTransferringRef.current = true;
    setTransferProgressText('Menyiapkan cadangan...');
    try {
      const databaseDump = await buildSystemBackupPayload({
        trigger: 'manual-storage',
        triggeredBy: currentUserName,
        includeSupabasePatients: true,
        onProgress: (text) => setTransferProgressText(text)
      });

      if (databaseDump.summary.supabasePatientsIncluded) {
        setSupabasePatientCount(databaseDump.summary.patientCount);
      }

      setTransferProgressText('Mengemas berkas JSON...');
      await new Promise((resolve) => setTimeout(resolve, 0));

      const blob = new Blob([JSON.stringify(databaseDump)], {
        type: 'application/json'
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const timestamp = getLocalDateYMD();
      link.href = url;
      link.download = `LatishaFarma_Database_Backup_${timestamp}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      onAuditLog?.(
        'Backup Database',
        `Ekspor manual cadangan JSON (${databaseDump.summary.tableCount} tabel) berhasil diunduh ke perangkat.`
      );

      setImportStatus({
        type: 'success',
        message: databaseDump.summary.supabasePatientsIncluded
          ? `Cadangan database (.json) berhasil diunduh (${databaseDump.summary.medicineCount.toLocaleString('id-ID')} Master Obat, ${databaseDump.summary.patientCount.toLocaleString('id-ID')} pasien sinkron Supabase, ${databaseDump.summary.transactionCount.toLocaleString('id-ID')} transaksi POS).`
          : `Cadangan database (.json) berhasil diunduh (${databaseDump.summary.medicineCount.toLocaleString('id-ID')} Master Obat, ${databaseDump.summary.transactionCount.toLocaleString('id-ID')} transaksi POS).`
      });
    } catch (err) {
      setImportStatus({
        type: 'error',
        message:
          'Gagal membuat cadangan database: ' +
          (err instanceof Error ? err.message : String(err))
      });
    } finally {
      isTransferringRef.current = false;
      setTransferProgressText('');
      setIsExporting(false);
    }
  };

  // Import / Restore database from local JSON file upload
  const handleImportDatabase = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    setIsRestoring(true);
    setTransferProgressText('Membaca berkas JSON...');
    const reader = new FileReader();
    reader.onload = async (event) => {
      const content = (event.target?.result as string) || '';
      await restoreDatabaseFromJsonText(content, `berkas "${file.name}"`);
    };
    reader.onerror = () => {
      setIsRestoring(false);
      setTransferProgressText('');
      setImportStatus({
        type: 'error',
        message: 'Gagal membaca berkas dari perangkat.'
      });
    };
    reader.readAsText(file);
  };

  // Auto-backup schedule configuration handlers
  const handleToggleAutoBackup = () => {
    const updated = saveAutoBackupConfig({ enabled: !autoConfig.enabled });
    setAutoConfig(updated);
    onAuditLog?.(
      'Auto Backup Harian',
      updated.enabled
        ? `Jadwal backup otomatis harian ke folder "${BACKUPS_FOLDER_NAME}/" diaktifkan.`
        : `Jadwal backup otomatis harian ke folder "${BACKUPS_FOLDER_NAME}/" dinonaktifkan.`
    );
  };

  const handleRetentionChange = (days: number) => {
    const updated = saveAutoBackupConfig({ retentionDays: days });
    setAutoConfig(updated);
  };

  const handleToggleIncludeSupabase = () => {
    const updated = saveAutoBackupConfig({
      includeSupabasePatients: !autoConfig.includeSupabasePatients
    });
    setAutoConfig(updated);
  };

  // Run immediate backup saved directly into Browser Storage folder 'Backups'
  const handleSaveSnapshotToBrowserFolder = async (asDailyAuto: boolean) => {
    setIsRunningFolderBackup(true);
    isTransferringRef.current = true;
    setFolderProgressText('Memulai backup ke folder Backups...');
    try {
      if (asDailyAuto) {
        const res = await runAutoDailyBackupIfNeeded({
          triggeredBy: currentUserName,
          force: true,
          onProgress: (text) => setFolderProgressText(text)
        });
        if (!res.success || !res.file) {
          throw new Error(res.error || 'Gagal menjalankan jadwal backup harian.');
        }
        onAuditLog?.(
          'Auto Backup Harian',
          `Backup harian berhasil disimpan ke "${res.file.folderPath}" (${formatBackupBytes(res.file.sizeBytes)}).`
        );
        setImportStatus({
          type: 'success',
          message: `Backup harian berhasil disimpan ke Browser Storage folder "${res.file.folderPath}" (${formatBackupBytes(res.file.sizeBytes)}, ${res.file.summary.tableCount} tabel).`
        });
      } else {
        const fileMeta = await saveManualBackupToBrowserFolder({
          triggeredBy: currentUserName,
          includeSupabasePatients: autoConfig.includeSupabasePatients,
          onProgress: (text) => setFolderProgressText(text)
        });
        onAuditLog?.(
          'Backup Browser Storage',
          `Backup manual JSON disimpan ke folder "${fileMeta.folderPath}" (${formatBackupBytes(fileMeta.sizeBytes)}).`
        );
        setImportStatus({
          type: 'success',
          message: `Snapshot JSON berhasil disimpan ke Browser Storage folder "${fileMeta.folderPath}" (${formatBackupBytes(fileMeta.sizeBytes)}).`
        });
      }
      await refreshBackupsFolder();
    } catch (err) {
      setImportStatus({
        type: 'error',
        message:
          'Gagal menyimpan cadangan ke folder Backups: ' +
          (err instanceof Error ? err.message : String(err))
      });
    } finally {
      isTransferringRef.current = false;
      setFolderProgressText('');
      setIsRunningFolderBackup(false);
    }
  };

  const handleDownloadFromFolder = async (file: StoredBackupFileMeta) => {
    setBusyFileName(file.fileName);
    try {
      await downloadStoredBackupFile(file.fileName);
    } catch (err) {
      setImportStatus({
        type: 'error',
        message:
          'Gagal mengunduh berkas dari folder Backups: ' +
          (err instanceof Error ? err.message : String(err))
      });
    } finally {
      setBusyFileName(null);
    }
  };

  const handleConfirmRestoreFromFolder = async () => {
    if (!confirmRestoreFile) return;
    const target = confirmRestoreFile;
    setConfirmRestoreFile(null);
    setBusyFileName(target.fileName);
    try {
      const content = await readBackupFileFromBrowserFolder(target.fileName);
      await restoreDatabaseFromJsonText(content, `folder "${target.folderPath}"`);
    } catch (err) {
      setImportStatus({
        type: 'error',
        message:
          'Gagal membaca berkas cadangan: ' +
          (err instanceof Error ? err.message : String(err))
      });
    } finally {
      setBusyFileName(null);
    }
  };

  const handleConfirmDeleteFromFolder = async () => {
    if (!confirmDeleteFile) return;
    const target = confirmDeleteFile;
    setConfirmDeleteFile(null);
    setBusyFileName(target.fileName);
    try {
      await deleteStoredBackupFile(target.fileName);
      onAuditLog?.(
        'Backup Browser Storage',
        `Menghapus berkas cadangan "${target.folderPath}" dari browser storage.`
      );
      await refreshBackupsFolder();
      setImportStatus({
        type: 'success',
        message: `Berkas "${target.folderPath}" telah dihapus dari browser storage.`
      });
    } catch (err) {
      setImportStatus({
        type: 'error',
        message:
          'Gagal menghapus berkas cadangan: ' +
          (err instanceof Error ? err.message : String(err))
      });
    } finally {
      setBusyFileName(null);
    }
  };

  const todayYMD = getLocalDateYMD();
  const isBackedUpToday = autoConfig.lastAutoBackupDate === todayYMD;

  const formatDateTimeID = (isoString: string | null) => {
    if (!isoString) return '-';
    try {
      return new Date(isoString).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
    } catch {
      return isoString;
    }
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Header Banner */}
      <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 bg-amber-100 text-amber-800 rounded-xl">
              <Database className="w-5 h-5" />
            </span>
            <h3 className="text-xl font-black text-slate-900 tracking-tight">
              Export, Import &amp; Jadwal Backup Otomatis
            </h3>
          </div>
          <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
            Pusat manajemen pencadangan (backup) otomatis harian ke folder <strong className="font-mono text-slate-700">{BACKUPS_FOLDER_NAME}/</strong> pada browser storage serta ekspor/pemulihan basis data Latisha Farma dalam format JSON mandiri.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`px-3 py-1 border text-[11px] font-bold rounded-xl flex items-center gap-1.5 ${
              isDemoMode()
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            <ShieldCheck
              className={`w-3.5 h-3.5 ${isDemoMode() ? 'text-amber-600' : 'text-emerald-600'}`}
            />
            {isDemoMode() ? 'Database Sandbox (Mode Demo Terisolasi)' : 'Sistem Database Lokal Aktif'}
          </span>
        </div>
      </div>

      {/* Status Alert */}
      {importStatus.message && (
        <div
          className={`p-4 rounded-2xl border flex items-center justify-between gap-3 font-bold text-xs shadow-xs animate-in fade-in ${
            importStatus.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : 'bg-rose-50 border-rose-300 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-3">
            {importStatus.type === 'success' ? (
              <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
            )}
            <span className="leading-relaxed">{importStatus.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setImportStatus({ type: 'idle', message: '' })}
            className="p-1 rounded-lg hover:bg-black/5 transition cursor-pointer shrink-0"
            aria-label="Tutup pesan"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Database Summary Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center gap-2 text-slate-500 text-xs font-semibold mb-1">
            <Boxes className="w-4 h-4 text-sky-600" />
            <span>Master Obat</span>
          </div>
          <div className="text-xl font-black text-slate-900 tabular-nums">{medicineCount.toLocaleString('id-ID')}</div>
          <span className="text-[10px] text-slate-400">Item obat &amp; alkes</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between gap-1 text-slate-500 text-xs font-semibold mb-1">
            <div className="flex items-center gap-2 min-w-0">
              <Users className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="truncate">Pasien Terdaftar</span>
            </div>
            {isSupabasePatientActive && (
              <button
                type="button"
                onClick={loadSupabasePatientCount}
                disabled={isSyncingPatientCount}
                title="Sinkronkan ulang jumlah pasien dari Supabase"
                className="p-1 rounded-lg hover:bg-slate-100 text-emerald-600 transition cursor-pointer shrink-0 disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${isSyncingPatientCount ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>
          <div className="text-xl font-black text-slate-900 tabular-nums">
            {isSyncingPatientCount && supabasePatientCount === null
              ? '...'
              : patientCount.toLocaleString('id-ID')}
          </div>
          <span className="text-[10px] text-slate-400">
            {isSupabasePatientActive && supabasePatientCount !== null
              ? 'Berkas No. RM · Sinkron Supabase'
              : 'Berkas No. RM'}
          </span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center gap-2 text-slate-500 text-xs font-semibold mb-1">
            <Receipt className="w-4 h-4 text-violet-600" />
            <span>Transaksi POS</span>
          </div>
          <div className="text-xl font-black text-slate-900 tabular-nums">{transactionCount.toLocaleString('id-ID')}</div>
          <span className="text-[10px] text-slate-400">Riwayat penjualan</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center gap-2 text-slate-500 text-xs font-semibold mb-1">
            <FileText className="w-4 h-4 text-teal-600" />
            <span>Faktur PBF</span>
          </div>
          <div className="text-xl font-black text-slate-900 tabular-nums">{invoiceCount.toLocaleString('id-ID')}</div>
          <span className="text-[10px] text-slate-400">Pembelian logistik</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center gap-2 text-slate-500 text-xs font-semibold mb-1">
            <Activity className="w-4 h-4 text-rose-600" />
            <span>Rekam Medis</span>
          </div>
          <div className="text-xl font-black text-slate-900 tabular-nums">{rmeCount.toLocaleString('id-ID')}</div>
          <span className="text-[10px] text-slate-400">Catatan SOAP dokter</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center gap-2 text-slate-500 text-xs font-semibold mb-1">
            <Layers className="w-4 h-4 text-amber-600" />
            <span>Antrean Aktif</span>
          </div>
          <div className="text-xl font-black text-slate-900">{queueCount}</div>
          <span className="text-[10px] text-slate-400">Pasien berkunjung</span>
        </div>
      </div>

      {/* SECTION: JADWAL BACKUP OTOMATIS HARIAN & FOLDER 'Backups' BROWSER STORAGE */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Top Config Header */}
        <div className="p-6 bg-slate-900 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="p-3 bg-emerald-500/20 text-emerald-300 rounded-2xl border border-emerald-400/30 shrink-0">
              <CalendarClock className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="font-black text-base tracking-tight">
                  Jadwal Backup Otomatis Harian (Browser Storage)
                </h4>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider border ${
                    !autoConfig.enabled
                      ? 'bg-slate-800 text-slate-300 border-slate-700'
                      : isBackedUpToday
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                      : 'bg-amber-500/20 text-amber-200 border-amber-400/40'
                  }`}
                >
                  {!autoConfig.enabled
                    ? 'Jadwal Nonaktif'
                    : isBackedUpToday
                    ? `Sudah Backup Hari Ini (${todayYMD})`
                    : 'Menunggu Backup Hari Ini'}
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-1 leading-relaxed max-w-2xl">
                Mengekspor seluruh data sistem ke format <strong className="text-white">JSON</strong> dan menyimpannya otomatis ke folder{' '}
                <code className="px-1.5 py-0.5 rounded bg-slate-800 text-emerald-300 font-mono font-bold">
                  {BACKUPS_FOLDER_NAME}/
                </code>{' '}
                pada browser storage setiap hari saat akun <strong className="text-white">APJ / Owner</strong> login pertama kali.
              </p>
            </div>
          </div>

          {/* Master Toggle */}
          <div className="flex items-center gap-3 shrink-0 bg-slate-800/80 px-4 py-2.5 rounded-2xl border border-slate-700">
            <div className="text-right">
              <div className="text-[11px] font-black text-white">
                {autoConfig.enabled ? 'Auto-Backup Aktif' : 'Auto-Backup Nonaktif'}
              </div>
              <div className="text-[10px] text-slate-400">
                1x/hari saat login pertama APJ / Owner
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoConfig.enabled}
              disabled={!isOwnerAdmin}
              onClick={handleToggleAutoBackup}
              title={
                isOwnerAdmin
                  ? 'Aktifkan atau nonaktifkan jadwal backup otomatis harian'
                  : 'Hanya akun APJ / Owner yang dapat mengubah jadwal backup otomatis'
              }
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                autoConfig.enabled ? 'bg-emerald-500' : 'bg-slate-600'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ease-in-out ${
                  autoConfig.enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Controls & Status Bar */}
        <div className="p-5 bg-slate-50 border-b border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          {/* Status Terakhir */}
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              <Clock className="w-3.5 h-3.5 text-sky-600" />
              <span>Backup Otomatis Terakhir</span>
            </div>
            <div className="font-black text-slate-900 text-xs">
              {autoConfig.lastAutoBackupAt ? formatDateTimeID(autoConfig.lastAutoBackupAt) : 'Belum pernah dijalankan'}
            </div>
            <div className="text-[11px] text-slate-500 truncate" title={autoConfig.lastAutoBackupFileName || ''}>
              {autoConfig.lastAutoBackupFileName
                ? `${BACKUPS_FOLDER_NAME}/${autoConfig.lastAutoBackupFileName}`
                : 'Akan berjalan otomatis saat login pertama hari ini'}
            </div>
            {autoConfig.lastAutoBackupError && (
              <p className="text-[10px] text-rose-600 font-semibold">
                Error terakhir: {autoConfig.lastAutoBackupError}
              </p>
            )}
          </div>

          {/* Pengaturan Retensi & Opsi */}
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="backup-retention-select"
                className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5"
              >
                <HardDrive className="w-3.5 h-3.5 text-emerald-600" />
                <span>Retensi Otomatis</span>
              </label>
              <select
                id="backup-retention-select"
                value={autoConfig.retentionDays}
                disabled={!isOwnerAdmin}
                onChange={(e) => handleRetentionChange(Number(e.target.value))}
                className="px-2.5 py-1 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-sky-500 disabled:opacity-50"
              >
                <option value={7}>Simpan 7 hari terakhir</option>
                <option value={14}>Simpan 14 hari terakhir</option>
                <option value={30}>Simpan 30 hari terakhir</option>
                <option value={60}>Simpan 60 hari terakhir</option>
                <option value={0}>Simpan Tanpa Batas</option>
              </select>
            </div>
            <label className="flex items-center gap-2 text-[11px] text-slate-700 font-semibold cursor-pointer pt-0.5">
              <input
                type="checkbox"
                checked={autoConfig.includeSupabasePatients}
                disabled={!isOwnerAdmin}
                onChange={handleToggleIncludeSupabase}
                className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
              />
              <span>Sertakan seluruh data pasien Supabase saat online</span>
            </label>
            <div className="text-[10px] text-slate-400">
              Engine storage:{' '}
              <strong className="text-slate-600">
                {storageBackend === 'opfs'
                  ? 'Origin Private File System (OPFS)'
                  : 'IndexedDB Browser Storage'}
              </strong>
            </div>
          </div>

          {/* Quick Actions */}
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-bold text-slate-500 uppercase tracking-wider">Folder {BACKUPS_FOLDER_NAME}/</span>
              <span className="font-mono font-bold text-slate-800">
                {storedBackups.length} berkas · {formatBackupBytes(totalFolderBytes)}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleSaveSnapshotToBrowserFolder(!isBackedUpToday)}
                disabled={isRunningFolderBackup || isRestoring}
                className="flex-1 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl font-extrabold text-[11px] flex items-center justify-center gap-1.5 shadow-xs transition cursor-pointer"
              >
                {isRunningFolderBackup ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                <span>
                  {isRunningFolderBackup && folderProgressText
                    ? folderProgressText
                    : !isBackedUpToday
                    ? 'Jalankan Backup Harian Sekarang'
                    : 'Simpan Snapshot ke Backups/'}
                </span>
              </button>
              <button
                type="button"
                onClick={refreshBackupsFolder}
                disabled={isLoadingFolder}
                title="Muat ulang isi folder Backups"
                className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingFolder ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
        </div>

        {/* Folder 'Backups' Explorer Table */}
        <div className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FolderArchive className="w-4 h-4 text-amber-600" />
              <h5 className="font-black text-slate-800 text-xs uppercase tracking-wider">
                Isi Folder Browser Storage: <span className="font-mono text-sky-700">{BACKUPS_FOLDER_NAME}/</span>
              </h5>
            </div>
            <span className="text-[11px] text-slate-500">
              Klik <strong>Unduh</strong> untuk menyimpan salinan ke komputer atau <strong>Pulihkan</strong> langsung dari browser storage.
            </span>
          </div>

          {storedBackups.length === 0 ? (
            <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/70 p-8 text-center space-y-2.5">
              <FolderArchive className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-xs font-bold text-slate-700">
                Folder <span className="font-mono">{BACKUPS_FOLDER_NAME}/</span> pada browser storage masih kosong.
              </p>
              <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                Saat akun <strong>APJ / Owner</strong> login pertama kali setiap hari, sistem otomatis mengekspor seluruh data ke format JSON dan menyimpannya di sini. Anda juga dapat menjalankan backup sekarang.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Nama Berkas JSON</th>
                    <th className="px-3 py-3">Jenis &amp; Pelaksana</th>
                    <th className="px-3 py-3">Ringkasan Data</th>
                    <th className="px-3 py-3 text-right">Ukuran</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {storedBackups.map((file) => {
                    const isRowBusy = busyFileName === file.fileName;
                    return (
                      <tr key={file.fileName} className="hover:bg-slate-50/80 transition">
                        <td className="px-4 py-3">
                          <div className="flex items-start gap-2.5">
                            <FileJson className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                            <div className="min-w-0">
                              <div className="font-mono font-bold text-slate-900 text-[11px] break-all">
                                {file.fileName}
                              </div>
                              <div className="text-[10px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                                <span>{formatDateTimeID(file.createdAt)}</span>
                                <span>·</span>
                                <span className="font-mono text-slate-400">{file.folderPath}</span>
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap items-center gap-1">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                file.trigger === 'auto-daily-login'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-sky-50 text-sky-700 border-sky-200'
                              }`}
                            >
                              {file.trigger === 'auto-daily-login'
                                ? 'Otomatis (Login Harian)'
                                : 'Manual Snapshot'}
                            </span>
                            {file.isDemo && (
                              <span className="px-1.5 py-0.5 rounded-md text-[9px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                                Demo
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-500 mt-1">
                            Oleh: <strong className="text-slate-700">{file.triggeredBy}</strong>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-[11px] text-slate-600">
                          {file.summary.tableCount > 0 ? (
                            <div className="space-y-0.5">
                              <div>
                                <strong className="text-slate-800">{file.summary.tableCount}</strong> tabel ·{' '}
                                <strong className="text-slate-800">{file.summary.medicineCount}</strong> obat ·{' '}
                                <strong className="text-slate-800">
                                  {file.summary.patientCount.toLocaleString('id-ID')}
                                </strong>{' '}
                                pasien
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {file.summary.transactionCount} transaksi · {file.summary.rmeCount} e-RME
                                {file.summary.supabasePatientsIncluded ? ' · +Supabase' : ''}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400 text-[10px]">Arsip JSON Latisha Farma</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-bold text-slate-700 whitespace-nowrap">
                          {formatBackupBytes(file.sizeBytes)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleDownloadFromFolder(file)}
                              disabled={isRowBusy || isRestoring}
                              title="Unduh file JSON ke komputer"
                              className="px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 font-bold text-[11px] inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-50"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Unduh</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRestoreFile(file)}
                              disabled={isRowBusy || isRestoring}
                              title="Pulihkan database dari berkas cadangan ini"
                              className="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold text-[11px] inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Pulihkan</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteFile(file)}
                              disabled={isRowBusy || isRestoring}
                              title="Hapus berkas cadangan dari folder Backups"
                              className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 transition cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Main Action Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* 1. EXPORT DATABASE */}
        <div className="bg-white p-6 rounded-3xl border-2 border-dashed border-sky-300 shadow-xs flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-sky-600 text-white flex items-center justify-center font-bold shadow-sm">
              <HardDriveDownload className="w-6 h-6" />
            </div>
            <div>
              <h4 className="font-black text-slate-900 text-base">
                Export Cadangan Database (Unduh ke Perangkat)
              </h4>
              <p className="text-xs text-slate-500 leading-relaxed mt-1">
                Unduh seluruh data operasional apotek (master obat, stok, kartu stok FEFO, penjualan POS, faktur pembelian PBF, retur, rekam medis SOAP, profil fasilitas, jadwal, dan daftar mitra) ke dalam berkas <strong className="text-slate-800">.json</strong> yang terstruktur rapi.
              </p>
            </div>

            <div className="p-3 bg-sky-50 rounded-2xl border border-sky-100 text-[11px] text-sky-950 space-y-1">
              <span className="font-bold flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-sky-700" />
                Format Data Terstandar
              </span>
              <p className="text-sky-800 text-[10px]">
                Berkas cadangan dapat disimpan di flashdisk, cloud drive, atau komputer cadangan untuk antisipasi kehilangan data perangkat.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleExportDatabase}
            disabled={isExporting || isRestoring}
            className="w-full py-3 bg-sky-700 hover:bg-sky-800 text-white font-extrabold rounded-2xl text-xs flex items-center justify-center gap-2 shadow-md transition cursor-pointer active:scale-98 disabled:opacity-50"
          >
            {isExporting ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <HardDriveDownload className="w-4 h-4" />
            )}
            <span>
              {isExporting && transferProgressText
                ? transferProgressText
                : 'Download Cadangan Database (.json)'}
            </span>
          </button>
        </div>

        {/* 2. IMPORT DATABASE */}
        <div className="bg-white p-6 rounded-3xl border-2 border-dashed border-indigo-300 shadow-xs flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-indigo-600 text-white flex items-center justify-center font-bold shadow-sm">
              <HardDriveUpload className="w-6 h-6" />
            </div>
            <div>
              <h4 className="font-black text-slate-900 text-base">
                Import &amp; Pulihkan Database (Restore)
              </h4>
              <p className="text-xs text-slate-500 leading-relaxed mt-1">
                Pulihkan seluruh data sistem dari berkas cadangan <strong className="text-slate-800">.json</strong> yang telah diekspor sebelumnya. Sistem akan memvalidasi keutuhan data dan memperbarui seluruh tabel lokal secara otomatis.
              </p>
            </div>

            <div className="p-3 bg-amber-50 rounded-2xl border border-amber-200 text-[11px] text-amber-950 space-y-1">
              <span className="font-bold flex items-center gap-1.5 text-amber-900">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                Perhatian Sebelum Pemulihan
              </span>
              <p className="text-amber-800 text-[10px]">
                Proses pemulihan akan menimpa data yang sedang aktif dengan data yang ada pada file cadangan. Disarankan mengunduh cadangan terbaru sebelum melakukan restore.
              </p>
            </div>

            {!isDemoMode() && (
              <label className="flex items-start gap-2.5 p-3 rounded-2xl bg-indigo-50/70 border border-indigo-200 text-[11px] text-indigo-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pushAllToSupabaseOnRestore}
                  onChange={(e) => setPushAllToSupabaseOnRestore(e.target.checked)}
                  className="mt-0.5 rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500"
                />
                <div>
                  <span className="font-extrabold block text-indigo-900">
                    Sekaligus dorong (Push) seluruh 30+ tabel ke Cloud Supabase aktif
                  </span>
                  <span className="text-[10px] text-indigo-700 leading-relaxed block mt-0.5">
                    Centang opsi ini saat memulihkan file .json ke proyek Supabase baru agar Master Obat, Pasien, Transaksi POS, RME, Kartu Stok, Faktur PBF, Opname, Jadwal, Absensi, Konsinyasi, dan Keuangan ikut masuk ke Cloud.
                  </span>
                </div>
              </label>
            )}
          </div>

          <div>
            <label className="w-full py-3 bg-indigo-700 hover:bg-indigo-800 text-white font-extrabold rounded-2xl text-xs flex items-center justify-center gap-2 shadow-md transition cursor-pointer active:scale-98">
              {isRestoring ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <HardDriveUpload className="w-4 h-4" />
              )}
              <span>
                {isRestoring && transferProgressText
                  ? transferProgressText
                  : 'Pilih Berkas Cadangan (.json)'}
              </span>
              <input
                type="file"
                accept=".json"
                onChange={handleImportDatabase}
                className="hidden"
                disabled={isRestoring || isPushingAllToCloud}
              />
            </label>
          </div>
        </div>
      </div>

      {/* SECTION: PENGATURAN HEMAT KUOTA SUPABASE & CACHE INDEXEDDB */}
      <div className="bg-white rounded-3xl border-2 border-indigo-200 shadow-xs overflow-hidden">
        <div className="p-6 bg-gradient-to-r from-indigo-950 via-slate-900 to-teal-950 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="p-3 bg-indigo-400/20 text-indigo-200 rounded-2xl border border-indigo-400/30 shrink-0">
              <Gauge className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="font-black text-base tracking-tight">
                  Pengaturan Hemat Kuota Supabase &amp; Cache IndexedDB
                </h4>
                <span className="px-2.5 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-200 border border-emerald-400/40">
                  Mode Aktif: {quotaSettings.mode === 'standar' ? 'Standar' : quotaSettings.mode === 'hemat' ? 'Hemat' : 'Ekstrem'}
                </span>
              </div>
              <p className="text-xs text-indigo-100/90 mt-1 leading-relaxed max-w-3xl">
                Mengatur seberapa hemat aplikasi melakukan sinkronisasi latar belakang, memisahkan jadwal data statis (staf, supplier, cabang, profil), serta mengamankan cache tabel besar di <strong>IndexedDB</strong> agar batas 5 MB browser tidak memicu unduh ulang penuh. Pembaruan aktif lintas perangkat tetap instan (0 detik) melalui sinyal siaran langsung.
              </p>
            </div>
          </div>
        </div>

        <div className="p-6 space-y-6">
          {quotaFeedback.type !== 'idle' && quotaFeedback.message && (
            <div
              className={`p-3.5 rounded-2xl border text-xs font-bold flex items-start gap-2.5 ${
                quotaFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {quotaFeedback.type === 'success' ? (
                <CheckCircle className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              )}
              <span>{quotaFeedback.message}</span>
            </div>
          )}

          {/* 1. Pilihan Mode Hemat Kuota */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h5 className="text-xs font-black uppercase tracking-wider text-slate-700">
                1. Pilih Mode Penghematan Kuota
              </h5>
              <span className="text-[11px] text-slate-500 font-semibold">
                Jeda cek menu: {Math.round(activeQuotaPolicy.dynamicTabCooldownMs / 60000 * 10) / 10} mnt · Data statis: {Math.round(activeQuotaPolicy.staticDomainCooldownMs / 60000)} mnt · Kembali ke tab: {Math.round(activeQuotaPolicy.returnHiddenThresholdMs / 60000)} mnt
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              {(
                [
                  {
                    id: 'standar' as SupabaseQuotaMode,
                    title: 'Standar',
                    badge: 'Responsif',
                    desc: 'Cek pasif tiap 1,5 menit, data statis tiap 15 menit, kembali ke tab setelah 1 menit, riwayat awal lengkap.'
                  },
                  {
                    id: 'hemat' as SupabaseQuotaMode,
                    title: 'Hemat (Rekomendasi)',
                    badge: 'Seimbang',
                    desc: 'Cek pasif tiap 3 menit, data statis tiap 45 menit, kembali ke tab setelah 3 menit, riwayat awal 180 hari.'
                  },
                  {
                    id: 'ekstrem' as SupabaseQuotaMode,
                    title: 'Ekstrem',
                    badge: 'Paling Irit',
                    desc: 'Cek pasif tiap 8 menit, data statis tiap 2 jam (1x/sesi), kembali ke tab setelah 5 menit, riwayat awal 90 hari.'
                  }
                ]
              ).map((opt) => {
                const isSelected = quotaSettings.mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectQuotaMode(opt.id)}
                    className={`text-left p-4 rounded-2xl border-2 transition cursor-pointer ${
                      isSelected
                        ? 'border-indigo-600 bg-indigo-50/70 shadow-xs'
                        : 'border-slate-200 bg-slate-50/50 hover:border-indigo-300 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="font-black text-sm text-slate-900">{opt.title}</span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                          isSelected
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {isSelected ? 'Aktif' : opt.badge}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Batas Tarikan Awal Data Riwayat + Status Cache IndexedDB */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-indigo-600" />
                <h5 className="text-xs font-black uppercase tracking-wider text-slate-800">
                  2. Batas Tarikan Awal Data Riwayat
                </h5>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Berlaku saat login pertama di perangkat baru atau setelah cache dibersihkan untuk tabel <strong>Transaksi, Kartu Stok, dan e-RME</strong>. Transaksi <strong>Piutang Belum Lunas / Kredit</strong> tetap ditarik 100% penuh meskipun melebihi batas hari.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(
                  [
                    { days: 90 as HistoryWindowOption, label: '90 Hari' },
                    { days: 180 as HistoryWindowOption, label: '180 Hari' },
                    { days: 365 as HistoryWindowOption, label: '1 Tahun' },
                    { days: 0 as HistoryWindowOption, label: 'Semua' }
                  ]
                ).map((item) => {
                  const active = quotaSettings.historyWindowDays === item.days;
                  return (
                    <button
                      key={item.days}
                      type="button"
                      onClick={() => handleSelectHistoryWindow(item.days)}
                      className={`py-2 px-2.5 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                        active
                          ? 'bg-indigo-700 text-white border-indigo-700 shadow-xs'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
              <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleTriggerLoadFullHistory}
                  disabled={isLoadingFullHistory || !onLoadFullHistory}
                  className="py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-extrabold rounded-xl text-xs flex items-center gap-2 shadow-xs transition cursor-pointer"
                >
                  {isLoadingFullHistory ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <HardDriveDownload className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isLoadingFullHistory
                      ? 'Memuat Seluruh Riwayat...'
                      : 'Muat Semua Riwayat Lengkap'}
                  </span>
                </button>
                {quotaSettings.fullHistoryLoadedAt && (
                  <span className="text-[10px] font-semibold text-emerald-700">
                    Terakhir dimuat penuh:{' '}
                    {new Date(quotaSettings.fullHistoryLoadedAt).toLocaleString('id-ID')}
                  </span>
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between space-y-3">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <HardDrive className="w-4 h-4 text-teal-600" />
                    <h5 className="text-xs font-black uppercase tracking-wider text-slate-800">
                      3. Cache Delta IndexedDB (Anti-Limit 5 MB)
                    </h5>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                      idbCacheStats?.supported
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {idbCacheStats?.supported ? 'Aktif' : 'Fallback Lokal'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Menyimpan salinan snapshot tabel besar (Obat, Transaksi, Kartu Stok, Pasien, e-RME) di kapasitas besar IndexedDB sehingga menekan <em>refresh</em> halaman hanya menarik baris yang berubah saja.
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <div className="bg-white rounded-xl border border-slate-200 p-2.5 text-center">
                    <div className="text-[10px] font-bold text-slate-500 uppercase">Tabel Tersimpan</div>
                    <div className="text-base font-black text-slate-900">
                      {idbCacheStats ? idbCacheStats.tableCount : '-'}
                    </div>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-2.5 text-center">
                    <div className="text-[10px] font-bold text-slate-500 uppercase">Total Baris</div>
                    <div className="text-base font-black text-indigo-700">
                      {idbCacheStats ? idbCacheStats.totalRows.toLocaleString('id-ID') : '-'}
                    </div>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-2.5 text-center">
                    <div className="text-[10px] font-bold text-slate-500 uppercase">Ukuran Cache</div>
                    <div className="text-base font-black text-teal-700">
                      {idbCacheStats ? formatBackupBytes(idbCacheStats.estimatedBytes) : '-'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void refreshIdbCacheStats()}
                  disabled={isLoadingIdbStats}
                  className="py-2 px-3 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 font-bold rounded-xl text-xs flex items-center gap-1.5 transition cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingIdbStats ? 'animate-spin' : ''}`} />
                  <span>Segarkan Status</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleResetDeltaCache()}
                  className="py-2 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold rounded-xl text-xs flex items-center gap-1.5 transition cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Cache Delta</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* SECTION: MIGRASI & PUSH 1-KLIK KE PROYEK SUPABASE BARU (ANTI-402 / PINDAH SERVER GRATIS) */}
      <div className="bg-white rounded-3xl border-2 border-emerald-200 shadow-xs overflow-hidden">
        <div className="p-6 bg-gradient-to-r from-emerald-900 via-teal-900 to-slate-900 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="p-3 bg-emerald-400/20 text-emerald-300 rounded-2xl border border-emerald-400/30 shrink-0">
              <CloudUpload className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="font-black text-base tracking-tight">
                  Migrasi &amp; Push 1-Klik ke Proyek Supabase Baru (Solusi Cepat Jika Kena Limit 402)
                </h4>
                <span className="px-2.5 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-200 border border-emerald-400/40">
                  Realtime-Lite Protected (5 Tabel Inti)
                </span>
              </div>
              <p className="text-xs text-emerald-100/90 mt-1 leading-relaxed max-w-3xl">
                Jika proyek Supabase lama dibatasi (<strong className="text-white">HTTP 402 Quota Restricted</strong>), Anda dapat membuat proyek Supabase Free baru (kuota kembali <strong>0 / 2.000.000</strong>) dan memindahkan <strong>seluruh 30+ tabel</strong> dalam 3 langkah mudah di bawah ini tanpa memerlukan <code className="px-1 py-0.5 rounded bg-black/30 font-mono">pg_dump</code>.
              </p>
            </div>
          </div>
        </div>

        <div className="p-6 space-y-5">
          {/* 3-Step Migration Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* LANGKAH 1: SALIN / DOWNLOAD MASTER SKEMA SQL LENGKAP */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 font-black text-[10px] uppercase tracking-wider">
                    Langkah 1 · Buat Tabel di Supabase Baru
                  </span>
                </div>
                <h5 className="font-black text-slate-900 text-sm">
                  Jalankan Master Skema SQL Lengkap (1x Paste)
                </h5>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Salin atau unduh skrip SQL gabungan seluruh <strong>30+ tabel Latisha Farma</strong>. Buka menu <strong>SQL Editor &rarr; New Query</strong> di dashboard proyek Supabase baru Anda, <em>Paste</em>, lalu klik <strong>Run</strong>.
                </p>
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[10px] text-emerald-900">
                  <strong>Sudah Termasuk Proteksi Realtime-Lite:</strong> Skrip ini otomatis membatasi publikasi <code className="font-mono font-bold">supabase_realtime</code> hanya pada 5 tabel antrean inti agar kuota pesan proyek baru hemat &gt;99,9%.
                </div>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={handleCopyMasterSql}
                  className="w-full py-2.5 px-3 bg-emerald-700 hover:bg-emerald-800 text-white font-extrabold rounded-xl text-xs flex items-center justify-center gap-2 shadow-xs transition cursor-pointer"
                >
                  {sqlCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>
                    {sqlCopied
                      ? 'Master SQL Tersalin ke Clipboard!'
                      : 'Salin Master Skema SQL Lengkap'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyFixPermissionSql}
                  className="w-full py-2 px-3 bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 font-extrabold rounded-xl text-[11px] flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  {fixPermSqlCopied ? <Check className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                  <span>
                    {fixPermSqlCopied
                      ? 'SQL Fix Permission Denied Tersalin!'
                      : 'Salin SQL Atasi "Permission Denied" (GRANT & RLS)'}
                  </span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadMasterSql}
                    className="flex-1 py-2 px-3 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-bold rounded-xl text-[11px] flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download File .SQL</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowMasterSqlPreview((prev) => !prev)}
                    className="py-2 px-3 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-bold rounded-xl text-[11px] transition cursor-pointer"
                  >
                    {showMasterSqlPreview ? 'Tutup SQL' : 'Lihat SQL'}
                  </button>
                </div>
              </div>
            </div>

            {/* LANGKAH 2: GANTI URL & ANON KEY PROYEK SUPABASE BARU */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <span className="inline-block px-2.5 py-1 rounded-lg bg-sky-100 text-sky-800 font-black text-[10px] uppercase tracking-wider">
                  Langkah 2 · Hubungkan Proyek Baru
                </span>
                <h5 className="font-black text-slate-900 text-sm">
                  Masukkan Project URL &amp; Key Supabase Baru
                </h5>
                <div className="space-y-2.5">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                      Supabase Project URL
                    </label>
                    <div className="relative">
                      <Server className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="url"
                        value={migrationUrl}
                        onChange={(e) => setMigrationUrl(e.target.value)}
                        placeholder="https://xxxx.supabase.co"
                        className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-800 outline-none focus:ring-2 focus:ring-sky-500"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                      Anon / Publishable Key
                    </label>
                    <div className="relative">
                      <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={migrationKey}
                        onChange={(e) => setMigrationKey(e.target.value)}
                        placeholder="eyJhbGci... atau sb_publishable_..."
                        className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-800 outline-none focus:ring-2 focus:ring-sky-500"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleSaveSupabaseProjectConfig}
                disabled={isPushingAllToCloud || isRestoring}
                className="w-full py-2.5 px-3 bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white font-extrabold rounded-xl text-xs flex items-center justify-center gap-2 shadow-xs transition cursor-pointer"
              >
                <Server className="w-4 h-4" />
                <span>Simpan &amp; Arahkan ke Server Ini</span>
              </button>
            </div>

            {/* LANGKAH 3: 1-KLIK PUSH SELURUH DATA KE SUPABASE */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <span className="inline-block px-2.5 py-1 rounded-lg bg-indigo-100 text-indigo-800 font-black text-[10px] uppercase tracking-wider">
                  Langkah 3 · Push Seluruh Data ke Cloud
                </span>
                <h5 className="font-black text-slate-900 text-sm">
                  Dorong Seluruh Data ke Supabase Baru (1-Klik)
                </h5>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Mengunggah seluruh data yang sedang aktif di aplikasi ini (<strong>{medicineCount.toLocaleString('id-ID')} Obat</strong>, <strong>{localPatientCount.toLocaleString('id-ID')} Pasien Lokal</strong>, <strong>{transactionCount.toLocaleString('id-ID')} Transaksi POS</strong>, <strong>{rmeCount.toLocaleString('id-ID')} e-RME</strong>, Kartu Stok, Faktur PBF, Pegawai, Jadwal, Absensi, Konsinyasi, &amp; Profil) langsung ke proyek Supabase tujuan.
                </p>
                <p className="text-[10px] text-slate-500">
                  <em>Tips:</em> Anda juga dapat langsung mengunggah file <code className="font-mono font-bold">.json</code> pada kotak <strong>Import &amp; Pulihkan Database</strong> di atas (atau klik tombol <strong>Pulihkan</strong> dari tabel folder <code className="font-mono font-bold">Backups/</code>) untuk mengisi Supabase baru.
                </p>
              </div>

              <div className="space-y-2">
                {isPushingAllToCloud && cloudPushProgress && (
                  <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 space-y-1.5">
                    <div className="flex items-center justify-between text-[10px] font-bold text-indigo-900">
                      <span className="truncate">{cloudPushProgress.label}</span>
                      <span>
                        {cloudPushProgress.stepIndex}/{cloudPushProgress.totalSteps} ({cloudPushProgress.percent}%)
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-indigo-200 overflow-hidden">
                      <div
                        className="h-full bg-indigo-600 transition-all duration-200"
                        style={{ width: `${cloudPushProgress.percent}%` }}
                      />
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handlePushAllActiveDataToSupabase}
                  disabled={isPushingAllToCloud || isRestoring || isDemoMode()}
                  className="w-full py-2.5 px-3 bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 text-white font-extrabold rounded-xl text-xs flex items-center justify-center gap-2 shadow-xs transition cursor-pointer"
                >
                  {isPushingAllToCloud ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <CloudUpload className="w-4 h-4" />
                  )}
                  <span>
                    {isPushingAllToCloud
                      ? 'Sedang Mendorong Data ke Supabase...'
                      : 'Push Seluruh Data Aplikasi ke Supabase'}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* SQL Preview Drawer */}
          {showMasterSqlPreview && (
            <div className="rounded-2xl border border-slate-300 bg-slate-950 text-slate-100 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-emerald-400">
                  Preview Master Skema SQL Lengkap (30+ Tabel + Realtime-Lite 5 Tabel Inti)
                </span>
                <button
                  type="button"
                  onClick={() => setShowMasterSqlPreview(false)}
                  className="text-xs text-slate-400 hover:text-white cursor-pointer"
                >
                  Tutup
                </button>
              </div>
              <textarea
                readOnly
                value={getCompleteSupabaseMasterSqlSchema()}
                rows={12}
                className="w-full rounded-xl bg-slate-900 border border-slate-800 p-3 font-mono text-[11px] text-emerald-200 outline-none"
              />
            </div>
          )}

          {/* Detailed Per-Module Push Report */}
          {cloudPushResult && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {cloudPushResult.missingTablesCount === 0 && cloudPushResult.failedStepsCount === 0 ? (
                    <CheckCircle className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                  )}
                  <h6 className="font-black text-xs text-slate-900">
                    Hasil Sinkronisasi / Push ke Supabase ({cloudPushResult.targetUrl})
                  </h6>
                </div>
                <span className="text-[11px] font-bold text-slate-700">
                  Total: {cloudPushResult.totalRowsPushed.toLocaleString('id-ID')} baris pada{' '}
                  {cloudPushResult.totalTablesProcessed} modul
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-1">
                {cloudPushResult.steps.map((st) => (
                  <div
                    key={st.key}
                    className={`p-2.5 rounded-xl border text-[11px] flex items-center justify-between gap-2 ${
                      st.success
                        ? 'bg-white border-emerald-200 text-slate-800'
                        : st.needsTableSetup
                        ? 'bg-amber-50 border-amber-300 text-amber-950'
                        : 'bg-rose-50 border-rose-300 text-rose-950'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-bold truncate" title={st.label}>
                        {st.label}
                      </div>
                      {!st.success && (
                        <div className="text-[10px] text-rose-700 truncate" title={st.error}>
                          {st.needsTableSetup ? 'Tabel belum dibuat (jalankan Master SQL)' : st.error}
                        </div>
                      )}
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 font-mono font-bold text-[10px] shrink-0">
                      {st.rowCount.toLocaleString('id-ID')} baris
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Pedoman Pemeliharaan Database */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs text-xs space-y-3">
        <h5 className="font-black text-slate-800 text-xs uppercase tracking-wider flex items-center gap-2">
          <FileJson className="w-4 h-4 text-slate-600" />
          <span>Panduan Pengelolaan Cadangan Database Kefarmasian</span>
        </h5>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-slate-600">
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
            <strong className="text-slate-800 block text-[11px]">1. Backup Otomatis Harian</strong>
            <p className="text-[11px] leading-relaxed">
              Setiap kali akun APJ / Owner login pertama kali di hari baru, sistem otomatis membuat arsip JSON di folder <span className="font-mono">{BACKUPS_FOLDER_NAME}/</span> browser storage.
            </p>
          </div>
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
            <strong className="text-slate-800 block text-[11px]">2. Penyimpanan Eksternal</strong>
            <p className="text-[11px] leading-relaxed">
              Unduh secara berkala file JSON dari folder <span className="font-mono">{BACKUPS_FOLDER_NAME}/</span> ke flashdisk atau cloud drive terpisah untuk antisipasi kerusakan perangkat.
            </p>
          </div>
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
            <strong className="text-slate-800 block text-[11px]">3. Keamanan Data Pasien</strong>
            <p className="text-[11px] leading-relaxed">
              Berkas cadangan memuat data rekam medis pasien yang bersifat rahasia kedokteran. Jaga kerahasiaan file cadangan sesuai Permenkes RME.
            </p>
          </div>
        </div>
      </div>

      {/* Inline Confirmation Modal: Restore from Folder 'Backups' */}
      {confirmRestoreFile && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-amber-100 text-amber-700 rounded-2xl shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-black text-slate-900 text-sm">
                  Pulihkan Database dari Folder {BACKUPS_FOLDER_NAME}/?
                </h4>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Seluruh data aktif saat ini akan ditimpa dengan isi berkas cadangan:
                </p>
                <div className="mt-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 break-all">
                  {confirmRestoreFile.folderPath}
                </div>
                <p className="text-[11px] text-slate-500 mt-1.5">
                  Dibuat pada {formatDateTimeID(confirmRestoreFile.createdAt)} ({formatBackupBytes(confirmRestoreFile.sizeBytes)})
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmRestoreFile(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer transition"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmRestoreFromFolder}
                className="px-4 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white font-extrabold text-xs cursor-pointer transition shadow-sm"
              >
                Ya, Pulihkan Sekarang
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inline Confirmation Modal: Delete from Folder 'Backups' */}
      {confirmDeleteFile && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-rose-100 text-rose-700 rounded-2xl shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-black text-slate-900 text-sm">
                  Hapus Berkas Cadangan?
                </h4>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Berkas cadangan berikut akan dihapus permanen dari browser storage:
                </p>
                <div className="mt-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 font-mono text-[11px] text-rose-900 break-all">
                  {confirmDeleteFile.folderPath}
                </div>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteFile(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer transition"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteFromFolder}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs cursor-pointer transition shadow-sm"
              >
                Hapus Berkas
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
