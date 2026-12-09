import { hasLocalServerBackend, safeBackendFetch } from './serverBridgeHelper';

export interface ProcessedMitraLicenseFile {
  dataUrl: string;
  fileName: string;
  fileType: 'application/pdf' | 'image/jpeg';
  uploadedAt: string;
}

const MAX_PDF_BYTES = 2.5 * 1024 * 1024; // 2.5 MB
const MAX_IMAGE_RAW_BYTES = 10 * 1024 * 1024; // 10 MB before canvas compression
const MITRA_FILE_CACHE_PREFIX = 'latisha_mitra_file_v1_';

export const isRemoteLicenseUrl = (url?: string): boolean => {
  const clean = String(url || '').trim();
  return /^https?:\/\//i.test(clean);
};

export const isPdfLicenseFile = (
  dataUrl?: string,
  fileType?: string,
  fileName?: string
): boolean => {
  if (fileType && fileType.toLowerCase().includes('pdf')) return true;
  if (dataUrl) {
    const lowerUrl = dataUrl.toLowerCase();
    if (lowerUrl.startsWith('data:application/pdf')) return true;
    const pathOnly = lowerUrl.split('?')[0].split('#')[0];
    if (pathOnly.endsWith('.pdf')) return true;
  }
  if (fileName && fileName.toLowerCase().endsWith('.pdf')) return true;
  return false;
};

/**
 * Konversi Data URL (khususnya PDF base64) menjadi Blob Object URL agar dapat ditampilkan
 * di iframe/embed pada semua browser modern tanpa diblokir oleh kebijakan data: URL.
 */
export const createLicensePreviewObjectUrl = (
  dataUrl?: string,
  fileType?: string,
  fileName?: string
): { url: string; revoke: () => void } => {
  if (!dataUrl) {
    return { url: '', revoke: () => {} };
  }
  if (dataUrl.startsWith('/api/') && !hasLocalServerBackend()) {
    return { url: '', revoke: () => {} };
  }
  if (!dataUrl.startsWith('data:')) {
    return { url: dataUrl, revoke: () => {} };
  }

  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) {
      return { url: dataUrl, revoke: () => {} };
    }
    const header = dataUrl.slice(0, commaIdx);
    const base64 = dataUrl.slice(commaIdx + 1);
    const mimeMatch = header.match(/data:([^;]+)/i);
    const resolvedMime =
      isPdfLicenseFile(dataUrl, fileType, fileName)
        ? 'application/pdf'
        : mimeMatch?.[1] || fileType || 'image/jpeg';

    const binaryStr = window.atob(base64);
    const len = binaryStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: resolvedMime });
    const objectUrl = URL.createObjectURL(blob);
    return {
      url: objectUrl,
      revoke: () => {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {}
      }
    };
  } catch {
    return { url: dataUrl, revoke: () => {} };
  }
};

/**
 * Simpan cadangan file izin mitra per ID Mitra agar selalu dapat dipulihkan lintas tab.
 */
export const cacheMitraLicenseFile = (
  mitraId: string,
  file: {
    dataUrl?: string;
    fileName?: string;
    fileType?: string;
    uploadedAt?: string;
  }
): void => {
  if (typeof window === 'undefined' || !mitraId || !file.dataUrl) return;
  const cleanId = String(mitraId).trim();
  if (!cleanId) return;
  try {
    const payload = JSON.stringify({
      dataUrl: file.dataUrl,
      fileName: file.fileName || 'izin-fasilitas',
      fileType:
        file.fileType ||
        (isPdfLicenseFile(file.dataUrl, file.fileType, file.fileName)
          ? 'application/pdf'
          : 'image/jpeg'),
      uploadedAt: file.uploadedAt || new Date().toISOString()
    });
    window.localStorage.setItem(`${MITRA_FILE_CACHE_PREFIX}${cleanId}`, payload);
  } catch {}
};

