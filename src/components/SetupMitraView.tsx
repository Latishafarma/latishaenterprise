import React, { useState, useMemo, useEffect } from 'react';
import {
  Handshake,
  Search,
  Plus,
  Building,
  Phone,
  FileBadge,
  MapPin,
  Edit2,
  Trash2,
  X,
  CheckCircle,
  Building2,
  User,
  Database,
  RefreshCw,
  Code,
  Copy,
  Check,
  AlertCircle,
  CheckCircle2,
  Upload,
  FileText,
  Image as ImageIcon,
  Eye,
  Download,
  ShieldCheck,
  Clock,
  XCircle,
  Bell,
  ExternalLink,
  Globe,
  AlertTriangle,
  Layers
} from 'lucide-react';
import { Mitra, MitraValidationStatus } from '../types';
import {
  SUPABASE_MITRA_SQL_SCHEMA,
  DEFAULT_MITRA_TABLE,
  getSupabaseConfig,
  setSupabaseConfig,
  fetchMitraLicenseFileByIdFromSupabase,
  resetMitraStorageAvailabilityCache
} from '../utils/supabaseClient';
import { useIsOwnerAdmin } from '../utils/roleAccess';
import {
  processMitraLicenseFile,
  isPdfLicenseFile,
  cacheMitraLicenseFile,
  getCachedMitraLicenseFile,
  createLicensePreviewObjectUrl
} from '../utils/mitraLicenseFile';
import {
  detectDuplicateMitraGroups,
  findDuplicateMitra,
  normalizeMitraPhone,
  DuplicateMitraGroup
} from '../utils/mitraDedupeHelper';

interface SetupMitraViewProps {
  mitraList: Mitra[];
  onAddMitra: (mitra: Mitra) => void;
  onUpdateMitra: (mitra: Mitra) => void;
  onDeleteMitra: (id: string) => void;
  onSyncSupabase?: () => Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }>;
  isDemoSandbox?: boolean;
  validatorName?: string;
}

