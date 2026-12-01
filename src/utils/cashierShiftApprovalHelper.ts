import { CashierShiftSession } from '../types';
import { demoGetItem, demoRemoveItem, demoSetItem } from './demoSandbox';

const APPROVED_SHIFTS_STORAGE_KEY = 'latisha_approved_cashier_shifts_v1';

export interface ApprovedShiftRecord {
  status: 'Ditutup (Approved APJ / Owner)' | 'Ditutup (Sesuai)';
  approvedBy?: string;
  approvalTime?: string;
  approvalNotes?: string;
  recordedAt: string;
}

function readApprovedRegistry(): Record<string, ApprovedShiftRecord> {
  try {
    const raw = demoGetItem(APPROVED_SHIFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, ApprovedShiftRecord>;
    }
  } catch {
    // Ignore storage read errors
  }
  return {};
}

function writeApprovedRegistry(registry: Record<string, ApprovedShiftRecord>): void {
  try {
    demoSetItem(APPROVED_SHIFTS_STORAGE_KEY, JSON.stringify(registry));
  } catch {
    // Ignore storage write errors
  }
}

export function getApprovedShiftRecord(shiftId?: string): ApprovedShiftRecord | null {
  const cleanId = String(shiftId || '').trim();
  if (!cleanId) return null;
  const registry = readApprovedRegistry();
  return registry[cleanId] || null;
}

export function recordApprovedCashierShift(shift: CashierShiftSession): void {
  const cleanId = String(shift?.id || '').trim();
  if (!cleanId) return;
  const registry = readApprovedRegistry();
  registry[cleanId] = {
    status:
      shift.status === 'Ditutup (Sesuai)'
        ? 'Ditutup (Sesuai)'
        : 'Ditutup (Approved APJ / Owner)',
    approvedBy: shift.approvedBy,
    approvalTime: shift.approvalTime,
    approvalNotes: shift.approvalNotes,
    recordedAt: new Date().toISOString()
  };
  writeApprovedRegistry(registry);
}

export function removeApprovedCashierShiftRecord(shiftId?: string): void {
  const cleanId = String(shiftId || '').trim();
  if (!cleanId) return;
  const registry = readApprovedRegistry();
  if (registry[cleanId]) {
    delete registry[cleanId];
    writeApprovedRegistry(registry);
  }
}

export function clearApprovedCashierShiftRecords(): void {
  try {
    demoRemoveItem(APPROVED_SHIFTS_STORAGE_KEY);
  } catch {
    // Ignore storage cleanup errors
  }
}

/**
 * Mengembalikan true bila sesi tutup kasir sudah final (sudah pernah di-approve atau ditutup sesuai),
 * sehingga tidak boleh lagi memunculkan notifikasi maupun tombol approval.
 */
export function isCashierShiftFinalApproved(
  shift?: Partial<CashierShiftSession> | null
): boolean {
  if (!shift) return false;
  const status = String(shift.status || '').trim();
  if (
    status === 'Ditutup (Approved APJ / Owner)' ||
    status === 'Ditutup (Approved Super Admin)' ||
    status === 'Ditutup (Sesuai)'
  ) {
    return true;
  }

  // Jika sudah ada catatan approvedBy / approvalTime dan status bukan ditolak/aktif,
  // maka sesi ini sudah pernah diverifikasi/approve sebelumnya.
  const hasApprovalMeta =
    Boolean(String(shift.approvedBy || '').trim()) ||
    Boolean(String(shift.approvalTime || '').trim());
  if (hasApprovalMeta && status !== 'Ditolak (Hitung Ulang)' && status !== 'Aktif') {
    return true;
  }

  if (shift.id && getApprovedShiftRecord(shift.id)) {
    return true;
  }

  return false;
}

/**
 * Mengembalikan true HANYA untuk sesi tutup kasir yang benar-benar masih menunggu approval
 * dan belum pernah disetujui sebelumnya.
 */