export const getCachedMitraLicenseFile = (
  mitraId?: string
): ProcessedMitraLicenseFile | null => {
  if (typeof window === 'undefined' || !mitraId) return null;
  const cleanId = String(mitraId).trim();
  if (!cleanId) return null;
  try {
    const raw = window.localStorage.getItem(`${MITRA_FILE_CACHE_PREFIX}${cleanId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.dataUrl === 'string' && parsed.dataUrl.length > 10) {
      return parsed as ProcessedMitraLicenseFile;
    }
  } catch {}
  return null;
};

/**
 * Validasi dan proses file izin fasilitas mitra (mendukung format PDF, JPG, JPEG, PNG, WEBP).
 * Gambar dikompresi secara otomatis ke JPEG tajam agar ringan untuk localStorage & Supabase.
 */
export const processMitraLicenseFile = (file: File): Promise<ProcessedMitraLicenseFile> => {
  return new Promise((resolve, reject) => {
    const lowerName = (file.name || '').toLowerCase();
    const mime = (file.type || '').toLowerCase();

    const isPdf = mime === 'application/pdf' || lowerName.endsWith('.pdf');
    const isImage =
      mime === 'image/jpeg' ||
      mime === 'image/jpg' ||
      mime === 'image/png' ||
      mime === 'image/webp' ||
      lowerName.endsWith('.jpg') ||
      lowerName.endsWith('.jpeg') ||
      lowerName.endsWith('.png') ||
      lowerName.endsWith('.webp');

    if (!isPdf && !isImage) {
      reject(
        new Error(
          'Format file izin fasilitas tidak valid. Harap unggah file berformat PDF, JPG/JPEG, atau PNG.'
        )
      );
      return;
    }

    if (isPdf && file.size > MAX_PDF_BYTES) {
      reject(new Error('Ukuran file PDF izin fasilitas maksimal 2,5 MB.'));
      return;
    }

    if (isImage && file.size > MAX_IMAGE_RAW_BYTES) {
      reject(new Error('Ukuran file gambar izin fasilitas maksimal 10 MB.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () =>
      reject(new Error('Gagal membaca file izin fasilitas. Silakan coba lagi.'));
    reader.onload = () => {
      const rawDataUrl = reader.result as string;
      const uploadedAt = new Date().toISOString();

      if (isPdf) {
        resolve({
          dataUrl: rawDataUrl,
          fileName: file.name,
          fileType: 'application/pdf',
          uploadedAt
        });
        return;
      }

      // Compress image so document text stays sharp while payload remains compact for Supabase & storage
      const img = new window.Image();
      img.onerror = () => {
        resolve({
          dataUrl: rawDataUrl,
          fileName: file.name,
          fileType: 'image/jpeg',
          uploadedAt
        });
      };
      img.onload = () => {
        const maxDim = 1150;
        let width = img.width;
        let height = img.height;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({
            dataUrl: rawDataUrl,
            fileName: file.name,
            fileType: 'image/jpeg',
            uploadedAt
          });
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        let compressed = canvas.toDataURL('image/jpeg', 0.72);
        // Adaptive step-down if image is still heavy (> 260 KB base64) for reliable mobile upload
        if (compressed.length > 260_000) {
          compressed = canvas.toDataURL('image/jpeg', 0.56);
        }
        resolve({
          dataUrl: compressed,
          fileName: file.name,
          fileType: 'image/jpeg',
          uploadedAt
        });
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
};

/**
 * Backup server-bridge untuk registrasi Mitra Portal & file izin fasilitas.
 * Menjamin pendaftaran dari HP pelanggan tetap masuk ke aplikasi utama meskipun
 * skema tabel Supabase lama atau file PDF terlalu besar untuk kolom teks.
 */
export const saveMitraToServerBridge = async (
  mitra: Record<string, any>
): Promise<{ ok: boolean; fileUrl?: string; error?: string }> => {
  if (typeof window === 'undefined' || !mitra?.id) {
    return { ok: false, error: 'Invalid mitra payload' };
  }
  if (!hasLocalServerBackend()) {
    return { ok: false, error: 'Server bridge tidak tersedia pada hosting statis.' };
  }
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? window.setTimeout(() => controller.abort(), 20000) : undefined;
    const res = await safeBackendFetch('/api/mitra-registrations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mitra }),
      signal: controller?.signal
    });
    if (timer) window.clearTimeout(timer);
    if (!res) {
      return { ok: false, error: 'Server bridge tidak tersedia.' };
    }
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      return { ok: false, error: errData?.error || `HTTP ${res.status}` };
    }
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(data?.ok),
      fileUrl: typeof data?.fileUrl === 'string' ? data.fileUrl : undefined
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Gagal menghubungi server bridge' };
  }
};

export const fetchMitraFromServerBridge = async (): Promise<any[]> => {
  if (typeof window === 'undefined' || !hasLocalServerBackend()) return [];
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? window.setTimeout(() => controller.abort(), 8000) : undefined;
    const res = await safeBackendFetch('/api/mitra-registrations', {
      method: 'GET',
      cache: 'no-store',
      signal: controller?.signal
    });
    if (timer) window.clearTimeout(timer);
    if (!res || !res.ok) return [];
    const data = await res.json().catch(() => ({}));
    return Array.isArray(data?.items) ? data.items : [];
  } catch {
    return [];
  }
};

export const deleteMitraFromServerBridge = async (id: string): Promise<void> => {
  if (typeof window === 'undefined' || !id || !hasLocalServerBackend()) return;
  try {
    await safeBackendFetch(`/api/mitra-registrations/${encodeURIComponent(id.trim())}`, {
      method: 'DELETE'
    });
  } catch {}
};