export const SetupMitraView: React.FC<SetupMitraViewProps> = ({
  mitraList,
  onAddMitra,
  onUpdateMitra,
  onDeleteMitra,
  onSyncSupabase,
  isDemoSandbox = false,
  validatorName = 'APJ / Admin Apotek'
}) => {
  const isOwnerAdmin = useIsOwnerAdmin();
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | MitraValidationStatus>('all');
  const [showModal, setShowModal] = useState(false);
  const [editingMitra, setEditingMitra] = useState<Mitra | null>(null);
  const [formError, setFormError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);

  // Validation modal state
  const [validationTarget, setValidationTarget] = useState<Mitra | null>(null);
  const [rejectionReasonInput, setRejectionReasonInput] = useState('');
  const [showRejectInput, setShowRejectInput] = useState(false);

  // Supabase sync & schema UI states
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncToast, setSyncToast] = useState<{
    type: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);
  const [showSchemaModal, setShowSchemaModal] = useState(false);
  const [copiedSchema, setCopiedSchema] = useState(false);
  const [mitraTableInput, setMitraTableInput] = useState(() => getSupabaseConfig().mitraTable);

  // Form state
  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    licenseNo: '',
    licenseFileUrl: '',
    licenseFileName: '',
    licenseFileType: '',
    licenseUploadedAt: '',
    address: '',
    category: 'Klinik Pratama' as Mitra['category'],
    picName: '',
    validationStatus: 'Tervalidasi' as MitraValidationStatus
  });
  const [isProcessingLicenseFile, setIsProcessingLicenseFile] = useState(false);
  const [previewLicenseMitra, setPreviewLicenseMitra] = useState<Mitra | null>(null);
  const [loadingLicenseMitraId, setLoadingLicenseMitraId] = useState<string | null>(null);
  const [lazyLoadedFiles, setLazyLoadedFiles] = useState<
    Record<string, { dataUrl: string; fileName?: string; fileType?: string; uploadedAt?: string }>
  >({});
  const [copiedMitraId, setCopiedMitraId] = useState<string | null>(null);

  const hasLicenseFileMeta = (m: Mitra): boolean =>
    Boolean(m.licenseFileUrl || m.licenseFileName || m.licenseFileType);

  // Enrich mitraList with per-ID cached / lazy-loaded license file fallback so uploaded files never disappear
  const enrichedMitraList = useMemo(() => {
    return mitraList.map((m) => {
      if (m.licenseFileUrl) {
        return m;
      }
      const lazy = lazyLoadedFiles[m.id];
      if (lazy && lazy.dataUrl) {
        return {
          ...m,
          licenseFileUrl: lazy.dataUrl,
          licenseFileName: m.licenseFileName || lazy.fileName,
          licenseFileType: m.licenseFileType || lazy.fileType,
          licenseUploadedAt: m.licenseUploadedAt || lazy.uploadedAt
        };
      }
      const cached = getCachedMitraLicenseFile(m.id);
      if (cached && cached.dataUrl) {
        return {
          ...m,
          licenseFileUrl: cached.dataUrl,
          licenseFileName: m.licenseFileName || cached.fileName,
          licenseFileType: m.licenseFileType || cached.fileType,
          licenseUploadedAt: m.licenseUploadedAt || cached.uploadedAt
        };
      }
      return m;
    });
  }, [mitraList, lazyLoadedFiles]);

  const resolveMitraWithLicenseFile = async (mitra: Mitra): Promise<Mitra> => {
    if (mitra.licenseFileUrl) return mitra;
    const cached = getCachedMitraLicenseFile(mitra.id);
    if (cached?.dataUrl) {
      return {
        ...mitra,
        licenseFileUrl: cached.dataUrl,
        licenseFileName: mitra.licenseFileName || cached.fileName,
        licenseFileType: mitra.licenseFileType || cached.fileType,
        licenseUploadedAt: mitra.licenseUploadedAt || cached.uploadedAt
      };
    }
    if (isDemoSandbox || !hasLicenseFileMeta(mitra)) return mitra;

    setLoadingLicenseMitraId(mitra.id);
    try {
      const fetched = await fetchMitraLicenseFileByIdFromSupabase(mitra.id);
      if (fetched.licenseFileUrl) {
        cacheMitraLicenseFile(mitra.id, {
          dataUrl: fetched.licenseFileUrl,
          fileName: fetched.licenseFileName || mitra.licenseFileName || 'izin-fasilitas',
          fileType: fetched.licenseFileType || mitra.licenseFileType || '',
          uploadedAt: fetched.licenseUploadedAt || mitra.licenseUploadedAt || new Date().toISOString()
        });
        setLazyLoadedFiles((prev) => ({
          ...prev,
          [mitra.id]: {
            dataUrl: fetched.licenseFileUrl!,
            fileName: fetched.licenseFileName || mitra.licenseFileName,
            fileType: fetched.licenseFileType || mitra.licenseFileType,
            uploadedAt: fetched.licenseUploadedAt || mitra.licenseUploadedAt
          }
        }));
        return {
          ...mitra,
          licenseFileUrl: fetched.licenseFileUrl,
          licenseFileName: fetched.licenseFileName || mitra.licenseFileName,
          licenseFileType: fetched.licenseFileType || mitra.licenseFileType,
          licenseUploadedAt: fetched.licenseUploadedAt || mitra.licenseUploadedAt
        };
      }
      if (fetched.error) {
        setSyncToast({ type: 'error', message: `Gagal memuat file izin: ${fetched.error}` });
      }
    } finally {
      setLoadingLicenseMitraId((curr) => (curr === mitra.id ? null : curr));
    }
    return mitra;
  };

  const handleOpenPreviewLicense = async (mitra: Mitra) => {
    const resolved = await resolveMitraWithLicenseFile(mitra);
    if (resolved.licenseFileUrl) {
      setPreviewLicenseMitra(resolved);
    } else {
      setSyncToast({
        type: 'warning',
        message: `File izin untuk "${mitra.name}" belum tersedia di server.`
      });
    }
  };

  // Cache any Mitra that already has licenseFileUrl in memory
  useEffect(() => {
    mitraList.forEach((m) => {
      if (m.id && m.licenseFileUrl) {
        cacheMitraLicenseFile(m.id, {
          dataUrl: m.licenseFileUrl,
          fileName: m.licenseFileName || 'izin-fasilitas',
          fileType: m.licenseFileType || '',
          uploadedAt: m.licenseUploadedAt || new Date().toISOString()
        });
      }
    });
  }, [mitraList]);

  // Object URL for preview modal (converts base64 PDF/image to Blob URL so iframe never blocks data: URL)
  const previewObject = useMemo(() => {
    if (!previewLicenseMitra?.licenseFileUrl) return { url: '', revoke: () => {} };
    return createLicensePreviewObjectUrl(
      previewLicenseMitra.licenseFileUrl,
      previewLicenseMitra.licenseFileType,
      previewLicenseMitra.licenseFileName
    );
  }, [previewLicenseMitra]);
  const previewObjectUrl = previewObject.url;

  useEffect(() => {
    return () => {
      previewObject.revoke();
    };
  }, [previewObject]);

  // Object URL for validation modal
  const validationObject = useMemo(() => {
    if (!validationTarget?.licenseFileUrl) return { url: '', revoke: () => {} };
    return createLicensePreviewObjectUrl(
      validationTarget.licenseFileUrl,
      validationTarget.licenseFileType,
      validationTarget.licenseFileName
    );
  }, [validationTarget]);
  const validationObjectUrl = validationObject.url;

  useEffect(() => {
    return () => {
      validationObject.revoke();
    };
  }, [validationObject]);

  // Object URL for form modal PDF preview
  const formPreviewObject = useMemo(() => {
    if (!formData.licenseFileUrl) return { url: '', revoke: () => {} };
    return createLicensePreviewObjectUrl(
      formData.licenseFileUrl,
      formData.licenseFileType,
      formData.licenseFileName
    );
  }, [formData.licenseFileUrl, formData.licenseFileType, formData.licenseFileName]);
  const formPreviewObjectUrl = formPreviewObject.url;

  useEffect(() => {
    return () => {
      formPreviewObject.revoke();
    };
  }, [formPreviewObject]);

  const getEffectiveStatus = (m: Mitra): MitraValidationStatus => {
    if (m.validationStatus === 'Pending' || m.validationStatus === 'Ditolak' || m.validationStatus === 'Tervalidasi') {
      return m.validationStatus;
    }
    return 'Tervalidasi';
  };

  const pendingMitraList = useMemo(
    () => enrichedMitraList.filter((m) => getEffectiveStatus(m) === 'Pending'),
    [enrichedMitraList]
  );

  const duplicateGroups = useMemo(
    () => detectDuplicateMitraGroups(enrichedMitraList),
    [enrichedMitraList]
  );

  const totalDuplicateRows = useMemo(
    () => duplicateGroups.reduce((sum, g) => sum + g.duplicates.length, 0),
    [duplicateGroups]
  );

  const handleMergeDuplicateGroup = (group: DuplicateMitraGroup) => {
    const primaryChanged =
      group.mergedPrimary.phone !== group.primary.phone ||
      group.mergedPrimary.picName !== group.primary.picName ||
      group.mergedPrimary.address !== group.primary.address ||
      group.mergedPrimary.licenseFileUrl !== group.primary.licenseFileUrl;

    if (primaryChanged) {
      if (group.mergedPrimary.licenseFileUrl?.startsWith('data:')) {
        cacheMitraLicenseFile(group.mergedPrimary.id, {
          dataUrl: group.mergedPrimary.licenseFileUrl,
          fileName: group.mergedPrimary.licenseFileName || 'izin-fasilitas',
          fileType: group.mergedPrimary.licenseFileType || '',
          uploadedAt: group.mergedPrimary.licenseUploadedAt || new Date().toISOString()
        });
      }
      onUpdateMitra(group.mergedPrimary);
    }

    const removedIds = group.duplicates.map((d) => d.id);
    removedIds.forEach((dupId) => onDeleteMitra(dupId));

    setSyncToast({
      type: 'success',
      message: isDemoSandbox
        ? `Duplikat "${group.mergedPrimary.name}" dibersihkan (${removedIds.join(', ')} dihapus, ID utama ${group.mergedPrimary.id} dipertahankan).`
        : `Duplikat "${group.mergedPrimary.name}" berhasil dibersihkan secara lokal & di Supabase (${removedIds.join(', ')} dihapus, ID utama ${group.mergedPrimary.id} dipertahankan).`
    });
  };

  const handleMergeAllDuplicates = () => {
    if (duplicateGroups.length === 0) return;
    let totalRemoved = 0;
    duplicateGroups.forEach((group) => {
      const primaryChanged =
        group.mergedPrimary.phone !== group.primary.phone ||
        group.mergedPrimary.picName !== group.primary.picName ||
        group.mergedPrimary.address !== group.primary.address ||
        group.mergedPrimary.licenseFileUrl !== group.primary.licenseFileUrl;

      if (primaryChanged) {
        onUpdateMitra(group.mergedPrimary);
      }
      group.duplicates.forEach((dup) => {
        onDeleteMitra(dup.id);
        totalRemoved += 1;
      });
    });

    setSyncToast({
      type: 'success',
      message: isDemoSandbox
        ? `${totalRemoved} entri mitra duplikat berhasil dibersihkan dari Mode Demo.`
        : `${totalRemoved} entri mitra duplikat berhasil dibersihkan & disinkronkan ke Supabase.`
    });
  };

  const statusCounts = useMemo(() => {
    let pending = 0;
    let validated = 0;
    let rejected = 0;
    enrichedMitraList.forEach((m) => {
      const st = getEffectiveStatus(m);
      if (st === 'Pending') pending++;
      else if (st === 'Ditolak') rejected++;
      else validated++;
    });
    return {
      all: enrichedMitraList.length,
      Pending: pending,
      Tervalidasi: validated,
      Ditolak: rejected
    };
  }, [enrichedMitraList]);

  const filteredMitra = useMemo(() => {
    return enrichedMitraList.filter((m) => {
      if (categoryFilter !== 'all' && m.category !== categoryFilter) {
        return false;
      }
      const st = getEffectiveStatus(m);
      if (statusFilter !== 'all' && st !== statusFilter) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const matchName = m.name.toLowerCase().includes(q);
        const matchId = m.id.toLowerCase().includes(q);
        const matchPhone = m.phone.toLowerCase().includes(q);
        const matchLicense = m.licenseNo.toLowerCase().includes(q);
        const matchAddress = m.address.toLowerCase().includes(q);
        const matchPic = (m.picName || '').toLowerCase().includes(q);
        return matchName || matchId || matchPhone || matchLicense || matchAddress || matchPic;
      }
      return true;
    });
  }, [enrichedMitraList, searchTerm, categoryFilter, statusFilter]);

  const handleOpenAddModal = () => {
    setEditingMitra(null);
    setFormError('');
    setFormData({
      name: '',
      phone: '',
      licenseNo: '',
      licenseFileUrl: '',
      licenseFileName: '',
      licenseFileType: '',
      licenseUploadedAt: '',
      address: '',
      category: 'Klinik Pratama',
      picName: '',
      validationStatus: 'Tervalidasi'
    });
    setShowModal(true);
  };

  const handleOpenEditModal = (mitra: Mitra) => {
    setEditingMitra(mitra);
    setFormError('');
    setFormData({
      name: mitra.name,
      phone: mitra.phone,
      licenseNo: mitra.licenseNo,
      licenseFileUrl: mitra.licenseFileUrl || '',
      licenseFileName: mitra.licenseFileName || '',
      licenseFileType: mitra.licenseFileType || '',
      licenseUploadedAt: mitra.licenseUploadedAt || '',
      address: mitra.address,
      category: mitra.category || 'Klinik Pratama',
      picName: mitra.picName || '',
      validationStatus: getEffectiveStatus(mitra)
    });
    setShowModal(true);
    if (!mitra.licenseFileUrl && hasLicenseFileMeta(mitra)) {
      resolveMitraWithLicenseFile(mitra).then((resolved) => {
        if (resolved.licenseFileUrl) {
          setEditingMitra((curr) => (curr && curr.id === resolved.id ? resolved : curr));
          setFormData((prev) => ({
            ...prev,
            licenseFileUrl: prev.licenseFileUrl || resolved.licenseFileUrl || '',
            licenseFileName: prev.licenseFileName || resolved.licenseFileName || '',
            licenseFileType: prev.licenseFileType || resolved.licenseFileType || '',
            licenseUploadedAt: prev.licenseUploadedAt || resolved.licenseUploadedAt || ''
          }));
        }
      });
    }
  };

  const handleOpenValidationModal = (mitra: Mitra) => {
    setValidationTarget(mitra);
    setRejectionReasonInput(mitra.rejectionReason || '');
    setShowRejectInput(false);
    if (!mitra.licenseFileUrl && hasLicenseFileMeta(mitra)) {
      resolveMitraWithLicenseFile(mitra).then((resolved) => {
        if (resolved.licenseFileUrl) {
          setValidationTarget((curr) => (curr && curr.id === resolved.id ? resolved : curr));
        }
      });
    }
  };

  const handleApproveMitraValidation = (mitra: Mitra) => {
    const nowIso = new Date().toISOString();
    const updated: Mitra = {
      ...mitra,
      validationStatus: 'Tervalidasi',
      validatedAt: nowIso,
      validatedBy: validatorName,
      rejectionReason: undefined
    };
    if (updated.licenseFileUrl) {
      cacheMitraLicenseFile(updated.id, {
        dataUrl: updated.licenseFileUrl,
        fileName: updated.licenseFileName || 'izin-fasilitas',
        fileType: updated.licenseFileType || '',
        uploadedAt: updated.licenseUploadedAt || nowIso
      });
    }
    onUpdateMitra(updated);
    setValidationTarget(null);
    setSyncToast({
      type: 'success',
      message: `Pendaftaran mitra "${updated.name}" (${updated.id}) berhasil divalidasi & diaktifkan oleh ${validatorName}.`
    });
  };

  const handleRejectMitraValidation = (mitra: Mitra) => {
    const reason = rejectionReasonInput.trim() || 'Dokumen izin fasilitas belum sesuai / tidak terbaca jelas.';
    const nowIso = new Date().toISOString();
    const updated: Mitra = {
      ...mitra,
      validationStatus: 'Ditolak',
      validatedAt: nowIso,
      validatedBy: validatorName,
      rejectionReason: reason
    };
    onUpdateMitra(updated);
    setValidationTarget(null);
    setShowRejectInput(false);
    setRejectionReasonInput('');
    setSyncToast({
      type: 'warning',
      message: `Pendaftaran mitra "${updated.name}" (${updated.id}) ditolak dengan catatan: "${reason}".`
    });
  };

  const handleSelectLicenseFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError('');
    setIsProcessingLicenseFile(true);
    try {
      const processed = await processMitraLicenseFile(file);
      setFormData((prev) => ({
        ...prev,
        licenseFileUrl: processed.dataUrl,
        licenseFileName: processed.fileName,
        licenseFileType: processed.fileType,
        licenseUploadedAt: processed.uploadedAt
      }));
    } catch (err: any) {
      setFormError(err?.message || 'Gagal memproses file izin fasilitas.');
    } finally {
      setIsProcessingLicenseFile(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim() || !formData.phone.trim() || !formData.licenseNo.trim() || !formData.address.trim()) {
      setFormError('Harap lengkapi semua kolom wajib (Nama Faskes, No. Tlp, No. Izin, Alamat).');
      return;
    }
    if (!formData.licenseFileUrl) {
      setFormError('File izin fasilitas (format PDF atau JPG/PNG) wajib diunggah sebelum menyimpan data mitra.');
      return;
    }

    const duplicateHit = findDuplicateMitra(
      {
        phone: formData.phone,
        licenseNo: formData.licenseNo,
        excludeId: editingMitra?.id
      },
      enrichedMitraList
    );
    if (duplicateHit) {
      const fieldLabel =
        duplicateHit.reason === 'both'
          ? 'No. Telepon dan No. Izin'
          : duplicateHit.reason === 'phone'
            ? 'No. Telepon'
            : 'No. Izin Fasilitas';
      setFormError(
        `${fieldLabel} sudah digunakan oleh Mitra "${duplicateHit.match.name}" (${duplicateHit.match.id}). Edit data yang sudah ada agar tidak terjadi duplikasi.`
      );
      return;
    }

    setFormError('');
    const nowIso = new Date().toISOString();
    const normalizedPhone = normalizeMitraPhone(formData.phone) || formData.phone.trim();
    if (editingMitra) {
      const updated: Mitra = {
        ...editingMitra,
        name: formData.name.trim(),
        phone: normalizedPhone,
        licenseNo: formData.licenseNo.trim(),
        licenseFileUrl: formData.licenseFileUrl,
        licenseFileName: formData.licenseFileName || 'izin-fasilitas',
        licenseFileType: formData.licenseFileType || undefined,
        licenseUploadedAt: formData.licenseUploadedAt || nowIso,
        address: formData.address.trim(),
        category: formData.category,
        picName: formData.picName.trim(),
        validationStatus: formData.validationStatus,
        validatedAt:
          formData.validationStatus === 'Tervalidasi'
            ? editingMitra.validatedAt || nowIso
            : editingMitra.validatedAt,
        validatedBy:
          formData.validationStatus === 'Tervalidasi'
            ? editingMitra.validatedBy || validatorName
            : editingMitra.validatedBy
      };
      cacheMitraLicenseFile(updated.id, {
        dataUrl: updated.licenseFileUrl!,
        fileName: updated.licenseFileName || 'izin-fasilitas',
        fileType: updated.licenseFileType || '',
        uploadedAt: updated.licenseUploadedAt || nowIso
      });
      onUpdateMitra(updated);
      setSyncToast({
        type: 'success',
        message: isDemoSandbox
          ? `Perubahan mitra "${updated.name}" disimpan ke Mode Demo.`
          : `Perubahan mitra "${updated.name}" disimpan & disinkronkan ke Supabase.`
      });
    } else {
      const randTwo = Math.floor(10 + Math.random() * 90);
      const newMitra: Mitra = {
        id: `MTR-${String(Date.now()).slice(-4)}${randTwo}`,
        name: formData.name.trim(),
        phone: normalizedPhone,
        licenseNo: formData.licenseNo.trim(),
        licenseFileUrl: formData.licenseFileUrl,
        licenseFileName: formData.licenseFileName || 'izin-fasilitas',
        licenseFileType: formData.licenseFileType || undefined,
        licenseUploadedAt: formData.licenseUploadedAt || nowIso,
        address: formData.address.trim(),
        category: formData.category,
        picName: formData.picName.trim(),
        createdAt: nowIso.split('T')[0],
        validationStatus: 'Tervalidasi',
        registrationSource: 'ADMIN',
        validatedAt: nowIso,
        validatedBy: validatorName
      };
      cacheMitraLicenseFile(newMitra.id, {
        dataUrl: newMitra.licenseFileUrl!,
        fileName: newMitra.licenseFileName || 'izin-fasilitas',
        fileType: newMitra.licenseFileType || '',
        uploadedAt: newMitra.licenseUploadedAt || nowIso
      });
      onAddMitra(newMitra);
      setSyncToast({
        type: 'success',
        message: isDemoSandbox
          ? `Mitra baru "${newMitra.name}" disimpan ke Mode Demo.`
          : `Mitra baru "${newMitra.name}" disimpan & disinkronkan ke Supabase.`
      });
    }

    setShowModal(false);
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    onDeleteMitra(deleteTarget.id);
    setSyncToast({
      type: 'success',
      message: isDemoSandbox
        ? `Mitra "${deleteTarget.name}" dihapus dari Mode Demo.`
        : `Mitra "${deleteTarget.name}" dihapus secara lokal & di Supabase.`
    });
    setDeleteTarget(null);
  };

  const handleRunSupabaseSync = async () => {
    if (!onSyncSupabase) return;
    setIsSyncing(true);
    setSyncToast(null);
    resetMitraStorageAvailabilityCache();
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
          message: `Sinkronisasi 2-arah berhasil! Total ${res.count ?? mitraList.length} data faskes mitra tersinkron dengan Supabase.`
        });
      } else if (res.needsTableSetup) {
        setSyncToast({
          type: 'warning',
          message: 'Tabel "mitra" di Supabase belum dibuat atau RLS belum aktif. Klik "Skema SQL Supabase" untuk menyalin DDL tabel.'
        });
        setShowSchemaModal(true);
      } else {
        setSyncToast({
          type: 'error',
          message: res.error || 'Gagal menyinkronkan data mitra ke Supabase.'
        });
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSaveTableName = (e: React.FormEvent) => {
    e.preventDefault();
    if (isDemoSandbox) return;
    const cleaned = mitraTableInput.trim() || DEFAULT_MITRA_TABLE;
    setMitraTableInput(cleaned);
    setSupabaseConfig({ mitraTable: cleaned });
    handleRunSupabaseSync();
  };

  const handleCopySchema = () => {
    navigator.clipboard?.writeText(SUPABASE_MITRA_SQL_SCHEMA).then(() => {
      setCopiedSchema(true);
      setTimeout(() => setCopiedSchema(false), 2500);
    }).catch(() => {});
  };

  return (
    <div className="space-y-6">
      {/* Header Card */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="p-2 bg-emerald-50 text-emerald-600 rounded-xl">
              <Handshake className="w-5 h-5" />
            </span>
            <h1 className="text-xl font-black text-slate-800 tracking-tight">
              Master Data Mitra (Fasilitas Kesehatan)
            </h1>
            {isDemoSandbox ? (
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                Mode Demo (Lokal)
              </span>
            ) : (
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                <Database className="w-3 h-3" />
                Supabase Live 2-Arah
              </span>
            )}
            {pendingMitraList.length > 0 && (
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-500 text-white flex items-center gap-1 shadow-2xs animate-pulse">
                <Bell className="w-3 h-3" />
                {pendingMitraList.length} Menunggu Validasi
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Pengelolaan direktori mitra klinik, apotek rekanan, praktik mandiri dokter, verifikasi file izin operasional, dan validasi pendaftaran Portal Mitra.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onSyncSupabase && (
            <button
              type="button"
              onClick={handleRunSupabaseSync}
              disabled={isSyncing}
              className="flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 rounded-xl font-bold text-xs transition disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Menyinkronkan...' : 'Sinkronkan Supabase'}</span>
            </button>
          )}

          {isOwnerAdmin && (
            <button
              type="button"
              onClick={() => {
                setMitraTableInput(getSupabaseConfig().mitraTable);
                setShowSchemaModal(true);
              }}
              className="flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded-xl font-bold text-xs transition cursor-pointer"
            >
              <Code className="w-3.5 h-3.5" />
              <span>Skema SQL Supabase</span>
            </button>
          )}

          <button
            onClick={handleOpenAddModal}
            className="flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs shadow-md transition-all active:scale-95 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Mitra Baru</span>
          </button>
        </div>
      </div>

      {/* Deteksi & Pembersihan Data Mitra Duplikat */}
      {duplicateGroups.length > 0 && (
        <div className="bg-rose-50/90 border-2 border-rose-300 rounded-2xl p-4 shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start sm:items-center gap-2.5">
              <div className="p-2.5 rounded-xl bg-rose-600 text-white shrink-0 shadow-xs">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-black text-rose-950">
                    Terdeteksi {totalDuplicateRows} Data Mitra Duplikat ({duplicateGroups.length} Faskes)
                  </h2>
                  <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-black uppercase tracking-wider">
                    No. Telepon / No. Izin Sama
                  </span>
                </div>
                <p className="text-xs text-rose-900 mt-0.5">
                  Sistem otomatis memilih data paling lengkap &amp; sudah tervalidasi sebagai data utama. Klik tombol di bawah untuk menghapus entri ganda di aplikasi &amp; Supabase sekaligus.
                </p>
              </div>
            </div>
            {duplicateGroups.length > 1 && (
              <button
                type="button"
                onClick={handleMergeAllDuplicates}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black shrink-0 inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Bersihkan Semua Duplikat ({totalDuplicateRows})</span>
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {duplicateGroups.map((group) => {
              const reasonText =
                group.reasons.includes('phone') && group.reasons.includes('license')
                  ? 'No. Telepon & No. Izin identik'
                  : group.reasons.includes('phone')
                    ? 'No. Telepon identik'
                    : 'No. Izin identik';

              return (
                <div
                  key={group.groupKey}
                  className="bg-white rounded-xl p-3.5 border border-rose-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-black text-slate-900 text-xs">
                        {group.mergedPrimary.name}
                      </span>
                      {group.mergedPrimary.picName && (
                        <span className="text-[11px] font-semibold text-slate-600">
                          · PIC: {group.mergedPrimary.picName}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                        {group.allRecords.length} entri · {reasonText}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                        Dipertahankan: <span className="font-mono">{group.primary.id}</span> ({getEffectiveStatus(group.primary)})
                      </span>
                      {group.duplicates.map((dup) => (
                        <span
                          key={dup.id}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 font-medium"
                        >
                          <Trash2 className="w-3 h-3" />
                          Dihapus: <span className="font-mono font-bold line-through">{dup.id}</span> ({getEffectiveStatus(dup)} · {dup.name})
                        </span>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleMergeDuplicateGroup(group)}
                    className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black shrink-0 inline-flex items-center justify-center gap-1.5 shadow-xs transition active:scale-95 cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Gabungkan &amp; Hapus {group.duplicates.length} Duplikat</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Notifikasi & Antrean Validasi Pendaftaran Mitra dari Portal Mitra */}
      {pendingMitraList.length > 0 && (
        <div className="bg-gradient-to-r from-amber-50 via-orange-50/90 to-amber-50 border-2 border-amber-300 rounded-2xl p-4 shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-start sm:items-center gap-2.5">
              <div className="p-2.5 rounded-xl bg-amber-500 text-white shrink-0 shadow-xs">
                <Bell className="w-5 h-5 animate-bounce" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-black text-amber-950">
                    Notifikasi Pendaftaran Mitra Baru dari Portal Mitra ({pendingMitraList.length} Faskes)
                  </h2>
                  <span className="px-2 py-0.5 rounded-md bg-amber-500 text-white text-[10px] font-black uppercase tracking-wider">
                    Perlu Validasi Berkas Izin
                  </span>
                </div>
                <p className="text-xs text-amber-900 mt-0.5">
                  Fasilitas kesehatan berikut mendaftar mandiri melalui Portal Mitra. Silakan periksa kelengkapan data &amp; file dokumen izin sebelum mengaktifkan status validasi.
                </p>
              </div>
            </div>
            {statusFilter !== 'Pending' && (
              <button
                type="button"
                onClick={() => setStatusFilter('Pending')}
                className="px-3 py-1.5 rounded-xl bg-amber-900 hover:bg-amber-950 text-white text-xs font-bold shrink-0 transition cursor-pointer"
              >
                Filter Hanya Pending ({pendingMitraList.length})
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            {pendingMitraList.map((pm) => (
              <div
                key={pm.id}
                className="bg-white rounded-xl p-3.5 border border-amber-200 shadow-2xs flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-black text-slate-900 text-xs truncate">{pm.name}</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono font-bold text-[10px] text-slate-700">
                        {pm.id}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[10px]">
                        {pm.category || 'Klinik Pratama'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1 font-mono">
                      No. Izin: <strong className="text-slate-800">{pm.licenseNo}</strong> · Telp:{' '}
                      <strong className="text-slate-800">{pm.phone}</strong>
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5 truncate" title={pm.address}>
                      {pm.picName ? `PIC: ${pm.picName} · ` : ''}
                      {pm.address}
                    </p>
                  </div>
                  {hasLicenseFileMeta(pm) ? (
                    <span className="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold shrink-0 flex items-center gap-1">
                      <FileText className="w-3 h-3" />
                      {isPdfLicenseFile(pm.licenseFileUrl, pm.licenseFileType, pm.licenseFileName)
                        ? 'File PDF'
                        : 'File Gambar'}
                    </span>
                  ) : (
                    <span className="px-2 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold shrink-0">
                      Tanpa File
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  {hasLicenseFileMeta(pm) && (
                    <button
                      type="button"
                      disabled={loadingLicenseMitraId === pm.id}
                      onClick={() => handleOpenPreviewLicense(pm)}
                      className="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-60"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{loadingLicenseMitraId === pm.id ? 'Memuat File...' : 'Lihat File Izin'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleOpenValidationModal(pm)}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-black inline-flex items-center gap-1.5 shadow-2xs transition cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Tinjau &amp; Validasi</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApproveMitraValidation(pm)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black inline-flex items-center gap-1 shadow-2xs transition cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Setujui Langsung</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sync Toast Banner */}
      {syncToast && (
        <div
          className={`rounded-2xl px-4 py-3 border text-xs font-medium flex items-center justify-between gap-3 ${
            syncToast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : syncToast.type === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {syncToast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{syncToast.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setSyncToast(null)}
            className="p-1 rounded-lg hover:bg-black/5 transition shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter Status Validasi, Pencarian, dan Kategori */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm space-y-3">
        {/* Status Validation Tabs */}
        <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-slate-100">
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              statusFilter === 'all'
                ? 'bg-slate-900 text-white shadow-2xs'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
            }`}
          >
            <span>Semua Mitra</span>
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-white/20 font-black">
              {statusCounts.all}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('Pending')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              statusFilter === 'Pending'
                ? 'bg-amber-500 text-white shadow-2xs'
                : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Menunggu Validasi</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                statusFilter === 'Pending' ? 'bg-white/25 text-white' : 'bg-amber-200 text-amber-950'
              }`}
            >
              {statusCounts.Pending}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('Tervalidasi')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              statusFilter === 'Tervalidasi'
                ? 'bg-emerald-600 text-white shadow-2xs'
                : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Tervalidasi</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                statusFilter === 'Tervalidasi' ? 'bg-white/25 text-white' : 'bg-emerald-200 text-emerald-950'
              }`}
            >
              {statusCounts.Tervalidasi}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('Ditolak')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              statusFilter === 'Ditolak'
                ? 'bg-rose-600 text-white shadow-2xs'
                : 'bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200'
            }`}
          >
            <XCircle className="w-3.5 h-3.5" />
            <span>Ditolak</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                statusFilter === 'Ditolak' ? 'bg-white/25 text-white' : 'bg-rose-200 text-rose-950'
              }`}
            >
              {statusCounts.Ditolak}
            </span>
          </button>
        </div>

        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          {/* Live Search */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              type="text"
              placeholder="Cari berdasarkan Nama Faskes, ID Mitra, No. Izin, Alamat, PIC, atau No. Telepon..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-emerald-500 focus:outline-none"
            />
          </div>

          {/* Category Filter */}
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500 font-bold whitespace-nowrap">Kategori:</span>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 border border-slate-200 rounded-xl text-xs font-medium bg-slate-50 focus:outline-none"
            >
              <option value="all">Semua Kategori Faskes</option>
              <option value="Klinik Pratama">Klinik Pratama</option>
              <option value="Klinik Utama">Klinik Utama</option>
              <option value="Apotek Mitra">Apotek Mitra</option>
              <option value="Praktik Dokter Mandiri">Praktik Dokter Mandiri</option>
              <option value="Rumah Sakit">Rumah Sakit</option>
              <option value="Lainnya">Lainnya</option>
            </select>
          </div>
        </div>
      </div>

      {/* Table Section */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-black uppercase text-[10px] tracking-wider border-b border-slate-200">
              <tr>
                <th className="p-3 w-10 text-center">No</th>
                <th className="p-3">Nama Faskes &amp; ID Mitra</th>
                <th className="p-3">No. Izin &amp; File Dokumen Izin</th>
                <th className="p-3">Kontak / No. Telepon</th>
                <th className="p-3">Alamat Lengkap</th>
                <th className="p-3">Kategori &amp; PIC</th>
                <th className="p-3">Status Validasi</th>
                <th className="p-3 text-center w-36">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredMitra.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-400">
                    <Building className="w-8 h-8 mx-auto mb-2 opacity-40 text-slate-400" />
                    <p className="font-bold">Belum ada data fasilitas kesehatan mitra yang ditemukan.</p>
                    <p className="text-[11px] mt-0.5">Klik tombol "Tambah Mitra Baru" atau "Sinkronkan Supabase".</p>
                  </td>
                </tr>
              ) : (
                filteredMitra.map((m, idx) => {
                  const status = getEffectiveStatus(m);
                  const isPdf = m.licenseFileUrl
                    ? isPdfLicenseFile(m.licenseFileUrl, m.licenseFileType, m.licenseFileName)
                    : false;
                  return (
                    <tr
                      key={m.id}
                      className={`transition-colors ${
                        status === 'Pending'
                          ? 'bg-amber-50/40 hover:bg-amber-50/80'
                          : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="p-3 text-center font-bold text-slate-400">{idx + 1}</td>
                      <td className="p-3">
                        <div className="font-bold text-slate-900 flex items-center gap-1.5">
                          <Building2 className="w-4 h-4 text-emerald-500 shrink-0" />
                          <span>{m.name}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          <span className="text-[10px] font-mono font-bold text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded">
                            ID Mitra: {m.id}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              try {
                                navigator.clipboard?.writeText(m.id);
                              } catch {}
                              setCopiedMitraId(m.id);
                              window.setTimeout(() => {
                                setCopiedMitraId((prev) => (prev === m.id ? null : prev));
                              }, 2000);
                            }}
                            title="Salin ID Mitra untuk login Portal Order Mitra"
                            className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                          >
                            {copiedMitraId === m.id ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-600" />
                                <span className="text-emerald-600">Tersalin</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Salin ID</span>
                              </>
                            )}
                          </button>
                          {m.registrationSource === 'PORTAL_MITRA' && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[9px] font-bold">
                              <Globe className="w-2.5 h-2.5" />
                              Portal Mitra
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="font-mono text-xs font-semibold text-slate-700 flex items-center gap-1">
                          <FileBadge className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                          <span>{m.licenseNo}</span>
                        </div>
                        {hasLicenseFileMeta(m) ? (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={loadingLicenseMitraId === m.id}
                              onClick={() => handleOpenPreviewLicense(m)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[10px] font-bold transition cursor-pointer shadow-2xs disabled:opacity-60"
                              title={`Lihat dokumen izin: ${m.licenseFileName || 'Izin Fasilitas'}`}
                            >
                              <Eye className="w-3 h-3" />
                              <span>
                                {loadingLicenseMitraId === m.id
                                  ? 'Memuat File...'
                                  : `Lihat File Izin (${isPdf ? 'PDF' : 'Gambar'})`}
                              </span>
                            </button>
                            {m.licenseFileUrl && (
                              <a
                                href={m.licenseFileUrl}
                                download={
                                  m.licenseFileName ||
                                  `Izin_${m.name.replace(/\s+/g, '_')}.${isPdf ? 'pdf' : 'jpg'}`
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-[10px] font-bold transition"
                                title="Unduh file izin fasilitas"
                              >
                                <Download className="w-3 h-3" />
                                <span>Unduh</span>
                              </a>
                            )}
                            {m.licenseFileName && (
                              <span
                                className="block w-full text-[10px] text-slate-500 truncate max-w-[210px]"
                                title={m.licenseFileName}
                              >
                                File: {m.licenseFileName}
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="mt-1 flex items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold">
                              <AlertCircle className="w-3 h-3" />
                              <span>Belum ada file izin</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => handleOpenEditModal(m)}
                              className="text-[10px] font-bold text-emerald-700 hover:underline cursor-pointer"
                            >
                              + Unggah
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="p-3">
                        <div className="font-medium text-slate-700 flex items-center gap-1">
                          <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>{m.phone}</span>
                        </div>
                      </td>
                      <td className="p-3 max-w-[240px]">
                        <div className="text-slate-600 flex items-start gap-1">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                          <span className="truncate" title={m.address}>
                            {m.address}
                          </span>
                        </div>
                      </td>
                      <td className="p-3">
                        <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {m.category || 'Klinik Pratama'}
                        </span>
                        {m.picName && (
                          <div className="text-[10px] text-slate-500 mt-0.5 flex items-center gap-1">
                            <User className="w-3 h-3 text-slate-400" />
                            <span>{m.picName}</span>
                          </div>
                        )}
                      </td>
                      <td className="p-3">
                        {status === 'Pending' ? (
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300">
                              <Clock className="w-3 h-3 text-amber-700" />
                              <span>Menunggu Validasi</span>
                            </span>
                            <div className="text-[10px] text-amber-700 font-semibold">
                              Pendaftaran Portal Mitra
                            </div>
                          </div>
                        ) : status === 'Ditolak' ? (
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300">
                              <XCircle className="w-3 h-3 text-rose-600" />
                              <span>Ditolak</span>
                            </span>
                            {m.rejectionReason && (
                              <div
                                className="text-[10px] text-rose-600 max-w-[160px] truncate"
                                title={m.rejectionReason}
                              >
                                Alasan: {m.rejectionReason}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                              <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                              <span>Tervalidasi</span>
                            </span>
                            {m.validatedBy && (
                              <div className="text-[10px] text-slate-400 truncate max-w-[150px]">
                                Oleh: {m.validatedBy}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="p-3 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenValidationModal(m)}
                            title="Tinjau Berkas Izin & Validasi Mitra"
                            className={`px-2.5 py-1.5 rounded-lg text-[10px] font-extrabold inline-flex items-center gap-1 transition cursor-pointer ${
                              status === 'Pending'
                                ? 'bg-amber-500 hover:bg-amber-600 text-white shadow-2xs'
                                : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200'
                            }`}
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>{status === 'Pending' ? 'Validasi' : 'Tinjau'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenEditModal(m)}
                            title="Edit Data Mitra"
                            className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget({ id: m.id, name: m.name })}
                            title="Hapus Mitra"
                            className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-lg transition cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL VALIDASI PENDAFTARAN MITRA & PEMERIKSAAN FILE IZIN */}
      {validationTarget && (
        <div
          className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          onClick={() => setValidationTarget(null)}
        >
          <div
            className="bg-white rounded-3xl w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="p-4 sm:p-5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2.5 rounded-2xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-black text-sm sm:text-base truncate">
                      Validasi &amp; Pemeriksaan Berkas Mitra — {validationTarget.name}
                    </h3>
                    <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-[11px] text-emerald-300 font-bold">
                      {validationTarget.id}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    Periksa kesesuaian Nomor Izin Operasional dan keaslian dokumen file izin fasilitas kesehatan.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setValidationTarget(null)}
                className="p-1.5 rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body: Split Details & File Preview */}
            <div className="p-4 sm:p-6 overflow-y-auto flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs bg-slate-50">
              {/* Left Column: Mitra Details & Validation Action */}
              <div className="lg:col-span-5 space-y-4">
                <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                    <span className="font-black text-slate-800 text-xs uppercase tracking-wider">
                      Data Pendaftaran Faskes
                    </span>
                    {getEffectiveStatus(validationTarget) === 'Pending' ? (
                      <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 font-black text-[10px]">
                        Menunggu Validasi
                      </span>
                    ) : getEffectiveStatus(validationTarget) === 'Ditolak' ? (
                      <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300 font-black text-[10px]">
                        Ditolak
                      </span>
                    ) : (
                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 font-black text-[10px]">
                        Tervalidasi
                      </span>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase">Nama Fasilitas Kesehatan</span>
                      <p className="font-black text-slate-900 text-sm">{validationTarget.name}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase">ID Mitra</span>
                        <p className="font-mono font-bold text-indigo-700">{validationTarget.id}</p>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase">Kategori Faskes</span>
                        <p className="font-bold text-slate-800">{validationTarget.category || 'Klinik Pratama'}</p>
                      </div>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase">Nomor Izin Operasional</span>
                      <p className="font-mono font-bold text-slate-900 bg-slate-100 px-2.5 py-1.5 rounded-lg border border-slate-200 mt-0.5">
                        {validationTarget.licenseNo}
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase">Penanggung Jawab / PIC</span>
                        <p className="font-bold text-slate-800">{validationTarget.picName || '-'}</p>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase">No. Telepon / WhatsApp</span>
                        <p className="font-bold text-slate-800">{validationTarget.phone}</p>
                      </div>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase">Alamat Lengkap</span>
                      <p className="font-medium text-slate-700 leading-relaxed">{validationTarget.address}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-100">
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase">Sumber Pendaftaran</span>
                        <p className="font-bold text-slate-700">
                          {validationTarget.registrationSource === 'PORTAL_MITRA'
                            ? 'Portal Mitra (Mandiri)'
                            : 'Input Admin / Master Data'}
                        </p>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase">Tanggal Terdaftar</span>
                        <p className="font-bold text-slate-700">{validationTarget.createdAt || '-'}</p>
                      </div>
                    </div>
                    {validationTarget.validatedBy && (
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                        Terakhir diproses oleh <strong>{validationTarget.validatedBy}</strong>
                        {validationTarget.validatedAt
                          ? ` pada ${new Date(validationTarget.validatedAt).toLocaleString('id-ID')}`
                          : ''}
                      </div>
                    )}
                    {validationTarget.rejectionReason && (
                      <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-[11px] text-rose-800">
                        <strong>Catatan Penolakan:</strong> {validationTarget.rejectionReason}
                      </div>
                    )}
                  </div>
                </div>

                {/* Validation Decision Box */}
                <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs space-y-3">
                  <h4 className="font-black text-slate-800 text-xs uppercase tracking-wider">
                    Keputusan Validasi Pendaftaran Mitra
                  </h4>
                  <button
                    type="button"
                    onClick={() => handleApproveMitraValidation(validationTarget)}
                    className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-md flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Setujui &amp; Validasi Mitra (Aktifkan Akses)</span>
                  </button>

                  {!showRejectInput ? (
                    <button
                      type="button"
                      onClick={() => setShowRejectInput(true)}
                      className="w-full py-2 px-4 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Tolak Pendaftaran / Minta Perbaikan Berkas</span>
                    </button>
                  ) : (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-2.5">
                      <label className="block font-bold text-rose-900 text-[11px]">
                        Alasan Penolakan / Catatan Perbaikan Berkas:
                      </label>
                      <textarea
                        rows={2}
                        value={rejectionReasonInput}
                        onChange={(e) => setRejectionReasonInput(e.target.value)}
                        placeholder="Contoh: Nomor izin tidak sesuai dengan dokumen atau foto buram..."
                        className="w-full p-2 rounded-lg border border-rose-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowRejectInput(false)}
                          className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 font-bold text-[11px] cursor-pointer"
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRejectMitraValidation(validationTarget)}
                          className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-black text-[11px] cursor-pointer"
                        >
                          Konfirmasi Tolak Mitra
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Right Column: Uploaded License File Viewer */}
              <div className="lg:col-span-7 flex flex-col bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden min-h-[420px]">
                <div className="p-3.5 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
                    <span className="font-bold text-slate-800 truncate">
                      {validationTarget.licenseFileName || 'Dokumen File Izin Fasilitas'}
                    </span>
                  </div>
                  {validationTarget.licenseFileUrl && (
                    <div className="flex items-center gap-2 shrink-0">
                      {validationObjectUrl && (
                        <a
                          href={validationObjectUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 font-bold text-[11px] inline-flex items-center gap-1 transition"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Buka Tab Baru</span>
                        </a>
                      )}
                      <a
                        href={validationTarget.licenseFileUrl}
                        download={
                          validationTarget.licenseFileName ||
                          `Izin_${validationTarget.name.replace(/\s+/g, '_')}.${
                            isPdfLicenseFile(
                              validationTarget.licenseFileUrl,
                              validationTarget.licenseFileType,
                              validationTarget.licenseFileName
                            )
                              ? 'pdf'
                              : 'jpg'
                          }`
                        }
                        className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] inline-flex items-center gap-1 transition"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Unduh File</span>
                      </a>
                    </div>
                  )}
                </div>

                <div className="flex-1 p-4 bg-slate-50 flex items-center justify-center overflow-auto">
                  {!validationTarget.licenseFileUrl ? (
                    <div className="text-center p-8 space-y-2 text-slate-400">
                      <AlertCircle className="w-10 h-10 mx-auto text-amber-500" />
                      <p className="font-bold text-slate-700">Belum Ada File Izin yang Diunggah</p>
                      <p className="text-[11px] text-slate-500 max-w-xs mx-auto">
                        Mitra ini belum memiliki lampiran file izin operasional. Anda dapat mengunggah file melalui tombol Edit Mitra.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          const target = validationTarget;
                          setValidationTarget(null);
                          handleOpenEditModal(target);
                        }}
                        className="mt-2 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Unggah File Izin Sekarang</span>
                      </button>
                    </div>
                  ) : isPdfLicenseFile(
                      validationTarget.licenseFileUrl,
                      validationTarget.licenseFileType,
                      validationTarget.licenseFileName
                    ) ? (
                    <iframe
                      src={validationObjectUrl || validationTarget.licenseFileUrl}
                      title={`Pratinjau PDF Izin ${validationTarget.name}`}
                      className="w-full h-[55vh] rounded-xl border border-slate-200 bg-white"
                    />
                  ) : (
                    <img
                      src={validationObjectUrl || validationTarget.licenseFileUrl}
                      alt={`Dokumen Izin ${validationTarget.name}`}
                      className="max-w-full max-h-[58vh] object-contain rounded-xl border border-slate-200 bg-white shadow-sm"
                    />
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL FORM MITRA */}
      {showModal && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-50 flex items-start sm:items-center justify-center p-2 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl w-fit min-w-[min(95vw,600px)] max-w-[min(96vw,960px)] max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden my-auto">
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Handshake className="w-5 h-5 text-emerald-400" />
                <h3 className="font-bold text-sm">
                  {editingMitra ? 'Edit Fasilitas Kesehatan Mitra' : 'Form Mitra (Fasilitas Kesehatan Baru)'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4 text-xs overflow-y-auto">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-medium flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Nama Faskes *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Contoh: Klinik Pratama Sehat Bersama / Apotek Mandiri"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full p-2.5 border rounded-xl font-bold bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    No. Tlp *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="0812-xxxx-xxxx"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    className="w-full p-2.5 border rounded-xl font-medium bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    No. Izin *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="503/014/KLINIK/2023"
                    value={formData.licenseNo}
                    onChange={(e) => setFormData({ ...formData, licenseNo: e.target.value })}
                    className="w-full p-2.5 border rounded-xl font-mono text-xs bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Upload Wajib File Izin Fasilitas (PDF / JPG / PNG) */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  File Izin Fasilitas (Format PDF / JPG / PNG) *
                </label>
                {!formData.licenseFileUrl ? (
                  <label className="flex flex-col items-center justify-center gap-1.5 p-4 rounded-xl border-2 border-dashed border-slate-300 hover:border-emerald-500 bg-slate-50 hover:bg-emerald-50/40 cursor-pointer transition text-center">
                    <Upload className="w-5 h-5 text-emerald-600" />
                    <span className="font-bold text-slate-700">
                      {isProcessingLicenseFile
                        ? 'Memproses dokumen izin...'
                        : 'Klik untuk unggah file izin fasilitas (PDF / JPG / PNG)'}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Wajib diisi · Format PDF (maks. 2,5 MB) atau JPG/JPEG/PNG
                    </span>
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                      onChange={handleSelectLicenseFile}
                      disabled={isProcessingLicenseFile}
                      className="hidden"
                    />
                  </label>
                ) : (
                  <div className="p-3 rounded-xl border border-emerald-200 bg-emerald-50/50 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {isPdfLicenseFile(formData.licenseFileUrl, formData.licenseFileType, formData.licenseFileName) ? (
                          <FileText className="w-4 h-4 text-rose-600 shrink-0" />
                        ) : (
                          <ImageIcon className="w-4 h-4 text-emerald-600 shrink-0" />
                        )}
                        <span className="font-bold text-slate-800 truncate" title={formData.licenseFileName}>
                          {formData.licenseFileName || 'Dokumen Izin Fasilitas'}
                        </span>
                      </div>
                      <label className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-bold text-[11px] cursor-pointer shrink-0 transition">
                        {isProcessingLicenseFile ? 'Memproses...' : 'Ganti File'}
                        <input
                          type="file"
                          accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                          onChange={handleSelectLicenseFile}
                          disabled={isProcessingLicenseFile}
                          className="hidden"
                        />
                      </label>
                    </div>
                    {isPdfLicenseFile(formData.licenseFileUrl, formData.licenseFileType, formData.licenseFileName) ? (
                      <iframe
                        src={formPreviewObjectUrl || formData.licenseFileUrl}
                        title="Pratinjau PDF File Izin"
                        className="w-full h-44 rounded-lg border border-slate-200 bg-white"
                      />
                    ) : (
                      <img
                        src={formPreviewObjectUrl || formData.licenseFileUrl}
                        alt="Pratinjau File Izin Fasilitas"
                        className="w-full max-h-44 object-contain rounded-lg border border-slate-200 bg-white"
                      />
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Alamat *
                </label>
                <textarea
                  rows={2}
                  required
                  placeholder="Jl. Poros Simpang Pematang No. 12, Kab. Mesuji, Lampung"
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  className="w-full p-2.5 border rounded-xl font-medium bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Kategori Faskes
                  </label>
                  <select
                    value={formData.category}
                    onChange={(e) => setFormData({ ...formData, category: e.target.value as any })}
                    className="w-full p-2.5 border rounded-xl font-medium bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  >
                    <option value="Klinik Pratama">Klinik Pratama</option>
                    <option value="Klinik Utama">Klinik Utama</option>
                    <option value="Apotek Mitra">Apotek Mitra</option>
                    <option value="Praktik Dokter Mandiri">Praktik Dokter Mandiri</option>
                    <option value="Rumah Sakit">Rumah Sakit</option>
                    <option value="Lainnya">Lainnya</option>
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Nama Penanggung Jawab / PIC
                  </label>
                  <input
                    type="text"
                    placeholder="dr. Hendra Pratama"
                    value={formData.picName}
                    onChange={(e) => setFormData({ ...formData, picName: e.target.value })}
                    className="w-full p-2.5 border rounded-xl font-medium bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Status Validasi Mitra
                  </label>
                  <select
                    value={formData.validationStatus}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        validationStatus: e.target.value as MitraValidationStatus
                      })
                    }
                    className="w-full p-2.5 border rounded-xl font-bold bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  >
                    <option value="Tervalidasi">Tervalidasi (Aktif)</option>
                    <option value="Pending">Menunggu Validasi (Pending)</option>
                    <option value="Ditolak">Ditolak</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 border rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isProcessingLicenseFile}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold shadow-md transition flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle className="w-4 h-4" />
                  <span>{editingMitra ? 'Simpan Perubahan' : 'Simpan Mitra'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL PRATINJAU FILE IZIN FASILITAS MITRA */}
      {previewLicenseMitra && previewLicenseMitra.licenseFileUrl && (
        <div
          className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          onClick={() => setPreviewLicenseMitra(null)}
        >
          <div
            className="bg-white rounded-3xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="font-bold text-sm truncate">
                  Dokumen Izin Fasilitas — {previewLicenseMitra.name}
                </h3>
                <p className="text-[11px] text-slate-300 font-mono truncate">
                  No. Izin: {previewLicenseMitra.licenseNo} · {previewLicenseMitra.licenseFileName || 'izin-fasilitas'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {previewObjectUrl && (
                  <a
                    href={previewObjectUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Buka Tab Baru</span>
                  </a>
                )}
                <a
                  href={previewLicenseMitra.licenseFileUrl}
                  download={
                    previewLicenseMitra.licenseFileName ||
                    `Izin_${previewLicenseMitra.name.replace(/\s+/g, '_')}.${
                      isPdfLicenseFile(
                        previewLicenseMitra.licenseFileUrl,
                        previewLicenseMitra.licenseFileType,
                        previewLicenseMitra.licenseFileName
                      )
                        ? 'pdf'
                        : 'jpg'
                    }`
                  }
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Unduh</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewLicenseMitra(null)}
                  className="p-1.5 rounded-xl hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-4 bg-slate-100 flex-1 overflow-auto flex items-center justify-center min-h-[360px]">
              {isPdfLicenseFile(
                previewLicenseMitra.licenseFileUrl,
                previewLicenseMitra.licenseFileType,
                previewLicenseMitra.licenseFileName
              ) ? (
                <iframe
                  src={previewObjectUrl || previewLicenseMitra.licenseFileUrl}
                  title={`Dokumen Izin PDF ${previewLicenseMitra.name}`}
                  className="w-full h-[65vh] rounded-2xl border border-slate-200 bg-white"
                />
              ) : (
                <img
                  src={previewObjectUrl || previewLicenseMitra.licenseFileUrl}
                  alt={`Dokumen Izin ${previewLicenseMitra.name}`}
                  className="max-w-full max-h-[70vh] object-contain rounded-2xl border border-slate-200 bg-white shadow-sm"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL KONFIRMASI HAPUS */}
      {deleteTarget && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden">
            <div className="p-5 space-y-3 text-xs">
              <div className="flex items-center gap-2.5 text-rose-600">
                <span className="p-2 bg-rose-50 rounded-xl">
                  <Trash2 className="w-5 h-5" />
                </span>
                <h3 className="font-black text-sm text-slate-900">Konfirmasi Hapus Mitra</h3>
              </div>
              <p className="text-slate-600 leading-relaxed">
                Apakah Anda yakin ingin menghapus data fasilitas kesehatan mitra{' '}
                <strong className="text-slate-900">"{deleteTarget.name}"</strong>? Tindakan ini juga akan menghapus data mitra tersebut dari Supabase.
              </p>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  className="px-4 py-2 border border-slate-200 rounded-xl font-bold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold shadow-sm transition cursor-pointer"
                >
                  Hapus Mitra
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL SKEMA SQL & INTEGRASI SUPABASE MITRA (APJ / Owner Only) */}
      {isOwnerAdmin && showSchemaModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col">
            <div className="p-5 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-emerald-500/20 text-emerald-400 rounded-xl">
                  <Database className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm">Integrasi Supabase Master Data Mitra</h3>
                  <p className="text-[11px] text-slate-400">Sinkronisasi Real-time Dua Arah (Two-Way Live Sync)</p>
                </div>
              </div>
              <button
                onClick={() => setShowSchemaModal(false)}
                className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-xs">
              <div className="bg-sky-50 border border-sky-200 rounded-2xl p-4 text-sky-900 space-y-1.5">
                <p className="font-bold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-sky-600" />
                  Cara Kerja Sinkronisasi Dua Arah
                </p>
                <ul className="list-disc list-inside text-[11px] space-y-1 text-sky-800 pl-1">
                  <li><strong>Outbound (App ➔ Supabase):</strong> Tambah, edit, validasi, dan hapus data faskes mitra beserta file izin langsung tersimpan ke tabel Supabase <code>{mitraTableInput || DEFAULT_MITRA_TABLE}</code>.</li>
                  <li><strong>Inbound (Supabase ➔ App):</strong> Pendaftaran mitra baru dari Portal Mitra otomatis memunculkan notifikasi validasi dan memperbarui daftar mitra secara real-time.</li>
                </ul>
              </div>

              {!isDemoSandbox && (
                <form onSubmit={handleSaveTableName} className="bg-slate-50 p-4 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-end gap-3">
                  <div className="flex-1">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Nama Tabel Mitra di Supabase
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="mitra"
                      value={mitraTableInput}
                      onChange={(e) => setMitraTableInput(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white font-mono focus:ring-2 focus:ring-emerald-500 outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={isSyncing}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs transition flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                    <span>Simpan &amp; Uji Koneksi</span>
                  </button>
                </form>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Code className="w-4 h-4 text-slate-600" />
                    <h4 className="font-bold text-slate-800 text-xs">Skema DDL SQL Tabel Mitra</h4>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopySchema}
                    className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-lg text-[11px] font-bold transition flex items-center gap-1 cursor-pointer"
                  >
                    {copiedSchema ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="text-emerald-700">Tersalin!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Salin Skrip SQL</span>
                      </>
                    )}
                  </button>
                </div>

                <p className="text-[11px] text-slate-500">
                  Jalankan skrip SQL berikut di <strong>SQL Editor</strong> Dashboard Supabase Anda agar tabel <code>mitra</code>, kebijakan RLS 2-arah, dan <code>supabase_realtime</code> aktif:
                </p>

                <div className="bg-slate-900 rounded-2xl p-3 border border-slate-800 text-[11px] font-mono text-emerald-400 overflow-x-auto max-h-56">
                  <pre>{SUPABASE_MITRA_SQL_SCHEMA}</pre>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