export function isCashierShiftPendingApproval(
  shift?: Partial<CashierShiftSession> | null
): boolean {
  if (!shift) return false;
  if (isCashierShiftFinalApproved(shift)) return false;
  return String(shift.status || '').trim() === 'Menunggu Approval Tutup Kasir';
}

/**
 * Memastikan sesi shift yang sudah pernah di-approve tidak pernah kembali ke status
 * 'Menunggu Approval Tutup Kasir' akibat sinkronisasi cloud/realtime atau data lama.
 */
export function applyApprovedShiftLock(shift: CashierShiftSession): {
  shift: CashierShiftSession;
  wasUpgradedFromStale: boolean;
} {
  const locked = getApprovedShiftRecord(shift.id);
  const rawStatus = String(shift.status || '').trim();

  if (
    rawStatus === 'Ditutup (Approved APJ / Owner)' ||
    rawStatus === 'Ditutup (Approved Super Admin)'
  ) {
    const normalized: CashierShiftSession = {
      ...shift,
      status: 'Ditutup (Approved APJ / Owner)'
    };
    if (!locked) {
      recordApprovedCashierShift(normalized);
    }
    return { shift: normalized, wasUpgradedFromStale: false };
  }

  if (locked) {
    const upgraded: CashierShiftSession = {
      ...shift,
      status: locked.status,
      approvedBy: shift.approvedBy || locked.approvedBy,
      approvalTime: shift.approvalTime || locked.approvalTime,
      approvalNotes: shift.approvalNotes || locked.approvalNotes
    };
    return {
      shift: upgraded,
      wasUpgradedFromStale: rawStatus !== locked.status
    };
  }

  const hasApprovalMeta =
    Boolean(String(shift.approvedBy || '').trim()) ||
    Boolean(String(shift.approvalTime || '').trim());
  if (hasApprovalMeta && rawStatus === 'Menunggu Approval Tutup Kasir') {
    const upgraded: CashierShiftSession = {
      ...shift,
      status: 'Ditutup (Approved APJ / Owner)'
    };
    recordApprovedCashierShift(upgraded);
    return { shift: upgraded, wasUpgradedFromStale: true };
  }

  return { shift, wasUpgradedFromStale: false };
}

/**
 * Menggabungkan shift dari cloud/realtime dengan shift lokal tanpa pernah menurunkan
 * status shift yang sudah pernah di-approve kembali ke 'Menunggu Approval Tutup Kasir'.
 */
export function mergeCashierShiftPreservingApproval(
  incoming: CashierShiftSession,
  existingLocal?: CashierShiftSession | null
): {
  shift: CashierShiftSession;
  needsCloudReconcile: boolean;
} {
  const incomingLocked = applyApprovedShiftLock(incoming);
  if (!existingLocal) {
    return {
      shift: incomingLocked.shift,
      needsCloudReconcile: incomingLocked.wasUpgradedFromStale
    };
  }

  const localLocked = applyApprovedShiftLock(existingLocal);
  const localFinal = isCashierShiftFinalApproved(localLocked.shift);
  const incomingFinal = isCashierShiftFinalApproved(incomingLocked.shift);

  if (localFinal && !incomingFinal) {
    const preserved: CashierShiftSession = {
      ...incomingLocked.shift,
      status:
        localLocked.shift.status === 'Ditutup (Sesuai)'
          ? 'Ditutup (Sesuai)'
          : 'Ditutup (Approved APJ / Owner)',
      approvedBy: localLocked.shift.approvedBy || incomingLocked.shift.approvedBy,
      approvalTime: localLocked.shift.approvalTime || incomingLocked.shift.approvalTime,
      approvalNotes: localLocked.shift.approvalNotes || incomingLocked.shift.approvalNotes
    };
    recordApprovedCashierShift(preserved);
    return {
      shift: preserved,
      needsCloudReconcile: true
    };
  }

  return {
    shift: incomingLocked.shift,
    needsCloudReconcile: incomingLocked.wasUpgradedFromStale
  };
}
